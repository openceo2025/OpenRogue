import { describe, expect, it } from "vitest";
import { actionCount, deadline, STATUS_TYPES } from "./status";
import { GameEngine } from "./GameEngine";
import { SessionValidationError, SessionIntegrityError } from "./gameSerialization";
import { emptyBook, enemy, herb, loadTestContent, player, smallGrid, withChanges, type Fields, type TestBook } from "./fixtures/testWorkbooks";
import { dashDirection, restRefusal } from "./autoMove";
import type { StatusType } from "./types";
import { contacts } from "../ui/field";
import { routeWarning } from "../ui/route";
import { splitPassedTurns } from "../scene/passedTurns";
import { describeItem, throwSummary } from "./itemText";

const scenario = "scenario-001";
const plant = (effect: StatusType, amount = 3): Fields => herb({ category: "herb", effect, amount });
function room(items: Fields[], options: { enemy?: Fields; hero?: Fields; extra?: (book: TestBook) => void; seed?: number } = {}) {
  const defaults = withChanges(book => {
    book.players.set(1, player({ maxHp: 100, defense: 80, ...options.hero }));
    if (options.enemy) book.enemies.set(1, enemy({ maxHp: 60, ...options.enemy }));
    items.forEach((item, i) => book.items.set(i + 1, item));
    const placements = items.map((_, i) => ["item", i + 1, 1, 2 + i]);
    if (options.enemy) placements.push(["enemy", 1, 2, 2]);
    book.grids.set(1, smallGrid({ placements }));
    options.extra?.(book);
  });
  const { catalog } = loadTestContent({ defaults });
  const g = new GameEngine(catalog, scenario, { seed: options.seed ?? 7 });
  for (let i = 0; i < items.length; i++) g.movePlayer("south");
  g.turn("east");
  return { g, catalog };
}

function roundTrip({ g, catalog }: ReturnType<typeof room>) {
  const restored = GameEngine.restore(catalog, g.serialize());
  const replayed = GameEngine.replay(catalog, g.serializeReplay()).engine;
  expect(restored.serializableState()).toEqual(g.serializableState());
  expect(replayed.serializableState()).toEqual(g.serializableState());
  return restored;
}

