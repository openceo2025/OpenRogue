import type { Journey, Stall } from "./adventure";
import type { ContentCatalog } from "./content";
import { mapTileIds } from "./contentRules";
import type { SerializableGameState } from "./gameProtocol";
import { chebyshevDistance, positionsEqual, reachableCells } from "./geometry";
import { inside, doorsOf } from "./shopRoom";
import { isExit, linkOf, travelTo } from "./terrain";
import type { EntityInstance, FloorDefinition, FloorMap, Position, ScenarioDefinition } from "./types";

/** Keep the physical floor, not a second copy of the adventurer, inventory, RNG or log. */
const LOCAL_KEYS = ["people", "traps", "shop", "vault", "bossId", "wanted", "opened", "cache", "stolen",
  "banished", "sanctuary", "lure"] as const;
export type RestingFloor = {
  map: FloorMap;
  explored: string[];
  entities: EntityInstance[];
  at: Position;
  local?: Pick<Journey, typeof LOCAL_KEYS[number]>;
};

/** Include only passages still present after a floor overlays its fixed layout. */
export function floorLinks(catalog: ContentCatalog, scenario: ScenarioDefinition) {
  return scenario.floors.map((f,i) => {
    const map = catalog.maps.get(f.mapId)!;
    const ids = new Set(map.kind === "rooms" ? [scenario.goalTileId] :
      f.features?.length ? map.cells.flatMap((row,y)=>row.filter((_,x)=>
        !f.features!.some(m=>m.at?.x===x && m.at.y===y))) : mapTileIds(map));
    for (const row of f.features ?? []) ids.add(row.tileId);
    const edges = new Set<number>();
    for (const id of ids) {
      const link = linkOf(catalog.tiles.get(id), scenario.goalTileId);
      const next = link && travelTo(link.to, i+1, scenario.floors.length);
      if (next !== undefined) edges.add(next);
    }
    return edges;
  });
}

/** Linear adventures need no cache. Only retain floors that have a path back. */
export function returnableFloors(catalog: ContentCatalog, scenario: ScenarioDefinition): Set<number> {
  const routes = floorLinks(catalog, scenario);
  routes.forEach((edges,i) => {
    edges.delete(0);
    // Random or player-laid pits can fall only one floor forward.
    if (i+1 < scenario.floors.length && !scenario.floors[i].peace) edges.add(i+2);
  });
  const cyclic = new Set<number>();
  // An interval not crossed by a backwards edge cannot contain a cycle.
  const possible = new Set<number>();
  routes.forEach((edges,i) => { for (const n of edges) for(let j=n; j<=i+1; j++) possible.add(j); });
  for (const from of possible) {
    const seen = new Set(routes[from-1]);
    for (const n of seen) {
      if (n === from) { cyclic.add(from); break; }
      if (possible.has(n)) for (const to of routes[n-1]) seen.add(to);
    }
  }
  return cyclic;
}

export function pauseFloor(state: SerializableGameState, player: EntityInstance): void {
  const {map, explored, entities, journey} = state;
  const local = journey && Object.fromEntries(LOCAL_KEYS.filter(k => journey[k] !== undefined)
    .map(k => [k, journey[k]])) as RestingFloor["local"];
  (state.visits ??= {})[state.floor] = {
    map, explored, entities: entities.filter(e => e !== player), at: {...player.position}, ...(local && {local}),
  };
}

export function revisit(state: SerializableGameState, floor: number, player: EntityInstance): boolean {
  const saved = state.visits?.[floor];
  if (!saved) return false;
  delete state.visits![floor];
  if (!Object.keys(state.visits!).length) delete state.visits;
  state.floor = floor;
  state.map = saved.map;
  state.explored = saved.explored;
  state.entities = [player, ...saved.entities];
  player.position = saved.at;
  const j = state.journey;
  if (j) {
    for (const k of LOCAL_KEYS) Reflect.deleteProperty(j, k);
    delete j.keeper;
    delete j.debt;
    Object.assign(j, saved.local ?? {people: [], traps: []});
  }
  return true;
}

/** Fixed maps use explicit coordinates. Generated features go in the interiors of
 * actual rooms and never replace the entrance, main stairs, merchandise or corridors. */
export function applyFeatures(map: FloorMap, floor: FloorDefinition, catalog: ContentCatalog,
    goal: string, roll: (n: number) => number, shop?: Stall) {
  if (!floor.features?.length) return;
  const marks = floor.features;
  if (!map.rooms.length) {
    for (const {at, tileId} of marks) if (at) map.cells[at.y][at.x] = tileId;
    return;
  }
  const open = (p: Position) => catalog.tiles.get(map.cells[p.y]?.[p.x])?.blocks === false;
  const exits: Position[] = [map.playerStart];
  map.cells.forEach((row,y) => row.forEach((id,x) => { if (isExit(catalog.tiles.get(id),goal)) exits.push({x,y}); }));
  const spots: Position[] = [];
  for (const r of map.rooms) for (let y=r.y; y<r.y+r.height; y++) for (let x=r.x; x<r.x+r.width; x++) {
    const p = {x,y};
    if (!open(p) || (shop && (inside(shop,p) || doorsOf(shop).some(d=>positionsEqual(p,d))))) continue;
    if (exits.some(at => chebyshevDistance(p,at) < 2)) continue;
    spots.push(p);
  }
  const stops = new Set<string>();
  const key = (p: Position) => p.x + "," + p.y;
  for (const {tileId} of marks) {
    const tile = catalog.tiles.get(tileId)!;
    const barrier = tile.blocks || tile.terrain === "pit" || tile.terrain === "warp";
    for (let n=0; n<32 && spots.length; n++) {
      const p = spots.splice(roll(spots.length), 1)[0];
      if (barrier || stops.size) {
        if (barrier) stops.add(key(p));
        const walk = reachableCells(map.playerStart, at => open(at) && !stops.has(key(at)));
        const near = (at: Position) => [{x:at.x-1,y:at.y},{x:at.x+1,y:at.y},{x:at.x,y:at.y-1},{x:at.x,y:at.y+1}].some(z => walk.has(key(z)));
        if (!exits.every(at => walk.has(key(at)) || (stops.has(key(at)) && near(at))) ||
            !(barrier ? near(p) : walk.has(key(p))) || (shop && doorsOf(shop).some(d=>!walk.has(key(d))))) {
          stops.delete(key(p));
          continue;
        }
      }
      map.cells[p.y][p.x] = tileId;
      if (isExit(tile,goal)) exits.push(p);
      break;
    }
  }
}
