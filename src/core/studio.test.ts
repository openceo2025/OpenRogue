import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GameEngine } from "./GameEngine";
import { contentHash } from "./gameSerialization";
import { starterScore } from "./score";
import { commitTile,commitEncounters,commitRecord, editableDrawing, entityCells, exportProject, loadWithAudio, nextFree, numberOf, startProject, StudioIssue, trialContent, type Project, type StudioSources } from "./studio";
import type { EntityKind } from "./types";
import { parseFods, writeFods } from "./workbook/fods";
import { recordId } from "./workbook/records";
import { setFloor, setRow } from "./workbook/edit";
import { loadGameContent } from "./content";

const sources: StudioSources = {
  defaults: { text: readFileSync("public/content/default/default.fods", "utf8"), source: "default.fods", baseUrl: "content/default/" },
  override: { text: readFileSync("public/content/override/override.fods", "utf8"), source: "override.fods", baseUrl: "content/override/" },
};

function clone(project: Project, kind: EntityKind, no: number, fields = {}) {
  const donor = project.content.catalog.entities.get(recordId(kind, no))!;
  const n = nextFree(project, kind)!;
  expect(n).toBeGreaterThan(no === 1 ? 1 : 0);
  const id = recordId(kind, n);
  const art = project.content.catalog.pack.art[donor.artKey];
  const drawing = editableDrawing(art, project.palette);
  return { id, project: commitRecord(project, { kind, number: n, cells: { ...entityCells(donor), ...fields }, drawing }) };
}