describe("action budgets and inclusive status deadlines", () => {
  it("applies speed modifiers before clamping and gives incapacitation priority", () => {
    const actor = room([]).g.snapshot().player;
    for (const speed of [1, 2]) for (const slow of [0, 1]) for (const haste of [0, 1]) {
      for (const turn of [3, 4]) {
        const who = { ...actor, speed, statuses: { slow: slow ? 4 : 2, haste: haste ? 4 : 2 } };
        const base = speed + haste - slow;
        expect(actionCount(who, turn)).toBe(base === 0 ? Number(turn === 4) : Math.min(2, base));
        for (const status of ["sleep", "paralyze"]) {
          expect(actionCount({ ...who, statuses: { ...who.statuses, [status]: turn } }, turn)).toBe(0);
        }
        expect(actionCount(who, 5)).toBe(speed);
      }
    }
  });

  it("extends only to a later deadline and never chains sleep or paralysis", () => {
    const actor = room([]).g.snapshot().player;
    for (const status of STATUS_TYPES) {
      for (const duration of [1, 3, 99]) {
        expect(deadline(actor, status, duration, 10)).toBe(10 + duration);
        expect(deadline({ ...actor, kind: "enemy" }, status, duration, 10)).toBe(9 + duration);
      }
    }
    actor.statuses = { confuse: 20, paralyze: 11 };
    expect(deadline(actor, "confuse", 6, 11)).toBeUndefined();
    expect(deadline(actor, "confuse", 10, 11)).toBe(21);
    expect(deadline(actor, "sleep", 99, 11)).toBeUndefined();
    expect(deadline(actor, "paralyze", 99, 11)).toBeUndefined();
    expect(deadline(actor, "sleep", 1, 12)).toBe(13);
  });

  it.each([1, 5, 99])("passes exactly %i turns on one input, never asking for a dummy command", amount => {
    const run = room([plant("sleep", amount)], { hero: { fullness: 200, hungerTurns: 1 } });
    const before = run.g.commandHistory().length;
    const { events, snapshot } = run.g.useItem(0);
    expect(snapshot.turn).toBe(3 + amount);
    expect(snapshot.fullness?.value).toBe(198 - amount);
    expect(snapshot.actionsLeft).toBe(1);
    expect(events.filter(e => e.type === "TurnPassed")).toHaveLength(amount);
    expect(run.g.commandHistory()).toHaveLength(before + 1);
    expect(snapshot.player).not.toHaveProperty("statuses");
    const { beats, opening } = splitPassedTurns(events);
    expect(beats).toHaveLength(Math.min(amount, 7));
    expect(beats.at(-1)!.delay + 170).toBeLessThanOrEqual(1500);
    expect([...opening, ...beats.flatMap(b => b.events)]).toEqual(events);
    roundTrip(run);
  });

  it("regenerates during the skipped turns of sleep, even after the last enemy is gone", () => {
    const run = room([plant("sleep", 5)], {
      hero: { regen: 2, defense: 0, attack: 40 },
      enemy: { attack: 14, maxHp: 1, accuracy: 100, exp: 0 },
    });
    const { g } = run;
    const before = g.attack().snapshot;
    expect(before.entities.some(actor => actor.kind === "enemy")).toBe(false);
    expect(before.player.stats!.hp).toBeLessThan(96);
    const rested = g.useItem(0).snapshot;
    expect(rested.turn - before.turn).toBe(6);
    expect(rested.player.stats!.hp).toBe(before.player.stats!.hp + 3);
    roundTrip(run);
  });

  it("runs spawns during sleep and can die from hunger or attack before waking", () => {
    const spawn = room([plant("sleep", 5)], {
      hero: { regen: 1 },
      extra: book => {
        const grid = Array.from({ length: 5 }, (_, y) => Array.from({ length: 20 }, (_, x) =>
          x === 0 || y === 0 || x === 19 || y === 4 ? 2 : x === 18 && y === 3 ? 3 : 1));
        book.grids.set(1, smallGrid({ grid, placements: [["item", 1, 1, 2]] }));
        Object.assign(book.floors[0], { spawnTurns: 3, spawnCap: 2, enemySpawns: [[1, 1]] });
      },
    });
    expect(spawn.g.useItem(0).events.filter(e => e.type === "EntitySpawned")).toHaveLength(2);
    const starve = room([plant("paralyze", 99)], { hero: { maxHp: 4, fullness: 2, hungerTurns: 1 } });
    const forced = starve.g.useItem(0);
    expect(forced.snapshot.status).toBe("lost");
    expect(forced.events.some(e => e.type === "StatusEnded" && e.reason === "damage")).toBe(false);
    roundTrip(starve);
    const killed = room([plant("sleep", 99)], { hero: { maxHp: 6 }, enemy: {} });
    const defeat = killed.g.useItem(0);
    expect(defeat.snapshot.status).toBe("lost");
    expect(defeat.snapshot.turn).toBeLessThan(9);
    expect(defeat.events.some(e => e.type === "StatusEnded")).toBe(false);
    roundTrip(killed);
  });

  it("lets a hasted player act twice, saves after one, and forfeits the second when put to sleep", () => {
    const run = room([plant("haste", 5), plant("sleep", 2)], { enemy: {} });
    const { g, catalog } = run;
    const ready = g.useItem(0).snapshot;
    expect(ready.actionsLeft).toBe(2);
    const first = g.wait();
    expect(first.snapshot).toMatchObject({ actionsLeft: 1, turn: ready.turn });
    expect(first.events.some(e => e.type === "AttackMade")).toBe(false);
    first.snapshot.player.statuses!.haste = 1;
    expect(g.snapshot().player.statuses?.haste).toBe(8);
    const copy = roundTrip(run);
    const wrong = g.toSave();
    wrong.state.actionsLeft = 2;
    expect(() => GameEngine.restore(catalog, wrong)).toThrow(SessionIntegrityError);
    expect(g.wait()).toEqual(copy.wait());
    const sleep = g.useItem(0);
    expect(sleep.events.filter(e => e.type === "TurnPassed")).toHaveLength(2);
    expect(sleep.snapshot.actionsLeft).toBe(2);
    roundTrip(run);
  });

  it("keeps effects on the next floor, skipping odd turns for slow and allowing rest at full HP", () => {
    const run = room([plant("slow", 10)], { extra: book => book.floors.push({ ...book.floors[0], floor: 2 }) });
    const g = run.g;
    const applied = g.useItem(0);
    expect(applied.snapshot.turn).toBe(4);
    expect(restRefusal(applied.snapshot)).toBeUndefined();
    expect(g.movePlayer("southeast").snapshot.turn).toBe(6);
    expect(g.movePlayer("east").snapshot.onStairs).toBe(true);
    const next = g.descend().snapshot;
    expect(next).toMatchObject({ floor: 2, turn: 10 });
    expect(next.player.statuses).toEqual({ slow: 12 });
    roundTrip(run);
  });
});

