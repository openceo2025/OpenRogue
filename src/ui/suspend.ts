import { decodeTokens } from "../core/commandCode";
import type { GameCommand, SerializableGameState } from "../core/gameProtocol";

/**
 * Suspend saves kept in this browser, one per scenario, so a long run can be continued after the tab closes.
 *
 * Each run is four keys: what it is (seed, versions, and the commands before the current floor), the state it
 * had when it entered the current floor, the commands given on this floor, and a summary for the title screen.
 * After every command only the last two are written, and they stay small.
 */

export interface RunSummary {
  floor: number;
  floorCount: number;
  level: number;
  turn: number;
  /** Milliseconds since 1970, when the run was last saved. */
  savedAt: number;
}

export interface RunIdentity {
  scenarioId: string;
  seed: number;
  engineVersion: string;
  contentHash: string;
}

export interface StoredRun extends RunIdentity {
  /** Command tokens (see commandCode.ts) before the current floor, and on it. */
  before: string;
  tail: string;
  checkpoint?: { commandCount: number; state: SerializableGameState };
  summary?: RunSummary;
}

const FORMAT = "open-rogue-suspend";
const VERSION = 1;

export class SuspendStore {
  readonly available: boolean;

  constructor(private readonly storage: Storage | undefined | null = browserStorage()) {
    this.available = storage != null;
  }

  /** The saved run of a scenario, or undefined when there is none or it cannot be read. */
  load(scenarioId: string): StoredRun | undefined {
    try {
      const meta = this.read(scenarioId, "meta") as (RunIdentity & { format: string; version: number; before: string }) | undefined;
      if (!meta || meta.format !== FORMAT || meta.version !== VERSION || meta.scenarioId !== scenarioId) return undefined;
      const checkpoint = this.read(scenarioId, "state") as StoredRun["checkpoint"];
      return {
        scenarioId,
        seed: meta.seed,
        engineVersion: meta.engineVersion,
        contentHash: meta.contentHash,
        before: meta.before,
        tail: this.storage?.getItem(key(scenarioId, "tail")) ?? "",
        ...(checkpoint ? { checkpoint } : {}),
        ...(this.read(scenarioId, "summary") ? { summary: this.read(scenarioId, "summary") as RunSummary } : {}),
      };
    } catch {
      return undefined;
    }
  }

  /** Every command of a saved run, before and on the current floor. */
  static commands(run: StoredRun): GameCommand[] {
    return decodeTokens(run.before + run.tail);
  }

  /** Starts saving a new run, replacing whatever the scenario had saved. */
  begin(identity: RunIdentity, state: SerializableGameState, summary: RunSummary): void {
    this.clear(identity.scenarioId);
    this.write(identity.scenarioId, "meta", JSON.stringify({ format: FORMAT, version: VERSION, ...identity, before: "" }));
    this.write(identity.scenarioId, "state", JSON.stringify({ commandCount: 0, state }));
    this.write(identity.scenarioId, "tail", "");
    this.write(identity.scenarioId, "summary", JSON.stringify(summary));
  }

  /** Saves the state a run has on entering a floor, with every command given before it. */
  checkpoint(identity: RunIdentity, before: string, commandCount: number, state: SerializableGameState, summary: RunSummary): void {
    this.write(identity.scenarioId, "meta", JSON.stringify({ format: FORMAT, version: VERSION, ...identity, before }));
    this.write(identity.scenarioId, "state", JSON.stringify({ commandCount, state }));
    this.write(identity.scenarioId, "tail", "");
    this.write(identity.scenarioId, "summary", JSON.stringify(summary));
  }

  /** Saves the commands given on the current floor. */
  record(scenarioId: string, tail: string, summary: RunSummary): void {
    this.write(scenarioId, "tail", tail);
    this.write(scenarioId, "summary", JSON.stringify(summary));
  }

  clear(scenarioId: string): void {
    for (const part of ["meta", "state", "tail", "summary"]) {
      try {
        this.storage?.removeItem(key(scenarioId, part));
      } catch {
        // Nothing to clean up when storage is unavailable.
      }
    }
  }

  private read(scenarioId: string, part: string): unknown {
    const text = this.storage?.getItem(key(scenarioId, part));
    return text ? (JSON.parse(text) as unknown) : undefined;
  }

  private write(scenarioId: string, part: string, value: string): void {
    try {
      this.storage?.setItem(key(scenarioId, part), value);
    } catch {
      // A full or blocked storage loses the suspend save; the run itself goes on.
    }
  }
}

function key(scenarioId: string, part: string): string {
  return `open-rogue.run.${scenarioId}.${part}`;
}

/** The browser's local storage, or undefined when it cannot be written, such as in some private windows. */
export function browserStorage(): Storage | undefined {
  try {
    const storage = window.localStorage;
    const probe = "open-rogue.probe";
    storage.setItem(probe, "1");
    storage.removeItem(probe);
    return storage;
  } catch {
    return undefined;
  }
}
