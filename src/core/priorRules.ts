import { ContentCatalog } from "./content";
import { contentHash } from "./gameSerialization";

// Only the changed fields of shipped data are reversed. Never accept a merely similar
// set of rules: a single different spawn weight can change every item on the floor.
const FIRST = "507d94f7";       // 0.12.0
const CONTINUED = "b2e44aee";  // 0.12.0 weights, already resumed by 0.15.0
const MOBILE = "e4088308";      // 0.15.0
const FIELD = "7aec40dc";       // 0.16.0
const oldChance = [
  0, 0, 0, 20, 10, 10, 20, 25, 0, 0, 20, 0, 0, 0, 20,
  15, 15, 8, 6, 6, 8, 6, 6, 15, 15, 15, 30, 30, 10,
];

export function priorCatalog(current: ContentCatalog, hash: string): ContentCatalog | undefined {
  const currentHash = contentHash(current.pack);
  if (hash === currentHash) return current;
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
