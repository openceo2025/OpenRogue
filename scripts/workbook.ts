import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { ContentIntegrityError, loadGameContent, type LoadedGameContent } from "../src/core/content";
import {
  addColumn,
  changedRecords,
  formatDrawing,
  formatLayout,
  getDrawing,
  getLayout,
  paletteColors,
  parseDrawing,
  parseLayout,
  setDrawing,
  setFloor,
  setLayout,
  setRow,
  tileColorsFromArt,
  tileColorsFromStyles,
  WorkbookEditError,
  writeWorkbook,
  type CellUpdates,
  type SpawnPair,
} from "../src/core/workbook/edit";
import { parseFods, WorkbookParseError, type CellValue, type Workbook } from "../src/core/workbook/fods";
import { ART_KINDS, type ArtKind } from "../src/core/workbook/records";
import { DefaultWorkbookError, formatWorkbookIssue } from "../src/core/workbook/resolve";

/**
 * Reads a workbook, applies one change, checks the result the way the game reads it, and writes it
 * back. Nothing is written when the check finds a problem.
 *
 * Usage: npm run workbook -- [--file default|override|<path>] [--as default|override] [--out <path>] [--force] [--dry-run] <command> ...
 *
 * Commands:
 *   row <sheet> <no> <column>=<value> ...       add or change the row of a record in a list sheet; an empty value clears the cell
 *   column <sheet> <name> [--after <column>]    add a column to a list sheet or the floors sheet
 *   floor <scenario> <floor> <column>=<value> ... [enemySpawns=1:6,3:3] [itemSpawns=1:5]
 *                                               add or change a floor; spawn lists are number:weight pairs
 *   art-get <kind> <no> [<file>]                print a drawing as text, or save it to a file
 *   art-set <kind> <no> <file>                  draw a record from a text file
 *   layout-get <map> [<file>]                   print a hand-drawn map layout as text, or save it to a file
 *   layout-set <map> <file>                     draw a map layout from a text file
 *   rewrite                                     write the workbook back unchanged
 *
 * The default target is public/content/default/default.fods; --file override is the override template.
 * Both are changed in place. Any other workbook is only read, and the result goes to the --out file.
 */

const DEFAULT_PATH = "public/content/default/default.fods";
const OVERRIDE_PATH = "public/content/override/override.fods";

interface Options {
  input: string;
  output: string;
  /** Unset when the workbook itself decides: the default workbook keeps its sheets from being added or removed. */
  role?: "default" | "override";
  dryRun: boolean;
  command: string;
  args: string[];
  after?: string;
}

const options = parseArguments(process.argv.slice(2));
try {
  await run(options);
} catch (error) {
  if (error instanceof WorkbookEditError || error instanceof WorkbookParseError) {
    console.error(error.message);
    process.exitCode = 1;
  } else {
    throw error;
  }
}

