import { describe, expect, it } from "vitest";
import { ContentCatalog } from "./content";
import { bookSheets, defaultTestBook, enemy, loadTestContent, smallGrid, withChanges, workbookSource } from "./fixtures/testWorkbooks";
import { GameEngine } from "./GameEngine";
import { contentHash, SessionCompatibilityError, SessionIntegrityError, SessionValidationError } from "./gameSerialization";
import { resolveWorkbooks } from "./workbook/resolve";
import { MAX_BAG_SIZE, type GameCommand, type GameCommandResult, type GameSave } from "./gameProtocol";

describe("deterministic game sessions", () => {
  it("routes commands through ordered, numbered domain events", () => {
    const engine = new GameEngine(createCatalog(), "scenario-001", { seed: 42 });

    const turned = engine.dispatch({ type: "Turn", direction: "east" });
    expect(turned.events).toEqual([{ id: 1, type: "ActorTurned", actorId: turned.snapshot.player.id, facing: "east" }]);
    expect(turned.snapshot.turn).toBe(1);

    const result = engine.dispatch({ type: "Attack" });

    expect(result.events.map((event) => event.type)).toEqual([
      "AttackMade",
      "RandomDrawn",
      "RandomDrawn",
      "DamageDealt",
      "MessageAdded",
      "ActorDefeated",
      "MessageAdded",
      "EntityRemoved",
      "ExperienceGained",
      "TurnAdvanced",
    ]);
    expect(result.events.map((event) => event.id)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(result.events[3]).toMatchObject({ type: "DamageDealt", remainingHp: 0 });
    expect(result.snapshot.turn).toBe(2);
  });

  it("emits pickup, item, and stat events instead of hiding mutations", () => {
    const pack = structuredClone(createCatalog().pack);
    const player = pack.entities.find((entity) => entity.kind === "player");
    if (!player?.stats) throw new Error("Fixture player is missing stats.");
    player.stats.hp = 5;
    const engine = new GameEngine(new ContentCatalog(pack), "scenario-001", { seed: 1 });

    const picked = engine.dispatch({ type: "MovePlayer", direction: "south" });
    expect(picked.events.map((event) => event.type).slice(0, 4)).toEqual(["ActorMoved", "ItemPickedUp", "EntityRemoved", "MessageAdded"]);

    const used = engine.dispatch({ type: "UseItem", slot: 0 });
    expect(used.events.map((event) => event.type).slice(0, 3)).toEqual(["ItemUsed", "StatChanged", "MessageAdded"]);
    const stat = used.events.find((event) => event.type === "StatChanged");
    if (stat?.type !== "StatChanged") throw new Error("Expected a stat change.");
    expect(stat).toMatchObject({ stat: "hp", reason: "item:item-001" });
    expect(stat.value).toBe(stat.previousValue + 4);
  });

  it("produces identical random events and state from the same seed and commands", () => {
    const { catalog } = loadTestContent({ defaults: withChanges((book) => book.enemies.set(1, enemy({ ai: "wander", maxHp: 50 }))) });
    const first = new GameEngine(catalog, "scenario-001", { seed: 123456 });
    const second = new GameEngine(catalog, "scenario-001", { seed: 123456 });
    const commands: GameCommand[] = [
      { type: "Wait" },
      { type: "Attack" },
      { type: "MovePlayer", direction: "north" },
      { type: "Turn", direction: "east" },
      { type: "Attack" },
      { type: "Wait" },
    ];

    const firstResults = commands.map((command) => first.dispatch(command));
    const secondResults = commands.map((command) => second.dispatch(command));

    expect(firstResults.map(projectResult)).toEqual(secondResults.map(projectResult));
    expect(first.serializableState()).toEqual(second.serializableState());
    expect(first.serializableState().random.draws).toBeGreaterThan(0);
  });

  it("returns snapshots and serializable state as defensive copies", () => {
    const engine = new GameEngine(createCatalog(), "scenario-001");
    const snapshot = engine.snapshot();
    const state = engine.serializableState();
    if (!snapshot.player.stats || !state.entities[0].stats) throw new Error("Fixture player is missing stats.");

    snapshot.player.stats.hp = 0;
    snapshot.map.cells[1][1] = "tile-002";
    state.entities[0].stats.hp = 0;
    state.random.draws = 999;
    const explored = state.explored[1];
    state.explored[1] = "00000";

    expect(engine.snapshot().player.stats?.hp).toBe(10);
    expect(engine.snapshot().map.cells[1][1]).toBe("tile-001");
    expect(engine.serializableState().random.draws).toBe(0);
    expect(engine.serializableState().explored[1]).toBe(explored);
  });

  it("restores a save and remains deterministic after play continues", () => {
    const catalog = createCatalog();
    const original = new GameEngine(catalog, "scenario-001", { seed: 987 });
    original.dispatch({ type: "Turn", direction: "east" });
    original.dispatch({ type: "Attack" });
    original.dispatch({ type: "MovePlayer", direction: "south" });
    original.dispatch({ type: "DropItem", slot: 0 });
    original.dispatch({ type: "Unequip", slot: "weapon" });
    original.dispatch({ type: "Wait" });

    const restored = GameEngine.restore(catalog, original.serialize(), "round-trip save");

    expect(restored.snapshot()).toEqual(original.snapshot());
    expect(restored.commandHistory()).toEqual(original.commandHistory());
    const nextOriginal = original.dispatch({ type: "MovePlayer", direction: "southeast" });
    const nextRestored = restored.dispatch({ type: "MovePlayer", direction: "southeast" });
    expect(projectResult(nextRestored)).toEqual(projectResult(nextOriginal));
  });

  it("restores and replays sessions that take the stairs and use any bag slot", () => {
    const { catalog } = loadTestContent({
      defaults: withChanges((book) => {
        book.grids.set(1, smallGrid({ placements: [] }));
        book.floors = [
          { scenario: 1, floor: 1, map: 1 },
          { scenario: 1, floor: 2, map: 1 },
        ];
      }),
    });
    const original = new GameEngine(catalog, "scenario-001", { seed: 2024 });
    original.dispatch({ type: "MovePlayer", direction: "southeast" });
    original.dispatch({ type: "MovePlayer", direction: "southeast" });
    original.dispatch({ type: "Descend" });
    original.dispatch({ type: "UseItem", slot: MAX_BAG_SIZE - 1 });
    original.dispatch({ type: "DropItem", slot: 12 });
    expect(original.snapshot().floor).toBe(2);

    const restored = GameEngine.restore(catalog, original.serialize(), "stairs save");
    expect(restored.snapshot()).toEqual(original.snapshot());
    const replayed = GameEngine.replay(catalog, original.serializeReplay(), "stairs replay");
    expect(replayed.engine.snapshot()).toEqual(original.snapshot());
  });

  it("restores a save whose bag holds more than eight items", () => {
    const grid = [Array.from({ length: 14 }, () => 2), [2, ...Array.from({ length: 11 }, () => 1), 3, 2], Array.from({ length: 14 }, () => 2)];
    const { catalog } = loadTestContent({
      defaults: withChanges((book) => book.grids.set(1, smallGrid({ grid, placements: Array.from({ length: 10 }, (_, index) => ["item", 1, index + 2, 1]) }))),
    });
    const engine = new GameEngine(catalog, "scenario-001", { seed: 9 });
    for (let step = 0; step < 10; step += 1) engine.dispatch({ type: "MovePlayer", direction: "east" });
    expect(engine.snapshot().inventory).toHaveLength(10);

    expect(GameEngine.restore(catalog, engine.serialize(), "full bag save").snapshot()).toEqual(engine.snapshot());
  });

  it("hashes the content that decides play, not where its sounds are loaded from", () => {
    const defaults = workbookSource(bookSheets(defaultTestBook()));
    const here = resolveWorkbooks({ ...defaults, baseUrl: "/content/default/" }).pack;
    const there = resolveWorkbooks({ ...defaults, baseUrl: "data:audio/" }).pack;
    const stronger = loadTestContent({ defaults: withChanges((book) => book.enemies.set(1, enemy({ attack: 9 }))) }).catalog.pack;

    expect(here.audio).not.toEqual(there.audio);
    expect(contentHash(here)).toBe(contentHash(there));
    expect(contentHash(stronger)).not.toBe(contentHash(here));
  });

  it("replays the command log to the same events and final snapshot", () => {
    const catalog = createCatalog();
    const original = new GameEngine(catalog, "scenario-001", { seed: 314159 });
    const originalResults = [
      original.dispatch({ type: "MovePlayer", direction: "east" }),
      original.dispatch({ type: "Attack" }),
      original.dispatch({ type: "MovePlayer", direction: "south" }),
      original.dispatch({ type: "UseItem", slot: 0 }),
      original.dispatch({ type: "Wait" }),
    ];

    const replayed = GameEngine.replay(catalog, original.serializeReplay(), "round-trip replay");

    expect(replayed.results.map(projectResult)).toEqual(originalResults.map(projectResult));
    expect(replayed.engine.snapshot()).toEqual(original.snapshot());
  });

  it("rejects malformed, tampered, and content-incompatible sessions", () => {
    const catalog = createCatalog();
    const engine = new GameEngine(catalog, "scenario-001");
    engine.dispatch({ type: "MovePlayer", direction: "southeast" });

    expect(() => GameEngine.restore(catalog, "{broken", "broken JSON")).toThrow(SessionValidationError);

    const tampered = engine.toSave();
    tampered.state.turn += 1;
    expect(() => GameEngine.restore(catalog, tampered, "tampered save")).toThrow(SessionIntegrityError);

    const changed = loadTestContent({ defaults: withChanges((book) => book.enemies.set(1, enemy({ attack: 9 }))) });
    expect(() => GameEngine.restore(changed.catalog, engine.toSave(), "old content save")).toThrow(SessionCompatibilityError);

    const invalidReplay = engine.toReplay() as unknown as { commands: Array<Record<string, unknown>> };
    invalidReplay.commands[0].direction = "up";
    expect(() => GameEngine.replay(catalog, invalidReplay, "invalid replay")).toThrow(SessionValidationError);

    const unknownSlot = engine.toReplay() as unknown as { commands: Array<Record<string, unknown>> };
    unknownSlot.commands[0] = { type: "Unequip", slot: "ring" };
    expect(() => GameEngine.replay(catalog, unknownSlot, "invalid replay")).toThrow(SessionValidationError);
  });

  it("does not let callers mutate a save object back into the live engine", () => {
    const engine = new GameEngine(createCatalog(), "scenario-001");
    const save: GameSave = engine.toSave();
    save.state.entities[0].position.x = 99;
    save.commands.push({ type: "Wait" });

    expect(engine.snapshot().player.position).toEqual({ x: 1, y: 1 });
    expect(engine.commandHistory()).toEqual([]);
  });
});

function createCatalog(): ContentCatalog {
  return loadTestContent().catalog;
}

function projectResult(result: GameCommandResult): Pick<GameCommandResult, "command" | "events" | "snapshot"> {
  return { command: result.command, events: result.events, snapshot: result.snapshot };
}
