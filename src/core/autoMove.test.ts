import { describe, expect, it } from "vitest";
import { dashDirection, keepResting, MAX_REST_TURNS, restRefusal } from "./autoMove";
import type { ContentCatalog } from "./content";
import { player, enemy, herb, loadTestContent, smallGrid, withChanges, type Row, type TestBook } from "./fixtures/testWorkbooks";
import { GameEngine } from "./GameEngine";
import type { GameCommandResult } from "./gameProtocol";
import type { Direction, Position } from "./types";

/**
 * Room A (x 1–4, y 1–3) has an exit east on row 2. The corridor turns south at x 7 to a fork at (7, 4): east to a
 * dead end at (9, 4), south into room B (x 6–8, y 6–8), whose corner (8, 8) holds the stairs.
 */
const DUNGEON = [
  [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
  [2, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2],
  [2, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2],
  [2, 1, 1, 1, 1, 2, 2, 1, 2, 2, 2, 2],
  [2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2],
  [2, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2],
  [2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2],
  [2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2],
  [2, 2, 2, 2, 2, 2, 1, 1, 3, 2, 2, 2],
  [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
];
const GOAL = "tile-003";

interface Setup {
  start?: Position;
  placements?: Row[];
  changes?: (book: TestBook) => void;
}

function catalogOn(options: Setup = {}): ContentCatalog {
  const defaults = withChanges((book) => {
    book.grids.set(1, smallGrid({ grid: DUNGEON, startX: options.start?.x ?? 1, startY: options.start?.y ?? 1, placements: options.placements ?? [] }));
    options.changes?.(book);
  });
  return loadTestContent({ defaults }).catalog;
}

function engineOn(options: Setup = {}): GameEngine {
  return new GameEngine(catalogOn(options), "scenario-001", { seed: 7 });
}

/** Dashes the way the game does: a step, then the next direction until the dash stops. */
function dash(engine: GameEngine, direction: Direction): { at: Position; steps: number; last: GameCommandResult } {
  let before = engine.snapshot();
  let heading: Direction | undefined = direction;
  let steps = 0;
  for (;;) {
    const result = engine.dispatch({ type: "MovePlayer", direction: heading });
    steps += 1;
    heading = dashDirection(before, result, heading, GOAL, steps);
    if (!heading) return { at: result.snapshot.player.position, steps, last: result };
    before = result.snapshot;
  }
}

describe("dashing", () => {
  it("runs straight across a room to the wall, and stops beside a room exit", () => {
    const engine = engineOn();

    expect(dash(engine, "east")).toMatchObject({ at: { x: 4, y: 1 }, steps: 3 });
    expect(dash(engine, "south")).toMatchObject({ at: { x: 4, y: 2 }, steps: 1 });
  });

  it("follows a corridor's bends, stops at a fork, and enters a room by one tile", () => {
    const engine = engineOn({ start: { x: 4, y: 2 } });

    expect(dash(engine, "east")).toMatchObject({ at: { x: 7, y: 4 }, steps: 5 });
    expect(dash(engine, "south")).toMatchObject({ at: { x: 7, y: 6 }, steps: 2 });

    const deadEnd = engineOn({ start: { x: 7, y: 4 } });
    expect(dash(deadEnd, "east")).toMatchObject({ at: { x: 9, y: 4 }, steps: 2 });
  });

  it("stops when an item or the stairs come alongside, but not for ones beside the start", () => {
    const item = engineOn({ placements: [["item", 1, 3, 2]] });
    expect(dash(item, "east")).toMatchObject({ at: { x: 2, y: 1 }, steps: 1 });
    expect(dash(item, "east")).toMatchObject({ at: { x: 4, y: 1 }, steps: 2 });

    const stairs = engineOn({ start: { x: 6, y: 7 } });
    expect(dash(stairs, "east")).toMatchObject({ at: { x: 7, y: 7 }, steps: 1 });
  });

  it("takes one step only while an enemy is in sight, and stops at a wall without a turn", () => {
    const watched = engineOn({ placements: [["enemy", 1, 1, 3]], changes: (book) => book.enemies.set(1, enemy({ ai: "guard" })) });
    const step = dash(watched, "east");
    expect(step).toMatchObject({ at: { x: 2, y: 1 }, steps: 1 });

    const walled = engineOn();
    const blocked = dash(walled, "north");
    expect(blocked).toMatchObject({ at: { x: 1, y: 1 }, steps: 1 });
    expect(blocked.last.snapshot.turn).toBe(1);
  });

  it("stops when it picks something up", () => {
    const engine = engineOn({ placements: [["item", 1, 2, 1]], changes: (book) => book.items.set(1, herb()) });

    const result = dash(engine, "east");

    expect(result).toMatchObject({ at: { x: 2, y: 1 }, steps: 1 });
    expect(result.last.events.some((event) => event.type === "ItemPickedUp")).toBe(true);
  });
});

describe("resting", () => {
  /** A player at 3 of 10 HP who regains 1 HP every 2 turns. */
  function hurt(changes?: (book: TestBook) => void): GameEngine {
    const catalog = catalogOn({
      changes: (book) => {
        book.players.set(1, player({ regen: 2 }));
        changes?.(book);
      },
    });
    const state = new GameEngine(catalog, "scenario-001", { seed: 7 }).serializableState();
    const hero = state.entities.find((entity) => entity.kind === "player");
    if (hero?.stats) hero.stats.hp = 3;
    return GameEngine.resume(catalog, { scenarioId: "scenario-001", seed: 7, commands: [], checkpoint: { commandCount: 0, state } });
  }

  function rest(engine: GameEngine): number {
    let turns = 0;
    for (;;) {
      const result = engine.dispatch({ type: "Wait" });
      turns += 1;
      if (!keepResting(result, turns)) return turns;
    }
  }

  it("waits until HP is full", () => {
    const engine = hurt();
    expect(restRefusal(engine.snapshot())).toBeUndefined();

    const turns = rest(engine);

    expect(engine.snapshot().player.stats?.hp).toBe(10);
    expect(turns).toBeGreaterThanOrEqual(13);
    expect(turns).toBeLessThan(MAX_REST_TURNS);
    expect(restRefusal(engine.snapshot())).toBe("HPは満タンだ。");
  });

  it("permits an explicit held wait from full health and retains the safety limit", () => {
    const engine = engineOn();
    const result = engine.dispatch({ type: "Wait" });
    expect(restRefusal(engine.snapshot())).toBe("HPは満タンだ。");
    expect(restRefusal(engine.snapshot(), true)).toBeUndefined();
    expect(keepResting(result, 1)).toBe(false);
    expect(keepResting(result, 1, true)).toBe(true);
    expect(keepResting(result, MAX_REST_TURNS, true)).toBe(false);
  });

  it("does not start or keep going with an enemy in sight", () => {
    const engine = hurt((book) => {
      book.grids.set(1, smallGrid({ grid: DUNGEON, placements: [["enemy", 1, 4, 3]] }));
      book.enemies.set(1, enemy({ ai: "guard" }));
    });

    expect(restRefusal(engine.snapshot())).toBe("敵が見えているので、足踏みできない。");
    expect(restRefusal(engine.snapshot(), true)).toBeDefined();
  });

  it("stops at a hunger warning and does not start while starving", () => {
    const engine = hurt((book) => book.players.set(1, player({ regen: 50, fullness: 10, hungerTurns: 1 })));

    const turns = rest(engine);

    expect(turns).toBe(8);
    expect(engine.snapshot().fullness?.value).toBe(2);
    expect(engine.snapshot().latestMessage.text).toContain("おなかが減ってきた");
    rest(engine);
    rest(engine);
    expect(engine.snapshot().fullness?.value).toBe(0);
    expect(restRefusal(engine.snapshot())).toBe("おなかがぺこぺこで、休んでも回復しない。");
  });
});
