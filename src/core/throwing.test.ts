import { describe, expect, it } from "vitest";
import { GameEngine } from "./GameEngine";
import { enemy, herb, loadTestContent, player, smallGrid, withChanges, type Fields } from "./fixtures/testWorkbooks";
import { clearStep, DIRECTIONS } from "./geometry";
import { landingCell, traceFlight, visibleFlight } from "./throwing";
import { GAME_SAVE_VERSION, THROW_RANGE } from "./gameProtocol";
import { underfoot } from "./inventory";
import { PlaytestBot } from "./playtestBot";
import { ITEM_CATEGORIES, ITEM_EFFECTS } from "./workbook/records";
import schema from "../../schemas/game-save-v3.schema.json";

const ammo = (count = 6): Fields => ({ category: "ammo", attack: 6, count, name: "Arrows" });
function range(item: Fields = ammo(), monster: Fields = {}) {
  const { catalog } = loadTestContent({ defaults: withChanges((book) => {
    book.items.set(1, item);
    book.enemies.set(1, enemy({ maxHp: 7, defense: 99, ai: "guard", ...monster }));
    book.players.set(1, player({ maxHp: 100, defense: 80 }));
    book.grids.set(1, smallGrid({
      grid: Array.from({length: 5}, (_, y) => Array.from({length: 17}, (_, x) =>
        y === 0 || y === 4 || x === 0 || x === 16 ? 2 : x === 15 && y === 3 ? 3 : 1)),
      placements: [["item", 1, 1, 2], ["enemy", 1, 6, 2], ["enemy", 1, 14, 2]],
    }));
  }) });
  const g = new GameEngine(catalog, "scenario-001", { seed: 9 });
  g.movePlayer("south");
  g.turn("east");
  return { g, catalog };
}

