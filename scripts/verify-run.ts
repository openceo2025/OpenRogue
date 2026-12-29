import { readFileSync, statSync } from "node:fs";
import { loadGameContent } from "../src/core/content";
import { verifyRun } from "../src/core/verifyRun";

function source(name: string) {
  const path = `public/content/${name}/${name}.fods`;
  return { text: readFileSync(path, "utf8"), source: name + ".fods", baseUrl: `content/${name}/` };
}

try {
  const [file, number, seed, hero, ...rest] = process.argv.slice(2);
  const valid = (s: string, min: number, max: number) => /^\d+$/.test(s) && +s >= min && +s <= max;
  if (
    !file ||
    rest.length ||
    (number !== undefined && (!valid(number, 1, 255) || !valid(seed, 0, 0xffffffff))) ||
    (hero !== undefined && !valid(hero, 1, 255))
  ) {
    throw new Error("Usage: npm run verify:run -- result.json [scenario-number seed [hero-number]]");
  }
  if (statSync(file).size > 32_000_000) throw new Error("Replay exceeds the 32 MB input limit.");
  const { catalog, report } = loadGameContent(source("default"), source("override"));
  if (report.fallbacks.length || report.warnings.length)
    throw new Error("Run npm run validate:content first. Check failed overrides.");
  const assignment =
    number === undefined
      ? undefined
      : {
          scenarioId: "scenario-" + String(Number(number)).padStart(3, "0"),
          seed: Number(seed),
          hero: hero === undefined ? undefined : Number(hero),
        };
  console.log(JSON.stringify(verifyRun(catalog, readFileSync(file, "utf8"), assignment), null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
