import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { decodeCommands, encodeCommands } from "./commandCode";
import { ContentCatalog, loadGameContent } from "./content";
import { directionToward } from "./geometry";
import { GameEngine } from "./GameEngine";
import { idOf, salePrice, APPRAISAL_PRICE } from "./expedition";
import { priorCatalog, FIELD, KINGDOM } from "./priorRules";
import { bagItem, quickShot, underfoot } from "./inventory";
import { BAGS, VFX, affinity, elementalDamage, holyWater } from "./discovery";
import { describeItem, throwSummary } from "./itemText";
import type { EntityDefinition, FixedMapDefinition, FloorDefinition } from "./types";
import type { GameCommand } from "./gameProtocol";
import { parseFods, writeFods } from "./workbook/fods";
import { setRow } from "./workbook/edit";
import { tapRoute } from "../ui/route";
import { dragOperation, sourceItem, toolCommand, useCommand } from "../ui/bagActions";

const source = (name: string) => ({
  source: name + ".fods",
  baseUrl: "content/" + name + "/",
  text: readFileSync("public/content/" + name + "/" + name + ".fods", "utf8"),
});
const defaults = source("default"),
  override = source("override");
const quest = "scenario-004";
let catalog: ContentCatalog;
beforeAll(() => {
  catalog = loadGameContent(defaults, override).catalog;
}, 20000);

