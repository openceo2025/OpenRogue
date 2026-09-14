import { positionsEqual } from "./geometry";
import { createRandomState, drawRandomInt } from "./seededRandom";
import type { FloorMap, Position, RoomsMapDefinition } from "./types";

interface Room {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Builds a rooms-and-corridors floor from a seed. Every room is connected, the player starts in a
 * random room, and the goal tile is placed in the room farthest from the start.
 */
export function generateRoomsMap(definition: RoomsMapDefinition, goalTileId: string, seed: number): FloorMap {
  let random = createRandomState(seed >>> 0);
  const roll = (range: number) => {
    const draw = drawRandomInt(random, range);
    random = draw.state;
    return draw.value;
  };
  const between = (min: number, max: number) => min + roll(Math.max(1, max - min + 1));
  const { width, height, floorTileId, wallTileId } = definition;
  const cells = Array.from({ length: height }, () => new Array<string>(width).fill(wallTileId));
  const carve = (x: number, y: number) => {
    if (x > 0 && y > 0 && x < width - 1 && y < height - 1) cells[y][x] = floorTileId;
  };
  const carveRoom = (room: Room) => {
    for (let y = room.y; y < room.y + room.height; y += 1) {
      for (let x = room.x; x < room.x + room.width; x += 1) carve(x, y);
    }
  };

  const rooms: Room[] = [];
  for (let attempt = 0; attempt < definition.rooms * 15 && rooms.length < definition.rooms; attempt += 1) {
    const roomWidth = between(4, Math.min(12, width - 4));
    const roomHeight = between(3, Math.min(8, height - 4));
    const room = {
      x: between(1, width - roomWidth - 1),
      y: between(1, height - roomHeight - 1),
      width: roomWidth,
      height: roomHeight,
    };
    if (rooms.some((other) => roomsTouch(room, other))) continue;
    rooms.push(room);
    carveRoom(room);
  }
  if (rooms.length === 0) {
    const room = { x: 1, y: 1, width: Math.min(10, width - 2), height: Math.min(6, height - 2) };
    rooms.push(room);
    carveRoom(room);
  }

  const ordered = [...rooms].sort((a, b) => a.x + a.width / 2 - (b.x + b.width / 2));
  const carveLine = (from: Position, to: Position) => {
    const stepX = Math.sign(to.x - from.x);
    const stepY = Math.sign(to.y - from.y);
    for (let x = from.x, y = from.y; ; x += stepX, y += stepY) {
      carve(x, y);
      if (x === to.x && y === to.y) break;
    }
  };
  const connect = (a: Room, b: Room) => {
    const from = roomCenter(a);
    const to = roomCenter(b);
    const corner = roll(2) === 0 ? { x: to.x, y: from.y } : { x: from.x, y: to.y };
    carveLine(from, corner);
    carveLine(corner, to);
  };
  for (let index = 1; index < ordered.length; index += 1) connect(ordered[index - 1], ordered[index]);
  for (let extra = 0; extra < Math.floor(ordered.length / 3); extra += 1) {
    const a = ordered[roll(ordered.length)];
    const b = ordered[roll(ordered.length)];
    if (a !== b) connect(a, b);
  }

  const cellIn = (room: Room) => ({ x: room.x + roll(room.width), y: room.y + roll(room.height) });
  const playerStart = cellIn(ordered[roll(ordered.length)]);
  const distances = walkingDistances(cells, playerStart, floorTileId);
  let goal = playerStart;
  let farthest = 0;
  for (const room of ordered) {
    const cell = cellIn(room);
    const distance = distances[cell.y][cell.x];
    if (distance > farthest) {
      farthest = distance;
      goal = cell;
    }
  }
  if (positionsEqual(goal, playerStart)) {
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (distances[y][x] > farthest) {
          farthest = distances[y][x];
          goal = { x, y };
        }
      }
    }
  }
  cells[goal.y][goal.x] = goalTileId;
  return { mapId: definition.id, name: definition.name, width, height, cells, playerStart };
}

function roomsTouch(a: Room, b: Room): boolean {
  return a.x - 1 <= b.x + b.width && b.x - 1 <= a.x + a.width && a.y - 1 <= b.y + b.height && b.y - 1 <= a.y + a.height;
}

function roomCenter(room: Room): Position {
  return { x: room.x + Math.floor(room.width / 2), y: room.y + Math.floor(room.height / 2) };
}

/** Steps from the start to every floor cell, or -1 where it cannot be reached. */
function walkingDistances(cells: string[][], start: Position, floorTileId: string): number[][] {
  const distances = cells.map((row) => row.map(() => -1));
  distances[start.y][start.x] = 0;
  const queue = [start];
  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    for (const next of [
      { x: current.x + 1, y: current.y },
      { x: current.x - 1, y: current.y },
      { x: current.x, y: current.y + 1 },
      { x: current.x, y: current.y - 1 },
    ]) {
      if (cells[next.y]?.[next.x] !== floorTileId || distances[next.y][next.x] !== -1) continue;
      distances[next.y][next.x] = distances[current.y][current.x] + 1;
      queue.push(next);
    }
  }
  return distances;
}
