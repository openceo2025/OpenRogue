import type { GameSnapshot } from "../core/types";
import { browserStorage } from "./suspend";

export interface BestRecord {
  deepestFloor: number;
  highestLevel: number;
  clears: number;
  fastestClear?: number;
}

/** What a record needs from a run that has ended, as its last snapshot has it. */
export interface EndedRun {
  status: GameSnapshot["status"];
  floor: number;
  turn: number;
  progress: { level: number };
}

/** Before scenarios could be chosen, the one best record belonged to the start scenario. */
const LEGACY_KEY = "open-rogue.best-record";

/** The best record of each scenario, kept in the browser. Records are a convenience: without storage, play goes on. */
export class BestRecords {
  constructor(
    private readonly startScenarioId: string,
    private readonly storage: Storage | undefined | null = browserStorage(),
  ) {}

  static isStorageKey(key: string): boolean {
    return key === LEGACY_KEY || key.startsWith(LEGACY_KEY + ".");
  }

  /** A scenario's record. The start scenario also reads the record kept before scenarios could be chosen. */
  read(scenarioId: string): BestRecord | undefined {
    try {
      const own = parseBestRecord(this.storage?.getItem(keyOf(scenarioId)) ?? null);
      if (own || scenarioId !== this.startScenarioId) return own;
      return parseBestRecord(this.storage?.getItem(LEGACY_KEY) ?? null);
    } catch {
      return undefined;
    }
  }

  /** Adds an ended run to its scenario's record and returns the new record. */
  update(scenarioId: string, run: EndedRun): BestRecord {
    const previous = this.read(scenarioId);
    const won = run.status === "won";
    const fastestClear = won ? Math.min(previous?.fastestClear ?? Number.POSITIVE_INFINITY, run.turn) : previous?.fastestClear;
    const record: BestRecord = {
      deepestFloor: Math.max(previous?.deepestFloor ?? 0, run.floor),
      highestLevel: Math.max(previous?.highestLevel ?? 0, run.progress.level),
      clears: (previous?.clears ?? 0) + (won ? 1 : 0),
      ...(fastestClear !== undefined ? { fastestClear } : {}),
    };
    try {
      this.storage?.setItem(keyOf(scenarioId), JSON.stringify(record));
      if (scenarioId === this.startScenarioId) this.storage?.removeItem(LEGACY_KEY);
    } catch {
      // A full or blocked storage only loses the record.
    }
    return record;
  }
}

function keyOf(scenarioId: string): string {
  return `${LEGACY_KEY}.${scenarioId}`;
}

/** A stored record, or undefined when it is missing or not made of whole counts. */
function parseBestRecord(text: string | null): BestRecord | undefined {
  if (!text) return undefined;
  const value = JSON.parse(text) as Record<string, unknown> | null;
  const count = (field: unknown) => (typeof field === "number" && Number.isInteger(field) && field >= 0 ? field : undefined);
  const deepestFloor = count(value?.deepestFloor);
  const highestLevel = count(value?.highestLevel);
  const clears = count(value?.clears);
  if (deepestFloor === undefined || highestLevel === undefined || clears === undefined) return undefined;
  const fastestClear = count(value?.fastestClear);
  return { deepestFloor, highestLevel, clears, ...(fastestClear !== undefined ? { fastestClear } : {}) };
}
