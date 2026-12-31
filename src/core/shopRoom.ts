import type { Stall } from "./adventure";
import { chebyshevDistance, positionsEqual, reachableCells } from "./geometry";
import { generateRoomsMap } from "./mapGenerator";
import { deriveSeed } from "./seededRandom";
import type { FloorMap, MapRoom, Position, RoomsMapDefinition } from "./types";

export const inside = (r: MapRoom, p: Position) =>
  p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height;

type Passable = (x: number, y: number) => boolean;

export const MIN_SHOP_WIDTH = 4;
export const MIN_SHOP_HEIGHT = 4;
export const MAX_DOORS = 4;
export const doorsOf = (r: Stall) => r.doors ?? [r.door];

/** Each mouth is *outside* the rectangle. Block only the adjacent floor inside it. */
export function guardCell(r: Stall, mouth: Position): Position {
  if (!r.doors) return mouth;
  return {x: Math.min(r.x+r.width-1, Math.max(r.x,mouth.x)), y: Math.min(r.y+r.height-1, Math.max(r.y,mouth.y))};
}

export function sidePosts(r: Stall, mouth: Position): Position[] {
  const cell = guardCell(r,mouth);
  const dx = Number(mouth.y !== cell.y), dy = Number(mouth.x !== cell.x);
  return [1,-1].map(sign => ({x:cell.x + dx*sign, y:cell.y + dy*sign})).filter(p => inside(r,p));
}

function marketLayout(r: Stall) {
  const mouths = doorsOf(r);
  const guards = mouths.map(d => guardCell(r,d));
  const posts: Position[] = [];
  const taken = (list: Position[], p: Position) => list.some(q=>positionsEqual(q,p));
  // Reserve all thresholds before choosing lateral squares. Backtrack if two openings
  // near the same corner would otherwise put their keepers on the same cell.
  function seat(i: number): boolean {
    if (i === mouths.length) {
      const open = reachableCells(guards[0],p => inside(r,p) && !taken(posts,p));
      return open.size === r.width*r.height - posts.length;
    }
    for (const p of sidePosts(r,mouths[i])) {
      if (taken(guards,p) || taken(posts,p)) continue;
      posts.push(p);
      if (seat(i+1)) return true;
      posts.pop();
    }
    return false;
  }
  if (!seat(0)) return;
  const cells: Position[] = [];
  for (let y=r.y;y<r.y+r.height;y++) for (let x=r.x;x<r.x+r.width;x++) {
    if (mouths.every(d=>chebyshevDistance({x,y},d)>1)) cells.push({x,y});
  }
  if (cells.length < 8) return;
  const dx = guards[0].x - r.door.x, dy = guards[0].y - r.door.y;
  const take = (forward:number, side:number) => {
    const x = r.door.x + dx*forward + (dy ? side : 0);
    const y = r.door.y + dy*forward + (dx ? side : 0);
    const distance = (p:Position) => Math.abs(p.x-x)+Math.abs(p.y-y);
    const first = cells.reduce((best,p,i)=>distance(p)<distance(cells[best])?i:best,0);
    return cells.splice(first,1)[0];
  };
  const middle = take(2,0);
  return {posts, shelves:[take(1,-2),take(1,2),take(2,-2),middle,take(2,2),take(3,-2),take(3,2),take(4,0)]};
}

function marketRoom(map: FloorMap, r: MapRoom, open: Passable, free: Passable): Stall | undefined {
  if (r.width < MIN_SHOP_WIDTH || r.height < MIN_SHOP_HEIGHT || inside(r,map.playerStart)) return;
  const doors: Position[] = [];
  for (let y=r.y-1;y<=r.y+r.height;y++) for(let x=r.x-1;x<=r.x+r.width;x++) {
    const side = x < r.x || x === r.x+r.width, end = y < r.y || y === r.y+r.height;
    if (side && end) continue;
    if (!side && !end) {
      if (!free(x,y)) return;
    } else if (open(x,y)) {
      if (!free(x,y) || positionsEqual({x,y},map.playerStart)) return;
      if (side ? open(x,y-1) || open(x,y+1) : open(x-1,y) || open(x+1,y)) return;
      doors.push({x,y});
    }
  }
  if (!doors.length || doors.length>MAX_DOORS) return;
  // Face the display toward the most central entrance instead of crowding a corner.
  const offCenter = (p: Position) => p.x < r.x || p.x >= r.x+r.width
    ? Math.abs(p.y-r.y-(r.height-1)/2) : Math.abs(p.x-r.x-(r.width-1)/2);
  doors.sort((a,b)=>offCenter(a)-offCenter(b));
  const room: Stall = {...r,door:doors[0],doors};
  const key = (p:Position)=>p.x+","+p.y;
  if (new Set(doors.map(d=>key(guardCell(room,d)))).size !== doors.length) return;
  return marketLayout(room) ? room : undefined;
}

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

/** Select a room in the actual generated map before placing random
 * occupants. Retries use only the layout seed, never the turn RNG. Tiny creator
 * maps without a spare room keep their original connected layout. */
export function generateShopFloor(def: RoomsMapDefinition, goal: string, seed: number, historical = false) {
  const original = generateRoomsMap(def, goal, seed);
  const attempts = def.rooms < 3 ? 1 : Math.min(64, Math.ceil(120000 / (def.width * def.height)));
  for (let n = 0; n < attempts; n++) {
    const map = n ? generateRoomsMap(def, goal, deriveSeed(seed, n)) : original;
    const free = (x: number, y: number) => map.cells[y]?.[x] === def.floorTileId;
    const open = (x: number, y: number) => free(x, y) || map.cells[y]?.[x] === goal;
    const shops = map.rooms.map((r) => (historical ? chamber : marketRoom)(map, r, open, free)).filter((r): r is Stall => !!r);
    if (shops.length) {
      if (!historical) return {map, room:shops[deriveSeed(seed,n+911) % shops.length]};
      const distance = ({ door }: Stall) => Math.abs(door.x - map.playerStart.x) + Math.abs(door.y - map.playerStart.y);
      shops.sort((a, b) => distance(a) - distance(b));
      return { map, room: shops[0] };
    }
  }
  return { map: original, room: undefined };
}

/** A fixed layout can draw its own walled alcove, like the shops in towns.
 * An entrance cannot be at a corner, so the top and left edges give the bounds. */
export function fixedShopRoom(map: FloorMap, open: Passable, free: Passable, reachable: (p: Position) => boolean, historical = false) {
  for (let y = 1; y < map.height - 3; y++) {
    for (let x = 1; x < map.width - 3; x++) {
      if (!free(x, y) || open(x - 1, y) || open(x, y - 1)) continue;
      let width = 1,
        height = 1;
      while (x + width < map.width && open(x + width, y)) width++;
      while (y + height < map.height && open(x, y + height)) height++;
      if (x + width >= map.width || y + height >= map.height) continue;
      const r = (historical ? chamber : marketRoom)(map, { x, y, width, height }, open, free);
      if (r && reachable(r.door)) return r;
    }
  }
}

/** The threshold and the three walkable neighbours inside it are not shelves.
 * Only historical runs may pick up a displayed item one step from the exit. */
export function shopLayout(r: Stall, legacy = false) {
  if (r.doors) return marketLayout(r)!;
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
