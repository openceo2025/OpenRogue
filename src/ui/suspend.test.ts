import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { decodeTokens, encodeTokens } from "../core/commandCode";
import { ContentCatalog, loadGameContent } from "../core/content";
import { loadTestContent } from "../core/fixtures/testWorkbooks";
import { GameEngine } from "../core/GameEngine";
import { ENGINE_VERSION } from "../core/gameProtocol";
import { MemoryStorage } from "./memoryStorage";
import { restoreRun, RunCatalogs } from "./runCatalog";
import { SuspendStore, type RunSummary, type SaveResult } from "./suspend";

const summary: RunSummary = { floor: 1, floorCount: 1, level: 1, turn: 1, savedAt: 0 };
const identity = { scenarioId: "scenario-001", seed: 77, engineVersion: ENGINE_VERSION, contentHash: "abc" };
const prefix = "open-rogue.run.scenario-001.";

function saved(result: SaveResult) {
  if (result.status !== "saved") throw new Error(result.status);
  return result.run;
}

function shippedContent() {
  const workbook = (part: string) => ({
    source: part + ".fods", baseUrl: "content/" + part + "/",
    text: readFileSync("public/content/" + part + "/" + part + ".fods", "utf8"),
  });
  return loadGameContent(workbook("default"), workbook("override")).catalog;
}

