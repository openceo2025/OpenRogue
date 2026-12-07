import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { loadGameContent } from "../src/core/content";
import { GameEngine } from "../src/core/GameEngine";
import { chebyshevDistance, DIRECTION_DELTAS, DIRECTIONS, directionToward, findFirstStep } from "../src/core/geometry";
import type { GameCommand } from "../src/core/gameProtocol";
import type { EntityInstance, GameSnapshot, InventoryItem, Position } from "../src/core/types";
import type { WorkbookSource } from "../src/core/workbook/resolve";

/**
 * Plays the start scenario with a simple bot over many seeds and reports how far it gets.
 * The bot heals when hurt, equips better gear, faces and attacks adjacent enemies, swings at the air
 * to let approaching enemies step in, rests out of sight, and otherwise heads for known stairs or the
 * nearest unexplored area.
 */

const options = parseArguments(process.argv.slice(2));
const defaults: WorkbookSource = {
  text: await readFile(resolve(options.defaultPath), "utf8"),
  source: "default.fods",
  baseUrl: "default-workbook/",
};
const overrideText = options.overridePath ? await readFile(resolve(options.overridePath), "utf8").catch(() => undefined) : undefined;
const { catalog } = loadGameContent(
  defaults,
  overrideText === undefined ? undefined : { text: overrideText, source: "override.fods", baseUrl: "override-workbook/" },
);
const scenario = catalog.scenarios.get(catalog.pack.entryScenarioId);
if (!scenario) throw new Error("The start scenario is missing.");
const goalTileId = scenario.goalTileId;
/** Commands in a row that did not advance the turn before the bot waits instead. */
const STALL_LIMIT = 12;

interface RunResult {
  won: boolean;
  floor: number;
  level: number;
  turns: number;
  kills: number;
  attack: number;
  defense: number;
}

const results: RunResult[] = [];
for (let seed = options.firstSeed; seed < options.firstSeed + options.runs; seed += 1) {
  const engine = new GameEngine(catalog, scenario.id, { seed });
  let snapshot = engine.snapshot();
  let stalled = 0;
  for (let step = 0; step < options.maxSteps && snapshot.status === "playing"; step += 1) {
    const turn = snapshot.turn;
    snapshot = engine.dispatch(stalled >= STALL_LIMIT ? { type: "Wait" } : decide(snapshot)).snapshot;
    stalled = snapshot.turn === turn ? stalled + 1 : 0;
  }
  results.push({
    won: snapshot.status === "won",
    floor: snapshot.floor,
    level: snapshot.progress.level,
    turns: snapshot.turn,
    kills: snapshot.progress.kills,
    attack: snapshot.combat.attack,
    defense: snapshot.combat.defense,
  });
}

const wins = results.filter((result) => result.won);
const losses = results.filter((result) => !result.won);
const deathsByFloor = new Map<number, number>();
for (const result of losses) deathsByFloor.set(result.floor, (deathsByFloor.get(result.floor) ?? 0) + 1);
console.log(`Scenario ${scenario.id} (${scenario.name}), ${options.runs} runs from seed ${options.firstSeed}`);
console.log(`Escaped: ${wins.length} (${percent(wins.length, results.length)})`);
console.log(
  `Fell on floor: ${
    [...deathsByFloor]
      .sort((a, b) => a[0] - b[0])
      .map(([floor, count]) => `${floor}: ${count}`)
      .join(", ") || "none"
  }`,
);
console.log(
  `All runs: level ${average(results, "level")}, ${average(results, "kills")} defeated, ${average(results, "turns")} turns, ATK ${average(results, "attack")}, DEF ${average(results, "defense")}`,
);
if (wins.length > 0) console.log(`Escapes: level ${average(wins, "level")}, ${average(wins, "turns")} turns`);

function decide(snapshot: GameSnapshot): GameCommand {
  const player = snapshot.player;
  const stats = player.stats;
  if (!stats) return { type: "Wait" };
  if (snapshot.onStairs) return { type: "Descend" };
  const blocked = (position: Position) => {
    const tileId = snapshot.map.cells[position.y]?.[position.x];
    return !tileId || catalog.tiles.get(tileId)?.blocks !== false;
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
  if (health < 0.55 && visibleEnemies.length === 0) return { type: "Wait" };
  const reveal = use(["reveal"]);
  if (reveal) return reveal;

  const stairs = findExploredGoal(snapshot);
  if (stairs) {
    const step = findFirstStep(player.position, stairs, canStep, (position) => !occupied(position), 20000);
    if (step) return move(player.position, step);
  }
  const frontier = stepTowardUnexplored(snapshot, canStep, occupied);
  return frontier ? move(player.position, frontier) : { type: "Wait" };
}

/** Turns toward an enemy for free when needed, otherwise swings in the facing direction. */
function faceAndAttack(player: EntityInstance, enemy: EntityInstance): GameCommand {
  const direction = directionToward(player.position, enemy.position);
  if (direction && direction !== player.facing) return { type: "Turn", direction };
  return { type: "Attack" };
}

function findExploredGoal(snapshot: GameSnapshot): Position | undefined {
  for (let y = 0; y < snapshot.map.height; y += 1) {
    for (let x = 0; x < snapshot.map.width; x += 1) {
      if (snapshot.explored[y][x] === "1" && snapshot.map.cells[y][x] === goalTileId) return { x, y };
    }
  }
  return undefined;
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

function average(runs: RunResult[], field: "level" | "kills" | "turns" | "attack" | "defense"): string {
  return (runs.reduce((sum, run) => sum + run[field], 0) / Math.max(1, runs.length)).toFixed(1);
}

function percent(part: number, whole: number): string {
  return `${Math.round((part / Math.max(1, whole)) * 100)}%`;
}

function parseArguments(args: string[]) {
  const parsed = {
    runs: 100,
    firstSeed: 1,
    maxSteps: 8000,
    defaultPath: "public/content/default/default.fods",
    overridePath: "public/content/override/override.fods" as string | undefined,
  };
  for (let index = 0; index < args.length; index += 1) {
    const [name, value] = [args[index], args[index + 1]];
    if (name === "--no-override") {
      parsed.overridePath = undefined;
      continue;
    }
    if (value === undefined) usage(`${name} needs a value.`);
    if (name === "--runs") parsed.runs = positiveInteger(name, value);
    else if (name === "--seed") parsed.firstSeed = positiveInteger(name, value);
    else if (name === "--max-steps") parsed.maxSteps = positiveInteger(name, value);
    else if (name === "--default") parsed.defaultPath = value;
    else if (name === "--override") parsed.overridePath = value;
    else usage(`Unknown option ${name}.`);
    index += 1;
  }
  return parsed;
}

function positiveInteger(name: string, value: string): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) usage(`${name} must be a whole number of at least 1.`);
  return number;
}

function usage(problem: string): never {
  console.error(
    `${problem}\nUsage: npm run playtest -- [--runs 100] [--seed 1] [--max-steps 8000] [--default <file>] [--override <file> | --no-override]`,
  );
  process.exit(2);
}
