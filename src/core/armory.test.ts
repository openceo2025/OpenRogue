import { describe, expect, it } from "vitest";
import { attackCells, CLOCKWISE, covers, PATTERNS } from "./armory";
import { EDGES, ELEMENT_KEYS, matchup } from "./elements";
import { keysOf } from "./adventure";
import { clearStep, DIRECTION_DELTAS } from "./geometry";
import type { Position } from "./types";

describe("the five affinities", () => {
  it("assigns every element a distinct 2x and 1.5x target and an exact inverse in the opposite direction", () => {
    expect(ELEMENT_KEYS).toHaveLength(5);
    for (const a of ELEMENT_KEYS) {
      const multipliers = ELEMENT_KEYS.filter((b) => b !== a).map((b) => matchup(a, b));
      expect(multipliers.sort((a, b) => a - b)).toEqual([1 / 2, 2 / 3, 1.5, 2]);
      expect(matchup(a, a)).toBe(1);
      expect(matchup(a, EDGES[a].double)).toBe(2);
      expect(matchup(a, EDGES[a].boost)).toBe(1.5);
      for (const b of ELEMENT_KEYS) if (b !== a) expect(matchup(a, b) * matchup(b, a)).toBe(1);
    }
    const cycle = (keys: typeof ELEMENT_KEYS) => keys.map((k,i) => matchup(k,keys[(i+1)%keys.length]));
    expect(cycle(["fire","metal","wood","earth","water"])).toEqual([2,2,2,2,2]);
    expect(cycle(["fire","wood","water","metal","earth"])).toEqual([1.5,1.5,1.5,1.5,1.5]);
    expect(matchup("earth", undefined)).toBe(1);
  });
});

describe("melee reach", () => {
  const start = { x: 2, y: 2 };
  const open = () => true;
  for (const facing of CLOCKWISE)
    it("rotates without duplicate strikes " + facing, () => {
      for (const shape of keysOf(PATTERNS)) {
        const rays = attackCells(start, facing, shape, open);
        expect(new Set(rays.map((v) => v.at.x + "," + v.at.y)).size).toBe(
          { point: 1, fan: 3, twin: 2, spear: 2, circle: 8 }[shape],
        );
        expect(rays[0].direction).toBe(facing);
      }
      const center = CLOCKWISE.indexOf(facing);
      expect(attackCells(start, facing, "fan", open).map((c) => c.direction)).toEqual([
        facing,
        CLOCKWISE[(center + 7) % 8],
        CLOCKWISE[(center + 1) % 8],
      ]);
      const d = DIRECTION_DELTAS[facing];
      expect(covers("twin", start, facing, { x: start.x - d.x, y: start.y - d.y }, open)).toBe(true);
      expect(covers("spear", start, facing, { x: start.x + 2 * d.x, y: start.y + 2 * d.y }, open)).toBe(true);
    });
  it("traces each ray through open corners and stops before a wall", () => {
    const blocked = (a: Position, b: Position) => clearStep(a, b, (p) => p.x !== 2 || p.y !== 1);
    expect(attackCells(start, "north", "spear", blocked)).toEqual([]);
    expect(attackCells(start, "north", "fan", blocked)).toEqual([]);
    expect(attackCells(start, "northeast", "fan", blocked).map((p) => p.direction)).toEqual(["east"]);
    expect(attackCells(start, "north", "circle", blocked)).toHaveLength(5);
  });
});
