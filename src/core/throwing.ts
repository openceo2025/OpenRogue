import { blocksFlight } from "./terrain";
import { visibleResident } from "./retaliation";
import { THROW_RANGE } from "./gameProtocol";
import { clearStep, DIRECTION_DELTAS, DIRECTIONS, positionsEqual } from "./geometry";
import type { Direction, EntityInstance, GameSnapshot, Position } from "./types";

type CanStep = (from: Position, to: Position) => boolean;

export interface Flight {
  path: Position[];
  end: Position;
  outcome: "wall" | "range" | "target";
  target?: EntityInstance;
}

/** Neither the origin nor a wall is included. A shot at a solid wall lands at one's feet. */
export function traceFlight(
  start: Position, direction: Direction, canStep: CanStep, enemyAt: (at: Position) => EntityInstance | undefined,
): Flight {
  const path: Position[] = [];
  const delta = DIRECTION_DELTAS[direction];
  let end = { ...start };
  while (path.length < THROW_RANGE) {
    const next = { x: end.x + delta.x, y: end.y + delta.y };
    if (!canStep(end, next)) return { path, end, outcome: "wall" };
    path.push(next);
    end = next;
    const target = enemyAt(end);
    if (target) return { path, end, outcome: "target", target };
  }
  return { path, end, outcome: "range" };
}

/** The targeting guide and the bot must never use this to look into the fog. */
export function visibleFlight(snapshot: GameSnapshot, direction: Direction): Flight {
  const { visible, map, player } = snapshot;
  const open = (at: Position) => visible[at.y]?.[at.x] === "1"
    && snapshot.tiles.some((tile) => tile.id === map.cells[at.y][at.x] && !blocksFlight(tile));
  return traceFlight(player.position, direction, (a, b) => clearStep(a, b, open),
    (at) => snapshot.entities.find((entity) => entity.kind === "enemy" && positionsEqual(entity.position, at)) ??
      visibleResident(snapshot, at));
}

/** Find the closest reachable free floor, in a stable order. Actors can stand over loot. */
export function landingCell(start: Position, canStep: CanStep, vacant: (at: Position) => boolean): Position | undefined {
  const queue = [start];
  const visited = new Set([start.x + "," + start.y]);
  for (let i = 0; i < queue.length; i++) {
    const pos = queue[i];
    if (vacant(pos)) return pos;
    for (const direction of DIRECTIONS) {
      const delta = DIRECTION_DELTAS[direction];
      const next = { x: pos.x + delta.x, y: pos.y + delta.y };
      const key = next.x + "," + next.y;
      if (visited.has(key) || !canStep(pos, next)) continue;
      visited.add(key);
      queue.push(next);
    }
  }
  return undefined;
}
