import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseFods, WorkbookParseError, writeFods } from "../src/core/workbook/fods";
import { MigrationError, migrateVersion3Workbook } from "../src/core/workbook/migrate";
import { workbookPresentation } from "../src/core/workbook/presentation";

/**
 * Converts a workbook of format version 3 to format version 4.
 *
 * Usage: npm run migrate:workbook -- <input.fods> <output.fods> [--boards <version 3 default.fods>] [--as default|override] [--force]
 */

const options = parseArguments(process.argv.slice(2));
try {
  const input = parseFods(await readFile(resolve(options.input), "utf8"), options.input);
  const boards = options.boards ? parseFods(await readFile(resolve(options.boards), "utf8"), options.boards) : undefined;
  const { workbook, palette, notes } = migrateVersion3Workbook(input, { boards });
  await writeFile(resolve(options.output), writeFods(workbook, workbookPresentation({ role: options.role, sheets: workbook.sheets, palette })));
  console.log(`Wrote ${options.output} (format version 4, ${workbook.sheets.length} sheets).`);
  for (const note of notes) console.log(`NOTE ${note}`);
  console.log(`Check it with: npm run validate:content -- ${options.role === "default" ? `--default ${options.output} --no-override` : `--override ${options.output}`}`);
} catch (error) {
  if (error instanceof MigrationError || error instanceof WorkbookParseError) console.error(error.message);
  else console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  process.exitCode = 1;
}

function parseArguments(args: string[]): { input: string; output: string; boards?: string; role: "default" | "override" } {
  const positional: string[] = [];
  let boards: string | undefined;
  let role: "default" | "override" = "override";
  let force = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--boards" || argument === "--as") {
      const value = args[index + 1];
      if (!value) usage(`${argument} needs a value.`);
      if (argument === "--boards") boards = value;
      else if (value === "default" || value === "override") role = value;
      else usage("--as must be default or override.");
      index += 1;
    } else if (argument === "--force") {
      force = true;
    } else if (argument.startsWith("--")) {
      usage(`Unknown option ${argument}.`);
    } else {
      positional.push(argument);
    }
  }
  if (positional.length !== 2) usage("Give an input workbook and an output file.");
  const [input, output] = positional;
  if (resolve(input) === resolve(output)) usage("The output file must be different from the input workbook, so the original is kept.");
  if (existsSync(resolve(output)) && !force) usage(`${output} already exists. Choose another file, or pass --force to replace it.`);
  return { input, output, boards, role };
}

function usage(problem: string): never {
  console.error(
    `${problem}\nUsage: npm run migrate:workbook -- <input.fods> <output.fods> [--boards <version 3 default.fods>] [--as default|override] [--force]`,
  );
  process.exit(2);
}
