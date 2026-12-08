import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { loadGameContent, type LoadedGameContent } from "./content";
import { GameEngine } from "./GameEngine";
import { playRun } from "./playtestBot";

/**
 * Whole runs of the built-in game, played by the playtest bot. They catch a save or replay schema that
 * forgot a new command or state field, and any change to how the built-in game plays out.
 *
 * When rules or built-in content change on purpose, update the recorded outcomes with
 * `npx vitest run -u src/core/playtestBot.test.ts` and say so in the commit. When they change and nobody
 * meant them to, find out why.
 */

let content: LoadedGameContent;

beforeAll(() => {
  const text = readFileSync(resolve("public/content/default/default.fods"), "utf8");
  content = loadGameContent({ text, source: "default.fods", baseUrl: "content/default/" });
});

describe("the built-in game played by the bot", () => {
  it("saves and restores, and replays, a whole run", () => {
    const { catalog } = content;
    // The first seed whose run ends; a few runs stall until the bot's command limit.
    const runs = [1, 2, 3, 4, 5].map((seed) => playRun(catalog, catalog.pack.entryScenarioId, seed));
    const { engine, result } = runs.find((run) => run.result.status !== "playing") ?? runs[0];
    expect(result.status).not.toBe("playing");
    expect(result.floor).toBeGreaterThan(1);

    const restored = GameEngine.restore(catalog, engine.serialize(), "bot run save");
    expect(restored.snapshot()).toEqual(engine.snapshot());
    const replayed = GameEngine.replay(catalog, engine.serializeReplay(), "bot run replay");
    expect(replayed.engine.snapshot()).toEqual(engine.snapshot());
  });

  it("plays fixed seeds to the same outcomes as before", () => {
    const { catalog } = content;
    const outcomes = [1, 2, 3, 4, 5].map((seed) => playRun(catalog, catalog.pack.entryScenarioId, seed).result);
    expect(outcomes).toMatchSnapshot();
  });
});
