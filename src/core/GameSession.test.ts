import { describe, expect, it } from "vitest";
import validPackDocument from "./fixtures/valid-pack.json";
import { ContentCatalog } from "./content";
import { GameEngine } from "./GameEngine";
import {
  SessionCompatibilityError,
  SessionIntegrityError,
  SessionValidationError,
} from "./gameSerialization";
import type { GameCommandResult, GameSave } from "./gameProtocol";
import type { ContentPack } from "./types";

describe("deterministic game sessions", () => {
  it("routes commands through ordered, numbered domain events", () => {
    const engine = new GameEngine(createCatalog(), "first-test", { seed: 42 });

    const result = engine.dispatch({ type: "MovePlayer", direction: "east" });

    expect(result.events.map((event) => event.type)).toEqual([
      "DamageDealt",
      "MessageAdded",
      "ActorDefeated",
      "MessageAdded",
      "EntityRemoved",
      "TurnAdvanced",
    ]);
    expect(result.events.map((event) => event.id)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(result.events[0]).toMatchObject({ amount: 3, remainingHp: 0 });
    expect(result.snapshot.turn).toBe(2);
  });

  it("emits item and stat events instead of hiding effect mutations", () => {
    const pack = clonePack();
    const player = pack.entities.find((entity) => entity.kind === "player");
    if (!player?.stats) throw new Error("Fixture player is missing stats.");
    player.stats.hp = 6;
    const engine = new GameEngine(new ContentCatalog(pack), "first-test");

    const result = engine.dispatch({ type: "MovePlayer", direction: "south" });

    expect(result.events.map((event) => event.type).slice(0, 5)).toEqual([
      "ActorMoved",
      "ItemUsed",
      "StatChanged",
      "MessageAdded",
      "EntityRemoved",
    ]);
    expect(result.events.find((event) => event.type === "StatChanged")).toMatchObject({
      stat: "hp",
      previousValue: 6,
      value: 10,
      reason: "heal-small",
    });
    expect(result.snapshot.player.stats?.hp).toBe(10);
  });

  it("produces identical random events and state from the same seed and commands", () => {
    const pack = clonePack();
    const enemy = pack.entities.find((entity) => entity.kind === "enemy");
    if (!enemy) throw new Error("Fixture enemy is missing.");
    enemy.ai = "wander";
    const catalog = new ContentCatalog(pack);
    const first = new GameEngine(catalog, "first-test", { seed: 123456 });
    const second = new GameEngine(catalog, "first-test", { seed: 123456 });
    const commands = ["west", "west", "north", "north"] as const;

    const firstResults = commands.map((direction) => first.dispatch({ type: "MovePlayer", direction }));
    const secondResults = commands.map((direction) => second.dispatch({ type: "MovePlayer", direction }));

    expect(firstResults.map(projectResult)).toEqual(secondResults.map(projectResult));
    expect(first.serializableState()).toEqual(second.serializableState());
    expect(first.serializableState().random.draws).toBeGreaterThan(0);
  });

  it("returns snapshots and serializable state as defensive copies", () => {
    const engine = new GameEngine(createCatalog(), "first-test");
    const snapshot = engine.snapshot();
    const state = engine.serializableState();
    if (!snapshot.player.stats || !state.entities[0].stats) throw new Error("Fixture player is missing stats.");

    snapshot.player.stats.hp = 0;
    snapshot.map.tiles[1] = "#####";
    state.entities[0].stats.hp = 0;
    state.random.draws = 999;

    expect(engine.snapshot().player.stats?.hp).toBe(10);
    expect(engine.snapshot().map.tiles[1]).toBe("#...#");
    expect(engine.serializableState().random.draws).toBe(0);
  });

  it("restores a save and remains deterministic after play continues", () => {
    const catalog = createCatalog();
    const original = new GameEngine(catalog, "first-test", { seed: 987 });
    original.dispatch({ type: "MovePlayer", direction: "east" });
    original.dispatch({ type: "MovePlayer", direction: "south" });
    original.dispatch({ type: "MovePlayer", direction: "east" });

    const restored = GameEngine.restore(catalog, original.serialize(), "round-trip save");

    expect(restored.snapshot()).toEqual(original.snapshot());
    expect(restored.commandHistory()).toEqual(original.commandHistory());
    const nextOriginal = original.dispatch({ type: "MovePlayer", direction: "south" });
    const nextRestored = restored.dispatch({ type: "MovePlayer", direction: "south" });
    expect(projectResult(nextRestored)).toEqual(projectResult(nextOriginal));
  });

  it("replays the command log to the same events and final snapshot", () => {
    const catalog = createCatalog();
    const original = new GameEngine(catalog, "first-test", { seed: 314159 });
    const originalResults = [
      original.dispatch({ type: "MovePlayer", direction: "east" }),
      original.dispatch({ type: "MovePlayer", direction: "south" }),
      original.dispatch({ type: "MovePlayer", direction: "east" }),
    ];

    const replayed = GameEngine.replay(catalog, original.serializeReplay(), "round-trip replay");

    expect(replayed.results.map(projectResult)).toEqual(originalResults.map(projectResult));
    expect(replayed.engine.snapshot()).toEqual(original.snapshot());
  });

  it("rejects malformed, tampered, and content-incompatible sessions", () => {
    const catalog = createCatalog();
    const engine = new GameEngine(catalog, "first-test");
    engine.dispatch({ type: "MovePlayer", direction: "west" });

    expect(() => GameEngine.restore(catalog, "{broken", "broken JSON")).toThrow(SessionValidationError);

    const tampered = engine.toSave();
    tampered.state.turn += 1;
    expect(() => GameEngine.restore(catalog, tampered, "tampered save")).toThrow(SessionIntegrityError);

    const changedPack = clonePack();
    changedPack.name = "Changed Fixture Pack";
    expect(() => GameEngine.restore(new ContentCatalog(changedPack), engine.toSave(), "old content save")).toThrow(
      SessionCompatibilityError,
    );

    const invalidReplay = engine.toReplay() as unknown as { commands: Array<Record<string, unknown>> };
    invalidReplay.commands[0].direction = "up";
    expect(() => GameEngine.replay(catalog, invalidReplay, "invalid replay")).toThrow(SessionValidationError);
  });

  it("does not let callers mutate a save object back into the live engine", () => {
    const engine = new GameEngine(createCatalog(), "first-test");
    const save: GameSave = engine.toSave();
    save.state.entities[0].position.x = 99;
    save.commands.push({ type: "MovePlayer", direction: "east" });

    expect(engine.snapshot().player.position).toEqual({ x: 1, y: 1 });
    expect(engine.commandHistory()).toEqual([]);
  });
});

function createCatalog(): ContentCatalog {
  return new ContentCatalog(clonePack(), "session fixture");
}

function clonePack(): ContentPack {
  return JSON.parse(JSON.stringify(validPackDocument)) as ContentPack;
}

function projectResult(result: GameCommandResult): Pick<GameCommandResult, "command" | "events" | "snapshot"> {
  return { command: result.command, events: result.events, snapshot: result.snapshot };
}
