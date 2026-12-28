import { describe, expect, it } from "vitest";
import { GameEngine } from "../core/GameEngine";
import { loadTestContent, smallGrid, withChanges, type Row } from "../core/fixtures/testWorkbooks";
import { slideDirection, stickDirection } from "./mapControl";

function game(placements: Row[] = []) {
  const defaults = withChanges(book => book.grids.set(1, smallGrid({ placements })));
  const { catalog } = loadTestContent({ defaults });
  return new GameEngine(catalog, "scenario-001", { seed: 7 });
}

describe("floating movement pad", () => {
  it("has a dead zone and eight equal sectors even when a finger travels far off the pad", () => {
    expect(stickDirection(5, -6)).toBeUndefined();
    expect(stickDirection(0, 0)).toBeUndefined();
    expect(stickDirection(15, -4)).toBe("east");
    expect(stickDirection(-70, -200)).toBe("north");
    expect(stickDirection(-54, 71)).toBe("southwest");
    expect(stickDirection(26, 20, 35)).toBeUndefined();
    expect(stickDirection(25, -33, 35)).toBe("northeast");
  });

  it("slides along either wall, leaves clear diagonals alone and does not change the underlying engine collision rule", () => {
    const engine = game();
    const snapshot = engine.snapshot();
    expect(slideDirection(snapshot, "northwest", true)).toBe("northwest");
    expect(slideDirection(snapshot, "northeast", false)).toBe("east");
    expect(slideDirection(snapshot, "southwest", true)).toBe("south");
    expect(slideDirection(snapshot, "southeast", false)).toBe("southeast");
    expect(engine.movePlayer("northeast").snapshot).toMatchObject({ player: { position: { x: 1, y: 1 }, facing: "northeast" }, turn: 1 });
    expect(engine.movePlayer(slideDirection(snapshot, "northeast", false)).snapshot).toMatchObject({ player: { position: { x: 2, y: 1 } }, turn: 2 });
  });

  it("chooses the stronger axis around a corner and never slides past a visible target", () => {
    const snapshot = game().snapshot();
    snapshot.map.cells[2][2] = "tile-002";
    expect(slideDirection(snapshot, "southeast", false)).toBe("south");
    expect(slideDirection(snapshot, "southeast", true)).toBe("east");
    const enemy = game([["enemy", 1, 2, 2]]).snapshot();
    expect(slideDirection(enemy, "southeast", true)).toBe("southeast");
    const occupied = game([["enemy", 1, 2, 1]]).snapshot();
    expect(slideDirection(occupied, "northeast", false)).toBe("northeast");
  });
});
