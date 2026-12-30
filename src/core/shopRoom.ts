import type { Stall } from "./adventure";
import { chebyshevDistance, positionsEqual } from "./geometry";
import { generateRoomsMap } from "./mapGenerator";
import { deriveSeed } from "./seededRandom";
import type { FloorMap, MapRoom, Position, RoomsMapDefinition } from "./types";

export const inside = (r: MapRoom, p: Position) =>
  p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height;

type Passable = (x: number, y: number) => boolean;

/** Find the one open cell in a room's wall. The threshold must be in a straight
 * stretch of wall, off the through route and clear of fixed objects and stairs. */
function chamber(map: FloorMap, r: MapRoom, open: Passable, free: Passable): Stall | undefined {
  if (r.width < 3 || r.height < 3 || r.width * r.height < 12 || inside(r, map.playerStart)) return;
  let door: Position | undefined;
  const right = r.x + r.width,
    bottom = r.y + r.height;
  for (let y = r.y - 1; y <= bottom; y++) {
    for (let x = r.x - 1; x <= right; x++) {
      const side = x < r.x || x === right,
        end = y < r.y || y === bottom;
      if (side && end) continue;
      if (!side && !end) {
        if (!free(x, y)) return;
      } else if (open(x, y)) {
        if (door || !free(x, y) || positionsEqual({ x, y }, map.playerStart)) return;
        if (side ? y === r.y || y === bottom - 1 : x === r.x || x === right - 1) return;
        // A blocked threshold must not also block a sideways branch of a corridor.
        if (side ? open(x, y - 1) || open(x, y + 1) : open(x - 1, y) || open(x + 1, y)) return;
        door = { x, y };
      }
    }
  }
  return door && { ...r, door };
}

/** Select a leaf of the actual rooms-and-corridors map before placing random
 * occupants. Retries use only the layout seed, never the turn RNG. Tiny creator
 * maps without a spare room keep their original connected layout. */
export function generateShopFloor(def: RoomsMapDefinition, goal: string, seed: number) {
  const original = generateRoomsMap(def, goal, seed);
  const attempts = def.rooms < 3 ? 1 : Math.min(64, Math.ceil(120000 / (def.width * def.height)));
  for (let n = 0; n < attempts; n++) {
    const map = n ? generateRoomsMap(def, goal, deriveSeed(seed, n)) : original;
    const free = (x: number, y: number) => map.cells[y]?.[x] === def.floorTileId;
    const open = (x: number, y: number) => free(x, y) || map.cells[y]?.[x] === goal;
    const shops = map.rooms.map((r) => chamber(map, r, open, free)).filter((r): r is Stall => !!r);
    if (shops.length) {
      const distance = ({ door }: Stall) => Math.abs(door.x - map.playerStart.x) + Math.abs(door.y - map.playerStart.y);
      shops.sort((a, b) => distance(a) - distance(b));
      return { map, room: shops[0] };
    }
  }
  return { map: original, room: undefined };
}

/** A fixed layout can draw its own walled alcove, like the shops in towns.
 * An entrance cannot be at a corner, so the top and left edges give the bounds. */
export function fixedShopRoom(map: FloorMap, open: Passable, free: Passable, reachable: (p: Position) => boolean) {
  for (let y = 1; y < map.height - 3; y++) {
    for (let x = 1; x < map.width - 3; x++) {
      if (!free(x, y) || open(x - 1, y) || open(x, y - 1)) continue;
      let width = 1,
        height = 1;
      while (x + width < map.width && open(x + width, y)) width++;
      while (y + height < map.height && open(x, y + height)) height++;
      if (x + width >= map.width || y + height >= map.height) continue;
      const r = chamber(map, { x, y, width, height }, open, free);
      if (r && reachable(r.door)) return r;
    }
  }
}

/** The threshold and the three walkable neighbours inside it are not shelves.
 * Only historical runs may pick up a displayed item one step from the exit. */
export function shopLayout(r: Stall, legacy = false) {
  const dx = Number(r.door.x < r.x) - Number(r.door.x >= r.x + r.width);
  const dy = Number(r.door.y < r.y) - Number(r.door.y >= r.y + r.height);
  const cells: Position[] = [];
  for (let y = r.y; y < r.y + r.height; y++) for (let x = r.x; x < r.x + r.width; x++) cells.push({ x, y });
  const take = (forward: number, side: number) => {
    const x = r.door.x + dx * forward + (dy ? side : 0);
    const y = r.door.y + dy * forward + (dx ? side : 0);
    const distance = (p: Position) => Math.abs(x - p.x) + Math.abs(y - p.y);
    let best = 0;
    for (let i = 1; i < cells.length; i++) if (distance(cells[i]) < distance(cells[best])) best = i;
    return cells.splice(best, 1)[0];
  };
  if (legacy) return {
    posts: [take(2, 0), take(3, 1)],
    shelves: [take(1, -2), take(1, 2), take(2, -2), take(1, 0), take(2, 2), take(3, -2), take(3, 2), take(4, 0)],
  };
  // In the smallest legal room (12 cells), one assistant can stand beside
  // the aisle so the other nine cells still fit a keeper and eight wares.
  const posts = [take(3, 0), cells.length < 12 ? take(1, 1) : take(3, 1)];
  for (let i = cells.length - 1; i >= 0; --i) {
    if (chebyshevDistance(cells[i], r.door) <= 1) cells.splice(i, 1);
  }
  const middle = take(2, 0);
  const shelves = [take(1, -2), take(1, 2), take(2, -2), middle, take(2, 2), take(3, -2), take(3, 2), take(4, 0)];
  return { posts, shelves };
}
