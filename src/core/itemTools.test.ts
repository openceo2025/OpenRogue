import { describe, expect, it } from "vitest";
import { decodeTokens, encodeTokens } from "./commandCode";
import { armor, enemy, herb, loadTestContent, player, smallGrid, weapon, withChanges } from "./fixtures/testWorkbooks";
import { GameEngine } from "./GameEngine";
import { contentHash } from "./gameSerialization";
import { bagItem, quickShot, underfoot } from "./inventory";

function collect(ids: number[], bagSize = 20) {
  const { catalog } = loadTestContent({ defaults: withChanges(book => {
    book.players.set(1, player({ bagSize, weapon: 1, armor: 2 }));
    book.items.set(1, weapon(2, { critical: 7 }));
    book.items.set(2, armor(2));
    book.items.set(3, weapon(5, { name: "Axe" }));
    book.items.set(4, armor(6, { name: "Iron" }));
    book.items.set(5, herb({ name: "Whetstone", effect: "weaponUp", amount: 2 }));
    book.items.set(6, herb({ name: "Iron chip", effect: "armorUp", amount: 1 }));
    book.items.set(7, herb({ name: "Seal", effect: "fuse", amount: 1 }));
    book.items.set(8, herb({ name: "Pouch", effect: "store", amount: 2 }));
    book.items.set(9, { name: "Arrow", category: "ammo", count: 7, attack: 3 });
    book.items.set(10, { name: "Bolt", category: "ammo", count: 4, attack: 8 });
    const cells = [[2, 1], [3, 1], [3, 2], [2, 2], [1, 2], [1, 3], [2, 3]];
    book.grids.set(1, smallGrid({ placements: ids.map((id, i) => ["item", id, cells[i][0], cells[i][1]]) }));
    book.floors.push({ scenario: 1, floor: 2, map: 1 });
  }) });
  const g = new GameEngine(catalog, "scenario-001", { seed: 71 });
  for (const command of decodeTokens("6624426".slice(0, ids.length))) g.dispatch(command);
  const verify = () => {
    const state = g.serializableState();
    expect(GameEngine.restore(catalog, g.serialize()).serializableState()).toEqual(state);
    expect(GameEngine.replay(catalog, g.serializeReplay()).engine.serializableState()).toEqual(state);
    expect(decodeTokens(encodeTokens(g.commandHistory()))).toEqual(g.commandHistory());
    const items = [...state.inventory, ...state.entities, ...[state.equipment.weapon, state.equipment.armor].filter(i => i !== undefined)];
    const ids = items.flatMap(item => [item.id, ...(("kind" in item ? item.item : item)?.contents ?? []).map(child => child.id)]);
    expect(new Set(ids).size).toBe(ids.length);
  };
  return { g, verify, catalog };
}

