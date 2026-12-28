import { describe, expect, it } from "vitest";
import { BestRecords, type EndedRun } from "./bestRecords";
import { MemoryStorage } from "./memoryStorage";

const ended = (status: "won" | "lost", floor: number, level: number, turn: number): EndedRun => ({ status, floor, turn, progress: { level } });

describe("best records", () => {
  it("recognizes record changes from another tab separately from updates to a suspended run", () => {
    const storage = new MemoryStorage();
    const title = new BestRecords("scenario-001", storage);
    const play = new BestRecords("scenario-001", storage);
    play.update("scenario-003", ended("won", 2, 2, 27));
    expect(BestRecords.isStorageKey(storage.key(0)!)).toBe(true);
    expect(BestRecords.isStorageKey("open-rogue.best-record")).toBe(true);
    expect(BestRecords.isStorageKey("open-rogue.run.scenario-003.meta")).toBe(false);
    expect(title.read("scenario-003")?.clears).toBe(1);
    play.update("scenario-003", ended("won", 2, 2, 38));
    expect(title.read("scenario-003")).toMatchObject({ clears: 2, fastestClear: 27 });
  });

  it("keeps a record for each scenario", () => {
    const records = new BestRecords("scenario-001", new MemoryStorage());
    records.update("scenario-002", ended("lost", 3, 4, 200));
    records.update("scenario-002", ended("lost", 2, 5, 150));

    expect(records.read("scenario-001")).toBeUndefined();
    expect(records.read("scenario-002")).toEqual({ deepestFloor: 3, highestLevel: 5, clears: 0 });
    expect(records.update("scenario-001", ended("won", 5, 6, 900))).toEqual({ deepestFloor: 5, highestLevel: 6, clears: 1, fastestClear: 900 });
    expect(records.read("scenario-002")).toEqual({ deepestFloor: 3, highestLevel: 5, clears: 0 });
  });

  it("gives the start scenario the record kept before scenarios could be chosen", () => {
    const storage = new MemoryStorage();
    storage.setItem("open-rogue.best-record", JSON.stringify({ deepestFloor: 5, highestLevel: 7, clears: 1, fastestClear: 400 }));
    const records = new BestRecords("scenario-001", storage);

    expect(records.read("scenario-001")).toEqual({ deepestFloor: 5, highestLevel: 7, clears: 1, fastestClear: 400 });
    expect(records.read("scenario-002")).toBeUndefined();
    expect(records.update("scenario-001", ended("won", 5, 6, 300))).toEqual({ deepestFloor: 5, highestLevel: 7, clears: 2, fastestClear: 300 });
    expect(storage.getItem("open-rogue.best-record")).toBeNull();
    expect(records.read("scenario-001")?.clears).toBe(2);
  });

  it("ignores stored records that are not whole counts, and works without storage", () => {
    const storage = new MemoryStorage();
    storage.setItem("open-rogue.best-record.scenario-001", JSON.stringify({ deepestFloor: "<b>9</b>", highestLevel: 1, clears: 0 }));
    storage.setItem("open-rogue.best-record.scenario-002", "{not json");
    const records = new BestRecords("scenario-001", storage);

    expect(records.read("scenario-001")).toBeUndefined();
    expect(records.read("scenario-002")).toBeUndefined();
    expect(new BestRecords("scenario-001", undefined).update("scenario-001", ended("lost", 2, 3, 50))).toEqual({
      deepestFloor: 2,
      highestLevel: 3,
      clears: 0,
    });
  });
});
