import { describe, expect, it } from "vitest";
import { GameEngine } from "../core/GameEngine";
import { directionToward } from "../core/geometry";
import { loadTestContent, smallGrid, withChanges, type Row } from "../core/fixtures/testWorkbooks";
import { chartFrame, chartPoint } from "./chart";
import { cycle, knownRoute, landmarks, mayContinueRoute, remainingRoute, routeWarning, tapRoute } from "./route";

const STAIRS = "tile-003";
const exit = { x: 3, y: 3 };
const east = { x: 2, y: 1 };
const origin = { x: 1, y: 1 };

function game(placements: Row[] = []) {
  const defaults = withChanges((book) => book.grids.set(1, smallGrid({ placements })));
  const { catalog } = loadTestContent({ defaults });
  return new GameEngine(catalog, "scenario-001", { seed: 7 });
}

describe("known routes", () => {
  it("finds a shortest path without revealing or simulating a turn, spending one turn per actual step", () => {
    const engine = game();
    const start = engine.snapshot();
    const path = knownRoute(start, exit, STAIRS)!;
    expect(path).toEqual([{ x: 2, y: 2 }, exit]);
    expect(engine.snapshot()).toEqual(start);
    for (const next of path) {
      const before = engine.snapshot();
      const result = engine.movePlayer(directionToward(before.player.position, next)!);
      expect(result.snapshot.turn).toBe(before.turn + 1);
      expect(mayContinueRoute(before, result, next, STAIRS)).toBe(!result.snapshot.onStairs);
    }
    expect(engine.snapshot()).toMatchObject({ onStairs: true, status: "playing" });
  });

  it("excludes unknown cells even as diagonal neighbors, map edges, walls, and stairs en route", () => {
    const snapshot = game().snapshot();
    expect(knownRoute(snapshot, origin, STAIRS)).toEqual([]);
    expect(knownRoute(snapshot, { x: -1, y: 0 }, STAIRS)).toBeUndefined();
    expect(knownRoute(snapshot, { x: 0, y: 0 }, STAIRS)).toBeUndefined();
    snapshot.explored[1] = "01011";
    expect(knownRoute(snapshot, east, STAIRS)).toBeUndefined();
    expect(knownRoute(snapshot, exit, STAIRS)?.[0]).toEqual({ x: 1, y: 2 });
    snapshot.map.cells[2][1] = STAIRS;
    expect(knownRoute(snapshot, exit, STAIRS)).toBeUndefined();
    snapshot.map.cells[1][2] = "tile-002";
    expect(knownRoute(snapshot, exit, STAIRS)).toBeUndefined();
    snapshot.map.cells[1][2] = "tile-001";
    expect(knownRoute(snapshot, exit, STAIRS)).toBeUndefined();
  });

  it("does not use the position of an unseen enemy to route or expose hidden items and exits", () => {
    const snapshot = game([["enemy", 1, 2, 2], ["item", 1, 3, 2]]).snapshot();
    snapshot.visible[2] = "01000";
    snapshot.explored[2] = "01100";
    snapshot.explored[3] = "01100";
    expect(landmarks(snapshot, STAIRS)).toEqual({ stairs: [], items: [] });
    expect(routeWarning(snapshot)).toBeUndefined();
    expect(knownRoute(snapshot, { x: 2, y: 2 }, STAIRS)).toEqual([{ x: 2, y: 2 }]);
    snapshot.visible[2] = "01100";
    expect(routeWarning(snapshot)).toContain("敵");
  });

  it("interrupts travel at a pickup, new loot in sight, a blocked step, or a starving player", () => {
    const engine = game([["item", 1, 2, 1]]);
    const before = engine.snapshot();
    expect(mayContinueRoute(before, engine.movePlayer("east"), east, STAIRS)).toBe(false);
    const other = game([["item", 1, 3, 1]]);
    const fog = other.snapshot();
    fog.explored[1] = "01100";
    const result = other.movePlayer("east");
    expect(mayContinueRoute(fog, result, east, STAIRS)).toBe(false);
    expect(mayContinueRoute(fog, other.movePlayer("north"), east, STAIRS)).toBe(false);
    expect(routeWarning({ ...before, fullness: { value: 0, max: 100 } })).toContain("満腹度");
  });

  it("runs to a tapped floor past a successful pickup, but stops at a full bag or damage", () => {
    const engine = game([["item", 1, 2, 1]]);
    const before = engine.snapshot();
    const picked = engine.movePlayer("east");
    expect(mayContinueRoute(before, picked, east, STAIRS, true)).toBe(true);
    expect(mayContinueRoute(before, picked, east, STAIRS)).toBe(false);
    picked.events.push({ type: "InventoryFull", id: 100, actorId: before.player.id, itemId: "next" });
    expect(mayContinueRoute(before, picked, east, STAIRS, true)).toBe(false);
    const fight = game([["item", 1, 2, 1], ["enemy", 1, 3, 1]]);
    const hit = fight.movePlayer("east");
    expect(hit.events.some(e => e.type === "DamageDealt")).toBe(true);
    hit.snapshot.visible = hit.snapshot.visible.map(row => row.replaceAll("1", "0"));
    expect(mayContinueRoute(before, hit, east, STAIRS, true)).toBe(false);
  });

  it("stops on gaining sight of an enemy, taking damage, or leaving the planned route", () => {
    const engine = game();
    const before = engine.snapshot();
    const step = engine.movePlayer("east");
    expect(mayContinueRoute(before, step, origin, STAIRS)).toBe(false);
    expect(mayContinueRoute(before, step, east, STAIRS)).toBe(true);
    const enemy = game([["enemy", 1, 3, 1]]).snapshot().entities.find((entity) => entity.kind === "enemy")!;
    step.snapshot.entities.push(enemy);
    expect(mayContinueRoute(before, step, east, STAIRS)).toBe(false);
    const attacked = game([["enemy", 1, 3, 1]]).movePlayer("east");
    expect(attacked.events.some((event) => event.type === "DamageDealt")).toBe(true);
    attacked.snapshot.visible = attacked.snapshot.visible.map((row) => row.replaceAll("1", "0"));
    expect(mayContinueRoute(before, attacked, east, STAIRS)).toBe(false);
  });

  it("stops for newly discovered stairs or a new room, not a single newly visible cell", () => {
    const engine = game();
    const before = engine.snapshot();
    const step = engine.movePlayer("east");
    const fog = [...before.explored];
    before.explored[3] = "11101";
    expect(mayContinueRoute(before, step, east, STAIRS)).toBe(false);
    before.explored[3] = "10011";
    before.explored[2] = "10011";
    expect(mayContinueRoute(before, step, east, STAIRS)).toBe(false);
    before.explored = fog;
    before.explored[2] = "10111";
    expect(mayContinueRoute(before, step, east, STAIRS)).toBe(true);
  });

  it("maps a tap back to the same location on a zoomed chart after resizing", () => {
    const snapshot = game().snapshot();
    const canvas = {
      width: 880, height: 600,
      getBoundingClientRect: () => ({ left: 12, top: 40, width: 352, height: 240 }),
    } as HTMLCanvasElement;
    const { cell, left, top } = chartFrame(snapshot, canvas.width, canvas.height, exit);
    const x = 12 + 0.4 * (left + cell * (east.x + 0.5));
    const y = 40 + 0.4 * (top + cell * (east.y + 0.5));
    expect(chartPoint(snapshot, canvas, x, y, exit)).toEqual(east);
    expect(chartPoint(snapshot, canvas, 12, 40, exit)).toBeUndefined();
  });

  it("cycles known goals without recording an action or offering the player an item underfoot", () => {
    const { items, stairs } = landmarks(game([["item", 1, 2, 1], ["item", 1, 1, 2]]).snapshot(), STAIRS);
    expect(stairs).toEqual([exit]);
    expect(cycle(items, origin)).toEqual(items[0]);
    expect(cycle(items, items[0])).toEqual(items[1]);
    expect(cycle(items, items[1])).toEqual(items[0]);
    expect(cycle([], origin)).toBeUndefined();
    const atItem = game([["item", 1, 2, 1]]).snapshot();
    atItem.player.position = east;
    expect(landmarks(atItem, STAIRS).items).toEqual([]);
  });
});

