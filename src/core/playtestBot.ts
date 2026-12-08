import type { ContentCatalog } from "./content";
import { GameEngine } from "./GameEngine";
import { chebyshevDistance, DIRECTION_DELTAS, DIRECTIONS, directionToward, findFirstStep } from "./geometry";
import type { GameCommand } from "./gameProtocol";
import type { EntityInstance, GameSnapshot, InventoryItem, Position } from "./types";

/**
 * A simple bot that plays a scenario, for balance checks and tests. It heals when hurt, eats when hungry,
 * equips better gear, faces and attacks adjacent enemies, swings at the air to let approaching enemies step
 * in, rests out of sight unless starving, and otherwise heads for known stairs or the nearest unexplored area.
 */

/** Commands in a row that did not advance the turn before the bot waits instead. */
const STALL_LIMIT = 12;
export const DEFAULT_MAX_STEPS = 8000;

export interface BotRun {
  seed: number;
  status: GameSnapshot["status"];
  floor: number;
  level: number;
  turns: number;
  kills: number;
  attack: number;
  defense: number;
  /** Commands the bot sent, including ones that did not spend a turn. */
  commands: number;
}

/** Plays one run of a scenario from a seed until it ends or `maxSteps` commands are sent. */
export function playRun(
  catalog: ContentCatalog,
  scenarioId: string,
  seed: number,
  maxSteps = DEFAULT_MAX_STEPS,
): { engine: GameEngine; result: BotRun } {
  const scenario = catalog.scenarios.get(scenarioId);
  if (!scenario) throw new Error(`Scenario ${scenarioId} does not exist.`);
  const bot = new PlaytestBot(catalog, scenario.goalTileId);
  const engine = new GameEngine(catalog, scenarioId, { seed });
  let snapshot = engine.snapshot();
  let stalled = 0;
  let commands = 0;
  for (; commands < maxSteps && snapshot.status === "playing"; commands += 1) {
    const turn = snapshot.turn;
    snapshot = engine.dispatch(stalled >= STALL_LIMIT ? { type: "Wait" } : bot.choose(snapshot)).snapshot;
    stalled = snapshot.turn === turn ? stalled + 1 : 0;
  }
  return {
    engine,
    result: {
      seed,
      status: snapshot.status,
      floor: snapshot.floor,
      level: snapshot.progress.level,
      turns: snapshot.turn,
      kills: snapshot.progress.kills,
      attack: snapshot.combat.attack,
      defense: snapshot.combat.defense,
      commands,
    },
  };
}

export class PlaytestBot {
  constructor(
    private readonly catalog: ContentCatalog,
    private readonly goalTileId: string,
  ) {}

