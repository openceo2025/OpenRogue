import { guardCell, sidePosts, MIN_SHOP_WIDTH, MIN_SHOP_HEIGHT } from "./shopRoom";
import { bears, weaponReach, attackCells } from "./armory";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { GameEngine } from "./GameEngine";
import { PlaytestBot } from "./playtestBot";
import { ContentCatalog, loadGameContent } from "./content";
import { decodeCommands, encodeCommands } from "./commandCode";
import { parseGameReplay } from "./gameSerialization";
import { idOf } from "./expedition";
import type { EntityDefinition, FloorDefinition, Position } from "./types";

import { behind, inside, unseen, priceTag, lockedAway } from "./market";
import { HAND_COMMANDS } from "./gameProtocol";
import { ELEMENT_KEYS } from "./elements";
import { DISCOVERY, MARKET, ROOMS, PHASES, CROSSROADS } from "./priorRules";
import { contentHash } from "./gameSerialization";
import { rarity, localShare } from "./rarity";
import { positionsEqual, reachableCells } from "./geometry";

const source = (name: string) => ({
  text: readFileSync(`public/content/${name}/${name}.fods`, "utf8"),
  source: name + ".fods",
  baseUrl: "content/" + name + "/",
});
let catalog: ContentCatalog;
const quest = "scenario-004";
beforeAll(() => {
  catalog = loadGameContent(source("default"), source("override")).catalog;
}, 20_000);

function reload(game: GameEngine, c = catalog) {
  const history = game.commandHistory();
  expect(decodeCommands(encodeCommands(history))).toEqual(history);
  expect(parseGameReplay(game.serializeReplay()).commands).toEqual(history);
  const fresh = GameEngine.restore(c, game.serialize());
  expect(fresh.snapshot()).toEqual(game.snapshot());
  return fresh;
}

function room(
  options: {
    floor?: Partial<FloorDefinition>;
    hero?: number;
    gift?: number;
    weapon?: number;
    armor?: number;
    bagSize?: number;
    items?: [number, number, number][];
    enemies?: [number, number, number][];
    walls?: Position[];
    tune?: (e: EntityDefinition) => EntityDefinition;
  } = {},
) {
  const grid = Array.from({ length: 11 }, (_, y) =>
    Array.from({ length: 13 }, (_, x) =>
      x === 0 || x === 12 || y === 0 || y === 10 || options.walls?.some((p) => p.x === x && p.y === y)
        ? "tile-002"
        : x === 1 && y === 1
          ? "tile-003"
          : "tile-001",
    ),
  );
  // Fixed maps supply a real room for a shop. Leave the rest of the test level unchanged.
  if (options.floor?.shop)
    grid.forEach((row, y) => {
      if (options.floor?.assistant ? y === 4 || y === 6 : y === 5) row[12] = "tile-001";
      for (let x = 13; x <= 19; x++) row.push(y >= 3 && y <= 7 && x < 19 ? "tile-001" : "tile-002");
    });
  const map = {
    id: "map-016",
    name: "試験室",
    kind: "fixed" as const,
    width: grid[0].length,
    height: 11,
    cells: grid,
    playerStart: { x: 6, y: 5 },
    placements: [
      ...(options.items ?? []).map(([n, x, y]) => ({ definitionId: idOf("item", n), x, y })),
      ...(options.enemies ?? []).map(([n, x, y]) => ({ definitionId: idOf("enemy", n), x, y })),
    ],
  };
  const floor: FloorDefinition = {
    mapId: map.id,
    enemies: 0,
    items: 0,
    enemySpawns: [],
    itemSpawns: [],
    zone: map.name,
    ...options.floor,
  };
  const playerDefinitionId = idOf("player", options.hero ?? 3);
  const scenario = { ...catalog.scenarios.get(quest)!, playerDefinitionId, floors: [floor], unidentified: false };
  const pack = catalog.pack;
  return new ContentCatalog({
    ...pack,
    entities: pack.entities.map((d) => {
      const e = options.tune?.(d) ?? d;
      if (e.id !== playerDefinitionId) return e;
      return {
        ...e,
        person: { ...e.person!, gift: options.gift },
        bagSize: options.bagSize ?? 20,
        weaponId: options.weapon ? idOf("item", options.weapon) : undefined,
        armorId: options.armor ? idOf("item", options.armor) : undefined,
      };
    }),
    maps: pack.maps.map((m) => (m.id === map.id ? map : m)),
    scenarios: pack.scenarios.map((s) => (s.id === quest ? scenario : s)),
  });
}
function run(code: string, seed = 1, c = catalog) {
  const engine = new GameEngine(c, quest, { seed });
  for (const cmd of decodeCommands("1:" + code)) engine.dispatch(cmd);
  return engine;
}
const court = "H03V00022222>";
const loaf = court + "888" + "w".repeat(71);
describe("friendly fire and forged equipment", () => {
  it("a direct hit, arrow or offensive spell turns the whole floor, including staff. Healing and missed swings do not", () => {
    for (const attack of ["a","f0","u0"]) {
      const c = room({floor:{npc:199,npc2:202,peace:true,shop:195,assistant:196},gift:attack==="u0"?147:26});
      const g = run("t8",1,c);
      expect(g.snapshot().journey?.people).toHaveLength(4);
      const shot = g.dispatch(decodeCommands("1:"+attack)[0]);
      expect(shot.events.some(e=>e.type==="DamageDealt" && e.attackerId===shot.snapshot.player.id)).toBe(true);
      const s=shot.snapshot;
      expect(s.journey?.people).toHaveLength(0);
      expect(s.journey?.shop).toBeUndefined();
      expect(s.journey?.wanted).toBe(true);
      expect(s.entities.filter(e=>e.kind==="enemy" && e.definitionId.startsWith("player-"))).toHaveLength(4);
      expect(s.entities.find(e=>e.definitionId==="player-195")).toMatchObject({speed:2,ai:"chaser"});
      expect(g.dispatch({type:"Visit",action:"talk",index:0,slot:0}).events[0].type).toBe("CommandIgnored");
      reload(g,c);
    }
    const safe = room({floor:{npc:201,npc2:202,peace:true},gift:1});
    const heal = run("t2at8f0",1,safe);
    expect(heal.snapshot().journey?.people).toHaveLength(2);
    expect(heal.snapshot().journey?.wanted).toBeFalsy();
    reload(heal,safe);
  });

  it("keeps the playtest bot from shooting a resident or swinging through one at a distant monster", () => {
    for (const gift of [26,147]) {
      const c = room({floor:{npc:199},gift,weapon:37,enemies:[[1,6,3],[1,9,5]]});
      const s = run("t8",1,c).snapshot();
      Object.assign(s.journey!.people[0],{x:6,y:4});
      expect(new PlaytestBot(c,"tile-003").choose(s)).toEqual({type:"Turn",direction:"east"});
    }
  });

  it("allows an adjacent guard to be hit even after closing the exit on an unpaid purchase", () => {
    const g=run(loaf+"p2t2");
    const before=g.snapshot();
    expect(before.journey?.debt).toBe(20);
    const shot=g.attack();
    expect(shot.snapshot.journey?.shop).toBeUndefined();
    expect(shot.snapshot.journey?.debt).toBeUndefined();
    expect(shot.snapshot.journey?.people).toHaveLength(0);
    expect(shot.snapshot.entities.find(e=>e.definitionId==="player-195")?.stats?.hp).toBeLessThan(320);
    expect(shot.snapshot.entities.some(e=>e.definitionId==="player-195"&&e.kind==="enemy")).toBe(true);
    reload(g);
  });

  it("restores the next floor's normal residents after the court turns hostile", () => {
    const game = run("H03V000t8a");
    expect(game.snapshot().journey?.wanted).toBe(true);
    for (const cmd of decodeCommands("1:22222>")) game.dispatch(cmd);
    const next = game.snapshot();
    expect(next.floor).toBe(2);
    expect(next.journey?.wanted).toBeUndefined();
    expect(next.journey?.people.map(p=>p.no)).toContain(195);
    expect(next.entities.some(a=>a.kind==="enemy" && a.definitionId.startsWith("player-"))).toBe(false);
    reload(game);
  });

  it("keeps shield marks and guard spells after fusion, repeated imprints and reload", () => {
    const c = room({armor:60,gift:35,items:[[64,7,5],[205,8,5],[206,9,5],[205,10,5]]});
    const g = run("6666",1,c);
    g.dispatch({type:"FuseItems",tool:0,target:"armor",material:1});
    for (let i=0;i<3;i++) g.dispatch({type:"ImproveItem",tool:0,target:"armor"});
    const armor=reload(g,c).snapshot().equipment.armor!;
    expect(armor.program).toBe("guard/attacker/slow/3/15");
    expect(armor.techniques).toEqual(["guard/self/heal/2/22"]);
    for (const mark of ["anchor","reflect","thorns","sturdy"] as const) expect(bears(armor,mark)).toBe(true);
    expect(new Set([armor.seal,armor.etched,...(armor.inlays??[])])).toHaveProperty("size",4);
  });

  it("combines the reach, active powers and distinct markings of multiple bases without hitting a cell twice", () => {
    const c=room({weapon:37,gift:35,items:[[42,7,5],[35,8,5],[38,9,5],[35,10,5],[12,11,5]]});
    const g=run("66666",1,c);
    for (let i=0;i<3;i++)g.dispatch({type:"FuseItems",tool:0,target:"weapon",material:1});
    const weapon=g.snapshot().equipment.weapon!;
    expect(weapon.name).toBe("旅立ちの槍");
    expect(weapon.techniques).toContain("hit/front/slow/3/15");
    expect(bears(weapon,"butcher")).toBe(true);
    expect(bears(weapon,"true")).toBe(true);
    const shapes=weaponReach(weapon);
    expect(shapes).toContain("spear");
    expect(shapes).toContain("circle");
    const cells=attackCells({x:4,y:4},"north",shapes,()=>true);
    expect(new Set(cells.map(p=>p.at.x+","+p.at.y)).size).toBe(9);
    expect(cells).toHaveLength(9);
    const combined = attackCells({x:4,y:4},"north",[...shapes,"fan","twin"],()=>true);
    expect(combined).toHaveLength(9);
    expect(cells[1].at).toEqual({x:4,y:2});
    weapon.patterns!.length=0;
    expect(weaponReach(g.snapshot().equipment.weapon)).toContain("circle");
    reload(g,c);
  });
});

