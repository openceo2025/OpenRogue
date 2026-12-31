import { exitIds, isHazard } from "./terrain";
import { chebyshevDistance, clearStep, DIRECTION_DELTAS, DIRECTIONS } from "./geometry";
import type { GameCommandResult } from "./gameProtocol";
import type { Direction, GameSnapshot, Position } from "./types";

/**
 * Dashing and resting repeat ordinary commands (MovePlayer and Wait) until something happens. These functions
 * decide when to keep going; they never change the rules, so runs, saves, and replays stay the same commands.
 */

/** Most steps one dash takes and most turns one rest waits, so a player who never regenerates is not stuck. */
export const MAX_DASH_STEPS = 200;
export const MAX_REST_TURNS = 200;

/** Why resting cannot start, in Japanese for the player, or undefined when it can. */
export function restRefusal(snapshot: GameSnapshot, waitAtFullHealth = false): string | undefined {
  if (snapshot.status !== "playing") return "冒険は終わっています。";
  if (enemyInSight(snapshot)) return "敵が見えているので、足踏みできない。";
  if (snapshot.fullness?.value === 0) return "おなかがぺこぺこで、休んでも回復しない。";
  if (!waitAtFullHealth && !snapshot.player.statuses?.confuse && !snapshot.player.statuses?.slow &&
      snapshot.player.stats && snapshot.player.stats.hp >= snapshot.player.stats.maxHp) return "HPは満タンだ。";
  return undefined;
}

/** An explicit wait begun at full HP can continue until release. All danger stops still apply. */
export function keepResting(result: GameCommandResult, turnsRested: number, waitAtFullHealth = false): boolean {
  return turnsRested < MAX_REST_TURNS && !interrupts(result) && restRefusal(result.snapshot, waitAtFullHealth) === undefined;
}

/**
 * Where a dash goes after a step, or undefined when it stops. A dash stops when anything happens (see interrupts),
 * when an enemy is in sight, next to an item or the stairs, at a fork or dead end of a corridor, on entering a room
 * from a corridor, beside a room's exit, and at a wall. In a corridor it follows the corridor's bends; in a room it
 * runs straight.
 */
export function dashDirection(
  before: GameSnapshot,
  result: GameCommandResult,
  direction: Direction,
  goalTileId: string,
  stepsTaken: number,
): Direction | undefined {
  const after = result.snapshot;
  if (before.floor !== after.floor || after.player.statuses?.confuse || stepsTaken >= MAX_DASH_STEPS || interrupts(result) || enemyInSight(after)) return undefined;
  const from = before.player.position;
  const here = after.player.position;
  if (from.x === here.x && from.y === here.y) return undefined;
  const floor = new FloorView(after);
  // Items and stairs that have just come alongside; ones already beside the start do not stop the dash at once.
  const nearNow = (position: Position) => chebyshevDistance(position, here) <= 1 && chebyshevDistance(position, from) > 1;
  if (after.entities.some((entity) => entity.kind === "item" && nearNow(entity.position))) return undefined;
  const special = exitIds(after,goalTileId);
  for (const tile of after.tiles) if (isHazard(tile.terrain)) special.add(tile.id);
  if (floor.cellsNear(here).some(cell => special.has(floor.tileAt(cell) ?? "") && nearNow(cell))) return undefined;

  if (floor.isCorridor(here)) {
    const onward = floor.moves(here).filter((next) => !(next.to.x === from.x && next.to.y === from.y));
    return onward.length === 1 ? onward[0].direction : undefined;
  }
  // Out of a corridor into a room or a wide place: stop at its entrance.
  if (floor.isCorridor(from)) return undefined;
  // A room exit that has just come alongside.
  const exits = (position: Position) => floor.orthogonalNeighbors(position).filter((cell) => floor.isCorridor(cell));
  const known = exits(from);
  if (exits(here).some((exit) => !known.some((cell) => cell.x === exit.x && cell.y === exit.y))) return undefined;
  return floor.moves(here).some((next) => next.direction === direction) ? direction : undefined;
}

/** Events after which a dash or rest stops: anything the player should see before acting again. */
export function interrupts(result: GameCommandResult, keepMovingAfterPickup = false): boolean {
  if (result.snapshot.status !== "playing") return true;
  const {journey:j,player,entities}=result.snapshot;
  if (j?.shop?.question || (j?.shop && j.hand && j.shop.goods.some(g=>g.id===j.hand?.id))) return true;
  if(j?.keepFloor && entities.some(e=>e.item && e.position.x===player.position.x && e.position.y===player.position.y)) return true;
  const playerId = result.snapshot.player.id;
  const collecting = keepMovingAfterPickup && result.events.some(event => event.type === "ItemPickedUp");
  return result.events.some((event) => {
    switch (event.type) {
      case "ItemPickedUp":
        return !keepMovingAfterPickup;
      case "MessageAdded":
        return !(collecting && event.message.tone === "loot");
      case "CommandIgnored":
      case "InventoryFull":
      case "StairsReached":
      case "FloorChanged":
      case "LevelGained":
      case "Teleported":
      case "ScenarioCompleted":
        return true;
      case "MovementBlocked":
        return event.actorId === playerId;
      case "DamageDealt":
        return event.defenderId === playerId;
      default:
        return false;
    }
  });
}

export function enemyInSight(snapshot: GameSnapshot): boolean {
  return snapshot.entities.some((entity) => entity.kind === "enemy" && snapshot.visible[entity.position.y]?.[entity.position.x] === "1");
}

/** The floor of a snapshot: which cells are open, which steps the rules allow, and which cells are corridors. */
class FloorView {
  private readonly blocking: Set<string>;

  constructor(private readonly snapshot: GameSnapshot) {
    this.blocking = new Set(snapshot.tiles.filter((tile) => tile.blocks).map((tile) => tile.id));
  }

  tileAt(position: Position): string | undefined {
    return this.snapshot.map.cells[position.y]?.[position.x];
  }

  isOpen(position: Position): boolean {
    const tile = this.tileAt(position);
    return tile !== undefined && !this.blocking.has(tile);
  }

  /** Steps the rules allow from a cell: onto open cells, and diagonally only past open corners. */
  moves(from: Position): Array<{ direction: Direction; to: Position }> {
    return DIRECTIONS.flatMap((direction) => {
      const delta = DIRECTION_DELTAS[direction];
      const to = { x: from.x + delta.x, y: from.y + delta.y };
      return clearStep(from, to, (cell) => this.isOpen(cell)) ? [{ direction, to }] : [];
    });
  }

  /** An open cell that is not part of any open 2×2 square, such as a one-tile-wide passage. */
  isCorridor(position: Position): boolean {
    if (!this.isOpen(position)) return false;
    for (const dx of [-1, 0]) {
      for (const dy of [-1, 0]) {
        const corner = { x: position.x + dx, y: position.y + dy };
        const square = [corner, { x: corner.x + 1, y: corner.y }, { x: corner.x, y: corner.y + 1 }, { x: corner.x + 1, y: corner.y + 1 }];
        if (square.every((cell) => this.isOpen(cell))) return false;
      }
    }
    return true;
  }

  cellsNear(position: Position): Position[] {
    return [position, ...DIRECTIONS.map((direction) => ({ x: position.x + DIRECTION_DELTAS[direction].x, y: position.y + DIRECTION_DELTAS[direction].y }))];
  }

  orthogonalNeighbors(position: Position): Position[] {
    return (["north", "south", "west", "east"] as const).map((direction) => ({
      x: position.x + DIRECTION_DELTAS[direction].x,
      y: position.y + DIRECTION_DELTAS[direction].y,
    }));
  }
}