  choose(snapshot: GameSnapshot): GameCommand {
    const player = snapshot.player;
    const stats = player.stats;
    if (!stats) return { type: "Wait" };
    if (snapshot.onStairs) return { type: "Descend" };
    const blocked = (position: Position) => {
      const tileId = snapshot.map.cells[position.y]?.[position.x];
      return !tileId || this.catalog.tiles.get(tileId)?.blocks !== false;
    };
    const canStep = (from: Position, to: Position) =>
      !blocked(to) && (from.x === to.x || from.y === to.y || (!blocked({ x: to.x, y: from.y }) && !blocked({ x: from.x, y: to.y })));
    const occupied = (position: Position) =>
      snapshot.entities.some(
        (entity) => entity.blocks && entity.kind !== "player" && entity.position.x === position.x && entity.position.y === position.y,
      );
    const slotOf = (test: (item: InventoryItem) => boolean): number => snapshot.inventory.findIndex(test);
    const use = (types: string[]): GameCommand | undefined => {
      const slot = slotOf((item) => item.effect !== undefined && types.includes(item.effect.type));
      return slot === -1 ? undefined : { type: "UseItem", slot };
    };
    const bonus = (item: InventoryItem | undefined, stat: "attack" | "defense") => (item ? (item[stat] ?? 0) + item.plus : -1);
    const visibleEnemies = snapshot.entities.filter(
      (entity) => entity.kind === "enemy" && snapshot.visible[entity.position.y][entity.position.x] === "1",
    );
    const adjacent = visibleEnemies.filter(
      (enemy) => chebyshevDistance(enemy.position, player.position) === 1 && canStep(player.position, enemy.position),
    );
    const health = stats.hp / stats.maxHp;
    const fullness = snapshot.fullness;
    const starving = fullness?.value === 0;

    if (fullness && (starving || (fullness.value <= fullness.max / 5 && adjacent.length === 0))) {
      const food = use(["food"]);
      if (food) return food;
    }
    if (health < 0.4) {
      const heal = use(["heal"]);
      if (heal) return heal;
      if (health < 0.25 && adjacent.length > 0) {
        const escape = use(["teleport"]);
        if (escape) return escape;
      }
    }
    const weapon = slotOf((item) => item.category === "weapon" && bonus(item, "attack") > bonus(snapshot.equipment.weapon, "attack"));
    if (weapon !== -1 && adjacent.length === 0) return { type: "UseItem", slot: weapon };
    const armor = slotOf((item) => item.category === "armor" && bonus(item, "defense") > bonus(snapshot.equipment.armor, "defense"));
    if (armor !== -1 && adjacent.length === 0) return { type: "UseItem", slot: armor };
    const boost = use([
      "attackUp",
      "defenseUp",
      "maxHpUp",
      ...(snapshot.equipment.weapon ? ["weaponUp"] : []),
      ...(snapshot.equipment.armor ? ["armorUp"] : []),
    ]);
    if (boost) return boost;
    if (visibleEnemies.length >= 2 || (adjacent.length > 0 && health < 0.5)) {
      const blast = use(["blast"]);
      if (blast) return blast;
    }
    if (adjacent.length > 0) {
      const target = adjacent.reduce((weakest, enemy) => ((enemy.stats?.hp ?? 0) < (weakest.stats?.hp ?? 0) ? enemy : weakest));
      return faceAndAttack(player, target);
    }
    const approaching = visibleEnemies.find(
      (enemy) => enemy.ai !== "wander" && chebyshevDistance(enemy.position, player.position) === 2,
    );
    if (approaching && health >= 0.5) return faceAndAttack(player, approaching);
    if (health < 0.55 && visibleEnemies.length === 0 && !starving) return { type: "Wait" };
    const reveal = use(["reveal"]);
    if (reveal) return reveal;

    const stairs = this.findExploredGoal(snapshot);
    if (stairs) {
      const step = findFirstStep(player.position, stairs, canStep, (position) => !occupied(position), 20000);
      if (step) return move(player.position, step);
    }
    const frontier = stepTowardUnexplored(snapshot, canStep, occupied);
    return frontier ? move(player.position, frontier) : { type: "Wait" };
  }

  private findExploredGoal(snapshot: GameSnapshot): Position | undefined {
    for (let y = 0; y < snapshot.map.height; y += 1) {
      for (let x = 0; x < snapshot.map.width; x += 1) {
        if (snapshot.explored[y][x] === "1" && snapshot.map.cells[y][x] === this.goalTileId) return { x, y };
      }
    }
    return undefined;
  }
}

/** Turns toward an enemy for free when needed, otherwise swings in the facing direction. */
function faceAndAttack(player: EntityInstance, enemy: EntityInstance): GameCommand {
  const direction = directionToward(player.position, enemy.position);
  if (direction && direction !== player.facing) return { type: "Turn", direction };
  return { type: "Attack" };
}

function stepTowardUnexplored(
  snapshot: GameSnapshot,
  canStep: (from: Position, to: Position) => boolean,
  occupied: (position: Position) => boolean,
): Position | undefined {
  const start = snapshot.player.position;
  const key = (position: Position) => position.y * 1000 + position.x;
  const parents = new Map<number, Position>([[key(start), start]]);
  const queue = [start];
  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    const touchesUnexplored = DIRECTIONS.some((direction) => {
      const delta = DIRECTION_DELTAS[direction];
      return snapshot.explored[current.y + delta.y]?.[current.x + delta.x] === "0";
    });
    if (index > 0 && touchesUnexplored) {
      let step = current;
      for (let parent = parents.get(key(current)) as Position; key(parent) !== key(start); parent = parents.get(key(parent)) as Position) {
        step = parent;
      }
      return step;
    }
    for (const direction of DIRECTIONS) {
      const delta = DIRECTION_DELTAS[direction];
      const next = { x: current.x + delta.x, y: current.y + delta.y };
      if (parents.has(key(next)) || snapshot.explored[next.y]?.[next.x] !== "1" || !canStep(current, next) || occupied(next)) continue;
      parents.set(key(next), current);
      queue.push(next);
    }
  }
  return undefined;
}

function move(from: Position, to: Position): GameCommand {
  const direction = directionToward(from, to);
  return direction ? { type: "MovePlayer", direction } : { type: "Wait" };
}
