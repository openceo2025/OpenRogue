import { access, readFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { loadGameContent } from "../src/core/content";
import { ATLAS_CELL } from "../src/core/portraits";
import type { AssetSource } from "../src/core/types";
import { WorkbookParseError } from "../src/core/workbook/fods";
import { DefaultWorkbookError, formatWorkbookIssue, type WorkbookSource } from "../src/core/workbook/resolve";

const DEFAULT_BASE = "default-workbook/";
const OVERRIDE_BASE = "override-workbook/";

const options = parseArguments(process.argv.slice(2));
const defaultPath = resolve(options.defaultPath);
const overridePath = options.overridePath ? resolve(options.overridePath) : undefined;

try {
  const defaults: WorkbookSource = {
    text: await readFile(defaultPath, "utf8"),
    source: display(defaultPath),
    baseUrl: DEFAULT_BASE,
  };
  const overrideText = overridePath ? await readOptional(overridePath) : undefined;
  const override: WorkbookSource | undefined =
    overridePath && overrideText !== undefined
      ? { text: overrideText, source: display(overridePath), baseUrl: OVERRIDE_BASE }
      : undefined;
  const { catalog, report } = loadGameContent(defaults, override);
  const { pack } = catalog;
  const counts = [
    count(pack.scenarios.length, "scenario"),
    count(pack.maps.length, "map"),
    count(pack.entities.filter((entity) => entity.kind === "player").length, "player"),
    count(pack.entities.filter((entity) => entity.kind === "enemy").length, "enemy", "enemies"),
    count(pack.entities.filter((entity) => entity.kind === "item").length, "item"),
    count(pack.tiles.length, "tile"),
    count(pack.traps?.length ?? 0, "trap"),
    count(pack.music?.length ?? 0, "score"),
    count(pack.sounds?.length ?? 0, "sound"),
  ];
  console.log(`Default workbook ${defaults.source}: valid (${counts.join(", ")})`);
  if (overridePath && override) {
    const inUse = report.overrides.length > 0 ? `: ${report.overrides.join(", ")}` : "";
    console.log(`Override workbook ${override.source}: ${count(report.overrides.length, "override")} in use${inUse}`);
  } else if (overridePath) {
    console.log(`Override workbook ${display(overridePath)}: not found, so only default data is used.`);
  }
  const sceneKeys = catalog.sceneArtKeys(pack.entryScenarioId);
  const undrawn = sceneKeys.filter((key) => !pack.art[key]);
  console.log(`Pixel art: ${count(Object.keys(pack.art).length, "record")} drawn.`);
  if (undrawn.length > 0) {
    console.log(`Note: the start scenario shows ${undrawn.join(", ")} with placeholder art because those sheets have no [frame] sections.`);
  }

  let problems = 0;
  const pictures = Object.values(pack.portraits ?? {});
  const atlases = new Set(pictures.flatMap(row => [row.image, row.fallback])
    .filter((key): key is string => !!key && ATLAS_CELL.test(key)).map(key => key.split(":")[0]));
  for (const atlas of atlases) {
    const path = join(dirname(defaultPath),"assets","portraits",atlas+".webp");
    try {
      const b = await readFile(path);
      if (b.toString("ascii",0,4)!=="RIFF" || b.toString("ascii",8,12)!=="WEBP" || b.readUInt32LE(4)+8!==b.length)
        throw new Error("damaged image");
    } catch {
      console.log("MISSING OR INVALID PICTURE " + display(path));
      problems++;
    }
  }
  if (pictures.length) console.log("Detail pictures: " + count(pictures.length,"record") + ", " + count(atlases.size,"atlas","atlases") + ".");
  for (const fallback of report.fallbacks) {
    console.log(`\nDEFAULT DATA USED for ${fallback.id} because sheet "${fallback.sheet}" has problems:`);
    for (const issue of fallback.issues) {
      console.log(`  - ${formatWorkbookIssue(issue)}`);
      problems += 1;
    }
  }
  for (const issue of report.warnings) {
    console.log(`\nIGNORED ${formatWorkbookIssue(issue)}`);
    problems += 1;
  }
  for (const file of await findMissingFiles(pack.audio)) {
    console.log(`\nMISSING FILE ${file}`);
    problems += 1;
  }
  if (problems > 0) {
    console.log(`\n${count(problems, "problem")} found. The game still starts and uses default data where needed.`);
    process.exitCode = 1;
  } else {
    console.log("No problems found.");
  }
} catch (error) {
  if (error instanceof DefaultWorkbookError || error instanceof WorkbookParseError) console.error(error.message);
  else console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  process.exitCode = 1;
}

async function findMissingFiles(audio: Record<string, AssetSource>): Promise<string[]> {
  const missing = new Set<string>();
  for (const source of Object.values(audio)) {
    for (const url of [source.url, source.fallbackUrl]) {
      const file = url ? urlToFile(url) : undefined;
      if (file && !(await exists(file))) missing.add(display(file));
    }
  }
  return [...missing];
}

function urlToFile(url: string): string | undefined {
  const [base, workbookPath] = url.startsWith(DEFAULT_BASE) ? [DEFAULT_BASE, defaultPath] : [OVERRIDE_BASE, overridePath];
  if (!url.startsWith(base) || !workbookPath) return undefined;
  return join(dirname(workbookPath), ...url.slice(base.length).split("/").map(decodeURIComponent));
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function parseArguments(args: string[]): { defaultPath: string; overridePath?: string } {
  let defaultPath = "public/content/default/default.fods";
  let overridePath: string | undefined = "public/content/override/override.fods";
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--default" || argument === "--override") {
      const value = args[index + 1];
      if (!value) usage(`${argument} needs a file path.`);
      if (argument === "--default") defaultPath = value;
      else overridePath = value;
      index += 1;
    } else if (argument === "--no-override") {
      overridePath = undefined;
    } else {
      usage(`Unknown option ${argument}.`);
    }
  }
  return { defaultPath, overridePath };
}

function usage(problem: string): never {
  console.error(`${problem}\nUsage: npm run validate:content -- [--default <file.fods>] [--override <file.fods> | --no-override]`);
  process.exit(2);
}

function count(value: number, singular: string, plural = `${singular}s`): string {
  return `${value} ${value === 1 ? singular : plural}`;
}

function display(path: string): string {
  return relative(process.cwd(), path) || path;
}
