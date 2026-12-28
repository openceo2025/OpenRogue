import { describe, expect, it } from "vitest";
import { GameEngine } from "./GameEngine";
import { armor, herb, loadTestContent, player, smallGrid, weapon, withChanges } from "./fixtures/testWorkbooks";
import { bagItem, underfoot } from "./inventory";
import { decodeCommands, encodeCommands } from "./commandCode";
import { type GameCommand } from "./gameProtocol";

function room(bagSize = 6) {
  const { catalog } = loadTestContent({ defaults: withChanges((book) => {
    book.players.set(1, player({ bagSize, weapon: 2 }));
    book.items.set(1, herb({ name: "Life", category: "herb", effect: "maxHpUp", amount: 5 }));
    book.items.set(2, weapon(2));
    book.items.set(3, weapon(7, { name: "Saber" }));
    book.items.set(4, armor(4));
    book.items.set(5, herb({ category: "scroll", effect: "reveal", amount: undefined }));
    book.grids.set(1, smallGrid({ placements: [
      ["item", 1, 2, 1], ["item", 3, 3, 1], ["item", 4, 3, 2], ["item", 5, 2, 2],
    ] }));
  }) });
  const engine = new GameEngine(catalog, "scenario-001", { seed: 17 });
  const check = () => {
    const replay = GameEngine.replay(catalog, engine.serializeReplay()).engine;
    expect(replay.serializableState()).toEqual(engine.serializableState());
    expect(GameEngine.restore(catalog, engine.serialize()).snapshot()).toEqual(engine.snapshot());
    expect(decodeCommands(encodeCommands(engine.commandHistory()))).toEqual(engine.commandHistory());
    const s = engine.snapshot();
    const ids = [...s.inventory, ...Object.values(s.equipment), ...s.entities].map((i) => i.id);
    expect(new Set(ids).size).toEqual(ids.length);
    if (s.bagSlots) expect(new Set(s.bagSlots).size).toBe(s.inventory.length);
  };
  return { g: engine, check };
}

describe("bag and floor actions", () => {
  it("moves into a precise empty slot, swaps occupied slots and keeps the chosen order across uses and pickups", () => {
    const { g, check } = room();
    g.movePlayer("east");
    g.movePlayer("east");
    g.dispatch({ type: "MoveItem", from: 0, to: 5 });
    g.dispatch({ type: "MoveItem", from: 1, to: 5 });
    expect(g.snapshot().turn).toBe(3);
    expect(bagItem(g.snapshot(), 5)?.name).toBe("Saber");
    expect(bagItem(g.snapshot(), 1)?.name).toBe("Life");
    expect(g.useItem(1).snapshot.turn).toBe(4);
    g.movePlayer("south");
    expect(bagItem(g.snapshot(), 0)?.name).toBe("Shield");
    expect(bagItem(g.snapshot(), 5)?.name).toBe("Saber");
    expect(g.useItem(5).snapshot.equipment.weapon?.name).toBe("Saber");
    expect(bagItem(g.snapshot(), 5)?.name).toBe("Sword");
    check();
    g.dispatch({ type: "Unequip", slot: "weapon", to: 2 });
    expect(bagItem(g.snapshot(), 2)?.name).toBe("Saber");
    const turn = g.snapshot().turn;
    const sorted = g.dispatch({ type: "SortBag" });
    expect(sorted.snapshot.turn).toBe(turn);
    expect(sorted.snapshot.inventory.map(i => i.name)).toEqual(["Saber", "Sword", "Shield"]);
    expect(sorted.snapshot.bagSlots).toBeUndefined();
    check();
  });

  it("exchanges without a spare slot and uses an item beneath a full bag for exactly one turn each", () => {
    const { g, check } = room(1);
    g.movePlayer("east");
    g.movePlayer("east");
    const first = g.snapshot();
    expect(underfoot(first)?.name).toBe("Saber");
    const swapped = g.dispatch({ type: "ExchangeFloor", slot: 0 }).snapshot;
    expect(swapped.inventory[0].name).toBe("Saber");
    expect(underfoot(swapped)?.name).toBe("Life");
    expect(swapped.turn).toBe(first.turn + 1);
    const used = g.dispatch({ type: "UseFloor" }).snapshot;
    expect(used.player.stats?.maxHp).toBe(15);
    expect(used.turn).toBe(first.turn + 2);
    expect(underfoot(used)).toBeUndefined();
    expect(used.inventory[0].name).toBe("Saber");
    check();
  });

  it("equips from the floor even when full and leaves the old gear on the floor", () => {
    const { g, check } = room(1);
    g.movePlayer("east");
    g.movePlayer("east");
    const before = g.snapshot();
    const after = g.dispatch({ type: "UseFloor" }).snapshot;
    expect(after.equipment.weapon?.name).toBe("Saber");
    expect(underfoot(after)?.id).toBe(before.equipment.weapon?.id);
    expect(after.inventory).toEqual(before.inventory);
    expect(after.turn).toBe(before.turn + 1);
    check();
  });

  it("drops equipped gear and picks it back up into a chosen slot, spending one turn each", () => {
    const { g, check } = room();
    const oldWeapon = g.snapshot().equipment.weapon;
    const floor = g.dispatch({ type: "DropEquipment", slot: "weapon" }).snapshot;
    expect(floor.turn).toBe(2);
    expect(floor.equipment.weapon).toBeUndefined();
    expect(underfoot(floor)).toEqual(oldWeapon);
    const bag = g.dispatch({ type: "PickUp", to: 4 }).snapshot;
    expect(bag.turn).toBe(3);
    expect(bagItem(bag, 4)).toEqual(oldWeapon);
    const drop = g.dropItem(4).snapshot;
    expect(drop.turn).toBe(4);
    expect(underfoot(drop)).toEqual(oldWeapon);
    check();
  });

  it("rejects an impossible exchange, occupied drop and invalid destination without losing items or spending turns", () => {
    const { g, check } = room(1);
    g.movePlayer("east");
    const before = g.snapshot();
    const commands: GameCommand[] = [
      { type: "ExchangeFloor", slot: 0 }, { type: "MoveItem", from: 0, to: 1 }, { type: "UseFloor" },
      { type: "PickUp" }, { type: "Unequip", slot: "weapon", to: 0 }, { type: "Throw", slot: 1 },
    ];
    for (const cmd of commands) expect(g.dispatch(cmd).events[0].type).toBe("CommandIgnored");
    expect(g.snapshot().inventory).toEqual(before.inventory);
    expect(g.snapshot().turn).toBe(before.turn);
    const f = g.movePlayer("east").snapshot;
    g.dispatch({ type: "DropEquipment", slot: "weapon" });
    g.dropItem(0);
    g.dispatch({ type: "PickUp" });
    expect(g.snapshot().inventory).toEqual(f.inventory);
    expect(g.snapshot().equipment).toEqual(f.equipment);
    expect(g.snapshot().turn).toBe(f.turn);
    expect(underfoot(g.snapshot())).toEqual(underfoot(f));
    check();
  });
});