describe("suspend saves", () => {
  it("indexes only requested short adventures without reading or rewriting their command streams", () => {
    const storage = new MemoryStorage();
    const store = new SuspendStore(storage);
    const entry = { ...identity, scenarioId: "scenario-255" };
    const run = saved(store.save(entry, "w", { ...summary, floor: 255, floorCount: 255 }));
    storage.setItem("open-rogue.run.scenario-005.tail", "w");
    storage.setItem("another-app", "unrelated");
    const read = vi.spyOn(storage, "getItem");
    expect(store.storedScenarios(["scenario-005", "scenario-255"])).toEqual(new Set(["scenario-255"]));
    expect(read).not.toHaveBeenCalled();
    expect(store.load(entry.scenarioId)?.summary?.floor).toBe(255);
    expect(store.finish(run)).toBe("cleared");
    expect(store.storedScenarios(["scenario-255"])).toEqual(new Set());
    expect(new SuspendStore(null).storedScenarios(["scenario-001"])).toEqual(new Set());
  });

  it("keeps the old equipment cost only up to the 0.15.0 save, even after another save and reload", async () => {
    const catalog = shippedContent();
    const catalogs = new RunCatalogs(catalog);
    const storage = new MemoryStorage();
    const store = new SuspendStore(storage);
    const old = { scenarioId: "scenario-003", seed: 11, engineVersion: "0.15.0", contentHash: "e4088308" };
    const info = { ...summary, floorCount: 2, turn: 5 };
    const edited = new ContentCatalog({ ...catalog.pack, entities: catalog.pack.entities.map(entity =>
      entity.id === "item-035" ? { ...entity, name: "Custom tool" } : entity) });
    expect(new RunCatalogs(edited).forSave(old)).toBeUndefined();
    const previous = saved(store.save(old, "4u066", info));
    const source = catalogs.forSave(previous)!;
    const continued = await restoreRun(source.catalog, previous, vi.fn());
    expect(continued.snapshot()).toMatchObject({
      turn: 5, bagSize: 20, equipment: { weapon: { name: "青銅の剣" } },
      inventory: [{ name: "さびた短剣" }, { name: "木の盾" }],
    });
    expect(continued.useItem(1).spentAction).toBe(false);
    expect(continued.snapshot()).toMatchObject({ turn: 5, equipment: { armor: { name: "木の盾" } } });
    const upgraded = { ...old, engineVersion: ENGINE_VERSION, contentHash: source.hash, prior: continued.priorRules() };
    expect(upgraded.prior).toEqual({ hash: old.contentHash, count: 4 });
    expect(() => GameEngine.resume(catalog, { ...old, prior: { hash: old.contentHash, count: 1 },
      commands: [{ type: "SelectAmmo", slot: 0 }] })).toThrow(/before the earlier rules/);
    saved(store.save(upgraded, encodeTokens(continued.commandHistory()), info, previous));
    const current = new SuspendStore(storage).load(old.scenarioId)!;
    const intermediate = await restoreRun(catalog, { ...current, engineVersion: "0.16.0", contentHash: "7aec40dc" }, vi.fn());
    expect(intermediate.priorRules()).toEqual({ hash: "e4088308", fieldAt: 4, count: 5 });
    expect(GameEngine.restore(catalog, intermediate.serialize()).snapshot()).toEqual(continued.snapshot());
    const rebuilt = await restoreRun(new RunCatalogs(catalog).forSave(current)!.catalog, current, vi.fn());
    const exact = continued.serializableState();
    expect(rebuilt.serializableState()).toEqual(exact);
    expect(GameEngine.restore(catalog, rebuilt.serialize()).serializableState()).toEqual(exact);
    expect(GameEngine.replay(catalog, rebuilt.serializeReplay()).engine.serializableState()).toEqual(exact);
    expect(catalogs.forSave({ ...current, prior: { hash: "12345678", count: 4 } })).toBeUndefined();
    await expect(restoreRun(catalog, { ...current, prior: { hash: old.contentHash, count: 99 } }, vi.fn())).rejects.toThrow(/boundary/);
    await expect(restoreRun(catalog, { ...current, prior: { hash: old.contentHash, count: 0 } }, vi.fn())).rejects.toThrow(/history/);
  }, 30_000); // Cold load of the full workbook plus both historical reconstructions.

  it("migrates the published 0.12.0 scroll pickup without changing loot or replacing a different scenario", async () => {
    const catalog = shippedContent();
    const catalogs = new RunCatalogs(catalog);
    const storage = new MemoryStorage();
    const store = new SuspendStore(storage);
    const old = { ...identity, seed: 20, engineVersion: "0.12.0", contentHash: "507d94f7" };
    storage.setItem(prefix + "meta", JSON.stringify({ ...old, format: "open-rogue-suspend", version: 1, before: "" }));
    storage.setItem(prefix + "tail", "966666");
    storage.setItem(prefix + "summary", JSON.stringify({ ...summary, floorCount: 5, turn: 7 }));
    const previous = store.load(old.scenarioId)!;
    const source = catalogs.forSave(previous)!;
    const continued = await restoreRun(source.catalog, previous, vi.fn());
    expect(continued.snapshot()).toMatchObject({
      player: { position: { x: 19, y: 13 } }, inventory: [{ name: "地図の巻物", category: "scroll" }],
    });
    continued.useItem(0);
    const latest = saved(store.save({ ...identity, seed: old.seed, contentHash: source.hash, prior: continued.priorRules() },
      encodeTokens(continued.commandHistory()), { ...summary, floorCount: 5, turn: 8 }, previous));
    expect(catalogs.forSave({ ...latest, contentHash: "unknown" })).toBeUndefined();
    const practice = { ...identity, scenarioId: "scenario-003", contentHash: catalogs.current.hash };
    const run = new GameEngine(catalog, practice.scenarioId, { seed: practice.seed });
    // Arrow, sleep herb, staircase, face the slime, throw the herb and shoot once.
    const tokens = "82288888>t6f1f0";
    for (const cmd of decodeTokens(tokens)) run.dispatch(cmd);
    const trial = saved(store.save(practice, tokens, { ...summary, floorCount: 2, floor: 2, turn: 12 }));
    const resumed = await restoreRun(catalog, trial, vi.fn());
    expect(resumed.serializableState()).toEqual(run.serializableState());
    expect(resumed.snapshot().inventory).toMatchObject([{ name: "木の矢", count: 7 }]);
    expect(resumed.snapshot().entities.find(e => e.name === "青スライム")?.statuses?.sleep).toBeGreaterThan(12);
    expect(store.finish(trial)).toBe("cleared");
    const surviving = store.load(identity.scenarioId)!;
    expect(surviving).toEqual(latest);
    const rebuilt = await restoreRun(new RunCatalogs(catalog).forSave(surviving)!.catalog, surviving, vi.fn());
    expect(rebuilt.serializableState()).toEqual(continued.serializableState());
    expect(rebuilt.snapshot().inventory).toEqual([]);
  });

  it("atomically replaces one history on every action and resumes the exact state", async () => {
    const { catalog } = loadTestContent();
    const storage = new MemoryStorage();
    const store = new SuspendStore(storage);
    const engine = new GameEngine(catalog, identity.scenarioId, { seed: 77 });
    let current = saved(store.save(identity, "", summary));
    for (const command of [
      { type: "Turn", direction: "south" }, { type: "MovePlayer", direction: "south" },
      { type: "Wait" }, { type: "SortBag" },
    ] as const) {
      const { snapshot } = engine.dispatch(command);
      current = saved(store.save(identity, encodeTokens(engine.commandHistory()), {
        ...summary, floorCount: snapshot.floorCount, turn: snapshot.turn,
      }, current));
      expect(storage.length).toBe(1);
      const reopened = new SuspendStore(storage).load(identity.scenarioId)!;
      expect(reopened).toEqual(current);
      const resumed = await restoreRun(catalog, reopened, vi.fn());
      expect(resumed.serializableState()).toEqual(engine.serializableState());
    }
    expect(current).toMatchObject({ tokens: "t22ws", revision: 5 });
    expect(JSON.parse(current.raw)).not.toHaveProperty("state");
  });

  it("refuses to roll back a different tab's move, replacement or game over", () => {
    const storage = new MemoryStorage();
    const store = new SuspendStore(storage);
    const other = new SuspendStore(storage);
    const initial = saved(store.save(identity, "", summary));
    const next = saved(other.save(identity, "w", { ...summary, turn: 2 }, initial));
    expect(store.save(identity, "6", summary, initial).status).toBe("conflict");
    expect(store.finish(initial)).toBe("conflict");
    expect(store.save(identity, "", summary).status).toBe("conflict");
    const replaced = saved(store.save({ ...identity, seed: 2 }, "", summary, next));
    expect(other.check(identity.scenarioId, next)).toBe("conflict");
    expect(store.finish(replaced)).toBe("cleared");
    expect(other.save(identity, "w", summary, replaced).status).toBe("conflict");
    expect(storage.length).toBe(0);
  });

  it("keeps the previous save on a quota error, then permits retrying the pending action", () => {
    const storage = new MemoryStorage();
    const store = new SuspendStore(storage);
    const original = saved(store.save(identity, "", summary));
    vi.spyOn(storage, "setItem").mockImplementationOnce(() => { throw new Error("QuotaExceededError"); });
    expect(store.save(identity, "w", summary, original).status).toBe("failed");
    expect(store.load(identity.scenarioId)).toEqual(original);
    const retry = saved(store.save(identity, "w", { ...summary, turn: 2 }, original));
    vi.spyOn(storage, "removeItem").mockImplementationOnce(() => { throw new Error("Access blocked"); });
    expect(store.finish(retry)).toBe("failed");
    expect(store.finish(retry)).toBe("cleared");
    expect(new SuspendStore(null).save(identity, "", summary).status).toBe("failed");
  });

  it("does not use a modified floor checkpoint, and retires the old keys only after conversion", async () => {
    const { catalog } = loadTestContent();
    const storage = new MemoryStorage();
    const store = new SuspendStore(storage);
    const engine = new GameEngine(catalog, identity.scenarioId, { seed: 77 });
    const old = { ...identity, engineVersion: "0.12.0", contentHash: new RunCatalogs(catalog).current.hash };
    storage.setItem(prefix + "meta", JSON.stringify({ format: "open-rogue-suspend", version: 1, ...old, before: "t2" }));
    storage.setItem(prefix + "state", JSON.stringify({ commandCount: 1, state: { hp: 999 } }));
    storage.setItem(prefix + "tail", "w");
    engine.dispatch({ type: "Turn", direction: "south" });
    engine.dispatch({ type: "Wait" });
    const oldSummary = { ...summary, floorCount: engine.snapshot().floorCount, turn: 2 };
    storage.setItem(prefix + "summary", JSON.stringify(oldSummary));
    const stored = store.load(identity.scenarioId)!;
    expect(new RunCatalogs(catalog).forSave(stored)?.catalog).toBe(catalog);
    const resumed = await restoreRun(catalog, stored, vi.fn());
    expect(resumed.serializableState()).toEqual(engine.serializableState());
    expect(storage.length).toBe(4);
    storage.setItem(prefix + "tail", "ww");
    expect(store.save(identity, stored.tokens, oldSummary, stored).status).toBe("conflict");
    storage.setItem(prefix + "tail", "w");
    expect(store.save(identity, stored.tokens, oldSummary, stored).status).toBe("saved");
    expect(storage.length).toBe(1);
  });

  it("keeps damaged or inconsistent saves for explicit replacement", async () => {
    const storage = new MemoryStorage();
    const store = new SuspendStore(storage);
    const { catalog } = loadTestContent();
    const inconsistent = saved(store.save(identity, "w", summary));
    await expect(restoreRun(catalog, inconsistent, vi.fn())).rejects.toThrow(/history/);
    storage.setItem(prefix + "meta", inconsistent.raw.replace('"tokens":"w"', '"tokens":"6"'));
    expect(store.load(identity.scenarioId)?.damaged).toBe(true);
    storage.setItem(prefix + "meta", "{not json");
    const damaged = store.load(identity.scenarioId)!;
    expect(damaged.damaged).toBe(true);
    expect(() => SuspendStore.commands(damaged)).toThrow();
    expect(store.save(identity, "", summary).status).toBe("conflict");
    expect(store.save(identity, "", summary, damaged).status).toBe("saved");
    expect(new RunCatalogs(catalog).forSave({ ...identity, engineVersion: "0.12.0", contentHash: "507d94f7" })).toBeUndefined();
  });
});
