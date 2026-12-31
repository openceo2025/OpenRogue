import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { slotOfIndex } from "./inventory";
import { displace } from "./effects";
import { visibleFlight } from "./throwing";
import { CROSSROADS, FOLIO, PHASES, priorCatalog } from "./priorRules";
import { contentHash } from "./gameSerialization";
import { guardCell } from "./shopRoom";
import { GameEngine } from "./GameEngine";
import { ContentCatalog, loadGameContent } from "./content";
import { dialogueText, readDialogue } from "./dialogue";
import { travelTo, destination, featureText, readFeatures } from "./terrain";
import { decodeCommands, encodeCommands } from "./commandCode";
import { parseFods, writeFods } from "./workbook/fods";
import { playRun } from "./playtestBot";
import { setDialogue, dialogueSource, setRow } from "./workbook/edit";
import { commitDialogue, commitEncounters, commitTile, exportProject, startProject, trialContent } from "./studio";

const source = (name:string) => ({source:name+".fods", baseUrl:"content/"+name+"/",
  text:readFileSync("public/content/"+name+"/"+name+".fods","utf8")});
const defaults = source("default"), override = source("override");
const campaign = "scenario-004";
let catalog: ContentCatalog;
beforeAll(() => {catalog = loadGameContent(defaults,override).catalog;},20000);
const example = "1 食料は足りているかい？\n> ほしい | 2 | item 16\n> 足りている | 3\n2 さあ、どうぞ。\n3 道に迷ったら戻っておいで。";
const play = (book:ContentCatalog, code:string, scenarioId=campaign) =>
  GameEngine.resume(book,{scenarioId,seed:1,commands:decodeCommands("1:"+code)});
function restored(c:ContentCatalog, game:GameEngine) {
  expect(decodeCommands(encodeCommands(game.commandHistory()))).toEqual(game.commandHistory());
  expect(GameEngine.restore(c,game.serialize()).serializableState()).toEqual(game.serializableState());
  expect(GameEngine.replay(c,game.serializeReplay()).engine.snapshot()).toEqual(game.snapshot());
}
describe("branching dialogue data", () => {
  it("round trips the bounded language without executing text", () => {
    expect(dialogueText(readDialogue("# test\n"+example))).toBe(example);
    expect(readDialogue("1 <script>hello</script>")[0].text).toBe("<script>hello</script>");
    for (const bad of ["1 a\n> b | 1 | item 1","1 a\n> b | 2","1 a\n2 b","1 a\n> b | 2 | eval 3\n2 ok",
      "1 a\n> b | 2 | item 256\n2 ok","1 a\n> b | 2 | gold 0\n2 ok","1 a\n1 b", "1 a\n> b | 2\n> b | 3\n2 c\n3 d"])
      expect(()=>readDialogue(bad)).toThrow();
  });
  it("falls back per floor and speaker and locates a bad script", () => {
    const book = parseFods(override.text);
    setDialogue(book,4,1,199,"1 旅立ち\n> 話す | 4");
    setDialogue(book,4,1,202,example);
    setDialogue(book,4,1,201,"1 その階にいない");
    const result=loadGameContent(defaults,{...override,text:writeFods(book)});
    expect(result.report.fallbacks).toHaveLength(2);
    const rejected=result.report.fallbacks.find(f=>f.id==="dialogue-4-1-199");
    expect(rejected?.issues[0]).toMatchObject({workbook:"override.fods",sheet:"dialogues",cell:"D2"});
    const area=result.catalog.scenarios.get(campaign)!.floors[0];
    expect(area.dialogues?.[202]).toEqual(readDialogue(example));
    expect(area.dialogues?.[199]).toEqual(catalog.scenarios.get(campaign)!.floors[0].dialogues?.[199]);
  });
  it("writes an override and plays both branches without duplicating a reward on a stale tap or restore",()=>{
    const sources={defaults,override};
    const original=startProject(sources);
    const draft=commitDialogue(original,campaign,1,199,example);
    const book=startProject(sources,exportProject(draft)).content.catalog;
    const yes=play(book,"V000Y000");
    expect(yes.snapshot().journey?.local[0].speech).toBe("さあ、どうぞ。");
    const items=yes.snapshot().inventory.map(i=>i.id);
    expect(items.some(id=>id.startsWith("item-016#"))).toBe(true);
    const stale=yes.dispatch({type:"Reply",index:0,line:1,answer:0});
    expect(stale.events.some(e=>e.type==="CommandIgnored")).toBe(true);
    expect(stale.snapshot.inventory.map(i=>i.id)).toEqual(items);
    expect(stale.snapshot.turn).toBe(1);
    const no=play(book,"V000Y001").snapshot();
    expect(no.journey?.local[0].speech).toBe("道に迷ったら戻っておいで。");
    expect(no.inventory).toHaveLength(items.length-1);
    restored(book,yes);
    expect(original.content.catalog.scenarios.get(campaign)!.floors[0].dialogues?.[199]).not.toEqual(readDialogue(example));
  },15000);
});
describe("floor links",()=>{
  it("handles forward, backward, absolute and final exits with safe bounds",()=>{
    expect(travelTo(destination("by +2")!,1,3)).toBe(3);
    expect(travelTo(destination("-2")!,3,3)).toBe(1);
    expect(travelTo(destination("to 255")!,1,255)).toBe(255);
    expect(travelTo("+1",3,3)).toBe(0);
    expect(travelTo("exit",2,3)).toBe(0);
    for (const t of ["+2","to 3","-3","to 4","-255"]) expect(travelTo(t,3,3)).toBeUndefined();
    for (const t of ["+0","to 256","1e2","*","to -1"]) expect(destination(t)).toBeUndefined();
    for (const placement of ["246@4,2; 248@6,7","247; 255"]) expect(featureText(readFeatures(placement))).toBe(placement);
  });
});

