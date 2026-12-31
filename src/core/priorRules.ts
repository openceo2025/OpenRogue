import type { ContentPack, EntityDefinition, ScenarioDefinition, MapDefinition } from "./types";
import { ContentCatalog } from "./content";
import { contentHash } from "./gameSerialization";
import { beforeMarket } from "./preMarket";
import { beforeRooms } from "./preRooms";
import { beforePhases } from "./prePhases";

// Only the changed fields of shipped data are reversed. Never accept a merely similar
// set of rules: a single different spawn weight can change every item on the floor.
const FIRST = "507d94f7";       // 0.12.0
const CONTINUED = "b2e44aee";  // 0.12.0 weights, already resumed by 0.15.0
const MOBILE = "e4088308";      // 0.15.0
export const KINGDOM = "c7717054";     // 0.17.0
export const FIELD = "7aec40dc";       // 0.16.0
export const DISCOVERY = "d35e3819"; // 0.18.0
export const MARKET = "46c6ae9e"; // 0.19.0
export const ROOMS = "8be7303d"; // 0.20.0
export const PHASES = "8c7443b6"; // 0.21.0
export const FOLIO = "3f564df8"; // 0.22.0
export const CROSSROADS = "21fa2718"; // 0.23.0
const oldChance = [
  0, 0, 0, 20, 10, 10, 20, 25, 0, 0, 20, 0, 0, 0, 20,
  15, 15, 8, 6, 6, 8, 6, 6, 15, 15, 15, 30, 30, 10,
];

/** Undo only the exact published data delta. Keep the player's live inventory, position and RNG
 * when the last recorded action has been replayed under these rules. */
function kingdomCatalog(pack: ContentPack): ContentCatalog | undefined {
  const oldBags = ["木綿の小袋","革の道具袋","旅人の背負い袋","密猟者の鞄","行商の背箱","仕分け袋",
    "銀の保管箱","魔術師の鞄","星屑の袋","月織り袋","王家の宝箱"];
  const entities = pack.entities.map((entity): EntityDefinition => {
    const no = Number(entity.id.slice(-3));
    if (entity.kind === "player" && no >= 3 && no <= 194) return {...entity,fullness:140};
    if (entity.monster) {
      const {element,weak,resist,undead,...monster}=entity.monster;
      return {...entity,monster};
    }
    if (!entity.item) return entity;
    const {alias,element,visual,storage,fuel,capacityGain,...item}=entity.item;
    if (no===122) return {...entity,name:"照明の巻物",item:{...item,effect:{type:"invoke",amount:0},
      program:"use/self/reveal/1",description:"読むと術が発動する。一度きり。"}};
    return {...entity,name:oldBags[no-208] ?? entity.name,item};
  });
  const scenarios = pack.scenarios.map(({unidentified,...s})=>s.id!=="scenario-002" ? s : {...s,
    floors:s.floors.map(f=>({...f,itemSpawns:f.itemSpawns.filter(i=>!["item-122","item-091"].includes(i.definitionId))}))});
  const before = {...pack,entities,scenarios};
  return contentHash(before)===KINGDOM ? new ContentCatalog(before) : undefined;
}

// Reconstruct the anonymous slots of the old 100-row distribution only when both
// fingerprints match. No user workbook is ever rewritten or silently substituted.
function fieldCatalog(pack: ContentPack): ContentCatalog | undefined {
  const number = (row: { id: string }) => Number(row.id.slice(-3));
  const before = (row: { id: string }) => number(row) <= 100;
  const entities = pack.entities.filter(before).map((entity): EntityDefinition => {
    const { id, kind } = entity;
    const n = number(entity);
    const base = { id, kind, artKey: id, blocks: kind !== "item" };
    if (kind === "player" && n > 2) return { ...base, name:"冒険者", stats:{hp:30,maxHp:30,attack:5,defense:1},
      growth:{hp:5,attack:1,defense:0}, regen:5, bagSize:20 };
    if (kind === "enemy" && n > 29) return { ...base, name:"敵"+n, stats:{hp:5,maxHp:5,attack:2,defense:0}, ai:"chaser", speed:1, exp:1 };
    if (kind === "item" && n > 36) return { ...base, name:"道具"+n, item:{category:"consumable",effect:{type:"heal",amount:1}} };
    const { monster, person, ...prev } = entity;
    if (prev.item) {
      const { group, price, ...item } = prev.item;
      return { ...prev, item };
    }
    return prev;
  });
  const maps = pack.maps.filter(before).map((m): MapDefinition => number(m) <= 15 ? m : {
    kind:"rooms", id:m.id, name:"マップ"+number(m), width:30,height:20,rooms:4,floorTileId:"tile-001",wallTileId:"tile-002" });
  const tiles = pack.tiles.filter(before).map(t => number(t) <= 21 ? t : { id:t.id, name:"タイル"+number(t), artKey:t.id, blocks:false });
  const scenarios = pack.scenarios.filter(before).map((s): ScenarioDefinition => number(s) <= 3 ? s : {
    id:s.id, name:"シナリオ"+number(s), objective:"仮のシナリオ：階段を目指そう。", playerDefinitionId:"player-001", goalTileId:"tile-003",
    listed:false, floors:[{mapId:"map-"+s.id.slice(-3), enemies:0, enemySpawns:[], items:0, itemSpawns:[]}] });
  const old = { ...pack, entities, maps, tiles, scenarios, traps:undefined, sounds:undefined, music:undefined };
  return contentHash(old) === FIELD ? new ContentCatalog(old) : undefined;
}