describe("the hands and the floor", () => {
  it("adds one temporary place even with a full bag, exchanges, sets down and throws from it", () => {
    const c = room({
      gift: 1,
      bagSize: 1,
      items: [
        [37, 7, 5],
        [38, 8, 5],
      ],
    });
    const g = run("6", 1, c);
    const bag = g.snapshot().inventory;
    expect(bag).toHaveLength(1);
    const initial = g.snapshot().turn;
    const s = g.dispatch({ type: "Lift" }).snapshot;
    const spear = s.journey!.hand!;
    expect(spear.definitionId).toBe("item-037");
    expect(s.turn).toBe(initial);
    for (const command of [
      { type: "Attack" },
      { type: "Lift" },
      { type: "BagHand" },
      { type: "Throw", slot: 0 },
    ] as const) {
      const r = g.dispatch(command);
      expect(r.events.some((e) => e.type === "CommandIgnored")).toBe(true);
      expect(r.snapshot.turn).toBe(initial);
    }
    const replayed = reload(g, c);
    replayed.movePlayer("east");
    const swap = replayed.dispatch({ type: "SetDown" }).snapshot;
    expect(swap.turn).toBe(initial + 2);
    expect(swap.entities.find((e) => e.id === spear.id)?.position).toEqual(swap.player.position);
    expect(swap.journey!.hand!.definitionId).toBe("item-038");
    expect(swap.inventory).toEqual(bag);
    replayed.movePlayer("east");
    replayed.dispatch({ type: "SetDown" });
    expect(replayed.snapshot().journey!.hand).toBeUndefined();
    replayed.dispatch({ type: "Lift" });
    const thrown = replayed.dispatch({ type: "ThrowHand" });
    expect(thrown.events).toContainEqual(
      expect.objectContaining({ type: "ItemThrown", definitionId: "item-038", direction: "east" }),
    );
    expect(thrown.snapshot.journey!.hand).toBeUndefined();
    expect(thrown.snapshot.inventory).toEqual(bag);
    reload(replayed, c);
  });

  it("pauses auto pickup on request, and a hand can receive only the item at the player's feet", () => {
    const c = room({
      gift: 2,
      items: [
        [159, 7, 5],
        [3, 8, 5],
      ],
    });
    const g = run("", 1, c);
    expect(g.dispatch({ type: "Lift" }).snapshot.journey?.hand).toBeUndefined();
    g.dispatch({ type: "FootMode" });
    g.movePlayer("east");
    const taken = g.dispatch({ type: "Lift" }).snapshot;
    expect(taken.inventory).toHaveLength(1);
    expect(taken.journey?.hand).toMatchObject({ definitionId: "item-159", charges: 4 });
    const held = g.dispatch({ type: "BagHand" }).snapshot;
    expect(held.inventory[1]).toEqual(taken.journey?.hand);
    g.dispatch({ type: "FootMode" });
    expect(g.movePlayer("east").snapshot.inventory).toHaveLength(3);
    reload(g, c);
  });

  it("encodes every hand action unambiguously, including over the 0.18 boundary", () => {
    const commands = HAND_COMMANDS.map((type) => ({ type }));
    expect(decodeCommands(encodeCommands(commands))).toEqual(commands);
    expect(contentHash(catalog.pack)).toBe(CROSSROADS);
    const past = decodeCommands("1:" + court + "V026");
    const prior = { hash: DISCOVERY, count: past.length };
    const old = GameEngine.resume(catalog, { scenarioId: quest, seed: 1, commands: past, prior });
    expect(old.snapshot().journey).toMatchObject({ debt: 85 });
    expect(old.snapshot().journey!.shop).toBeUndefined();
    old.dispatch({ type: "Visit", action: "pay", index: 0, slot: 0 });
    old.dispatch({ type: "FootMode" });
    const fresh = reload(old);
    expect(fresh.snapshot().journey).toMatchObject({ gold: 95, keepFloor: true });
    expect(() =>
      GameEngine.resume(catalog, { scenarioId: quest, seed: 1, commands, prior: { ...prior, count: 1 } }),
    ).toThrow(/earlier rules/);
  });
});

