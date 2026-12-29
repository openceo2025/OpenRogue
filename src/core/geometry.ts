import type { Direction, Position } from "./types";

export const DIRECTION_DELTAS: Readonly<Record<Direction, Position>> = {
  north: { x: 0, y: -1 },
  south: { x: 0, y: 1 },
  west: { x: -1, y: 0 },
  east: { x: 1, y: 0 },
  northwest: { x: -1, y: -1 },
  northeast: { x: 1, y: -1 },
  southwest: { x: -1, y: 1 },
  southeast: { x: 1, y: 1 },
};

/** Orthogonal directions first, so paths prefer straight steps when lengths tie. */
export const DIRECTIONS = Object.keys(DIRECTION_DELTAS) as Direction[];

/** The one-step direction that points from one cell toward another, or undefined for the same cell. */
export function directionToward(from: Position, to: Position): Direction | undefined {
  const dx = Math.sign(to.x - from.x);
  const dy = Math.sign(to.y - from.y);
  return DIRECTIONS.find((direction) => DIRECTION_DELTAS[direction].x === dx && DIRECTION_DELTAS[direction].y === dy);
}

export function positionsEqual(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y;
}

export function chebyshevDistance(a: Position, b: Position): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

export function isWithinRadius(from: Position, to: Position, radius: number): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  return dx * dx + dy * dy <= radius * radius + radius;
}

/** The walk and melee rule for adjacent cells. Neither can cut a diagonal through a wall corner. */
export function clearStep(from: Position, to: Position, open: (point: Position) => boolean): boolean {
  return open(to) && (from.x === to.x || from.y === to.y || (open({ x: to.x, y: from.y }) && open({ x: from.x, y: to.y })));
}

/** Flood the walkable component containing the entrance. A legal diagonal always has
 * an orthogonal route too. The validator, warps and guardian placement must agree. */
export function reachableCells(
  start: Position, open: (p: Position) => boolean,
): Set<string> {
  const cells = new Set<string>();
  if (!open(start)) return cells;
  cells.add(`${start.x},${start.y}`);
  const queue = [start];
  for (let index = 0; index < queue.length; index++) {
    const { x, y } = queue[index];
    for (const p of [{x, y:y-1}, {x, y:y+1}, {x:x-1, y}, {x:x+1, y}]) {
      const key = `${p.x},${p.y}`;
      if (cells.has(key) || !open(p)) continue;
      cells.add(key);
      queue.push(p);
    }
  }
  return cells;
}

/** Cells on the straight line between two cells, excluding both ends. */
export function lineBetween(from: Position, to: Position): Position[] {
  const points: Position[] = [];
  let { x, y } = from;
  const dx = Math.abs(to.x - x);
  const dy = -Math.abs(to.y - y);
  const stepX = x < to.x ? 1 : -1;
  const stepY = y < to.y ? 1 : -1;
  let error = dx + dy;
  while (x !== to.x || y !== to.y) {
    const doubled = 2 * error;
    if (doubled >= dy) {
      error += dy;
      x += stepX;
    }
    if (doubled <= dx) {
      error += dx;
      y += stepY;
    }
    if (x !== to.x || y !== to.y) points.push({ x, y });
  }
  return points;
}

export function hasLineOfSight(from: Position, to: Position, isOpaque: (position: Position) => boolean): boolean {
  for (const point of lineBetween(from, to)) {
    if (isOpaque(point)) return false;
  }
  return true;
}

/** Cells visible from an origin, as rows of booleans. Walls that border visible open cells are visible too. */
export function computeVisibility(
  width: number,
  height: number,
  origin: Position,
  radius: number,
  isOpaque: (position: Position) => boolean,
): boolean[][] {
  const visible = Array.from({ length: height }, () => new Array<boolean>(width).fill(false));
  const top = Math.max(0, origin.y - radius);
  const bottom = Math.min(height - 1, origin.y + radius);
  const left = Math.max(0, origin.x - radius);
  const right = Math.min(width - 1, origin.x + radius);
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      const cell = { x, y };
      if (isWithinRadius(origin, cell, radius) && hasLineOfSight(origin, cell, isOpaque)) visible[y][x] = true;
    }
  }
  const walls: Position[] = [];
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      if (!visible[y][x] || isOpaque({ x, y })) continue;
      for (const direction of DIRECTIONS) {
        const delta = DIRECTION_DELTAS[direction];
        const neighbor = { x: x + delta.x, y: y + delta.y };
        if (neighbor.x < 0 || neighbor.y < 0 || neighbor.x >= width || neighbor.y >= height) continue;
        if (!visible[neighbor.y][neighbor.x] && isOpaque(neighbor)) walls.push(neighbor);
      }
    }
  }
  for (const wall of walls) visible[wall.y][wall.x] = true;
  return visible;
}

/**
 * Finds the first step of a shortest path from one cell to a goal with breadth-first search.
 * The goal may be occupied; every other cell on the path must be free.
 */
export function findFirstStep(
  from: Position,
  goal: Position,
  canStep: (from: Position, to: Position) => boolean,
  isFree: (position: Position) => boolean,
  maxNodes = 800,
): Position | undefined {
  const key = (position: Position) => position.y * 100000 + position.x;
  const parents = new Map<number, Position>();
  parents.set(key(from), from);
  const queue: Position[] = [from];
  for (let index = 0; index < queue.length && parents.size < maxNodes; index += 1) {
    const current = queue[index];
    for (const direction of DIRECTIONS) {
      const delta = DIRECTION_DELTAS[direction];
      const next = { x: current.x + delta.x, y: current.y + delta.y };
      const nextKey = key(next);
      if (parents.has(nextKey) || !canStep(current, next)) continue;
      const reachedGoal = positionsEqual(next, goal);
      if (!reachedGoal && !isFree(next)) continue;
      parents.set(nextKey, current);
      if (reachedGoal) {
        let step = next;
        for (let parent = current; !positionsEqual(parent, from); parent = parents.get(key(parent)) as Position) {
          step = parent;
        }
        return step;
      }
      queue.push(next);
    }
  }
  return undefined;
}