describe("thrown items and projectiles", () => {
  it("checks every cell, stops at a wall or corner and allows hits on step 10", () => {
    for (const dir of DIRECTIONS) {
      const flight = traceFlight({ x: 0, y: 0 }, dir, () => true, () => undefined);
      expect(flight.path).toHaveLength(THROW_RANGE);
      expect(flight.end).toEqual(flight.path[9]);
      expect(flight.outcome).toBe("range");
    }
    const monster = range().g.snapshot().entities.find(e => e.kind === "enemy");
    expect(traceFlight({x:0,y:0}, "east", () => true, p => p.x === 10 ? monster : undefined).outcome).toBe("target");
    const blocked = traceFlight({ x: 1, y: 1 }, "southeast", (a,b) => clearStep(a,b,c => c.x !== 2), () => undefined);
    expect(blocked).toEqual({ path: [], outcome: "wall", end: { x: 1, y: 1 } });
    expect(landingCell({ x: 1, y: 2 }, () => false, () => false)).toBeUndefined();
    expect(landingCell({ x: 1, y: 2 }, () => true, at => at.y !== 2)).toEqual({ x: 1, y: 1 });
  });

  it("hits only the nearest target with flat damage, one arrow and one turn, and grants experience and drops", () => {
    const { g, catalog } = range(ammo(2), { drop: 1, dropChance: 100 });
    const original = g.snapshot().inventory[0];
    const bot = new PlaytestBot(catalog, "tile-003");
    expect(bot.choose(g.snapshot())).toEqual({ type: "Throw", slot: 0 });
    expect(g.useItem(0).events[0]).toMatchObject({ type: "CommandIgnored", reason: "cannot-use" });
    const first = g.dispatch({ type: "Throw", slot: 0 });
    expect(first.snapshot.turn).toBe(3);
    expect(first.events[0]).toMatchObject({ type: "ItemThrown", outcome: "hit" });
    expect(first.events[0]).not.toMatchObject({ itemId: original.id });
    expect(first.events).toContainEqual(expect.objectContaining({type: "DamageDealt", amount: 6, source: "throw", remainingHp: 1}));
    expect(first.snapshot.inventory[0]).toMatchObject({ count: 1, id: original.id });
    expect(first.snapshot.entities.filter(e => e.kind === "enemy").map(e => e.stats?.hp)).toEqual([1, 7]);
    const last = g.dispatch({ type: "Throw", slot: 0 });
    expect(last.events[0]).toMatchObject({ itemId: original.id });
    expect(last.snapshot.inventory).toHaveLength(0);
    expect(last.snapshot.progress).toMatchObject({ kills: 1, exp: 5 });
    expect(last.events.some(e => e.type === "ItemDropped")).toBe(true);
    expect(GameEngine.restore(catalog, g.serialize()).snapshot()).toEqual(g.snapshot());
    expect(GameEngine.replay(catalog, g.serializeReplay()).engine.snapshot()).toEqual(g.snapshot());
  });

  it("does not disclose hidden enemies in targeting, rolls for evasion and leaves the shot when it misses", () => {
    const { g, catalog } = range(ammo(), { evasion: 99 });
    const hidden = g.snapshot();
    const real = visibleFlight(hidden, "east").target!;
    hidden.visible[real.position.y] = "0".repeat(hidden.map.width);
    expect(visibleFlight(hidden, "east").target).toBeUndefined();
    const { events, snapshot } = g.dispatch({ type: "Throw", slot: 0 });
    expect(events[0]).toMatchObject({type:"RandomDrawn", purpose:"hit"});
    expect(events[1]).toMatchObject({type:"ItemThrown", outcome:"evaded"});
    expect(snapshot.entities.find(e => e.kind === "item")).toMatchObject({position:real.position, item:{count:1}});
    expect(GameEngine.restore(catalog, g.serialize()).snapshot()).toEqual(snapshot);
  });

  it("drops at the wall, preserves a floor stack and finds another cell for the split arrow", () => {
    const { g, catalog } = range(ammo(3));
    g.turn("west");
    g.dropItem(0);
    const { events, snapshot } = g.dispatch({ type: "ThrowFloor" });
    expect(events[0]).toMatchObject({type:"ItemThrown", outcome:"wall", path:[]});
    expect(underfoot(snapshot)?.count).toBe(2);
    expect(snapshot.entities.find(e => e.item?.count === 1)?.position).toEqual({ x: 1, y: 1 });
    g.dispatch({ type: "PickUp" });
    const collected = g.movePlayer("north");
    expect(collected.snapshot.inventory[0].count).toBe(3);
    expect(GameEngine.replay(catalog, g.serializeReplay()).engine.snapshot()).toEqual(collected.snapshot);
  });

  it("never places a missed throw on stairs", () => {
    const { catalog } = loadTestContent({ defaults: withChanges(book => {
      book.grids.set(1, smallGrid({ placements: [["item", 1, 1, 2]] }));
    }) });
    const g = new GameEngine(catalog, "scenario-001");
    g.movePlayer("south"); g.movePlayer("south"); g.turn("east");
    expect(g.dispatch({ type: "Throw", slot: 0 }).snapshot.entities.find(e => e.kind === "item")?.position).toEqual({x:3, y:2});
  });

  it.each([
    ["attackUp", "attack", 6], ["defenseUp", "defense", 103], ["maxHpUp", "maxHp", 11], ["blast", "hp", 3],
  ])("applies %s only to the struck enemy for herbs", (effect, stat, value) => {
    const { g } = range(herb({category: "herb", effect}));
    const result = g.dispatch({ type: "Throw", slot: 0 });
    expect(result.snapshot.entities.find(e => e.kind === "enemy")?.stats).toMatchObject({[stat]:value});
  });

  it("heals or teleports the target of a thrown herb, but ordinary items and scrolls only hit for two", () => {
    const heal = range(herb({category:"herb"})).g;
    expect(heal.dispatch({type:"Throw",slot:0}).snapshot.entities[1].stats?.hp).toBe(7);
    const warp = range(herb({category:"herb",effect:"teleport",amount:undefined})).g;
    const result = warp.dispatch({type:"Throw",slot:0});
    expect(result.events.find(e => e.type === "Teleported")).toMatchObject({ actorId: result.snapshot.entities[1].id });
    expect(result.snapshot.entities[1].target).toBeUndefined();
    const scroll = range(herb({category:"scroll",effect:"blast",amount:50})).g;
    expect(scroll.dispatch({ type: "Throw", slot: 0 }).snapshot.entities.find(e => e.kind === "enemy")?.stats?.hp).toBe(5);
  });

  it.each([[33, 99, 0], [50, 50, 50]])("merges up to 99, even with a single slot, and never splits overflow (%i)", (count,total,left) => {
    const { catalog } = loadTestContent({ defaults: withChanges(book => {
      book.items.set(1, ammo(count));
      book.players.set(1, player({ bagSize: 1 }));
      book.grids.set(1, smallGrid({ placements: [["item",1,1,2], ["item",1,2,2], ["item",1,3,2]] }));
    }) });
    const g = new GameEngine(catalog, "scenario-001");
    g.movePlayer("south"); g.movePlayer("east"); g.movePlayer("east");
    expect(g.snapshot().inventory[0].count).toBe(total);
    expect(underfoot(g.snapshot())?.count ?? 0).toBe(left);
  });

  it("keeps schema and workbook choices in sync", () => {
    expect(GAME_SAVE_VERSION).toBe(3);
    expect(schema.$defs.itemProperties.properties.category.enum).toEqual(ITEM_CATEGORIES);
    expect(schema.$defs.inventoryItem.properties.category.enum).toEqual(ITEM_CATEGORIES);
    expect(schema.$defs.effect.properties.type.enum).toEqual(ITEM_EFFECTS);
  });
});
