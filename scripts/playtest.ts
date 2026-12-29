import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { loadGameContent } from "../src/core/content";
import { defaultMaxSteps, playRun, type BotRun } from "../src/core/playtestBot";
import { recordId } from "../src/core/workbook/records";
import type { WorkbookSource } from "../src/core/workbook/resolve";

/**
 * Plays a scenario with the playtest bot (src/core/playtestBot.ts) over many seeds and reports how far it
 * gets: escapes, where and to what runs fell, and the turn and level on reaching milestone floors.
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
const scenarioId = options.scenario ?? catalog.pack.entryScenarioId;
const scenario = catalog.scenarios.get(scenarioId);
if (!scenario) usage(`Scenario ${scenarioId} does not exist. Give a number from the scenarios sheet, such as --scenario 2.`);
if (options.hero !== undefined) {
  const hero = catalog.entities.get(recordId("player", options.hero));
  if (!scenario.floors[0].court || hero?.person?.role !== "hero" || hero.person.rank !== 1) {
    usage("--hero needs a rank-1 hero on an opening court. Try --scenario 4 --hero 11.");
  }
  console.log(`Hero ${hero.id} (${hero.name})`);
}
const floorCount = scenario.floors.length;
const maxSteps = options.maxSteps ?? defaultMaxSteps(floorCount);

const started = performance.now();
const results: BotRun[] = [];
const drops: number[] = [];
for (let seed = options.firstSeed; seed < options.firstSeed + options.runs; seed += 1) {
  const { result, clearedFloorDrops } = playRun(catalog, scenario.id, seed, maxSteps, options.hero);
  results.push(result);
  drops.push(...clearedFloorDrops);
}
const elapsed = performance.now() - started;

const wins = results.filter((result) => result.status === "won");
const losses = results.filter((result) => result.status === "lost");
const unfinished = results.length - wins.length - losses.length;
// Long scenarios count falls in bands of ten floors.
const band = floorCount > 10 ? 10 : 1;
const bandName = (floor: number) => {
  if (band === 1) return String(floor);
  const first = Math.floor((floor - 1) / band) * band + 1;
  return `${first}-${Math.min(floorCount, first + band - 1)}`;
};

console.log(`Scenario ${scenario.id} (${scenario.name}), ${floorCount} floors, ${options.runs} runs from seed ${options.firstSeed}`);
console.log(`Escaped: ${wins.length} (${percent(wins.length, results.length)})`);
console.log(`Fell on floor: ${countList(losses.map((result) => result.floor), (floor) => floor, bandName)}`);
if (losses.length > 0) {
  console.log(`Median floor fallen on: ${median(losses.map((result) => result.floor))}`);
  console.log(`Defeated by: ${countList(losses.map((result) => result.defeatedBy ?? "unknown"), undefined, String, true)}`);
  console.log(`Starved: ${losses.filter((result) => result.defeatedBy === "hunger").length}`);
}
if (unfinished > 0) console.log(`Unfinished after ${maxSteps} commands: ${unfinished}`);
if (drops.length) {
  const total = drops.reduce((sum, count) => sum + count, 0);
  console.log(`Loot from initial enemies: ${total} drops on ${drops.length} cleared floors (mean ${(total / drops.length).toFixed(2)}, ${drops.filter(count => !count).length} without drops)`);
}
console.log("Reached (runs, then averages of turn, level, max HP, attack, defense):");
for (const floor of milestones(floorCount)) {
  const arrivals = results.flatMap((result) => result.arrivals.filter((arrival) => arrival.floor === floor));
  if (arrivals.length === 0) break;
  const turn = arrivals.reduce((sum, arrival) => sum + arrival.turn, 0) / arrivals.length;
  const mean = (field: "level" | "maxHp" | "attack" | "defense") => (arrivals.reduce((sum, arrival) => sum + arrival[field], 0) / arrivals.length).toFixed(1);
  console.log(`  floor ${floor}: ${arrivals.length}, turn ${turn.toFixed(0)}, level ${mean("level")}, HP ${mean("maxHp")}, ATK ${mean("attack")}, DEF ${mean("defense")}`);
}
console.log(
  `All runs: level ${average(results, "level")}, ${average(results, "kills")} defeated, ${average(results, "turns")} turns, ATK ${average(results, "attack")}, DEF ${average(results, "defense")}`,
);
if (wins.length > 0) console.log(`Escapes: level ${average(wins, "level")}, ${average(wins, "turns")} turns`);
console.log(`Played in ${(elapsed / 1000).toFixed(1)} s, ${(elapsed / Math.max(1, results.length)).toFixed(0)} ms per run`);

/** Every floor after the first in a short scenario; every tenth floor and the last in a long one. */
function milestones(floors: number): number[] {
  if (floors <= 10) return Array.from({ length: floors - 1 }, (_, index) => index + 2);
  const list = Array.from({ length: Math.floor(floors / 10) }, (_, index) => (index + 1) * 10);
  return list.at(-1) === floors ? list : [...list, floors];
}

/** "key: count" pairs, grouped by `groupOf`, in key order or, with `byCount`, most common first. */
function countList<T>(values: T[], order: ((value: T) => number) | undefined, groupOf: (value: T) => string, byCount = false): string {
  const groups = new Map<string, { count: number; order: number }>();
  for (const value of values) {
    const name = groupOf(value);
    const group = groups.get(name) ?? { count: 0, order: order ? order(value) : 0 };
    group.count += 1;
    groups.set(name, group);
  }
  const entries = [...groups].sort((a, b) => (byCount ? b[1].count - a[1].count : a[1].order - b[1].order));
  return entries.map(([name, group]) => `${name}: ${group.count}`).join(", ") || "none";
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function average(runs: BotRun[], field: "level" | "kills" | "turns" | "attack" | "defense"): string {
  return (runs.reduce((sum, run) => sum + run[field], 0) / Math.max(1, runs.length)).toFixed(1);
}

function percent(part: number, whole: number): string {
  return `${Math.round((part / Math.max(1, whole)) * 100)}%`;
}

function parseArguments(args: string[]) {
  const parsed = {
    runs: 100,
    firstSeed: 1,
    scenario: undefined as string | undefined,
    hero: undefined as number | undefined,
    maxSteps: undefined as number | undefined,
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
    else if (name === "--scenario") parsed.scenario = /^\d+$/.test(value) ? recordId("scenario", positiveInteger(name, value)) : value;
    else if (name === "--hero") parsed.hero = positiveInteger(name, value);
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
    `${problem}\nUsage: npm run playtest -- [--scenario <number>] [--hero <number>] [--runs 100] [--seed 1] [--max-steps <commands>] [--default <file>] [--override <file> | --no-override]`,
  );
  process.exit(2);
}
