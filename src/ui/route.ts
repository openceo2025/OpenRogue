import { exitIds, isHazard } from "../core/terrain";
import { enemyInSight, interrupts } from "../core/autoMove";
import { chebyshevDistance, clearStep, DIRECTION_DELTAS, DIRECTIONS, positionsEqual } from "../core/geometry";
import type { GameCommandResult } from "../core/gameProtocol";
import type { GameSnapshot, Position } from "../core/types";

/** Only information already shown on the map. A revealed item under the player is not a destination. */
export function landmarks(snapshot: GameSnapshot, goalTileId: string): { stairs: Position[]; items: Position[] } {
  const stairs: Position[] = [];
  const exits = exitIds(snapshot,goalTileId);
  snapshot.explored.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (row[x] === "1" && exits.has(snapshot.map.cells[y][x])) stairs.push({ x, y });
    }
  });
  const items = snapshot.entities
    .filter(({ kind, position }) =>
      kind === "item" && snapshot.explored[position.y]?.[position.x] === "1" && !positionsEqual(position, snapshot.player.position),
    )
    .map((item) => item.position);
  return { stairs, items };
}

export function cycle(points: Position[], cursor: Position): Position | undefined {
  if (!points.length) return undefined;
  return points[(points.findIndex((point) => positionsEqual(point, cursor)) + 1) % points.length];
}

/**
 * Breadth-first, with the same step cost for diagonals. Unknown terrain (including both side cells
 * of a diagonal) is closed. Don't route *through* stairs: automatic descent may be enabled.
 * Never consult hidden monsters to choose or reject a path. The returned cells exclude the start.
 */
export function knownRoute(snapshot: GameSnapshot, goal: Position, goalTileId: string): Position[] | undefined {
  return explore(snapshot, goal, goalTileId, false);
}

/** Map taps accept walls, dark tiles and the margins of a small floor. A fallback must
 * actually reduce the distance. Equal distances prefer fewer steps (breadth-first order).
 * Do not pick stairs as an approximation or read terrain behind the fog. */
export function tapRoute(snapshot: GameSnapshot, goal: Position, goalTileId: string): Position[] {
  return explore(snapshot, goal, goalTileId, true) ?? [];
}

/** Keep a tap anchored to its original map cell as the camera moves. A newly visible
 * passage can connect a previously isolated target. Never open a route through fog,
 * and never extend an approach onto stairs that weren't on the original path. */
export function remainingRoute(
  before: GameSnapshot, result: GameCommandResult, path: readonly Position[], goalTileId: string, tap?: Position,
): Position[] {
  if (!path.length || !mayContinueRoute(before, result, path[0], goalTileId, !!tap)) return [];
  const { snapshot: after } = result;
  const remaining = path.slice(1);
  if (!tap || !after.explored.some((row, y) => row !== before.explored[y])) return remaining;
  const exact = positionsEqual(path[path.length - 1], tap);
  if (exact && remaining.length <= chebyshevDistance(after.player.position, tap)) return remaining;
  const updated = explore(after, tap, goalTileId, true, exact);
  if (!updated || (exact && updated.length >= remaining.length)) return remaining;
  return updated;
}

function explore(
  snapshot: GameSnapshot, goal: Position, goalTileId: string, closest: boolean, allowStairs = true,
): Position[] | undefined {
  const { map, explored, player } = snapshot;
  const exits = exitIds(snapshot,goalTileId);
  for (const tile of snapshot.tiles) if (isHazard(tile.terrain)) exits.add(tile.id);
  const floors = new Set(snapshot.tiles.filter((tile) => !tile.blocks).map((tile) => tile.id));
  const open = ({ x, y }: Position) => explored[y]?.[x] === "1" && floors.has(map.cells[y][x]);
  const j = snapshot.journey;
  const resident = (p: Position) => j?.people.some(person => (j.area.peace || j.area.court || person.facing) && positionsEqual(person,p));
  const exact = open(goal) && !resident(goal) && (allowStairs || !exits.has(map.cells[goal.y][goal.x]));
  if (!exact && !closest) return undefined;
  const index = ({ x, y }: Position) => y * map.width + x;
  const point = (id: number) => ({ x: id % map.width, y: Math.floor(id / map.width) });
  const source = index(player.position);
  // Never flatten an out-of-bounds target: (-1, y) aliases the preceding row.
  const target = exact ? index(goal) : -1;
  const distance = ({ x, y }: Position) => (goal.x - x) ** 2 + (goal.y - y) ** 2;
  let best = source;
  let nearest = distance(player.position);
  const parent = new Int32Array(map.width * map.height).fill(-1);
  const queue = [source];
  parent[source] = source;
  for (let i = 0; i < queue.length && (target < 0 || parent[target] === -1); i++) {
    const from = point(queue[i]);
    for (const direction of DIRECTIONS) {
      const delta = DIRECTION_DELTAS[direction];
      const to = { x: from.x + delta.x, y: from.y + delta.y };
      if (!clearStep(from, to, open) || resident(to)) continue;
      const id = index(to);
      if (parent[id] !== -1 || (id !== target && exits.has(map.cells[to.y][to.x]))) continue;
      if (closest && distance(to) < nearest) {
        best = id;
        nearest = distance(to);
      }
      parent[id] = queue[i];
      queue.push(id);
    }
  }
  const reached = target >= 0 && parent[target] !== -1;
  if (!reached && !closest) return undefined;
  const path: Position[] = [];
  for (let id = reached ? target : best; id !== source; id = parent[id]) path.push(point(id));
  return path.reverse();
}

export function routeWarning(snapshot: GameSnapshot): string | undefined {
  if (snapshot.player.statuses?.confuse) return "混乱していて、まっすぐ歩けません。";
  if (enemyInSight(snapshot)) return "敵が見えているため、自動移動はできません。";
  if (snapshot.fullness?.value === 0) return "満腹度が0のため、自動移動を止めます。";
  return undefined;
}

/** An itinerary is ephemeral. Every completed step is saved separately as an ordinary MovePlayer. */
export function mayContinueRoute(before: GameSnapshot, result: GameCommandResult, expected: Position, goalTileId: string, direct = false): boolean {
  const after = result.snapshot;
  if (before.floor !== after.floor || !positionsEqual(after.player.position, expected) || interrupts(result, direct) || after.onStairs || routeWarning(after)) return false;
  // A direct tap already specified a destination on the play surface. Keep moving past scenery and successful pickups.
  if (direct) return true;
  // Rounding a corner on an otherwise known path can reveal a new room, exit, or item.
  const discovered = (x: number, y: number) => after.visible[y]?.[x] === "1" && before.explored[y][x] !== "1";
  if (after.entities.some(({ kind, position }) => kind === "item" && discovered(position.x, position.y))) return false;
  const exits = exitIds(after,goalTileId);
  const floors = new Set(after.tiles.filter((tile) => !tile.blocks).map((tile) => tile.id));
  const newFloor = (x: number, y: number) => discovered(x, y) && floors.has(after.map.cells[y][x]);
  for (let y = 0; y < after.map.height; y++) {
    if (before.explored[y] === after.explored[y]) continue;
    for (let x = 0; x < after.map.width; x++) {
      if (!newFloor(x, y)) continue;
      if (exits.has(after.map.cells[y][x])) return false;
      // A new 2×2 patch of open ground, not just a sliver of wall or a narrow passage.
      if (newFloor(x + 1, y) && newFloor(x, y + 1) && newFloor(x + 1, y + 1)) return false;
    }
  }
  return true;
}
