import { readFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { ContentCatalog } from "../src/core/content";
import { ContentValidationError } from "../src/core/contentSchema";

const requestedPaths = process.argv.slice(2);
const paths = requestedPaths.length > 0 ? requestedPaths : ["public/content/default-pack/pack.json"];
let failed = false;

for (const requestedPath of paths) {
  const absolutePath = resolve(requestedPath);
  const displayPath = relative(process.cwd(), absolutePath) || absolutePath;
  try {
    const text = await readFile(absolutePath, "utf8");
    const document = parseJson(text, displayPath);
    const catalog = new ContentCatalog(document, displayPath);
    console.log(
      `VALID ${displayPath} (${catalog.pack.entities.length} entities, ${catalog.pack.maps.length} maps, ${catalog.pack.scenarios.length} scenarios)`,
    );
  } catch (error) {
    failed = true;
    if (error instanceof ContentValidationError || error instanceof Error) {
      console.error(`INVALID ${displayPath}\n${error.message}`);
    } else {
      console.error(`INVALID ${displayPath}\n${String(error)}`);
    }
  }
}

if (failed) process.exitCode = 1;

function parseJson(text: string, source: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`${source} is not valid JSON: ${detail}`);
  }
}
