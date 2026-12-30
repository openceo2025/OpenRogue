import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { loadGameContent, type LoadedGameContent } from "./content";
import { enemy, loadTestContent, player, smallGrid, withChanges } from "./fixtures/testWorkbooks";
import { GameEngine } from "./GameEngine";
import { defaultMaxSteps, playRun } from "./playtestBot";
import { MAX_SESSION_COMMANDS } from "./gameProtocol";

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
  it("keeps the appraisal bag and moves on instead of repeatedly dropping it on the way to the stairs", () => {
    expect(defaultMaxSteps(255)).toBeLessThanOrEqual(MAX_SESSION_COMMANDS);
    const {result} = playRun(content.catalog, "scenario-004", 12, 1200);
    expect(result.floor).toBeGreaterThan(11);
  });

  it("saves and restores, and replays, a whole run", () => {
    const { catalog } = content;
    // The first seed whose run ends.
    const runs = [1, 2, 3, 4, 5].map((seed) => playRun(catalog, catalog.pack.entryScenarioId, seed));
    const { engine, result } = runs.find((run) => run.result.status !== "playing") ?? runs[0];
    expect(result.status).not.toBe("playing");
    expect(result.floor).toBeGreaterThan(1);

    const restored = GameEngine.restore(catalog, engine.serialize(), "bot run save");
    expect(restored.snapshot()).toEqual(engine.snapshot());
    const replayed = GameEngine.replay(catalog, engine.serializeReplay(), "bot run replay");
    expect(replayed.engine.snapshot()).toEqual(engine.snapshot());
  });

  it("resumes a suspended run from the floor it was on, or from the seed alone, to the same state", () => {
    const { catalog } = content;
    const scenarioId = catalog.pack.entryScenarioId;
    const { engine, result } = playRun(catalog, scenarioId, 3);
    expect(result.floor).toBeGreaterThan(2);
    const commands = engine.commandHistory();

    // Replay the run to take the state it had when it entered its last floor, as a suspend save does.
    const replay = new GameEngine(catalog, scenarioId, { seed: 3 });
    let checkpoint = { commandCount: 0, state: replay.serializableState() };
    commands.forEach((command, index) => {
      const { events } = replay.dispatch(command);
      if (events.some((event) => event.type === "FloorChanged")) checkpoint = { commandCount: index + 1, state: replay.serializableState() };
    });
    expect(checkpoint.commandCount).toBeGreaterThan(0);

    const fromCheckpoint = GameEngine.resume(catalog, { scenarioId, seed: 3, commands, checkpoint });
    const fromSeed = GameEngine.resume(catalog, { scenarioId, seed: 3, commands });
    expect(fromCheckpoint.serializableState()).toEqual(engine.serializableState());
    expect(fromSeed.serializableState()).toEqual(engine.serializableState());
    expect(fromCheckpoint.commandHistory()).toEqual(commands);
    expect(() => GameEngine.resume(catalog, { scenarioId, seed: 4, commands, checkpoint })).toThrow(/another seed/);
  });

  it("reports both guaranteed drops from the practice fight and skips the empty floor", () => {
    const { catalog } = content;
    expect(playRun(catalog, "scenario-003", 1, 10).clearedFloorDrops).toEqual([]);
    expect(playRun(catalog, "scenario-003", 1).clearedFloorDrops).toEqual([2]);
  });

  it("plays fixed seeds to the same outcomes as before", () => {
    const { catalog } = content;
    const outcomes = [1, 2, 3, 4, 5].map((seed) => playRun(catalog, catalog.pack.entryScenarioId, seed).result);
    expect(outcomes).toMatchSnapshot();
  });

  it("records the turn and level on reaching each floor, and what defeated the player", () => {
    const twoFloors = withChanges((book) => {
      book.floors.push({ scenario: 1, floor: 2, map: 1 });
    });
    const won = playRun(loadTestContent({ defaults: twoFloors }).catalog, "scenario-001", 1).result;
    expect(won.status).toBe("won");
    expect(won.arrivals.map((arrival) => arrival.floor)).toEqual([1, 2]);
    expect(won.arrivals[0]).toMatchObject({ floor: 1, turn: 1, level: 1 });
    expect(won.arrivals[1].turn).toBeGreaterThan(won.arrivals[0].turn);
    expect(won).not.toHaveProperty("defeatedBy");

    const strongSlime = withChanges((book) => {
      book.enemies.set(1, enemy({ maxHp: 99, attack: 99 }));
    });
    const slain = playRun(loadTestContent({ defaults: strongSlime }).catalog, "scenario-001", 1).result;
    expect(slain).toMatchObject({ status: "lost", defeatedBy: "Slime" });

    // A corridor far longer than a starving player can walk.
    const corridor = [Array(12).fill(2), [2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 3, 2], Array(12).fill(2)];
    const hungry = withChanges((book) => {
      book.players.set(1, player({ maxHp: 3, fullness: 1, hungerTurns: 1 }));
      book.grids.set(1, smallGrid({ grid: corridor, placements: [] }));
    });
    const starved = playRun(loadTestContent({ defaults: hungry }).catalog, "scenario-001", 1).result;
    expect(starved).toMatchObject({ status: "lost", defeatedBy: "hunger" });
  });
});