function setup(
  numbers: number[],
  opts: {
    bag?: number;
    hero?: number;
    enemy?: number;
    floor?: Partial<FloorDefinition>;
    seed?: number;
    known?: boolean;
    change?: (e: EntityDefinition) => EntityDefinition;
  } = {},
) {
  const hero = idOf("player", opts.hero ?? 3);
  const entities = catalog.pack.entities.map((entity) => {
    const base =
      entity.id === hero ? { ...entity, bagSize: opts.bag ?? 20, person: { ...entity.person!, gift: undefined } } : entity;
    return opts.change?.(base) ?? base;
  });
  const layout: FixedMapDefinition = {
    id: "map-016",
    name: "演習場",
    width: 17,
    height: 11,
    kind: "fixed",
    playerStart: { x: 1, y: 5 },
    cells: Array.from({ length: 11 }, (_, y) =>
      Array.from({ length: 17 }, (_, x) =>
        !x || !y || x === 16 || y === 10 ? "tile-002" : x === 15 && y === 9 ? "tile-003" : "tile-001",
      ),
    ),
    placements: numbers.map((n, i) => ({ x: 2 + i, y: 5, definitionId: idOf("item", n) })),
  };
  if (opts.enemy) layout.placements.push({ x: 2 + numbers.length, y: 5, definitionId: idOf("enemy", opts.enemy) });
  const floor: FloorDefinition = {
    mapId: layout.id,
    enemies: 0,
    items: 0,
    enemySpawns: [],
    itemSpawns: [],
    peace: !opts.enemy,
    ...opts.floor,
  };
  const local = new ContentCatalog({
    ...catalog.pack,
    entities,
    maps: catalog.pack.maps.map((m) => (m.id === layout.id ? layout : m)),
    scenarios: catalog.pack.scenarios.map((s) =>
      s.id === quest ? { ...s, playerDefinitionId: hero, unidentified: !opts.known, floors: [floor] } : s,
    ),
  });
  const game = new GameEngine(local, quest, { seed: opts.seed ?? 12 });
  const doIt = (cmd: GameCommand) => game.dispatch(cmd);
  const bag = () => game.snapshot().inventory;
  const step = (n = numbers.length) => {
    for (let i = 0; i < n; i++) game.movePlayer("east");
  };
  const store = (container: number | "floor", source: number | "floor" | "armor" | "weapon") =>
    doIt({ type: "StoreItem", container, source });
  const verify = () => {
    const commands = game.commandHistory();
    expect(decodeCommands(encodeCommands(commands))).toEqual(commands);
    expect(GameEngine.restore(local, game.serialize()).snapshot()).toEqual(game.snapshot());
    expect(GameEngine.replay(local, game.serializeReplay()).engine.serializableState()).toEqual(game.serializableState());
  };
  return { game, doIt, step, bag, store, verify, local };
}
describe("towns and travellers", () => {
  it("blocks all three courtiers and routes around residents without spending a turn on contact", () => {
    for (const approach of ["", "44", "66"]) {
      const game = GameEngine.resume(catalog, { scenarioId: quest, seed: 1, commands: decodeCommands("1:H03" + approach) });
      const before = game.snapshot();
      const { snapshot, events, spentAction } = game.movePlayer("north");
      expect(events.some((e) => e.type === "MovementBlocked" && e.reason === "entity")).toBe(true);
      expect(spentAction).toBe(false);
      expect(snapshot.player.position).toEqual(before.player.position);
      expect(snapshot.player.facing).toBe("north");
      const route = tapRoute(snapshot, { x: before.player.position.x, y: 2 }, "tile-003");
      expect(route.length).toBeGreaterThan(0);
      expect(route.some((cell) => snapshot.journey!.people.some((p) => p.x === cell.x && p.y === cell.y))).toBe(false);
    }
  });
  it("keeps a merchant solid in town, retaining all stock when swapping with a dungeon merchant", () => {
    const urban = setup([], { floor: { npc: 195 } });
    expect(urban.game.movePlayer("north").spentAction).toBe(false);
    const { game, verify } = setup([], { floor: { npc: 195, peace: false } });
    const p = game.snapshot().journey!.people[0];
    for (let i = 0; i < 20; i++) {
      const [cell] = tapRoute(game.snapshot(), p, "tile-003");
      expect(cell).toBeDefined();
      const before = game.snapshot().player.position;
      const d = directionToward(before, cell)!;
      const s = game.movePlayer(d).snapshot;
      expect(s.player.position).toEqual(cell);
      if (cell.x === p.x && cell.y === p.y) {
        expect(s.journey!.people[0]).toEqual({ ...p, ...before });
        break;
      }
    }
    expect(game.snapshot().player.position).toEqual({ x: p.x, y: p.y });
    verify();
  });
  it("resumes an old overlapping royal audience and a twice-upgraded save", () => {
    expect(priorCatalog(catalog, KINGDOM)).toBeDefined();
    const commands = decodeCommands("1:H03V0008");
    const state = GameEngine.resume(catalog, {
      scenarioId: quest,
      commands,
      seed: 1,
      prior: { hash: KINGDOM, count: commands.length },
    });
    const s = state.snapshot();
    expect(s.turn).toBe(2);
    expect(s.player.position).toEqual({ x: 8, y: 3 });
    expect(s.journey!.people.some((p) => p.x === 8 && p.y === 3)).toBe(false);
    expect(s.journey!.gold).toBe(180);
    expect(s.fullness).toEqual({ value: 100, max: 100 });
    state.wait();
    expect(GameEngine.restore(catalog, state.serialize()).snapshot()).toEqual(state.snapshot());
    const chain = GameEngine.resume(catalog, {
      scenarioId: "scenario-003",
      commands: decodeCommands("1:8wt2"),
      seed: 1,
      prior: { hash: FIELD, kingdomAt: 1, count: 2 },
    });
    expect(GameEngine.restore(catalog, chain.serialize()).snapshot()).toEqual(chain.snapshot());
  });
});
describe("carrying items", () => {
  it("combines partial stacks, keeping the destination and E even if the source disappears", () => {
    const { step, game, doIt, bag, verify, local } = setup([26, 26, 26, 27], {
      change: (e) => (e.id === "item-026" ? { ...e, item: { ...e.item!, count: 56 } } : e),
    });
    step();
    const a = doIt({ type: "MoveItem", from: 0, to: 1 });
    expect(a.spentAction).toBe(false);
    expect(
      bag()
        .map((x) => x.count)
        .slice(0, 3),
    ).toEqual([13, 99, 56]);
    expect(quickShot(a.snapshot)?.slot).toBe(0);
    const b = doIt({ type: "MoveItem", from: 0, to: 2 });
    expect(bagItem(b.snapshot, 0)).toBeUndefined();
    expect(bagItem(b.snapshot, 2)?.count).toBe(69);
    expect(quickShot(b.snapshot)?.slot).toBe(2);
    const c = doIt({ type: "SortBag" });
    expect(quickShot(c.snapshot)?.item.count).toBe(69);
    expect(bag().find((x) => x.definitionId === "item-027")?.count).toBe(local.entities.get("item-027")?.item?.count);
    verify();
  });
  it("allows handling, but no active uses of any sort, until reverting", () => {
    const { game, bag, step, store, doIt, verify } = setup([36, 25, 26, 209, 112, 16, 38, 2]);
    step();
    store(0, 1);
    game.useItem(3);
    expect(game.snapshot().journey?.form).toBe(4);
    game.dropItem(3);
    const before = game.snapshot();
    const rejected: GameCommand[] = [
      { type: "UseFloor" },
      { type: "ThrowFloor" },
      { type: "UseItem", slot: 3 },
      { type: "UseStored", container: 0, index: 0 },
      { type: "SelectAmmo", slot: 1 },
      { type: "Throw", slot: 1 },
      { type: "ImproveItem", tool: 4, target: "weapon" },
      { type: "StoreItem", container: 2, source: 3 },
      { type: "OpenCache" },
    ];
    for (const cmd of rejected) {
      const out = doIt(cmd);
      expect(out.events.some((x) => x.type === "CommandIgnored")).toBe(true);
      expect(out.spentAction).toBe(false);
    }
    expect(bag()).toEqual(before.inventory);
    expect(doIt({ type: "ExchangeFloor", slot: 3 }).spentAction).toBe(false);
    expect(doIt({ type: "PickUp" }).spentAction).toBe(true);
    expect(doIt({ type: "Revert" }).spentAction).toBe(false);
    expect(game.snapshot().journey?.form).toBeUndefined();
    expect(doIt({ type: "UseStored", container: 0, index: 0 }).spentAction).toBe(true);
    verify();
  });
  it("uses contents in a full bag without an intermediate slot, including a stored weapon and tools", () => {
    const { game, step, bag, doIt, store, verify } = setup([36, 25, 38, 2, 1], { bag: 2 });
    step(2);
    store(0, 1);
    step(1);
    store(0, 1);
    step(1);
    store(0, 1);
    step(1);
    expect(bag()).toHaveLength(2);
    const snap = game.snapshot();
    const equipped = snap.equipment.weapon!.id;
    const weapon = { kind: "bag", slot: 0, inside: 1 } as const;
    expect(sourceItem(snap, weapon)?.definitionId).toBe("item-038");
    const a = doIt(useCommand(weapon));
    expect(a.spentAction).toBe(false);
    expect(bag()[0].contents?.[1].id).toBe(equipped);
    const b = doIt(toolCommand({ kind: "bag", slot: 0, inside: 2 }, { kind: "equipment", slot: "weapon" }, false));
    expect(b.spentAction).toBe(true);
    expect(b.snapshot.equipment.weapon?.plus).toBe(1);
    const f = doIt({ type: "UseStored", container: 0, index: 0 });
    expect(f.snapshot.fullness).toEqual({ value: 102, max: 102 });
    expect(bag()[0].contents).toHaveLength(1);
    verify();
  });
  it("uses a staff and ammo underfoot, removes the last stored item and retains the loose quiver", () => {
    const { game, step, bag, doIt, store, verify } = setup([36, 147, 26, 27]);
    step();
    store(0, 1);
    store(0, 1);
    const iron = bag()[1].id;
    game.dropItem(0);
    const use = (index: number) => doIt({ type: "UseStored", container: "floor", index });
    const initial = underfoot(game.snapshot())!.contents![1].count!;
    const ammo = use(1).snapshot;
    expect(quickShot(ammo)?.item.id).toBe(iron);
    expect(underfoot(ammo)?.contents?.[1].count).toBe(initial - 1);
    for (let i = 0; i < 4; i++) use(0);
    expect(underfoot(game.snapshot())?.contents?.length).toBe(1);
    doIt({ type: "TakeItem", container: "floor", index: 0 });
    expect(underfoot(game.snapshot())?.contents).toBeUndefined();
    verify();
  });
});
describe("discovery and merchants", () => {
  it("keeps a Japanese nickname across copies, the floor, storage and new finds until use", () => {
    const {game,step,store,bag,doIt,verify}=setup([36,93,93,93]);
    step(3);
    store(0,1);
    const name = "治療？ 2個🌿";
    const result = doIt({type:"NameItem",source:0,index:0,name});
    expect(result.spentAction).toBe(false);
    expect(bag()[0].contents?.[0].name).toBe("？"+name);
    expect(bag()[1]).toMatchObject({name:"？"+name,unknown:true});
    step(1);
    expect(bag()[2].name).toBe("？"+name);
    game.dropItem(2);
    doIt({type:"NameItem",source:"floor",name:""});
    expect(bag()[1].name).not.toBe("？"+name);
    expect(underfoot(game.snapshot())!.name).toBe(bag()[1].name);
    doIt({type:"NameItem",source:1,name});
    verify();
    const used=doIt({type:"UseStored",container:0,index:0});
    expect(used.events).toContainEqual(expect.objectContaining({type:"ItemIdentified",from:"？"+name,name:"万能の秘薬"}));
    expect(bag()[1].name).toBe("万能の秘薬");
    expect(underfoot(game.snapshot())!.name).toBe("万能の秘薬");
    expect(game.serializableState().nicknames).toBeUndefined();
    expect(doIt({type:"NameItem",source:"floor",name:"秘密"}).events[0].type).toBe("CommandIgnored");
    verify();
  });

  it("identifies a wand even if the aimed line is empty and rejects malformed names", () => {
    const {game,step,bag,doIt,verify}=setup([148]);
    step();
    expect(bag()[0].unknown).toBe(true);
    for (const name of ["A".repeat(17),"\u0000改行","\ud800","  "]) {
      expect(()=>doIt({type:"NameItem",source:0,name})).toThrow();
    }
    expect(()=>decodeCommands("1:N0.3ab")).toThrow();
    const result=game.useItem(0);
    expect(result.events).toContainEqual(expect.objectContaining({type:"ItemIdentified",name:"眠りの杖"}));
    expect(bag()[0].unknown).toBeFalsy();
    expect(bag()[0].charges).toBe(3);
    verify();
  });

  it("uses one pocket per removed stack in every container, including the last one", () => {
    for(const box of [36,208,209,210,211,212,213,214,215,216,217,218]){
      const {step,store,bag,doIt,verify} = setup([box,box===211?26:241]);
      step();
      const size = bag()[0].effect!.amount;
      const start = bag()[1];
      for(let i=0;i<size;i++){
        store(0,1);
        expect(bag()).toHaveLength(1);
        const result = doIt({type:"TakeItem",container:0,index:0});
        expect(result.spentAction).toBe(false);
        if(i<size-1)expect(bag()[0].effect?.amount).toBe(size-i-1);
      }
      expect(bag()).toHaveLength(1);
      expect(bag()[0].id).toBe(start.id);
      if(box===211)expect(bag()[0].count).toBe(start.count! + 5*size);
      expect(doIt({type:"TakeItem",container:0,index:0}).events[0].type).toBe("CommandIgnored");
      verify();
    }
  },20000);

  it("frees the last pocket before checking bag capacity. A failed take costs no pocket", () => {
    const {step,bag,store,doIt,verify}=setup([208,16,16],{bag:2});
    step(2);
    store(0,1);
    step(1);
    expect(doIt({type:"TakeItem",container:0,index:0}).events[0]).toMatchObject({reason:"bag-full"});
    expect(bag()[0].effect?.amount).toBe(2);
    store(0,1);
    doIt({type:"TakeItem",container:0,index:1});
    doIt({type:"TakeItem",container:0,index:0});
    expect(bag().map(i=>i.name)).toEqual(["パン","パン"]);
    verify();
  });

  it("conceals powers and artwork consistently until a scroll, use or shop reveals the whole family", () => {
    const { game, step, doIt, bag, verify } = setup([122, 93, 93, 172, 173]);
    step();
    const before = game.snapshot();
    const [scroll, first, second] = bag();
    expect(first.name.startsWith("？")).toBe(true);
    expect(first.name).toBe(second.name);
    expect(first.unknown).toBe(true);
    expect(first.effect).toBeUndefined();
    expect(first.description).toBeUndefined();
    expect(first.artKey).toEqual(second.artKey);
    expect(describeItem(first)[0]).toContain("正体");
    const drop = dragOperation(before, { kind: "bag", slot: 0 }, { kind: "bag", slot: 1 });
    expect(drop).toMatchObject({ kind: "apply", command: { type: "IdentifyItem", tool: 0, target: 1 } });
    if (drop?.kind !== "apply") throw Error("Missing target");
    const result = doIt(drop.command);
    expect(result.spentAction).toBe(true);
    expect(result.events).toContainEqual(expect.objectContaining({ type: "ItemUsed", itemId: scroll.id, visual: "sight" }));
    expect(
      bag()
        .slice(0, 2)
        .every((i) => i.name === "万能の秘薬" && !i.unknown),
    ).toBe(true);
    expect(game.useItem(2).spentAction).toBe(false);
    expect(bag()[2].name).toBe("風読みの指輪");
    expect(bag()[3].unknown).toBe(true);
    verify();
  });
  it("charges only once per appraisal and sells a worn ring and packed bag at the displayed totals", () => {
    const { game, step, bag, doIt, store, verify } = setup([36, 133, 172], { floor: { npc: 195, npc2: 199 } });
    step();
    store(0, 1);
    for (let i = 0; i < 3; i++) game.movePlayer("west");
    const visit = (action: "appraise" | "sell" | "talk", slot = 0, index = 0) =>
      doIt({ type: "Visit", action, slot, index });
    game.movePlayer("northeast");
    visit("talk", 0, 1);
    expect(game.snapshot().journey?.gold).toBe(180);
    visit("appraise", 1);
    visit("appraise", 1);
    expect(game.snapshot().journey?.gold).toBe(180 - APPRAISAL_PRICE);
    const full = salePrice(bag()[0]);
    const ring = salePrice(bag()[1]);
    expect(full).toBe(65 + 89);
    game.useItem(1);
    expect(game.snapshot().journey?.accessory).toBeTruthy();
    expect(visit("sell", 1).snapshot.journey?.accessory).toBeUndefined();
    expect(visit("sell").snapshot.journey?.gold).toBe(180 - APPRAISAL_PRICE + ring + full);
    expect(bag()).toHaveLength(0);
    verify();
  });
  it("supports the 11 declared powers without farming unlimited refills", () => {
    expect(new Set(catalog.pack.entities.flatMap((e) => (e.item?.storage ? [e.item.storage] : [])))).toEqual(
      new Set(Object.keys(BAGS)),
    );
    const { step, game, bag, store, verify } = setup([208, 93, 209, 241, 16, 16, 16, 214, 38, 216, 133, 215, 147]);
    step();
    const slot = (n: number) => bag().findIndex((i) => i.definitionId === idOf("item", n));
    const use = (n: number, target: number) => store(slot(n), slot(target));
    use(208, 93);
    expect(bag()[0].contents?.[0].name).toBe("万能の秘薬");
    use(209, 241);
    expect(bag()[1].contents?.[0].definitionId).toBe("item-241");
    game.dispatch({ type: "TakeItem", container: 1, index: 0 });
    expect(bag()[1].effect?.amount).toBe(1);
    use(209, 16);
    expect(bag()[1].contents?.[0].definitionId).not.toBe("item-016");
    expect(bag()[1].fuel).toBe(1);
    game.dispatch({ type: "TakeItem", container: 1, index: 0 });
    expect(slot(209)).toBe(-1);
    use(214, 38);
    expect(bag()[slot(214)].contents?.[0].plus).toBe(1);
    use(216, 133);
    expect(new Set(bag()[slot(216)].contents?.map((i) => i.id)).size).toBe(2);
    use(215, 147);
    expect(bag()[slot(215)].contents?.[0].charges).toBe(6);
    verify();
  });
  it("gives recovery and meal bags a cost only when they restore something", () => {
    const { step, game, bag, store, verify, doIt } = setup([210, 217, 16, 16], {
      floor: { peace: false },
      change: (e) =>
        e.id === "player-003" ? { ...e, hungerTurns: 1, regen: 0, stats: { ...e.stats!, hp: 5, maxHp: 35 } } : e,
    });
    step();
    expect(game.snapshot().fullness?.value).toBe(96);
    const before = game.snapshot().turn;
    for (const container of [0, 1]) {
      store(container, 2);
      doIt({ type: "TakeItem", container, index: 0 });
      store(container, 2);
    }
    expect(game.snapshot().turn).toBe(before);
    expect(game.snapshot().player.stats?.hp).toBe(35);
    expect(game.snapshot().fullness?.value).toBe(100);
    expect(bag().map((b) => b.fuel)).toEqual([2, 3]);
    verify();
  });
  it("caps a quiver, sorts arrows in a bag and strengthens gear in the royal case", () => {
    const { step, bag, store, verify } = setup([211, 213, 218, 26, 26, 26, 38], {
      change: (e) => (e.id === "item-026" ? { ...e, item: { ...e.item!, count: 96 } } : e),
    });
    step();
    store(0, 3);
    store(1, 3);
    store(1, 3);
    store(2, 3);
    expect(bag()[0].contents?.[0].count).toBe(99);
    expect(
      bag()[1]
        .contents?.map((i) => i.count)
        .sort((a, b) => b! - a!),
    ).toEqual([99, 93]);
    expect(bag()[2].contents?.[0].plus).toBe(2);
    expect(bag().map((b) => b.fuel)).toEqual([2, undefined, 2]);
    verify();
  });
  it("limits gains in maximum fullness to a byte and uses that limit for subsequent meals", () => {
    const { step, game, verify } = setup([121, 121], {
      change: (e) => (e.id === "player-003" ? { ...e, fullness: 249 } : e),
    });
    step();
    game.useItem(0);
    game.useItem(0);
    expect(game.snapshot().fullness).toEqual({ max: 255, value: 255 });
    verify();
  });
});
describe("affinities and presentations", () => {
  it("purifies a full-health undead despite evasion but still heals the living", () => {
    const run = (enemy: number) => {
      const { game, step, verify } = setup([91], {
        enemy,
        change: (e) =>
          e.id === idOf("enemy", enemy)
            ? { ...e, stats: { ...e.stats!, hp: 500, maxHp: 500 }, speed: 1, evasion: enemy === 6 ? 100 : 0, ai: "guard" }
            : e,
      });
      step();
      const result = game.dispatch({ type: "Throw", slot: 0 });
      verify();
      return result;
    };
    const undead = run(6);
    expect(undead.snapshot.progress.kills).toBe(1);
    expect(undead.events).toContainEqual(expect.objectContaining({ type: "DamageDealt", amount: 500 }));
    const living = run(4);
    expect(living.snapshot.progress.kills).toBe(0);
    expect(living.snapshot.entities.find((e) => e.kind === "enemy")?.stats?.hp).toBe(500);
    expect(elementalDamage(10, affinity("water", { weak: "water" }))).toBe(15);
    expect(elementalDamage(10, affinity("fire", undefined, "fire"))).toBe(10);
    expect(throwSummary(catalog.entities.get("item-091")!.item!, undefined, { undead: true })).toBe("一撃で浄化");
    expect(throwSummary({ category: "ammo", element: "water", attack: 10 }, undefined, { weak: "water" })).toBe(
      "1本で15ダメージ",
    );
  });
  it("assigns every scroll an effect and emits the selected visual even with no hidden traps", () => {
    const scrolls = catalog.pack.entities.filter((e) => e.item?.category === "scroll");
    expect(scrolls).toHaveLength(51);
    expect(scrolls.every((e) => e.item!.visual && Object.hasOwn(VFX, e.item!.visual))).toBe(true);
    const { step, game, verify } = setup([133]);
    step();
    const result = game.useItem(0);
    expect(result.events).toContainEqual(expect.objectContaining({ type: "ItemUsed", visual: "scan" }));
    expect(result.snapshot.latestMessage.text).toContain("罠はない");
    verify();
  });
  it("edits purification separately from element, and rejects retired keys or incompatible effects by row", () => {
    const changed = parseFods(override.text);
    const base = {category:"herb", name:"森の浄水", effect:"heal", amount:30};
    setRow(changed,"items",91,{...base, element:"grass", purify:true});
    setRow(changed,"items",90,{...base, name:"清水", element:"water"});
    setRow(changed,"items",89,{...base, element:"ice"});
    setRow(changed,"items",92,{...base, category:"consumable", purify:true});
    setRow(changed,"items",93,{...base, effect:"haste", purify:true});
    const { catalog: book, report } = loadGameContent(defaults, {...override,text:writeFods(changed)});
    const water = book.entities.get("item-091")!.item!;
    expect(holyWater(water)).toBe(true);
    expect(water.element).toBe("wood");
    expect(holyWater(book.entities.get("item-090")!.item!)).toBe(false);
    for(const id of ["item-089","item-092","item-093"]) {
      expect(report.fallbacks.some(row=>row.id===id)).toBe(true);
      expect(book.entities.get(id)).toEqual(catalog.entities.get(id));
    }
  });
  it("falls back by row when an override gives an impossible affinity or undefined effect", () => {
    const changed = parseFods(override.text);
    setRow(changed, "items", 133, { name: "broken", category: "scroll", effect: "blast", amount: 1, visual: "script" });
    setRow(changed, "enemies", 6, {
      name: "broken",
      maxHp: 1,
      attack: 1,
      defense: 1,
      ai: "guard",
      speed: 1,
      exp: 1,
      weak: "earth",
      resist: "earth",
    });
    setRow(changed, "players", 3, { name: "broken", maxHp: 3, attack: 3, defense: 2, fullness: 256 });
    const { report, catalog: book } = loadGameContent(defaults, { ...override, text: writeFods(changed) });
    for (const id of ["item-133", "enemy-006", "player-003"]) {
      expect(report.fallbacks.some((row) => row.id === id)).toBe(true);
      expect(book.entities.get(id)).toEqual(catalog.entities.get(id));
    }
  });
});