async function run(given: Options): Promise<void> {
  const text = await readFile(resolve(given.input), "utf8");
  const options = { ...given, role: given.role ?? (text.includes('table:structure-protected="true"') ? "default" : "override") } as const;
  const workbook = parseFods(text, basename(options.input));
  const { command, args } = options;

  if (command === "art-get" || command === "layout-get") {
    const output = command === "art-get" ? printDrawing(workbook, args) : printLayout(workbook, args);
    const file = command === "art-get" ? args[2] : args[1];
    if (file) {
      await writeFile(resolve(file), output);
      console.log(`Saved ${file}.`);
    } else {
      process.stdout.write(output);
    }
    return;
  }

  const defaultText = options.role === "override" ? await readFile(resolve(DEFAULT_PATH), "utf8") : undefined;
  const before = load(options, text, defaultText);
  switch (command) {
    case "row": {
      const [sheet, number, ...pairs] = args;
      if (!sheet || !number || pairs.length === 0) usage("row needs a sheet, a number, and at least one column=value.");
      setRow(workbook, sheet, wholeNumber(number, "The record number"), cellUpdates(pairs));
      break;
    }
    case "column": {
      const [sheet, name] = args;
      if (!sheet || !name) usage("column needs a sheet and a column name.");
      addColumn(workbook, sheet, name, { after: options.after });
      break;
    }
    case "floor": {
      const [scenario, floor, ...pairs] = args;
      if (!scenario || !floor) usage("floor needs a scenario number and a floor number.");
      const spawns: Partial<Record<"enemySpawns" | "itemSpawns", SpawnPair[]>> = {};
      const cells = cellUpdates(
        pairs.filter((pair) => {
          const [name, value] = splitPair(pair);
          if (name !== "enemySpawns" && name !== "itemSpawns") return true;
          spawns[name] = spawnList(value);
          return false;
        }),
      );
      setFloor(workbook, wholeNumber(scenario, "The scenario number"), wholeNumber(floor, "The floor number"), { cells, ...spawns });
      break;
    }
    case "art-set": {
      const [kind, number, file] = args;
      if (!file) usage("art-set needs a kind, a number, and a text file.");
      setDrawing(workbook, artKind(kind), wholeNumber(number, "The record number"), parseDrawing(await readText(file)));
      break;
    }
    case "layout-set": {
      const [number, file] = args;
      if (!file) usage("layout-set needs a map number and a text file.");
      setLayout(workbook, wholeNumber(number, "The map number"), parseLayout(await readText(file)));
      break;
    }
    case "rewrite":
      break;
    default:
      usage(`Unknown command ${command}.`);
  }

  const result = writeBack(workbook, text, defaultText, options, before);
  const after = load(options, result, defaultText);
  const changes = changedRecords(before.catalog.pack, after.catalog.pack);
  console.log(changes.length === 0 ? "The game reads the same content as before." : `Changed: ${changes.join(", ")}`);
  if (options.dryRun) {
    console.log("Dry run: nothing was written.");
    return;
  }
  if (result === text && resolve(options.output) === resolve(options.input)) {
    console.log(`${options.output} is already in this state, so it was not rewritten.`);
    return;
  }
  await writeFile(resolve(options.output), result);
  console.log(`Wrote ${options.output}.`);
}

/**
 * Writes the changed workbook with the colors of the palette (the default palette, then the override's own
 * keys) and of the tiles: the colors it was written with, and the most common color of tiles drawn since.
 */
function writeBack(workbook: Workbook, original: string, defaultText: string | undefined, options: Required<Pick<Options, "role">>, before: LoadedGameContent): string {
  const palette = new Map([...(defaultText ? paletteColors(parseFods(defaultText, "default.fods")) : []), ...paletteColors(workbook)]);
  const tileColors = tileColorsFromArt(before.catalog.pack);
  for (const [tile, color] of tileColorsFromStyles(original)) tileColors.set(tile, color);
  return writeWorkbook(workbook, { role: options.role, palette, tileColors });
}

/** Loads content the way the game does; a default workbook must be valid, and an override must have no problems. */
function load(options: Pick<Options, "role" | "input">, text: string, defaultText: string | undefined): LoadedGameContent {
  try {
    if (options.role === "default") return loadGameContent({ text, source: basename(options.input), baseUrl: "content/default/" });
    const content = loadGameContent(
      { text: defaultText as string, source: "default.fods", baseUrl: "content/default/" },
      { text, source: basename(options.input), baseUrl: "content/override/" },
    );
    const problems = [
      ...content.report.fallbacks.flatMap((fallback) => fallback.issues.map((issue) => `${fallback.id} is not used: ${formatWorkbookIssue(issue)}`)),
      ...content.report.warnings.map(formatWorkbookIssue),
    ];
    if (problems.length > 0) throw new WorkbookEditError(`The override workbook would have problems, so nothing was written:\n- ${problems.join("\n- ")}`);
    return content;
  } catch (error) {
    if (error instanceof DefaultWorkbookError || error instanceof ContentIntegrityError) {
      throw new WorkbookEditError(`The workbook would have problems, so nothing was written:\n${error.message}`);
    }
    throw error;
  }
}

async function readText(file: string): Promise<string> {
  if (!existsSync(resolve(file))) throw new WorkbookEditError(`${file} does not exist.`);
  return readFile(resolve(file), "utf8");
}

function printDrawing(workbook: Workbook, args: string[]): string {
  const [kind, number] = args;
  if (!kind || !number) usage("art-get needs a kind and a number.");
  const drawing = getDrawing(workbook, artKind(kind), wholeNumber(number, "The record number"));
  if (!drawing) throw new WorkbookEditError(`${kind} ${number} has no drawing.`);
  return formatDrawing(drawing);
}

