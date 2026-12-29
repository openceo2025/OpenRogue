import type { ContentPack, EntityDefinition, ScenarioDefinition, MapDefinition } from "./types";
import { ContentCatalog } from "./content";
import { contentHash } from "./gameSerialization";

// Only the changed fields of shipped data are reversed. Never accept a merely similar
// set of rules: a single different spawn weight can change every item on the floor.
const FIRST = "507d94f7";       // 0.12.0
const CONTINUED = "b2e44aee";  // 0.12.0 weights, already resumed by 0.15.0
const MOBILE = "e4088308";      // 0.15.0
const KINGDOM = "c7717054";     // 0.17.0
export const FIELD = "7aec40dc";       // 0.16.0
const oldChance = [
  0, 0, 0, 20, 10, 10, 20, 25, 0, 0, 20, 0, 0, 0, 20,
  15, 15, 8, 6, 6, 8, 6, 6, 15, 15, 15, 30, 30, 10,
];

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