const practice = "scenario-003";
const issued = "H03V000Y000Y010";
const toTown = "22222>";
const back = "2444444>";
describe("persistent branches and travel", () => {
  it("requires a visit and lets a player with a full bag free a slot and retry", () => {
    const pack = catalog.pack;
    const hero = catalog.scenarios.get(campaign)!.playerDefinitionId;
    const c = new ContentCatalog({...pack,entities:pack.entities.map(e=>e.id===hero ? {...e,bagSize:1}:e)});
    const game = play(c,"");
    expect(game.dispatch({type:"Reply", index:0, line:1, answer:0}).events.some(e=>e.type==="CommandIgnored")).toBe(true);
    for (const cmd of decodeCommands("1:V000Y000Y010")) game.dispatch(cmd);
    const full = game.snapshot();
    expect(full.latestMessage.text).toContain("いっぱい");
    expect(full.journey?.people[0].line).toBe(2);
    game.dispatch({type:"DropItem",slot:slotOfIndex(full,0)});
    const retry = game.dispatch({type:"Reply",index:0,line:2,answer:0}).snapshot;
    expect(retry.inventory.map(i=>i.name)).toEqual(["パン"]);
    expect(retry.journey?.people[0].line).toBe(4);
    restored(c,game);
  });
  it("keeps the original people, stock, position and floor loot across a return and a replay", () => {
    const game = play(catalog,issued + toTown + back);
    const again = game.snapshot();
    expect(again.floor).toBe(1);
    expect(again.player.position).toEqual({x:8,y:9});
    expect(again.journey?.people[0].line).toBe(4);
    const paused = game.serializableState().visits![2];
    expect(paused.entities.every(e=>e.kind!=="player")).toBe(true);
    expect(paused.local?.shop?.goods.length).toBeGreaterThan(0);
    restored(catalog,game);
    const loaded=GameEngine.restore(catalog,game.serialize());
    for (const c of decodeCommands("1:88888V000Y010"+toTown)) loaded.dispatch(c);
    const town = loaded.snapshot();
    expect(town.floor).toBe(2);
    expect(town.player.position).toEqual({x:2,y:7});
    expect(town.journey?.shop?.goods).toEqual(paused.local!.shop!.goods);
    expect(town.journey?.gold).toBe(180);
    expect(town.inventory.map(i=>i.id)).toEqual(again.inventory.map(i=>i.id));
    restored(catalog,loaded);
  });
  it("lets separate stairs choose a destination on the same floor", () => {
    expect(play(catalog,toTown).snapshot().floor).toBe(2);
    expect(play(catalog,"6666222>").snapshot().floor).toBe(3);
    expect(play(catalog,"888866>",practice).snapshot().floor).toBe(2);
  });
  it("round-trips the Calc fixture and uses its actual override in play", () => {
    const text=readFileSync("src/core/workbook/fixtures/crossroads-calc.fods","utf8");
    const patched=loadGameContent(defaults,{...override,text});
    expect(patched.report.fallbacks).toEqual([]);
    expect(patched.report.overrides).toEqual(["dialogue-4-1-199","scenario-003-floors","tile-247"]);
    const fromCalc = play(patched.catalog,"V000Y0006666222>");
    expect(fromCalc.snapshot().floor).toBe(4);
    expect(fromCalc.snapshot().journey?.gold).toBe(257);
    expect(patched.catalog.scenarios.get(practice)?.floors[0].features).toHaveLength(8);
    const again=loadGameContent(defaults,{...override,text:writeFods(parseFods(text))});
    expect(contentHash(again.catalog.pack)).toBe(contentHash(patched.catalog.pack));
    restored(again.catalog,fromCalc);
  },15000);
  it("limits both formatted input and normalized workbook data",()=>{
    const sources={defaults,override};
    const xml=readFileSync("src/core/workbook/fixtures/crossroads-calc.fods","utf8");
    const styled=xml.replace("<office:document", "<!--"+"x".repeat(2_000_001)+"--><office:document");
    expect(startProject(sources,styled).content.report.overrides).toHaveLength(3);
    expect(()=>startProject(sources," ".repeat(3_000_001))).toThrow(/3MB/);
    const large=parseFods(xml);
    large.sheets.push({name:"_memo",rows:Array.from({length:2100},()=>["x".repeat(972)])});
    expect(()=>startProject(sources,writeFods(large))).toThrow(/2MB/);
  });
  it("upgrades an old project through the editor without changing unrelated rows or its normal save",()=>{
    const old=parseFods(override.text);
    old.sheets=old.sheets.filter(s=>s.name!=="dialogues");
    const floorHeader=old.sheets.find(s=>s.name==="floors")!.rows[0];
    floorHeader.splice(floorHeader.indexOf("features"),1);
    const tileHeader=old.sheets.find(s=>s.name==="tiles")!.rows[0];
    tileHeader.splice(tileHeader.indexOf("terrain"),5);
    const retained=["other","未知の列","☆"];
    old.sheets.push({name:"_memo",rows:[retained]});
    const start=startProject({defaults,override},writeFods(old));
    const project=commitDialogue(start,campaign,1,199,example);
    const tiles=commitTile(project,247,undefined,{name:"銀の階段",terrain:"stairs",carry:"empty",toFloor:"to 4",blocks:false,blocksThrow:true});
    const rooms=commitEncounters(tiles,campaign,1,1,{features:[{tileId:"tile-247",at:{x:11,y:7}}]});
    const result=startProject({defaults,override},exportProject(rooms));
    expect(result.book.sheets.find(s=>s.name==="_memo")?.rows[0]).toEqual(retained);
    expect(result.content.catalog.scenarios.get(campaign)!.floors.slice(1)).toEqual(catalog.scenarios.get(campaign)!.floors.slice(1));
    const test=trialContent(result,{scenario:campaign,floor:1,player:"player-003",item:"item-001",enemy:"enemy-001",seed:42});
    const game=play(test.catalog,"666222");
    const s=game.snapshot();
    expect(s.stairTarget).toBe(4);
    expect(s.stairBlock).toContain("バッグ");
    expect(game.dispatch({type:"Descend"}).snapshot.floor).toBe(1);
    game.dispatch({type:"DropItem",slot:slotOfIndex(s,0)});
    expect(game.dispatch({type:"Descend"}).snapshot.floor).toBe(4);
    const town=trialContent(result,{scenario:campaign,floor:2,player:"player-003",item:"item-001",enemy:"enemy-001",seed:42});
    expect(play(town.catalog,back).snapshot().floor).toBe(1);
    expect(start.content.catalog.tiles.get("tile-247")?.toFloor).toBe("+2");
  },20000);
});
describe("terrain and collision",()=>{
  it("uses the same independent mask for preview, projectiles and knockback over a water channel",()=>{
    const code="Z94Z044444";
    const game=play(catalog,code,practice);
    const atWater=game.snapshot().player.position;
    expect(atWater).toEqual({x:2,y:6});
    expect(game.movePlayer("north").snapshot.player.position).toEqual(atWater);
    const path=[{x:2,y:5},{x:2,y:4}];
    expect(visibleFlight(game.snapshot(),"north").path).toEqual(path);
    game.turn("north");
    const flight=game.dispatch({type:"ThrowHand"});
    expect(flight.events.find(e=>e.type==="ItemThrown")).toMatchObject({path,end:path[1]});
    restored(catalog,game);
    const thrown=play(catalog,code,practice);
    const w=thrown["world"]();
    displace(w,w.player,{x:2,y:7},1,[]);
    expect(w.player.position).toEqual(atWater);
    displace(w,w.player,{x:2,y:7},2,[]);
    expect(w.player.position).toEqual(path[1]);
    const barrier=play(catalog,code,practice);
    const world=barrier["world"]();
    world.state.map.cells[5][2]="tile-002";
    displace(world,world.player,{x:2,y:7},2,[]);
    expect(world.player.position).toEqual(atWater);
  });
  it("applies configured impact and poison duration exactly once per turn",()=>{
    const fire=play(catalog,"66666",practice).movePlayer("south");
    expect(fire.snapshot.latestMessage.text).toMatch(/マグマ.*10/);
    const poison=play(catalog,"444442",practice);
    const first=poison.snapshot();
    expect(first.player.poisonUntil).toBe(first.turn+1);
    restored(catalog,poison);
    const result=GameEngine.restore(catalog,poison.serialize());
    expect(result.wait().snapshot.latestMessage.text).toMatch(/毒.*2/);
    expect(result.wait().snapshot.player.poisonUntil).toBeUndefined();
    expect(result.wait().events.some(e=>e.type==="DamageDealt")).toBe(false);
    restored(catalog,result);
  });
});
describe("0.22 rules boundary",()=>{
  it("checks the original save before changing the map, and retains an older prefix",()=>{
    expect(contentHash(catalog.pack)).toBe(CROSSROADS);
    const old=priorCatalog(catalog,FOLIO)!;
    expect(contentHash(old.pack)).toBe(FOLIO);
    const current=new GameEngine(old,campaign,{seed:1},false,false,false,false,false,true);
    for(const c of decodeCommands("1:H03V00022222>888")) current.dispatch(c);
    const saved={...current.toSave(),engineVersion:"0.22.0"};
    const game=GameEngine.restore(catalog,saved);
    const s=game.snapshot(), r=s.journey!.shop!;
    expect(s.turn).toBe(10);
    expect(s.journey?.gold).toBe(180);
    expect(s.map.cells[7][2]).toBe("tile-246");
    expect(game.priorRules()).toEqual({hash:FOLIO,count:saved.commands.length});
    const earlier=GameEngine.restore(catalog,{...saved,prior:{hash:PHASES,count:3}});
    expect(earlier.priorRules()?.folioAt).toBe(3);
    restored(catalog,earlier);
    const pay=game.dispatch({type:"PickUp"}).snapshot;
    expect(pay.journey?.people[r.staff[0]]).toMatchObject(guardCell(r,r.door));
    restored(catalog,game);
    expect(()=>GameEngine.restore(catalog,{...saved,state:{...saved.state,turn:99}})).toThrow(/does not match/);
    expect(()=>GameEngine.restore(catalog,{...saved,contentHash:"deadbeef"})).toThrow();
    expect(()=>GameEngine.resume(catalog,{...saved,prior:{hash:FOLIO,count:2,folioAt:3}})).toThrow(/boundary/);
  });
});