function printLayout(workbook: Workbook, args: string[]): string {
  const [number] = args;
  if (!number) usage("layout-get needs a map number.");
  const layout = getLayout(workbook, wholeNumber(number, "The map number"));
  if (!layout) throw new WorkbookEditError(`Map ${number} has no layout sheet.`);
  return formatLayout(layout);
}

function cellUpdates(pairs: string[]): CellUpdates {
  const updates: CellUpdates = {};
  for (const pair of pairs) {
    const [name, value] = splitPair(pair);
    updates[name] = cellValue(value);
  }
  return updates;
}

function splitPair(pair: string): [string, string] {
  const index = pair.indexOf("=");
  if (index <= 0) usage(`"${pair}" is not column=value.`);
  return [pair.slice(0, index).trim(), pair.slice(index + 1)];
}

/** Numbers and TRUE/FALSE become number and TRUE/FALSE cells; anything else stays text. */
function cellValue(value: string): CellValue | undefined {
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (/^(true|false)$/i.test(trimmed)) return trimmed.toLowerCase() === "true";
  return value;
}

function spawnList(value: string): SpawnPair[] {
  if (value.trim() === "") return [];
  return value.split(",").map((entry) => {
    const match = /^\s*(\d+)\s*:\s*(\d+)\s*$/.exec(entry);
    if (!match) usage(`"${entry}" is not number:weight, such as 4:3.`);
    return { no: Number(match[1]), weight: Number(match[2]) };
  });
}

function artKind(value: string | undefined): ArtKind {
  const kind = ART_KINDS.find((candidate) => candidate === value?.toLowerCase());
  if (!kind) usage(`The kind must be one of ${ART_KINDS.join(", ")}.`);
  return kind;
}

function wholeNumber(value: string | undefined, what: string): number {
  const number = Number(value);
  if (!Number.isInteger(number)) usage(`${what} must be a whole number (found "${value}").`);
  return number;
}

function parseArguments(args: string[]): Options {
  let file = "default";
  let role: "default" | "override" | undefined;
  let out: string | undefined;
  let force = false;
  let dryRun = false;
  let after: string | undefined;
  const positional: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    const value = args[index + 1];
    if (argument === "--file" || argument === "--out" || argument === "--as" || argument === "--after") {
      if (!value) usage(`${argument} needs a value.`);
      if (argument === "--file") file = value;
      else if (argument === "--out") out = value;
      else if (argument === "--after") after = value;
      else if (value === "default" || value === "override") role = value;
      else usage("--as must be default or override.");
      index += 1;
    } else if (argument === "--force") {
      force = true;
    } else if (argument === "--dry-run") {
      dryRun = true;
    } else if (argument.startsWith("--")) {
      usage(`Unknown option ${argument}.`);
    } else {
      positional.push(argument);
    }
  }
  const [command, ...rest] = positional;
  if (!command) usage("Give a command.");
  const shipped = file === "default" ? DEFAULT_PATH : file === "override" ? OVERRIDE_PATH : undefined;
  const input = shipped ?? file;
  if (!existsSync(resolve(input))) usage(`${input} does not exist.`);
  let output = out ?? input;
  if (!shipped && !command.endsWith("-get")) {
    if (!out) usage("A workbook other than the shipped two is never changed in place. Give --out with a new file.");
    if (resolve(out) === resolve(input)) usage("The --out file must be different from the workbook you read, so the original is kept.");
    if (existsSync(resolve(out)) && !force) usage(`${out} already exists. Choose another file, or pass --force to replace it.`);
    output = out;
  }
  const shippedRole = file === "default" ? "default" : file === "override" ? "override" : undefined;
  return { input, output, role: role ?? shippedRole, dryRun, command, args: rest, after };
}

function usage(problem: string): never {
  console.error(
    `${problem}\nUsage: npm run workbook -- [--file default|override|<path>] [--as default|override] [--out <path>] [--force] [--dry-run] <command> ...\n` +
      "Commands: row, column, floor, art-get, art-set, layout-get, layout-set, rewrite. See scripts/workbook.ts.",
  );
  process.exit(2);
}