describe("status effects from the same item rows as the workshop", () => {
  it.each(STATUS_TYPES)("accepts an override with %s, rejects 100 turns and validates the save", effect => {
    const make = (amount: number) => loadTestContent({ override: withChanges(book => {
      book.items.set(1, plant(effect, amount));
    }, emptyBook()) });
    const valid = make(99);
    expect(valid.catalog.entities.get("item-001")?.item?.effect).toEqual({ type: effect, amount: 99 });
    expect(make(100).catalog.entities.get("item-001")?.item?.effect?.type).toBe("heal");
    const run = room([plant(effect, 5)], { enemy: {} });
    const result = run.g.dispatch({ type: "Throw", slot: 0 });
    const target = result.snapshot.entities.find(e => e.kind === "enemy")!;
    expect(target.statuses).toEqual({ [effect]: 6 });
    expect(result.events).toContainEqual(expect.objectContaining({
      type: "StatusApplied", actorId: target.id, status: effect, until: 6, reason: "item:item-001",
    }));
    const copy = roundTrip(run);
    expect(run.g.wait()).toEqual(copy.wait());
    const broken = copy.toSave();
    broken.state.entities.find(e => e.kind === "enemy")!.statuses = { [effect]: 0 };
    expect(() => GameEngine.restore(run.catalog, broken)).toThrow(SessionValidationError);
    expect(throwSummary(plantItem(effect))).toContain("敵に");
    expect(describeItem({ ...plantItem(effect), name: "Test" }).join("")).toContain("自分");
  });

  it("applies a harmful scroll only to enemies in sight, including the current enemy phase", () => {
    const run = room([{ ...plant("sleep", 2), category: "scroll" }], { enemy: {}, extra: book => {
      const grid = Array.from({ length: 6 }, (_, y) => Array.from({ length: 20 }, (_, x) =>
        x === 0 || y === 0 || x === 19 || y === 5 ? 2 : x === 18 && y === 3 ? 3 : 1));
      book.grids.set(1, smallGrid({ grid, placements: [
        ["item", 1, 1, 2], ["enemy", 1, 2, 2], ["enemy", 1, 5, 3], ["enemy", 1, 17, 1],
      ] }));
    } });
    const first = run.g.useItem(0);
    const foes = first.snapshot.entities.filter(e => e.kind === "enemy");
    expect(foes.map(e => e.statuses)).toEqual([{ sleep: 3 }, { sleep: 3 }, undefined]);
    expect(first.snapshot.player.statuses).toBeUndefined();
    expect(first.events.some(e => e.type === "AttackMade")).toBe(false);
    const second = run.g.wait();
    expect(second.events.filter(e => e.type === "StatusEnded")).toHaveLength(2);
    expect(second.events.some(e => e.type === "AttackMade")).toBe(false);
    expect(run.g.wait().events.some(e => e.type === "AttackMade")).toBe(true);
    roundTrip(run);
  });

  it("resumes an enemy hit out of paralysis, but never wakes one by hitting it in its sleep", () => {
    for (const status of ["sleep", "paralyze"] as const) {
      const run = room([plant(status, 4)], { enemy: { attack: 200 }, hero: { defense: 199 } });
      const first = run.g.dispatch({ type: "Throw", slot: 0 });
      first.snapshot.player.stats!.hp = 1;
      const [contact] = contacts(first.snapshot);
      expect(contact).toMatchObject({ actions: 0, danger: false, inLine: true });
      const after = run.g.attack();
      expect(after.events.filter(e => e.type === "AttackMade")).toHaveLength(status === "sleep" ? 1 : 2);
      expect(after.events.some(e => e.type === "StatusEnded" && e.reason === "damage")).toBe(status === "paralyze");
    }
    const miss = room([{ ...plant("paralyze"), category: "scroll" }], { enemy: { evasion: 99 } });
    miss.g.useItem(0);
    const swing = miss.g.attack();
    expect(swing.events).toContainEqual(expect.objectContaining({ type: "AttackMade", outcome: "evaded" }));
    expect(swing.snapshot.entities.find(e => e.kind === "enemy")?.statuses?.paralyze).toBe(4);
    const fast = room([plant("slow")], { enemy: { speed: 2 } });
    expect(fast.g.dispatch({ type: "Throw", slot: 0 }).events.filter(e => e.type === "AttackMade")).toHaveLength(1);
  });

  it("draws once per confused action, not on turning, never giving free re-rolls at a wall", () => {
    const run = room([plant("confuse", 30), plant("haste", 1)]);
    const g = run.g;
    const applied = g.useItem(0);
    expect(routeWarning(applied.snapshot)).toContain("混乱");
    expect(restRefusal(applied.snapshot)).toBeUndefined();
    expect(g.turn("north").events.some(e => e.type === "RandomDrawn")).toBe(false);
    const copy = roundTrip(run);
    let blocked = false;
    for (let i = 0; i < 15; i++) {
      const before = g.snapshot();
      const result = g.movePlayer("north");
      expect(result).toEqual(copy.movePlayer("north"));
      expect(result.events.filter(e => e.type === "RandomDrawn" && e.purpose.startsWith("confuse:"))).toHaveLength(1);
      expect(result.snapshot.turn).toBe(before.turn + 1);
      expect(dashDirection(before, result, "north", "tile-003", i)).toBeUndefined();
      blocked ||= result.events.some(e => e.type === "MovementBlocked");
    }
    expect(blocked).toBe(true);
    for (const result of [g.attack(), g.dispatch({ type: "Throw", slot: 0 })]) {
      expect(result.events.filter(e => e.type === "RandomDrawn" && e.purpose.startsWith("confuse:"))).toHaveLength(1);
    }
    roundTrip(run);
  });

  it("lets confused enemies attack each other, dropping their loot without rewarding the player", () => {
    const run = room([{ ...plant("confuse", 12), category: "scroll" }], { enemy: { attack: 8, maxHp: 1, drop: 1, dropChance: 100 },
      extra: book => book.grids.get(1)!.placements!.push(["enemy", 1, 2, 3], ["enemy", 1, 3, 2], ["enemy", 1, 1, 3]),
    });
    const { g } = run;
    const events = g.useItem(0).events;
    for (let i = 0; i < 8; i++) events.push(...g.wait().events);
    expect(events.some(e => e.type === "ActorDefeated" && e.defeatedByActorId !== g.snapshot().player.id)).toBe(true);
    expect(events.some(e => e.type === "ItemDropped")).toBe(true);
    expect(g.snapshot().progress).toMatchObject({ kills: 0, exp: 0 });
    roundTrip(run);
  });
});

function plantItem(effect: StatusType) {
  return { category: "herb" as const, effect: { type: effect, amount: 5 } };
}