describe("tapping toward unreachable points", () => {
  it("finishes at the nearest explored floor and never redirects to stairs", () => {
    const snapshot = game().snapshot();
    expect(tapRoute(snapshot, { x: 4, y: 1 }, STAIRS)).toEqual([east, { x: 3, y: 1 }]);
    const approach = tapRoute(snapshot, { x: 8, y: 8 }, STAIRS);
    expect(approach).toHaveLength(2);
    expect([{ x: 3, y: 2 }, { x: 2, y: 3 }]).toContainEqual(approach.at(-1));
    expect(tapRoute(snapshot, exit, STAIRS)).toEqual(knownRoute(snapshot, exit, STAIRS));
    expect(tapRoute(snapshot, { x: 0, y: 1 }, STAIRS)).toEqual([]);
    expect(tapRoute(snapshot, { x: -2, y: 2 }, STAIRS)).toEqual([{ x: 1, y: 2 }]);
  });

  it("keeps a tapped cell across a dark gap and follows a newly revealed connection", () => {
    const engine = game();
    const before = engine.snapshot();
    before.explored[1] = before.explored[2] = before.explored[3] = "01010";
    const goal = { x: 3, y: 2 };
    const path = tapRoute(before, goal, STAIRS);
    expect(path).toEqual([{ x: 1, y: 2 }]);
    const first = engine.movePlayer("south");
    expect(remainingRoute(before, first, path, STAIRS, goal)).toEqual([{ x: 2, y: 2 }, goal]);
    // A chart trip ends at its original point. A tap never extends after an interruption.
    expect(remainingRoute(before, first, path, STAIRS)).toEqual([]);
    first.events.push({ type: "InventoryFull", id: 101, actorId: before.player.id, itemId: "floor" });
    expect(remainingRoute(before, first, path, STAIRS, goal)).toEqual([]);
  });

  it("can take a newly revealed shortcut while approaching a known destination", () => {
    const engine = game();
    const before = engine.snapshot();
    before.explored[2] = "01011";
    const path = tapRoute(before, exit, STAIRS);
    expect(path).toHaveLength(4);
    const first = engine.movePlayer(directionToward(origin, path[0])!);
    const shorter = remainingRoute(before, first, path, STAIRS, exit);
    expect(shorter).toHaveLength(2);
    expect(shorter.at(-1)).toEqual(exit);
  });

  it("approaches newly revealed stairs without converting a blind tap into a descent", () => {
    const engine = game();
    const before = engine.snapshot();
    before.explored[2] = before.explored[3] = "00000";
    const path = tapRoute(before, exit, STAIRS);
    const step = engine.movePlayer("east");
    const next = remainingRoute(before, step, path, STAIRS, exit);
    expect(next).not.toContainEqual(exit);
    expect(next).not.toHaveLength(0);
    expect(tapRoute(step.snapshot, exit, STAIRS).at(-1)).toEqual(exit);
  });

  it("does not inspect what is behind a dark strip, including isolated explored islands", () => {
    const snapshot = game().snapshot();
    snapshot.explored[1] = snapshot.explored[2] = snapshot.explored[3] = "01010";
    const goal = { x: 3, y: 2 };
    expect(knownRoute(snapshot, goal, STAIRS)).toBeUndefined();
    expect(tapRoute(snapshot, goal, STAIRS)).toEqual([{ x: 1, y: 2 }]);
    snapshot.map.cells[2][2] = "tile-002";
    expect(tapRoute(snapshot, goal, STAIRS)).toEqual([{ x: 1, y: 2 }]);
  });
});