describe("targeted tools", () => {
  it("upgrades stowed and worn gear, consuming one action only on success", () => {
    const { g, verify } = collect([5, 3, 6]);
    const start = g.snapshot();
    expect(g.dispatch({ type: "ImproveItem", tool: 0, target: "armor" }).spentAction).toBe(false);
    expect(g.snapshot().inventory).toEqual(start.inventory);
    g.dispatch({ type: "MoveItem", from: 1, to: 19 });
    const upgraded = g.dispatch({ type: "ImproveItem", tool: 0, target: 19 });
    expect(upgraded.spentAction).toBe(true);
    expect(bagItem(upgraded.snapshot, 19)).toMatchObject({ plus: 2, name: "Axe" });
    expect(upgraded.snapshot.combat).toEqual(start.combat);
    g.dispatch({ type: "ImproveItem", tool: 2, target: "armor" });
    expect(g.snapshot().combat.defense).toBe(start.combat.defense + 1);
    expect(g.snapshot().turn).toBe(start.turn + 2);
    verify();
  });

  it("upgrades a weapon on the ground and uses a tool on the ground without a spare slot", () => {
    const { g, verify } = collect([5, 3], 1);
    g.dispatch({ type: "ImproveItem", tool: 0, target: "floor" });
    expect(underfoot(g.snapshot())).toMatchObject({ name: "Axe", plus: 2 });
    verify();
    const other = collect([4, 6], 1);
    other.g.dispatch({ type: "ImproveItem", tool: "floor", target: 0 });
    expect(other.g.snapshot().inventory[0].plus).toBe(1);
    expect(underfoot(other.g.snapshot())).toBeUndefined();
    other.verify();
  });

  it("keeps the base identity, better stat and both upgrades even when consuming shifts the bag", () => {
    const { g, verify } = collect([7, 5, 3, 5, 4]);
    g.dispatch({ type: "ImproveItem", tool: 1, target: "weapon" });
    g.dispatch({ type: "ImproveItem", tool: 2, target: 1 });
    const before = g.snapshot();
    for (const material of [1, 2, 9, "armor"] as const) {
      const bad = g.dispatch({ type: "FuseItems", tool: 0, target: 1, material });
      expect(bad.spentAction).toBe(false);
      expect(bad.snapshot.inventory).toEqual(before.inventory);
    }
    const result = g.dispatch({ type: "FuseItems", tool: 0, target: "weapon", material: 1 });
    expect(result.snapshot.equipment.weapon).toMatchObject({ name: "Sword", plus: 8, critical: 7 });
    expect(result.snapshot.combat.attack).toBe(14);
    expect(result.snapshot.inventory.map(item => item.name)).toEqual(["Iron"]);
    expect(result.snapshot.turn).toBe(before.turn + 1);
    verify();
  });

  it("combines shields, including a material beneath a full bag", () => {
    const { g, verify } = collect([7, 4], 1);
    g.dispatch({ type: "FuseItems", tool: 0, target: "armor", material: "floor" });
    expect(g.snapshot().equipment.armor).toMatchObject({ name: "Shield", plus: 5 });
    expect(underfoot(g.snapshot())).toBeUndefined();
    expect(g.snapshot().inventory).toEqual([]);
    verify();
  });
});

