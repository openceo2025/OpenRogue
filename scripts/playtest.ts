import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { loadGameContent } from "../src/core/content";
import { DEFAULT_MAX_STEPS, playRun, type BotRun } from "../src/core/playtestBot";
import type { WorkbookSource } from "../src/core/workbook/resolve";

/**
 * Plays the start scenario with the playtest bot (src/core/playtestBot.ts) over many seeds and reports
 * how far it gets.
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

const results: BotRun[] = [];
for (let seed = options.firstSeed; seed < options.firstSeed + options.runs; seed += 1) {
  results.push(playRun(catalog, scenario.id, seed, options.maxSteps).result);
}

const wins = results.filter((result) => result.status === "won");
const losses = results.filter((result) => result.status === "lost");
const unfinished = results.length - wins.length - losses.length;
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
if (unfinished > 0) console.log(`Unfinished after ${options.maxSteps} commands: ${unfinished}`);
console.log(
  `All runs: level ${average(results, "level")}, ${average(results, "kills")} defeated, ${average(results, "turns")} turns, ATK ${average(results, "attack")}, DEF ${average(results, "defense")}`,
);
if (wins.length > 0) console.log(`Escapes: level ${average(wins, "level")}, ${average(wins, "turns")} turns`);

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
    maxSteps: DEFAULT_MAX_STEPS,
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
