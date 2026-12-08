import { describe, expect, it } from "vitest";
import { encodeTokens } from "../core/commandCode";
import { loadTestContent } from "../core/fixtures/testWorkbooks";
import { GameEngine } from "../core/GameEngine";
import { SuspendStore, type RunSummary } from "./suspend";

class MemoryStorage implements Storage {
  private readonly items = new Map<string, string>();
  get length(): number {
    return this.items.size;
  }
  clear(): void {
    this.items.clear();
  }
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  key(index: number): string | null {
    return [...this.items.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
}

const summary: RunSummary = { floor: 1, floorCount: 5, level: 1, turn: 1, savedAt: 0 };
const identity = { scenarioId: "scenario-001", seed: 77, engineVersion: "test", contentHash: "abc" };

describe("suspend saves", () => {
  it("keeps a run's commands, checkpoint, and summary, and continues it to the same state", () => {
    const { catalog } = loadTestContent();
    const store = new SuspendStore(new MemoryStorage());
    const engine = new GameEngine(catalog, "scenario-001", { seed: 77 });
    store.begin(identity, engine.serializableState(), summary);

    engine.dispatch({ type: "Turn", direction: "south" });
    engine.dispatch({ type: "MovePlayer", direction: "south" });
    const checkpoint = engine.serializableState();
    store.checkpoint(identity, encodeTokens(engine.commandHistory()), 2, checkpoint, { ...summary, turn: 2 });
    engine.dispatch({ type: "Wait" });
    store.record(identity.scenarioId, "w", { ...summary, turn: 3 });

    const stored = store.load("scenario-001");
    expect(stored).toMatchObject({ ...identity, before: "t22", tail: "w", summary: { turn: 3 }, checkpoint: { commandCount: 2 } });
    const resumed = GameEngine.resume(catalog, {
      scenarioId: identity.scenarioId,
      seed: identity.seed,
      commands: SuspendStore.commands(stored as NonNullable<typeof stored>),
      checkpoint: stored?.checkpoint,
    });
    expect(resumed.serializableState()).toEqual(engine.serializableState());
  });

  it("forgets a run when it is cleared or replaced, and ignores unreadable data", () => {
    const storage = new MemoryStorage();
    const store = new SuspendStore(storage);
    const { catalog } = loadTestContent();
    const state = new GameEngine(catalog, "scenario-001", { seed: 1 }).serializableState();

    store.begin(identity, state, summary);
    store.record(identity.scenarioId, "6w", summary);
    store.begin({ ...identity, seed: 2 }, state, summary);
    expect(store.load("scenario-001")).toMatchObject({ seed: 2, tail: "" });

    store.clear("scenario-001");
    expect(store.load("scenario-001")).toBeUndefined();
    expect(storage.length).toBe(0);

    storage.setItem("open-rogue.run.scenario-001.meta", "{not json");
    expect(store.load("scenario-001")).toBeUndefined();
  });

  it("lets play go on without storage", () => {
    const store = new SuspendStore(undefined);
    expect(store.available).toBe(false);
    expect(() => store.record("scenario-001", "6", summary)).not.toThrow();
    expect(store.load("scenario-001")).toBeUndefined();
  });
});