describe("the first ferry example",()=>{
  const exampleText=readFileSync("docs/examples/first-ferry.fods","utf8");
  const id="scenario-005";
  it("plays a nonlinear 1 → 3 → 2 → 4 journey from an ordinary override",()=>{
    const example=startProject({defaults,override},exampleText);
    expect(dialogueSource(example.book,5,1,199)).toContain("# 呼びかけ");
    const c=example.content.catalog;
    const walk=play(c,"V000Y001"+toTown.repeat(4),id);
    expect(walk.snapshot().status).toBe("won");
    expect(walk.snapshot().journey?.gold).toBe(220);
    expect(walk.snapshot().latestMessage.text).toContain("一番鐘");
    restored(c,walk);
    const auto=playRun(c,id,1,120).result;
    expect(auto.status).toBe("won");
    expect(auto.arrivals.map(a=>a.floor)).toEqual([1,3,2,4]);
  });
  it("rejects a closed route without breaking a different adventure",()=>{
    const book=parseFods(exampleText);
    const sheet=book.sheets.find(s=>s.name==="floors")!;
    sheet.rows[4][sheet.rows[0].indexOf("features")]="246@8,11; 246@2,7";
    const result=loadGameContent(defaults,{...override,text:writeFods(book)});
    const f=result.report.fallbacks.find(r=>r.id===id+"-floors")!;
    expect(f.issues[0]).toMatchObject({workbook:"override.fods",sheet:"floors",cell:expect.any(String),message:expect.stringContaining("no route")});
    expect(result.catalog.scenarios.get(id)?.floors).toEqual(catalog.scenarios.get(id)!.floors);
    expect(result.catalog.scenarios.get(campaign)).toEqual(catalog.scenarios.get(campaign));
  });
  it("reports only the bad destination on its tile and preserves another edited exit",()=>{
    const book=parseFods(override.text);
    for(const no of [246,247])setRow(book,"tiles",no,{name:"城へ戻る",blocks:false,terrain:"stairs",toFloor:"by -1",carry:"free"});
    const result=loadGameContent(defaults,{...override,text:writeFods(book)});
    expect(result.report.overrides).toEqual(["tile-246"]);
    expect(result.report.fallbacks).toHaveLength(1);
    expect(result.report.fallbacks[0].issues[0]).toMatchObject({workbook:"override.fods",sheet:"tiles",cell:"I3"});
    expect(result.catalog.tiles.get("tile-247")?.toFloor).toBe("+2");
    expect(result.catalog.tiles.get("tile-246")?.name).toBe("城へ戻る");
  });
  it("decodes the whole reply range and rejects malformed indexes",()=>{
    const valid = [{type:"Reply" as const,index:7,line:32,answer:3}];
    expect(decodeCommands(encodeCommands(valid))).toEqual(valid);
    for(const input of ["Y800","Y0w0","Y004","Y00","Y0-0"])expect(()=>decodeCommands("1:"+input)).toThrow();
  });
});