describe("floor goods, the blind sector and corridor entrances", () => {
  it("includes both 45 degree boundary rays and tests every keeper, independently of distance", () => {
    const post = { x: 5, y: 5, facing: "north" as const };
    expect(behind({ x: 5, y: 6 }, post)).toBe(true);
    expect(behind({ x: 2, y: 8 }, post)).toBe(true);
    expect(behind({ x: 8, y: 8 }, post)).toBe(true);
    expect(behind({ x: 9, y: 8 }, post)).toBe(false);
    expect(behind({ x: 5, y: 5 }, post)).toBe(false);
    expect(behind({ x: 5, y: 4 }, post)).toBe(false);
    const c = room({ floor: { shop: 195, assistant: 196, wares: [16, 1] } });
    const g = run("", 1, c),
      j = g.snapshot().journey!;
    const a = j.people[0],
      b = j.people[1],
      p = { x: a.x - 4, y: a.y };
    expect(j.shop?.staff).toEqual([0, 1]);
    a.facing = "east";
    b.facing = "west";
    expect(behind(p, a)).toBe(true);
    expect(unseen(j, p)).toBe(false);
    b.facing = "east";
    expect(unseen(j, p)).toBe(true);
    const look = new Set<string>(),
      pairs = new Set<string>();
    let same = 0,
      last = "";
    for (let i = 0; i < 240; i++) {
      const people = g.wait().snapshot.journey!.people;
      const f = people[0].facing!;
      if (f === last) same++;
      last = f;
      look.add(f);
      pairs.add(f + " " + people[1].facing);
      expect(g.turn("east").snapshot.journey!.people[0].facing).toBe(f);
    }
    expect([look.size, pairs.size]).toEqual([4, 16]);
    expect(same).toBeGreaterThan(28);
    expect(same).toBeLessThan(93);
    reload(g, c);
  });

  it("allows a clean exit only by lifting unseen and leaving through a blind doorway", () => {
    const g = run(loaf);
    const before = g.snapshot(),
      j = before.journey!;
    const loafTag = j.shop!.goods.find((t) => t.no === 16)!;
    expect(j.people[0].facing).toBe("east");
    expect(unseen(j, loafTag)).toBe(true);
    const up = g.dispatch({ type: "Lift" }).snapshot;
    expect(up.journey!.hand?.id).toBe(loafTag.id);
    expect(up.entities.some((e) => e.id === loafTag.id)).toBe(false);
    expect(up.journey?.shop?.question).toBeUndefined();
    expect(g.dropItem(0).snapshot.inventory).toHaveLength(1);
    const fresh = reload(g);
    expect(fresh.movePlayer("south").snapshot.journey?.thefts).toBeUndefined();
    const free = fresh.movePlayer("south").snapshot;
    expect(free.player.position).toEqual(j.shop!.door);
    expect(free.journey).toMatchObject({ gold: 180, thefts: 1, hand: { id: loafTag.id } });
    expect(free.journey!.wanted).toBeFalsy();
    expect(free.journey!.debt).toBeUndefined();
    expect(priceTag(free.journey, free.journey!.hand)).toBeUndefined();
    expect(free.journey!.people[0].stock).not.toContain(16);
    fresh.movePlayer("south");
    fresh.dispatch({ type: "BagHand" });
    expect(fresh.snapshot().inventory[1].id).toBe(loafTag.id);
    expect(fresh.snapshot().journey!.thefts).toBe(1);
    reload(fresh);
  });

  it("pauses on discovery, persists the question and returns the same item to its own reserved cell", () => {
    const g = run(loaf);
    const up = g.dispatch({ type: "Lift" }).snapshot;
    const id = up.journey!.hand!.id;
    expect(g.wait().snapshot.journey!.shop?.question).toBeUndefined();
    expect(g.wait().snapshot.journey!.shop?.question).toBe(true);
    const fresh = reload(g);
    const seen = fresh.snapshot();
    for (const command of [
      { type: "MovePlayer", direction: "south" },
      { type: "Wait" },
      { type: "Attack" },
      { type: "BagHand" },
      { type: "ThrowHand" },
    ] as const) {
      const r = fresh.dispatch(command);
      expect(r.snapshot.turn).toBe(seen.turn);
      expect(r.snapshot.player.position).toEqual(seen.player.position);
      expect(r.snapshot.journey?.shop?.question).toBe(true);
    }
    const back = fresh.dispatch({ type: "ReturnHand" }).snapshot;
    expect(back.journey!.hand).toBeUndefined();
    expect(back.journey!.shop?.question).toBeUndefined();
    expect(back.journey!.gold).toBe(180);
    expect(back.entities.filter((e) => e.id === id).map((e) => e.position)).toEqual([up.player.position]);
    expect(back.journey!.people[0].stock.filter((n) => n === 16)).toHaveLength(1);
    reload(fresh);
  });

  it("restores exactly one offer for each refunded physical copy of an item", () => {
    const c = room({
      floor: { shop: 195 },
      tune: (e) =>
        e.id === "player-195"
          ? { ...e, person: { ...e.person!, stock: [16, 16], special: undefined, pass: undefined } }
          : e,
    });
    const g = run("", 1, c);
    const shop = g.snapshot().journey!.shop!;
    const target = shop.goods[0];
    const start = g.snapshot().player.position;
    for (let x = start.x; x < target.x; x++) g.movePlayer("east");
    for (let y = start.y; y > target.y; y--) g.movePlayer("north");
    expect(g.dispatch({ type: "PickUp" }).snapshot.journey!.people[0].stock).toEqual([16]);
    expect(g.dispatch({ type: "ReturnGoods" }).snapshot.journey!.people[0].stock).toEqual([16, 16]);
    g.dispatch({ type: "Lift" });
    const after = g.dispatch({ type: "ReturnHand" }).snapshot;
    expect(after.journey!.people[0].stock).toEqual([16, 16]);
    expect(after.entities.filter((e) => e.definitionId === "item-016")).toHaveLength(2);
    reload(g, c);
  });

  it("an observed lift can be paid once. Someone leaving unpaid by force is pursued", () => {
    const g = run(court + "888", 1);
    expect(g.dispatch({ type: "Lift" }).snapshot.journey!.shop?.question).toBe(true);
    const paid = g.dispatch({ type: "BuyHand" }).snapshot;
    expect(paid.journey).toMatchObject({ gold: 160, hand: { definitionId: "item-016" } });
    expect(paid.journey!.shop?.question).toBeUndefined();
    expect(g.dispatch({ type: "BuyHand" }).snapshot.journey!.gold).toBe(160);
    expect(g.movePlayer("south").snapshot.journey!.thefts).toBeUndefined();
    reload(g);
    const caught = run(loaf);
    caught.dispatch({ type: "Lift" });
    const chase = caught.dispatch({ type: "ThrowHand" }).snapshot;
    expect(chase.journey).toMatchObject({ thefts: 1, wanted: true });
    expect(chase.entities).toContainEqual(
      expect.objectContaining({ definitionId: "player-195", kind: "enemy", ai: "chaser", speed: 2 }),
    );
    reload(caught);
  });

  it("closes the doorway immediately on either bag operation. No sale, use, throw or fusion can erase the debt", () => {
    for (const lift of [false, true]) {
      const g = run(loaf);
      const tag = g.snapshot().journey!.shop!.goods.find((t) => t.no === 16)!;
      const closed = lift
        ? (g.dispatch({ type: "Lift" }), g.dispatch({ type: "BagHand" }))
        : g.dispatch({ type: "PickUp" });
      const j = closed.snapshot.journey!;
      expect(j).toMatchObject({ gold: 180, debt: 20, keeper: 0, shop: { unpaid: [tag.id] } });
      expect(j.people[0]).toMatchObject(guardCell(j.shop!,j.shop!.door));
      expect(j.people[0]).not.toMatchObject(j.shop!.door);
      const aisle = g.movePlayer("south").snapshot;
      expect(aisle.player.position).toEqual(closed.snapshot.player.position);
      expect(g.movePlayer("south").snapshot.player.position).toEqual(aisle.player.position);
      const fresh = reload(g);
      for (const c of [
        { type: "UseItem", slot: 1 },
        { type: "DropItem", slot: 1 },
        { type: "Throw", slot: 1 },
        { type: "Visit", action: "sell", slot: 1, index: 0 },
        { type: "FuseItems", tool: 0, target: 1, material: "weapon" },
      ] as const) {
        const r = fresh.dispatch(c);
        expect(r.events.some((e) => e.type === "CommandIgnored")).toBe(true);
        expect(r.snapshot.inventory[1].id).toBe(tag.id);
      }
      if (lift) {
        const refunded = fresh.dispatch({ type: "ReturnGoods" }).snapshot;
        expect(refunded.journey!.gold).toBe(180);
        expect(refunded.inventory).toHaveLength(1);
        expect(refunded.entities.filter((e) => e.id === tag.id)).toHaveLength(1);
      } else {
        const paid = fresh.dispatch({ type: "Visit", index: 0, slot: 0, action: "pay" }).snapshot;
        expect(paid.journey!.gold).toBe(160);
        expect(paid.inventory[1].id).toBe(tag.id);
        expect(paid.journey!.shop!.goods).toHaveLength(7);
      }
      expect(fresh.snapshot().journey!.debt).toBeUndefined();
      expect(fresh.movePlayer("south").snapshot.player.position).toEqual(guardCell(j.shop!,j.shop!.door));
      expect(fresh.movePlayer("south").snapshot.player.position).toEqual(j.shop!.door);
      reload(fresh);
    }
  });
});