describe("pouches and ammunition", () => {
  it("retains contents through a drop, swap, floor change and replay, with independent snapshots", () => {
    const { g, verify } = collect([3, 8, 9, 4]);
    const before = g.snapshot();
    g.dispatch({ type: "StoreItem", container: 1, source: 0 });
    const stored = g.dispatch({ type: "StoreItem", container: 0, source: 1 });
    expect(stored.snapshot.turn).toBe(before.turn);
    stored.snapshot.inventory[0].contents![1].count = 88;
    expect(g.snapshot().inventory[0].contents![1].count).toBe(7);
    expect(g.dispatch({ type: "Throw", slot: 0 }).spentAction).toBe(false);
    expect(g.dispatch({ type: "StoreItem", container: 0, source: "weapon" }).spentAction).toBe(false);
    expect(g.snapshot().equipment.weapon).toEqual(before.equipment.weapon);
    g.dropItem(0);
    expect(underfoot(g.snapshot())?.contents).toEqual([before.inventory[0], before.inventory[2]]);
    expect(g.dispatch({ type: "ThrowFloor" }).spentAction).toBe(false);
    verify();
    g.dispatch({ type: "ExchangeFloor", slot: 0 });
    g.movePlayer("southeast");
    g.descend();
    expect(g.snapshot().floor).toBe(2);
    const result = g.dispatch({ type: "TakeItem", container: 0, index: 1 });
    expect(result.snapshot.inventory[1]).toEqual(before.inventory[2]);
    expect(result.spentAction).toBe(false);
    verify();
  });

  it("does not nest, overwrite a full bag, duplicate a vanished item, or throw a loaded pouch", () => {
    const { g, verify } = collect([8, 8], 2);
    expect(g.dispatch({ type: "StoreItem", container: 0, source: 1 }).events[0].type).toBe("CommandIgnored");
    g.dispatch({ type: "StoreItem", container: 1, source: "weapon" });
    expect(g.dispatch({ type: "TakeItem", container: 1, index: 0 }).events[0]).toMatchObject({ reason: "bag-full" });
    expect(g.snapshot().inventory[1].contents?.[0].name).toBe("Sword");
    g.dropItem(1);
    g.dispatch({ type: "TakeItem", container: "floor", index: 0 });
    expect(g.snapshot().inventory[1].name).toBe("Sword");
    expect(underfoot(g.snapshot())?.contents).toBeUndefined();
    expect(g.dispatch({ type: "TakeItem", container: "floor", index: 0 }).events[0].type).toBe("CommandIgnored");
    expect(() => g.dispatch({ type: "TakeItem", container: 0, index: 8 })).toThrow();
    verify();
  });

  it("keeps the first bundle equipped when sorting, then switches to the remaining type", () => {
    const { g, verify } = collect([9, 10, 8]);
    const [first, second] = g.snapshot().inventory;
    expect(g.snapshot().ammoId).toBe(first.id);
    g.dispatch({ type: "SortBag" });
    expect(g.snapshot().ammoId).toBe(first.id);
    expect(g.snapshot().inventory[1].id).toBe(first.id);
    g.dispatch({ type: "SelectAmmo", slot: 0 });
    expect(g.snapshot().ammoId).toBe(second.id);
    g.dropItem(0);
    expect(g.snapshot().ammoId).toBe(first.id);
    g.dispatch({ type: "StoreItem", container: 1, source: 0 });
    expect(g.snapshot().ammoId).toBeUndefined();
    g.dispatch({ type: "TakeItem", container: 0, index: 0 });
    expect(g.snapshot().ammoId).toBe(first.id);
    verify();
  });

  it("preserves the E marker if the first command after an older save is a sort", () => {
    const { g, catalog } = collect([9, 10]);
    const resumed = GameEngine.resume(catalog, {
      scenarioId: "scenario-001", seed: 71, commands: g.commandHistory(),
      prior: { hash: contentHash(catalog.pack), count: 2 },
    });
    expect(resumed.snapshot().ammoId).toBeUndefined();
    const marked = quickShot(resumed.snapshot())!;
    expect(marked.item.name).toBe("Arrow");
    const sorted = resumed.dispatch({ type: "SortBag" }).snapshot;
    expect(sorted.inventory[0].name).toBe("Bolt");
    expect(sorted.ammoId).toBe(marked.item.id);
    expect(GameEngine.restore(catalog, resumed.serialize()).snapshot().ammoId).toBe(marked.item.id);
  });

  it("tracks the selected bundle by identity until it leaves the bag", () => {
    const { g, verify } = collect([9, 10, 8]);
    const id = g.snapshot().inventory[0].id;
    expect(g.dispatch({ type: "SelectAmmo", slot: 0 }).spentAction).toBe(false);
    g.dispatch({ type: "MoveItem", from: 0, to: 13 });
    expect(g.snapshot().ammoId).toBe(id);
    g.dispatch({ type: "SortBag" });
    expect(g.snapshot().ammoId).toBe(id);
    expect(g.snapshot().inventory[1].id).toBe(id);
    verify();
    g.dispatch({ type: "StoreItem", container: 2, source: 1 });
    expect(g.snapshot().ammoId).toBe(g.snapshot().inventory[0].id);
    expect(g.snapshot().inventory[0].name).toBe("Bolt");
    verify();
  });
});

describe("optional dropRate on a floor", () => {
  it.each([0, 100])("honors %i percent even when the enemy dies over an item", dropRate => {
    const { catalog } = loadTestContent({ defaults: withChanges(book => {
      book.enemies.set(1, enemy({ maxHp: 1, drop: 1, dropChance: 50 }));
      book.floors[0].dropRate = dropRate;
      book.grids.set(1, smallGrid({ placements: [["enemy", 1, 3, 1], ["item", 1, 2, 1]] }));
    }) });
    const game = new GameEngine(catalog, "scenario-001", { seed: 4 });
    game.wait(); // The chaser walks onto the existing item.
    game.turn("east");
    const result = game.attack();
    expect(result.snapshot.progress.kills).toBe(1);
    expect(result.events.filter(event => event.type === "ItemDropped")).toHaveLength(dropRate ? 1 : 0);
  });
});