export function priorCatalog(current: ContentCatalog, hash: string): ContentCatalog | undefined {
  const currentHash = contentHash(current.pack);
  if (hash === currentHash) return current;
  if (currentHash === CROSSROADS) {
    // Undo only the published 0.23 delta. The previous floor and wall pairs used the
    // same five themes at 246–255, before those slots became functional terrain.
    const tiles = current.pack.tiles.map(t => {
      const n = Number(t.id.slice(-3));
      if (n !== 3 && n < 246) return t;
      const theme = ["冬空","竜紋","木漏れ日","落日","薄氷"][Math.floor((n-246)/2)];
      return { id:t.id, artKey:t.artKey, name:n===3 ? "階段" : theme + (n%2 ? "の煉瓦" : "敷石"), blocks:n!==3 && n%2===1 };
    });
    const maps = current.pack.maps.map(m => {
      const n = Number(m.id.slice(-3));
      if (m.kind !== "rooms" || !((127<=n && n<=131) || (238<=n && n<=242))) return m;
      const floor = Number(m.floorTileId.slice(-3)) + 64;
      return {...m, floorTileId:"tile-"+floor, wallTileId:"tile-"+(floor+1)};
    });
    const scenarios = current.pack.scenarios.map(s => ({...s, floors:s.floors.map(({dialogues,features,...floor}) => floor)}));
    const earlier = {...current.pack, tiles, maps, scenarios};
    if (contentHash(earlier) !== FOLIO) return;
    return priorCatalog(new ContentCatalog(earlier), hash);
  }
  if (currentHash === FOLIO) {
    // The artwork is presentation only. Reconstruct the two changes to the
    // shipped items, including the unused fourth charge of the old quiver.
    const entities = current.pack.entities.map(e => {
      if (!e.item) return e;
      if (e.id === "item-211") return { ...e, item: { ...e.item, fuel: 4 } };
      const text = e.item.description;
      if (!e.item.imprint || !text?.startsWith("装備を強化し、新しい印を加える。")) return e;
      return { ...e, item: { ...e.item,
        description: text.replace("装備を強化し、新しい印を加える。", "対象にドラッグ。強化し、追加印を付け替える。") } };
    });
    const earlier = { ...current.pack, entities };
    if (contentHash(earlier) !== PHASES) return;
    return priorCatalog(new ContentCatalog(earlier), hash);
  }
  if (currentHash === PHASES && [ROOMS, MARKET, DISCOVERY, KINGDOM, FIELD, FIRST, CONTINUED, MOBILE].includes(hash)) {
    const earlier = beforePhases(current.pack);
    if (contentHash(earlier) !== ROOMS) return;
    return priorCatalog(new ContentCatalog(earlier), hash);
  }
  if (currentHash === ROOMS && [MARKET, DISCOVERY, KINGDOM, FIELD, FIRST, CONTINUED, MOBILE].includes(hash)) {
    const earlier = beforeRooms(current.pack);
    if (contentHash(earlier) !== MARKET) return;
    return priorCatalog(new ContentCatalog(earlier), hash);
  }
  if (currentHash === MARKET && [DISCOVERY, KINGDOM, FIELD, FIRST, CONTINUED, MOBILE].includes(hash)) {
    const earlier=beforeMarket(current.pack);
    if(contentHash(earlier)!==DISCOVERY)return;
    return priorCatalog(new ContentCatalog(earlier),hash);
  }
  if (currentHash === DISCOVERY && [KINGDOM, FIELD, FIRST, CONTINUED, MOBILE].includes(hash)) {
    const kingdom = kingdomCatalog(current.pack);
    return kingdom && priorCatalog(kingdom,hash);
  }
  if (currentHash === KINGDOM && [FIELD, FIRST, CONTINUED, MOBILE].includes(hash)) {
    const field = fieldCatalog(current.pack);
    return field && priorCatalog(field, hash);
  }
  // Do not silently discard a creator's own edits to any of the newly populated slots.
  if (currentHash !== FIELD || ![FIRST, CONTINUED, MOBILE].includes(hash)) return;
  const first = hash !== MOBILE;
  const { pack } = current;
  const entities = pack.entities.map(entity => {
    if (entity.id === "player-002") return { ...entity, bagSize: 6 };
    if (entity.id === "item-002" && entity.item) {
      return { ...entity, item: { ...entity.item, description: "装備している武器を研いで、切れ味を上げる。" } };
    }
    if (entity.id === "item-003" && entity.item) {
      return { ...entity, item: { ...entity.item, description: "身につけている防具に打ち込んで、丈夫にする。" } };
    }
    if (entity.id === "item-035" || entity.id === "item-036") {
      return { ...entity, name: `道具${Number(entity.id.slice(-3))}`, item: { category: "consumable", effect: { type: "heal", amount: 1 } } as const };
    }
    if (entity.kind !== "enemy") return entity;
    const chance = oldChance[Number(entity.id.slice(-3)) - 1];
    if (chance === undefined) return entity;
    return { ...entity, drop: chance && entity.drop ? { ...entity.drop, chance } : undefined };
  });
  const maps = pack.maps.map(map => map.id === "map-014" && map.kind === "fixed"
    ? { ...map, placements: map.placements.slice(0, 10) } : map);
  const scenarios = pack.scenarios.map(scenario => ({
    ...scenario,
    ...(scenario.id === "scenario-003" && { objective: "上に木の矢、下に眠り草。道具を拾い、次の階で敵に投げてみよう。" }),
    floors: scenario.floors.map(floor => ({
      ...floor, dropRate: undefined,
      itemSpawns: floor.itemSpawns.filter(item => {
        const n = Number(item.definitionId.slice(-3));
        return n < (first ? 26 : 35) || n > 36;
      }),
    })),
  }));
  const compatible = { ...pack, entities, maps, scenarios };
  if (contentHash(compatible) !== (first ? CONTINUED : MOBILE)) return;
  return new ContentCatalog(compatible);
}
