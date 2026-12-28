import { describe, expect, it } from "vitest";
import { GameEngine } from "../core/GameEngine";
import { armor, herb, loadTestContent, player, smallGrid, weapon, withChanges } from "../core/fixtures/testWorkbooks";
import { bagItem, underfoot } from "../core/inventory";
import { canTarget, dragOperation, quickShot, readSource, sourceItem, transfer, useCommand, type ItemSource } from "./bagActions";

const floor: ItemSource = { kind: "floor" };
const sword: ItemSource = { kind: "equipment", slot: "weapon" };
const shield: ItemSource = { kind: "equipment", slot: "armor" };
const slot = (slot: number): ItemSource => ({ kind: "bag", slot });

function game(size = 40) {
  const { catalog } = loadTestContent({ defaults: withChanges(book => {
    book.players.set(1, player({ bagSize: size, weapon: 2 }));
    book.items.set(1, herb());
    book.items.set(2, weapon(1, { name: "Blade" }));
    book.items.set(3, weapon(6, { name: "Saber" }));
    book.items.set(4, armor(3));
    book.items.set(5, { name: "Arrows", category: "ammo", attack: 7, count: 3 });
    book.grids.set(1, smallGrid({ placements: [
      ["item", 3, 2, 1], ["item", 4, 3, 1], ["item", 1, 3, 2], ["item", 5, 2, 2],
    ] }));
  }) });
  const g = new GameEngine(catalog, "scenario-001");
  g.movePlayer("east");
  g.movePlayer("east");
  const drag = (from: ItemSource, to: ItemSource) => {
    const command = transfer(g.snapshot(), from, to);
    if (!command) throw Error("No compatible transfer");
    return g.dispatch(command).snapshot;
  };
  return { g, drag, catalog };
}

describe("dragging a bag, gear or underfoot slot", () => {
  it("uses physical slot numbers across pages and equips without spending turns", () => {
    const { g, drag, catalog } = game();
    const before = g.snapshot();
    const moved = drag(slot(0), slot(39));
    expect(bagItem(moved, 39)?.name).toBe("Saber");
    expect(moved.turn).toBe(before.turn);
    expect(transfer(moved, slot(39), shield)).toBeUndefined();
    expect(transfer(moved, slot(39), slot(39))).toBeUndefined();
    expect(transfer(moved, slot(0), slot(39))).toBeUndefined();
    expect(transfer(moved, sword, shield)).toBeUndefined();
    const worn = drag(slot(39), sword);
    expect(worn.turn).toBe(before.turn);
    expect(worn.equipment.weapon?.name).toBe("Saber");
    expect(bagItem(worn, 39)?.name).toBe("Blade");
    expect(drag(sword, slot(39)).equipment.weapon?.name).toBe("Blade");
    expect(drag(sword, slot(10)).equipment.weapon).toBeUndefined();
    expect(drag(slot(1), shield).equipment.armor?.name).toBe("Shield");
    expect(drag(shield, floor).equipment.armor).toBeUndefined();
    expect(drag(floor, shield).equipment.armor?.name).toBe("Shield");
    expect(GameEngine.restore(catalog, g.serialize()).snapshot()).toEqual(g.snapshot());
  });

  it("exchanges in either direction even at capacity and equips directly from the ground", () => {
    const { g, drag } = game(1);
    const start = g.snapshot();
    expect(underfoot(start)?.category).toBe("armor");
    expect(drag(floor, slot(0)).inventory[0].category).toBe("armor");
    expect(drag(slot(0), floor).inventory[0].name).toBe("Saber");
    expect(drag(floor, shield).equipment.armor).toBeDefined();
    expect(underfoot(g.snapshot())).toBeUndefined();
    const dropped = drag(slot(0), floor);
    expect(underfoot(dropped)?.name).toBe("Saber");
    expect(drag(sword, floor).equipment.weapon?.name).toBe("Saber");
    expect(underfoot(g.snapshot())?.name).toBe("Blade");
    expect(drag(floor, slot(0)).inventory[0].name).toBe("Blade");
    expect(g.snapshot().turn).toBe(start.turn + 2); // One drop and one pickup into an empty slot.
  });

  it("distinguishes using a tool from moving it, and never consumes a failed drag", () => {
    const { g } = game();
    g.movePlayer("south");
    g.movePlayer("west");
    const state = g.snapshot();
    const tool = state.inventory[2];
    const here = { kind: "bag", slot: 2 } as const;
    const pouch = state.inventory[3];
    tool.effect = { type: "weaponUp", amount: 2 };
    const upgrade = { type: "ImproveItem", tool: 2, target: "weapon" };
    expect(dragOperation(state, here, sword)).toMatchObject({ kind: "apply", command: upgrade, spends: true });
    expect(dragOperation(state, here, slot(0))?.label).toContain("+2");
    expect(dragOperation(state, here, slot(1))?.kind).toBe("blocked");
    expect(transfer(state, slot(0), here)).toEqual({ type: "MoveItem", from: 0, to: 2 });
    expect(dragOperation(state, here, here)).toBeUndefined();
    expect(dragOperation(state, here, floor)).toMatchObject({ spends: true });
    tool.effect = { type: "fuse", amount: 1 };
    expect(dragOperation(state, here, sword)).toMatchObject({ kind: "fusion", tool: here });
    expect(dragOperation(state, here, slot(1))?.kind).toBe("blocked");
    expect(canTarget(state, { tool: here, base: sword }, slot(0))).toBe(true);
    expect(canTarget(state, { tool: here, base: sword }, sword)).toBe(false);
    expect(canTarget(state, { tool: here, base: sword }, slot(1))).toBe(false);
    pouch.category = "consumable";
    pouch.effect = { type: "store", amount: 1 };
    expect(transfer(state, sword, slot(3))).toEqual({ type: "StoreItem", container: 3, source: "weapon" });
    expect(transfer(state, here, slot(3))).toEqual({ type: "StoreItem", container: 3, source: 2 });
    pouch.contents = [{ ...tool, id: "extra" }];
    expect(transfer(state, sword, slot(3))).toBeUndefined();
    expect(dragOperation(state, sword, slot(3))?.kind).toBe("blocked");
    expect(g.snapshot().inventory[3].contents).toBeUndefined();
  });

  it("finds the right ammunition after dragging and sorting without losing the weapon", () => {
    const { g, drag } = game();
    g.movePlayer("south");
    g.movePlayer("west");
    const next = drag(slot(3), slot(28));
    expect(quickShot(next)?.slot).toBe(28);
    expect(quickShot(g.dispatch({ type: "SortBag" }).snapshot)?.slot).toBe(2);
    expect(readSource("28")).toEqual(slot(28));
    expect(readSource("-1")).toBeUndefined();
    expect(readSource("floor")).toEqual(floor);
    expect(useCommand(floor)).toEqual({ type: "UseFloor" });
    expect(sourceItem(next, sword)?.name).toBe("Blade");
  });
});