describe("the workbook-backed creator studio", () => {
  it("round trips attack shapes, innate and tool seals, a lockpicker and the floor's shop and vault", () => {
    let project = startProject(sources);
    for (const [kind, number, changes] of [
      ["item", 37, { pattern:"circle", seal:"drain", element:"metal" }],
      ["item", 195, { imprint:"quick" }],
      ["item", 239, { program:"use/self/curse/1" }],
      ["player", 3, { lockpick:true }],
    ] as const) {
      const def = project.content.catalog.entities.get(recordId(kind,number))!;
      project = commitRecord(project, { kind, number, cells: { ...entityCells(def), ...changes } });
    }
    const id = "scenario-004";
    const original = project.content.catalog.scenarios.get(id)!.floors;
    const { enemies, items, enemySpawns, itemSpawns } = original[3];
    project = commitEncounters(project,id,4,4,{ enemies, items:items+1, enemySpawns, itemSpawns });
    const { content } = startProject(sources,exportProject(project));
    const { catalog } = content;
    expect(content.report.fallbacks).toEqual([]);
    expect(catalog.entities.get("item-037")?.item).toMatchObject({pattern:"circle",seal:"drain",element:"metal"});
    expect(catalog.entities.get("item-195")?.item?.imprint).toBe("quick");
    expect(catalog.entities.get("item-239")?.item?.program).toBe("use/self/curse/1");
    expect(catalog.entities.get("player-003")?.person?.lockpick).toBe(true);
    const edited=catalog.scenarios.get(id)!.floors;
    expect(edited[3]).toEqual({...original[3],items:items+1});
    expect(edited[3].vault).toBe(true);
    expect(edited.filter(f=>f.assistant)).toEqual(original.filter(f=>f.assistant));
    expect(edited[1].wares).toEqual(original[1].wares);
  });

  it("falls back by record for invalid equipment, bad keepers and malformed displays", () => {
    const read=(book:ReturnType<typeof parseFods>)=>loadGameContent(sources.defaults,{...sources.override!,text:writeFods(book)});
    const book=parseFods(sources.override!.text);
    setRow(book,"items",37,{name:"違反",category:"weapon",attack:1,seal:"sturdy"});
    setRow(book,"items",13,{name:"盾",category:"armor",defense:1,pattern:"spear"});
    setRow(book,"items",10,{name:"試作の剣",category:"weapon",attack:5,pattern:"twin"});
    setRow(book,"players",195,{...entityCells(startProject(sources).content.catalog.entities.get("player-195")!),
      role:"villager",pass:undefined,special:undefined,stock:undefined});
    setFloor(book,2,1,{cells:{map:1,enemies:0,items:0,shop:3,wares:"16,35"}});
    setFloor(book,3,1,{cells:{map:1,enemies:0,items:0,shop:195,wares:"16,16"}});
    const {catalog,report}=read(book);
    const rejected=report.fallbacks.map(f=>f.id);
    expect(rejected).toEqual(["item-013","item-037","player-195","scenario-002-floors","scenario-003-floors"]);
    expect(report.fallbacks.every(f=>f.issues[0].cell)).toBe(true);
    expect(catalog.entities.get("item-037")?.item?.pattern).toBe("spear");
    expect(catalog.entities.get("item-010")?.name).toBe("試作の剣");
    expect(catalog.entities.get("player-195")?.person?.role).toBe("merchant");
    expect(catalog.scenarios.get("scenario-002")?.floors).toHaveLength(99);
  });

  it("keeps a floor's drop rate when an encounter edit copies the whole scenario to an old override", () => {
    const book = parseFods(sources.override!.text);
    const floors = book.sheets.find(sheet => sheet.name === "floors")!;
    floors.rows = [["scenario", "floor", "map", "enemies", "items"]];
    const project = startProject(sources, writeFods(book));
    const scenario = "scenario-003";
    const [room, fight] = project.content.catalog.scenarios.get(scenario)!.floors;
    expect(fight.dropRate).toBe(100);
    const edited = commitEncounters(project, scenario, 1, 1, room);
    const reread = startProject(sources, exportProject(edited));
    expect(reread.content.catalog.scenarios.get(scenario)!.floors).toEqual([room, fight]);
  });

  it("keeps the attack and stack size when copying ammunition into an exported workshop", () => {
    const base = startProject(sources);
    const arrows = clone(base, "item", 26, { count: 9, attack: 7 });
    const roundTrip = startProject(sources, exportProject(arrows.project));
    expect(roundTrip.content.catalog.entities.get(arrows.id)?.item).toMatchObject({category: "ammo", count: 9, attack: 7});
    expect(entityCells(roundTrip.content.catalog.entities.get(arrows.id)!)).toMatchObject({count: 9, attack: 7});
  });
  it("exports a visually changed tile, spawns the chosen enemy in the changed floor range, and loads the composed BGM",()=>{
    const base=startProject(sources);
    const old=base.content.catalog.pack.art["tile-001"];
    const drawing=editableDrawing(old,base.palette);
    drawing.frames[0][0][0]=undefined;
    const art=commitTile(base,1,drawing);
    expect(art.content.catalog.pack.art["tile-001"].frames[0][0][0]).toBe(0);
    expect(art.content.catalog.tiles.get("tile-001")?.blocks).toBe(false);
    const scenario="scenario-002";
    const project=commitEncounters(art,scenario,2,4,{enemies:2,items:1,enemySpawns:[{definitionId:"enemy-004",weight:23}],itemSpawns:[{definitionId:"item-004",weight:9}]});
    const actual=startProject(sources,exportProject(project));
    const floors=actual.content.catalog.scenarios.get(scenario)!.floors;
    expect(floors).toHaveLength(99);
    expect(floors[0]).toEqual(base.content.catalog.scenarios.get(scenario)!.floors[0]);
    expect(floors[4]).toEqual(base.content.catalog.scenarios.get(scenario)!.floors[4]);
    expect(floors[1].enemySpawns).toEqual([{definitionId:"enemy-004",weight:23}]);
    const trial=trialContent(actual,{scenario,floor:4,player:"player-001",enemy:"enemy-001",item:"item-001",seed:42,score:starterScore()});
    const hero=new GameEngine(trial.catalog,scenario,{seed:42}).snapshot();
    expect(hero.entities.filter(e=>e.kind==="enemy").map(e=>e.definitionId)).toEqual(["enemy-004","enemy-004"]);
    expect(hero.entities.filter(e=>e.kind==="item").map(e=>e.definitionId)).toEqual(["item-004"]);
    const pack=trial.catalog.pack;
    expect(pack.audio[pack.bgmKey!].url.startsWith("data:audio/wav;base64,UklGR")).toBe(true);
    expect(base.content.catalog.pack.bgmKey).not.toBe(pack.bgmKey);
  });
  it("validates a clone, round trips as FODS, and changes real combat, pickups, and item effects", () => {
    const base = startProject(sources);
    const hero = clone(base, "player", 1, { name: "夜警", maxHp: 45, attack: 18, regen: 0, weapon: undefined });
    const foe = clone(hero.project, "enemy", 4, { name: "試作スライム", maxHp: 3, attack: 1, ai: "guard" });
    const item = clone(foe.project, "item", 4, { name: "命の果実", effect: "maxHpUp", amount: 22 });
    const fromFile = startProject(sources, exportProject(item.project));
    expect(contentHash(fromFile.content.catalog.pack)).toBe(contentHash(item.project.content.catalog.pack));
    expect(fromFile.content.catalog.entities.get(item.id)?.item?.effect).toEqual({ type: "maxHpUp", amount: 22 });
    expect(nextFree(fromFile, "item")).not.toBe(numberOf(item.id));
    expect(base.content.catalog.entities.get("player-001")?.stats?.maxHp).toBe(32);
    expect(loadWithAudio(sources).catalog.pack).toEqual(base.content.catalog.pack);
    const trial = { player: hero.id, enemy: foe.id, item: item.id, seed: 42 };
    const started = trialContent(fromFile, trial);
    const engine = new GameEngine(started.catalog, started.catalog.pack.entryScenarioId, { seed: trial.seed });
    const same = new GameEngine(started.catalog, started.catalog.pack.entryScenarioId, { seed: trial.seed });
    expect(engine.snapshot()).toEqual(same.snapshot());
    expect(engine.snapshot().player).toMatchObject({ name: "夜警", stats: { hp: 45, attack: 18 } });
    expect(engine.snapshot().entities).toEqual(expect.arrayContaining([expect.objectContaining({ name: "試作スライム", stats: expect.objectContaining({ hp: 3 }) })]));
    engine.dispatch({ type: "Turn", direction: "north" });
    expect(engine.attack().events.some((event) => event.type === "ActorDefeated")).toBe(true);
    const picked = engine.movePlayer("southwest").snapshot.inventory[0];
    expect(picked).toMatchObject({ definitionId: item.id, name: "命の果実" });
    const used = engine.dispatch({ type: "UseItem", slot: 0 });
    expect(used.snapshot.player.stats?.maxHp).toBe(67);
    expect(used.snapshot.inventory).toHaveLength(0);
  });

  it("preserves the original borrowing rule for stats-only edits and independently paints copies", () => {
    const base = startProject(sources);
    const borrowed = base.content.catalog.entities.get("enemy-009")!;
    const changed = commitRecord(base, { kind: "enemy", number: 9, cells: { ...entityCells(borrowed), name: "色違いガサゴソ" } });
    expect(changed.content.catalog.pack.art[borrowed.artKey]).toEqual(base.content.catalog.pack.art[borrowed.artKey]);
    const next = clone(changed, "enemy", 9);
    const donor = base.content.catalog.pack.art[borrowed.artKey];
    expect(next.project.content.catalog.pack.art[next.id]).toEqual(donor);
    const paint = editableDrawing(donor, next.project.palette);
    paint.frames[0][0][0] = next.project.palette.keys().next().value;
    const custom = next.project.content.catalog.entities.get(next.id)!;
    const saved = commitRecord(next.project, { kind: "enemy", number: numberOf(next.id), cells: entityCells(custom), drawing: paint });
    const art = saved.content.catalog.pack.art[next.id];
    expect(art.frames[0][0][0]).toBeGreaterThan(0);
    expect(saved.content.catalog.pack.art[borrowed.artKey]).toEqual(donor);
  });

  it("keeps an enemy's hit chances when its row is edited or copied, and can change them", () => {
    const base = startProject(sources);
    const bat = [...base.content.catalog.entities.values()].find((e) => e.kind === "enemy" && e.accuracy !== undefined && e.evasion !== undefined)!;
    const renamed = commitRecord(base, { kind: "enemy", number: numberOf(bat.id), cells: { ...entityCells(bat), name: "改名した敵" } });
    expect(renamed.content.catalog.entities.get(bat.id)).toMatchObject({ name: "改名した敵", accuracy: bat.accuracy, evasion: bat.evasion });
    const copy = clone(renamed, "enemy", numberOf(bat.id));
    expect(copy.project.content.catalog.entities.get(copy.id)).toMatchObject({ accuracy: bat.accuracy, evasion: bat.evasion });
    const sure = commitRecord(base, { kind: "enemy", number: numberOf(bat.id), cells: { ...entityCells(bat), accuracy: undefined, evasion: 30 } });
    expect(sure.content.catalog.entities.get(bat.id)?.accuracy).toBeUndefined();
    expect(sure.content.catalog.entities.get(bat.id)?.evasion).toBe(30);
  });

  it("rejects invalid rows and references without changing a previously valid project", () => {
    const project = startProject(sources);
    const hero = project.content.catalog.entities.get("player-001")!;
    const before = project.text;
    expect(() => commitRecord(project, { kind: "player", number: 1, cells: { ...entityCells(hero), maxHp: 0 } })).toThrow(StudioIssue);
    expect(() => commitRecord(project, { kind: "player", number: 1, cells: { ...entityCells(hero), weapon: 1 } })).toThrow(StudioIssue);
    // Changing a starting weapon into a potion rejects the whole edit instead of silently falling back.
    expect(() => commitRecord(project, { kind: "item", number: 9, cells: { name: "薬", category: "consumable", effect: "heal", amount: 2 } })).toThrow(StudioIssue);
    expect(project.text).toBe(before);
    expect(project.content.catalog.entities.get(hero.id)).toEqual(hero);
  });

  it("imports valid other sheets unchanged and rejects a damaged workbook, game/audio settings, or oversized expansions", () => {
    const project = startProject(sources);
    const book = parseFods(project.text);
    book.sheets.find((sheet) => sheet.name === "palette")?.rows.push(["z9", "#ffeeaa"]);
    const imported = startProject(sources, writeFods(book));
    expect(imported.palette.get("z9")).toBe("#ffeeaa");
    const roundTrip = startProject(sources, exportProject(imported));
    expect(roundTrip.palette.get("z9")).toBe("#ffeeaa");
    expect(() => startProject(sources, "<!DOCTYPE broken>")).toThrow(StudioIssue);
    book.sheets.push({ name: "game", rows: [["title", "別の作品"]] });
    expect(() => startProject(sources, writeFods(book))).toThrow(/game シート/);
    const giant = project.text.replace("<table:table-row>", '<table:table-row table:number-rows-repeated="1000">')
      .replace("<table:table-cell office:value-type", '<table:table-cell table:number-columns-repeated="400" office:value-type');
    expect(giant).not.toBe(project.text);
    expect(() => startProject(sources, giant)).toThrow(StudioIssue);
    expect(() => startProject(sources, " ".repeat(2_000_001))).toThrow(/2MB/);
  });

  it("keeps the 99-floor rules, edits only the selected trial player, and rejects invalid seeds", () => {
    const project = startProject(sources);
    const player = clone(project, "player", 1, { maxHp: 96 });
    const trial = { player: player.id, enemy: "enemy-001", item: "item-001", seed: 42, scenario: "scenario-002" };
    const content = trialContent(player.project, trial);
    expect(content.catalog.scenarios.get("scenario-002")?.floors).toHaveLength(99);
    expect(content.catalog.scenarios.get("scenario-002")?.playerDefinitionId).toBe(player.id);
    expect(player.project.content.catalog.scenarios.get("scenario-002")?.playerDefinitionId).toBe("player-001");
    expect(() => trialContent(player.project, { ...trial, seed: Number.NaN })).toThrow(StudioIssue);
  });
});