describe("shops and the five affinities", () => {
  it("allocates all 255 monsters and every offensive element, with a neutral starter set", () => {
    const monsters = catalog.pack.entities.filter((e) => e.kind === "enemy");
    const items = catalog.pack.entities.flatMap((e) => (e.item ? [e.item] : []));
    expect(monsters).toHaveLength(255);
    expect(items).toHaveLength(255);
    for (const k of ELEMENT_KEYS) {
      const typed = items.filter((item) => item.element === k);
      expect(monsters.filter((e) => e.monster?.element === k)).toHaveLength(51);
      expect(typed.filter((item) => item.category === "weapon")).toHaveLength(4);
      expect(typed.filter((item) => item.category === "armor")).toHaveLength(4);
      expect(typed.filter((item) => item.category === "ammo")).toHaveLength(2);
      for (const kind of ["staff", "scroll"]) {
        expect(
          typed.some(
            (item) =>
              item.group === kind && (item.effect?.type === "blast" || /\/(damage|siphon)\//.test(item.program ?? "")),
          ),
        ).toBe(true);
      }
    }
    expect(monsters.some((e) => e.monster?.weak || e.monster?.resist)).toBe(false);
    expect(items.every((item) => !item.element || ELEMENT_KEYS.includes(item.element))).toBe(true);
    expect(items.filter((item) => item.purify)).toEqual([catalog.entities.get("item-091")!.item]);
    expect(catalog.entities.get("item-010")!.item!.element).toBeUndefined();
  });

  it("resumes 0.20 directly or after 0.19, including an occupied shop and another save", () => {
    const commands = decodeCommands("1:" + court + "88Z0");
    const input = { scenarioId: quest, seed: 1, commands };
    const count = commands.length;
    for (const prior of [{hash:PHASES,count},{ hash: ROOMS, count }, { hash: MARKET, roomsAt: 3, count }, {hash: ROOMS,phasesAt:3,count}]) {
      const game = GameEngine.resume(catalog, { ...input, prior });
      expect(game.snapshot().journey?.hand?.definitionId).toBe("item-016");
      game.movePlayer("south");
      expect(reload(game).snapshot().journey?.thefts).toBe(1);
    }
    expect(() => GameEngine.resume(catalog, { ...input, prior: { hash: MARKET, roomsAt: count+1, count } }))
      .toThrow(/rooms command/);
  });

  it("replays a 0.19 forest annex without moving the player or rolling a new shop", () => {
    const commands = decodeCommands("1:V00022222>22222>44144484444444122222222222>");
    const run = { scenarioId: quest, seed: 1383, commands };
    const old = GameEngine.resume(catalog, { ...run, prior: { hash: MARKET, count: commands.length } });
    expect(old.snapshot().floor).toBe(4);
    expect(old.snapshot().map.width).toBe(39);
    expect(old.snapshot().journey!.shop!.door).toEqual({ x: 31, y: 14 });
    const current = GameEngine.resume(catalog, run);
    expect(current.snapshot().map.width).toBe(32);
    expect(current.snapshot().journey!.shop!.doors).toEqual([{x:25,y:11},{x:18,y:5}]);
    old.wait();
    reload(old);
  });

  it("keeps a held or billed 0.19 item across two migrations, but rejects out-of-order boundaries", () => {
    for (const action of ["Z0", "p"]) {
      const commands = decodeCommands("1:" + court + "888" + "w".repeat(9) + action);
      const prior = { hash: DISCOVERY, marketAt: 2, count: commands.length };
      const input = { scenarioId: quest, seed: 1, commands, prior };
      const run = GameEngine.resume(catalog, input);
      const j = run.snapshot().journey!;
      if (action === "Z0") expect(j.hand?.definitionId).toBe("item-016");
      else expect(j.debt).toBe(20);
      run.dispatch({ type: action === "Z0" ? "ReturnHand" : "ReturnGoods" });
      expect(reload(run).priorRules()).toEqual(prior);
      expect(() =>
        GameEngine.resume(catalog, { ...input, prior: { ...prior, marketAt: commands.length + 1 } }),
      ).toThrow(/market command/);
      expect(() => GameEngine.resume(catalog, { ...input, prior: { ...prior, hash: MARKET } })).toThrow(
        /market command/,
      );
    }
  });

  it("selects varied generated rooms with one keeper per corridor and never warps into an unopened vault", () => {
    const floor = catalog.scenarios.get(quest)!.floors[3];
    const source = room({ floor: { ...floor, assistant: 196 }, gift: 6 });
    const game = new ContentCatalog({ ...source.pack, maps: catalog.pack.maps });
    const directions = new Set<string>(), sizes = new Set<string>(), counts = new Set<number>();
    for (let seed = 1; seed <= 80; seed++) {
      const g = run("", seed, game);
      const s = g.snapshot(),
        j = s.journey!,
        r = j.shop!,
        map = s.map;
      expect(map.width).toBe(catalog.maps.get(floor.mapId)!.width);
      expect(map.rooms).toContainEqual({ x: r.x, y: r.y, width: r.width, height: r.height });
      expect(inside(r, s.player.position)).toBe(false);
      expect(r.width).toBeGreaterThanOrEqual(MIN_SHOP_WIDTH);
      expect(r.height).toBeGreaterThanOrEqual(MIN_SHOP_HEIGHT);
      expect(r.staff.length).toEqual(r.doors!.length);
      sizes.add(r.width+"x"+r.height);
      counts.add(r.staff.length);
      const key = (p: Position) => p.x + "," + p.y;
      const pass = (p: Position) => catalog.tiles.get(map.cells[p.y]?.[p.x])?.blocks === false;
      const doors = new Set<string>();
      for (let y = r.y; y < r.y + r.height; y++)
        for (let x = r.x; x < r.x + r.width; x++) {
          for (const p of [
            { x: x - 1, y },
            { x: x + 1, y },
            { x, y: y - 1 },
            { x, y: y + 1 },
          ])
            if (!inside(r, p) && pass(p)) doors.add(key(p));
        }
      expect(doors).toEqual(new Set(r.doors!.map(key)));
      r.doors!.forEach((mouth,i)=>{
        const threshold = guardCell(r,mouth);
        expect(inside(r,threshold)).toBe(true);
        expect(sidePosts(r,mouth)).toContainEqual(r.posts[i]);
        expect(j.people[r.staff[i]]).toMatchObject(r.posts[i]);
        expect(r.goods.every(g=>Math.max(Math.abs(g.x-mouth.x),Math.abs(g.y-mouth.y))>=2)).toBe(true);
      });
      directions.add(r.door.y < r.y ? "n" : r.door.y >= r.y + r.height ? "s" : r.door.x < r.x ? "w" : "e");
      const open = reachableCells(map.playerStart, (p) => pass(p) && !j.people.some((q) => positionsEqual(p, q)));
      expect(r.goods.every((g) => open.has(key(g)) && inside(r, g))).toBe(true);
      expect(r.goods.every(g => Math.max(Math.abs(g.x-r.door.x),Math.abs(g.y-r.door.y)) >= 2)).toBe(true);
      expect(new Set([...r.posts, ...r.goods].map(key)).size).toBe(8 + r.staff.length);
      expect(s.entities.filter((e) => inside(r, e.position)).every((e) => r.goods.some((g) => g.id === e.id))).toBe(
        true,
      );
      const goal = catalog.scenarios.get(quest)!.goalTileId;
      expect(map.cells.some((row, y) => row.some((id, x) => id === goal && open.has(key({ x, y }))))).toBe(true);
      expect(j.vault).toBeDefined();
      expect(j.traps.some((p) => lockedAway(j, p) || inside(r, p))).toBe(false);
      const warp = g.useItem(0);
      expect(warp.events.some((e) => e.type === "Teleported")).toBe(true);
      expect(lockedAway(j, warp.snapshot.player.position)).toBe(false);
      expect(open.has(key(warp.snapshot.player.position))).toBe(true);
    }
    expect(directions.size).toBe(4);
    expect(sizes.size).toBeGreaterThan(12);
    expect([...counts]).toEqual(expect.arrayContaining([1,2,3]));
  });
});

describe("optional treasure", () => {
  it("keeps exactly one key, one common fusion seal, five elemental jewels and four utility treasures and rare optional rewards", () => {
    const items = catalog.pack.entities.filter((d) => d.item);
    expect(items.filter((e) => e.item!.group === "key").map((e) => e.id)).toEqual(["item-241"]);
    expect(items.filter((e) => e.item!.effect?.type === "fuse").map((e) => e.id)).toEqual(["item-035"]);
    expect(new Set(items.flatMap((e) => e.item!.imprint ?? [])).size).toBe(13);
    const jewels = items.filter((e) => e.item!.group === "treasure");
    const elemental = jewels.filter((e) => e.item?.element);
    expect(elemental).toHaveLength(5);
    expect(new Set(elemental.map((e) => e.item!.element)).size).toBe(5);
    expect(new Set(jewels.filter((e) => !e.item?.element).map((e) => e.item!.program)).size).toBe(4);
    expect(jewels.every((e) => e.item!.price! >= 1400)).toBe(true);
    const royal = catalog.scenarios.get(quest)!;
    expect(royal.floors.filter((f) => f.shop)).toHaveLength(47);
    expect(royal.floors.filter((f) => f.wares && f.assistant).length).toBeGreaterThan(0);
    expect(royal.floors.slice(0, 20).filter((f) => f.shop).length).toBeGreaterThanOrEqual(4);
    expect(rarity(royal, "item-035").percent).toBeGreaterThan(6);
    expect(localShare(royal.floors[0], "item-035")).toBe(0);
    for (const scenario of [royal, catalog.scenarios.get("scenario-002")!]) {
      for (const f of scenario.floors.filter((f) => f.prize)) {
        expect(f.key).toBe(241);
        expect(rarity(scenario, idOf("item", f.prize!)).rank).toBeGreaterThanOrEqual(4);
      }
    }
  });
  it("opens a chest or door with the same key, consumes it only on success and gives a thief free entry", () => {
    const floor = { key: 241, prize: 242 };
    for (const thief of [true, false]) {
      const config = { hero: thief ? 27 : 3, gift: thief ? undefined : 241 };
      const c = room({ ...config, floor: { ...floor, peace: true } });
      const g = run("", 1, c);
      const cache = g.snapshot().journey!.cache!;
      expect(positionsEqual(cache, { x: 8, y: 6 })).toBe(true);
      g.movePlayer("east");
      const s = g.dispatch({ type: "OpenCache" }).snapshot;
      expect(s.journey!.opened).toBe(true);
      expect(s.inventory.map((e) => e.definitionId)).toEqual(["item-242"]);
      expect(g.dispatch({ type: "OpenCache" }).snapshot.inventory).toHaveLength(1);
      reload(g, c);
      const v = room({ ...config, floor: { ...floor, vault: true } });
      const d = run("2222", 1, v);
      const before = d.snapshot(),
        r = before.journey!.vault!;
      expect(r.door).toEqual({ x: 6, y: 10 });
      expect(before.map.cells.length).toBe(before.explored.length);
      expect(d.movePlayer("south").snapshot.player.position).toEqual(before.player.position);
      const after = d.dispatch({ type: "OpenDoor" }).snapshot;
      expect(after.journey!.vault!.opened).toBe(true);
      expect(after.inventory).toHaveLength(0);
      expect(after.entities.find((e) => e.definitionId === "item-242")?.position).toEqual({ x: 6, y: 12 });
      for (let i = 0; i < 3; i++) d.movePlayer("south");
      expect(d.snapshot().inventory.map((e) => e.definitionId)).toEqual(["item-242"]);
      reload(d, v);
    }
  });
  it("never requires treasure for the exit, and the locked side room stays separate from merchandise", () => {
    const c = room({ floor: { key: 241, prize: 249, vault: true, shop: 195, wares: [38, 16, 91, 1] } });
    const g = run("2222", 1, c),
      j = g.snapshot().journey!;
    expect(j.vault?.door).toEqual({ x: 6, y: 10 });
    expect(inside(j.shop!, j.vault!.door)).toBe(false);
    expect(g.dispatch({ type: "OpenDoor" }).snapshot.journey!.opened).toBeFalsy();
    expect(g.movePlayer("south").snapshot.player.position.y).toBe(9);
    for (let i = 0; i < 5; i++) g.movePlayer("west");
    for (let i = 0; i < 8; i++) g.movePlayer("north");
    expect(g.descend().snapshot.status).toBe("won");
    reload(g, c);
  });
});

describe("physical effects in the actual turn engine", () => {
  it("executes point, fan, twin, circle and piercing weapons as single actions", () => {
    for (const [weapon, count] of [
      [9, 1],
      [11, 3],
      [46, 2],
      [51, 8],
      [37, 2],
    ] as const) {
      const c = room({
        weapon,
        enemies: [
          [1, 6, 4],
          [1, 7, 4],
          [1, 7, 5],
          [1, 7, 6],
          [1, 6, 6],
          [1, 5, 6],
          [1, 5, 5],
          [1, 5, 4],
          [1, 6, 3],
        ],
        tune: (e) => (e.id === "player-003" ? { ...e, stats: { ...e.stats!, hp: 999, maxHp: 999 } } : e),
      });
      const g = run("t8", 1, c);
      const r = g.attack(),
        hits = r.events.filter((e) => e.type === "AttackMade" && e.attackerId === r.snapshot.player.id);
      expect(hits, "item " + weapon).toHaveLength(count);
      expect(new Set(hits.map((e) => e.type === "AttackMade" && e.defenderId)).size).toBe(count);
      expect(r.snapshot.turn).toBe(2);
      reload(g, c);
    }
  });
  it("sends elemental attacks into the real damage calculation, with identical fallback strikes", () => {
    const hit = (element: import("./elements").Element | undefined) => {
      const c = room({
        gift: 155,
        enemies: [[3, 8, 5]],
        tune: (e) =>
          e.id === "enemy-003"
            ? { ...e, stats: { ...e.stats!, maxHp: 500, hp: 500 }, monster: { ...e.monster!, element } }
            : e,
      });
      const g = run("t6", 1, c);
      const result = g.useItem(0);
      const strike = result.events.find((e) => e.type === "DamageDealt" && e.attackerId === result.snapshot.player.id);
      return strike?.type === "DamageDealt" ? strike.amount : undefined;
    };
    expect(hit("wood")).toBe(64);
    expect(hit("earth")).toBe(48);
    expect(hit("metal")).toBe(32);
    expect(hit("water")).toBe(21);
    expect(hit("fire")).toBe(16);
    expect(hit(undefined)).toBe(32);
  });

  it("makes verifiable, source-named meat with a cleaver or a wand and never skips a mandatory boss", () => {
    for (const staff of [false, true]) {
      const c = room({
        weapon: staff ? undefined : 38,
        gift: staff ? 159 : undefined,
        enemies: [[4, 7, 5]],
        tune: (e) =>
          e.id === "enemy-004"
            ? {
                ...e,
                monster: { ...e.monster!, flesh: undefined },
                drop: undefined,
                stats: { ...e.stats!, hp: 1 },
                evasion: 0,
              }
            : e,
      });
      let fresh: GameEngine | undefined;
      let made = 0;
      for (let seed = 1; seed <= 80; seed++) {
        const g = run("t6", seed, c);
        const r = staff ? g.useItem(0) : g.attack();
        const meat = r.snapshot.entities.find((e) => e.definitionId === "item-112");
        if (!meat) continue;
        expect(meat.item?.sourceNo).toBe(4);
        expect(meat.name).toContain("青スライム");
        fresh ??= g;
        made++;
      }
      expect(made).toBeGreaterThan(staff ? 34 : 10);
      expect(made).toBeLessThan(staff ? 68 : 50);
      const body = reload(fresh!, c);
      const pickup = body.movePlayer("east").snapshot;
      const meat = pickup.inventory.find((i) => i.definitionId === "item-112")!;
      const slot = pickup.bagSlots?.[pickup.inventory.indexOf(meat)] ?? pickup.inventory.indexOf(meat);
      expect(body.useItem(slot).snapshot.journey?.form).toBe(4);
      reload(body, c);
    }
    const sealed = room({
      gift: 159,
      floor: { boss: 254 },
      tune: (e) => (e.id === "item-159" ? { ...e, item: { ...e.item!, program: "use/line/butcher/1" } } : e),
    });
    const boss = run("4t7", 1, sealed);
    const id = boss.snapshot().journey!.bossId;
    expect(boss.useItem(0).snapshot.journey?.bossId).toBe(id);
    expect(boss.snapshot().entities.some((e) => e.id === id)).toBe(true);
  });

  it("applies a tool to an equipped blade, swaps the added mark and passes a material's mark to a fresh blade", () => {
    const c = room({
      gift: 196,
      weapon: 10,
      items: [
        [197, 7, 5],
        [35, 8, 5],
        [38, 9, 5],
        [12, 10, 5],
      ],
    });
    const g = run("", 1, c);
    expect(g.dispatch({ type: "ImproveItem", tool: 0, target: "weapon" }).snapshot.equipment.weapon).toMatchObject({
      plus: 1,
      etched: "reach",
    });
    g.movePlayer("east");
    expect(g.useItem(0).snapshot.equipment.weapon).toMatchObject({ plus: 2, etched: "butcher" });
    g.movePlayer("east");
    g.movePlayer("east");
    g.movePlayer("east");
    const fused = g.dispatch({ type: "FuseItems", tool: 0, target: 2, material: 1 });
    expect(fused.snapshot.inventory).toHaveLength(1);
    expect(fused.snapshot.inventory[0]).toMatchObject({ definitionId: "item-012", seal: "true", etched: "butcher" });
    reload(g, c);
  });

  it("traps collected with a bracelet remember the original trap even outside the six device rows", () => {
    const c = room({ gift: 176, floor: { traps: 1, trap: 137 } });
    const g = run("u0", 1, c);
    const t = g.serializableState().journey!.traps[0];
    for (const d of ["x", "y"] as const) {
      const start = g.snapshot().player.position[d];
      for (let i = 0; i < Math.abs(start - t[d]); i++)
        g.movePlayer(d === "x" ? (start < t[d] ? "east" : "west") : start < t[d] ? "south" : "north");
    }
    expect(g.snapshot().journey!.traps[0]).toMatchObject({ no: 137, seen: true });
    const r = g.dispatch({ type: "HarvestTrap" });
    expect(r.snapshot.inventory[1]).toMatchObject({ group: "device", trapNo: 137 });
    expect(r.snapshot.journey!.traps).toHaveLength(0);
    expect(r.spentAction).toBe(true);
    const loaded = reload(g, c);
    const set = loaded.useItem(1).snapshot;
    expect(set.journey!.traps[0]).toMatchObject({ no: 137, seen: true, ally: true });
    reload(loaded, c);
  });

  it("supports an elemental treasure as a high-value sale or a one-shot magical attack", () => {
    const c = room({ gift: 242, enemies: [[15, 8, 5]] });
    const g = run("", 1, c);
    const used = g.useItem(0);
    expect(used.spentAction).toBe(true);
    expect(used.snapshot.inventory).toHaveLength(0);
    // Fire on wood follows the outer arrow, so a 60-point ruby deals 90.
    expect(used.events.some((e) => e.type === "DamageDealt" && e.amount === 90)).toBe(true);
    const trade = room({ gift: 242, floor: { npc: 195, peace: true } });
    const s = run("", 1, trade);
    const after = s.dispatch({ type: "Visit", action: "sell", index: 0, slot: 0 }).snapshot;
    expect(after.journey!.gold).toBe(700);
    expect(after.inventory).toHaveLength(0);
    reload(s, trade);
  });
});

describe("spell book", () => {
  it("limits vision for six turns, restores it without moving, and leaves remembered terrain intact", () => {
    const c = room({ gift: 106 });
    const g = run("", 1, c);
    const start = g.snapshot(),
      affected = g.useItem(0).snapshot;
    expect(start.visible[5][10]).toBe("1");
    expect(affected.visible[5][10]).toBe("0");
    expect(affected.visible[6][7]).toBe("1");
    expect(affected.explored[5][10]).toBe("1");
    const resume = reload(g, c);
    for (let i = 0; i < 5; i++) resume.wait();
    expect(resume.snapshot().visible[5][10]).toBe("0");
    expect(resume.wait().snapshot.visible).toEqual(start.visible);
    reload(resume, c);
  });

  it("takes strength away until cured and protects it with the sustain ring", () => {
    const c = room({
      gift: 107,
      items: [
        [98, 7, 5],
        [182, 8, 5],
        [107, 9, 5],
      ],
    });
    const g = run("", 1, c);
    const attack = g.snapshot().combat.attack;
    expect(g.useItem(0).snapshot.combat.attack).toBe(attack - 3);
    g.movePlayer("east");
    expect(g.useItem(0).snapshot.combat.attack).toBe(attack);
    g.movePlayer("east");
    g.useItem(0);
    g.movePlayer("east");
    const s = g.useItem(1).snapshot;
    expect(s.inventory.map((i) => i.definitionId)).toEqual(["item-182"]);
    expect(s.combat.attack).toBe(attack);
    expect(s.journey?.strengthLoss).toBeUndefined();
    reload(g, c);
  });

  it("uses the ordinary growth table, senses magic and removes a ring's stat bonus on removal", () => {
    const c = room({
      gift: 96,
      items: [
        [104, 7, 5],
        [185, 8, 5],
      ],
    });
    const g = run("", 1, c);
    const level = g.useItem(0);
    expect(level.snapshot.progress.level).toBe(2);
    expect(level.events.some((e) => e.type === "LevelGained")).toBe(true);
    g.movePlayer("east");
    const s = g.useItem(0).snapshot;
    expect(s.journey?.magicUntil).toBeGreaterThan(s.turn);
    g.movePlayer("east");
    expect(g.useItem(0).snapshot.combat.attack).toBe(s.combat.attack + 3);
    expect(g.useItem(0).snapshot.combat.attack).toBe(s.combat.attack);
    reload(g, c);
  });

  it("executes and serializes every directly readable scroll on the same bounded rules", () => {
    const scrolls = catalog.pack.entities.filter(
      (e) => e.item?.category === "scroll" && e.item.effect?.type !== "identify",
    );
    expect(scrolls).toHaveLength(50);
    const verbs = new Set<string>();
    for (const row of scrolls) {
      const no = Number(row.id.slice(-3));
      const c = room({
        gift: no,
        weapon: 10,
        armor: 13,
        enemies: [
          [4, 7, 5],
          [1, 9, 5],
        ],
        floor: { enemySpawns: [{ definitionId: "enemy-003", weight: 1 }], trap: 2, traps: 2 },
      });
      const g = run("t6", 3, c);
      const r = g.useItem(0);
      expect(r.spentAction, row.name).toBe(true);
      expect(r.events, row.name).toContainEqual(
        expect.objectContaining({ type: "ItemUsed", visual: row.item!.visual }),
      );
      for (const block of row.item!.program?.split("|") ?? []) verbs.add(block.split("/")[2]);
      expect(g.snapshot().inventory).toHaveLength(0);
      const text = g.serialize();
      expect(text.length, row.name).toBeGreaterThan(300);
      expect(GameEngine.restore(c, text).snapshot(), row.name).toEqual(g.snapshot());
    }
    for (const v of [
      "alarm",
      "summon",
      "enchant",
      "fortify",
      "findFood",
      "paralyze",
      "confuseTouch",
      "dread",
      "sleep",
      "sober",
      "slayer",
      "banish",
      "amnesia",
      "proof",
      "light",
      "recharge",
      "sanctuary",
    ])
      expect(verbs.has(v), v).toBe(true);
  }, 30_000);

  it("protects escape and boss conditions from mass banishment and prevents cursed gear from being swapped", () => {
    const c = room({
      gift: 251,
      enemies: [
        [4, 7, 5],
        [15, 8, 5],
        [16, 9, 5],
        [1, 10, 5],
      ],
      floor: { boss: 17 },
    });
    const g = run("t6", 1, c),
      boss = g.snapshot().journey!.bossId;
    const s = g.useItem(0).snapshot;
    expect(s.entities.some((e) => e.id === boss)).toBe(true);
    expect(s.entities.filter((e) => e.kind === "enemy")).toHaveLength(2);
    expect(s.journey!.banished).toEqual(expect.arrayContaining([4, 15, 16, 17]));
    reload(g, c);
    const b = room({
      weapon: 9,
      gift: 253,
      items: [
        [232, 7, 5],
        [11, 8, 5],
      ],
    });
    const held = run("u066", 1, b);
    expect(held.unequip("weapon").snapshot.equipment.weapon?.cursed).toBe(true);
    expect(held.useItem(1).snapshot.equipment.weapon?.definitionId).toBe("item-009");
    const cleansed = held.useItem(0).snapshot;
    expect(cleansed.equipment.weapon?.cursed).toBeUndefined();
    expect(cleansed.inventory.map((i) => i.definitionId)).toEqual(["item-011"]);
    expect(held.useItem(0).snapshot.equipment.weapon?.definitionId).toBe("item-011");
    reload(held, b);
  });
});
