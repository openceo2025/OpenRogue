import { ContentCatalog } from "../core/content";
import { ENGINE_VERSION } from "../core/gameProtocol";
import { GameEngine } from "../core/GameEngine";
import { contentHash } from "../core/gameSerialization";
import { matchesSummary, SuspendStore, type RunIdentity, type StoredRun } from "./suspend";

/** Rebuild without trusting the old floor checkpoint or blocking mobile input on a deep run. */
export async function restoreRun(
  catalog: ContentCatalog,
  stored: StoredRun,
  progress: (percent: number) => void,
): Promise<GameEngine> {
  const commands = SuspendStore.commands(stored);
  const replay = GameEngine.rebuild(catalog, { scenarioId: stored.scenarioId, seed: stored.seed, commands });
  let deadline = performance.now() + 20;
  let step = replay.next();
  while (!step.done) {
    if (performance.now() >= deadline) {
      progress(Math.floor(step.value * 100 / commands.length));
      await new Promise(resolve => setTimeout(resolve, 0));
      deadline = performance.now() + 20;
    }
    step = replay.next();
  }
  if (!stored.summary || !matchesSummary(step.value.snapshot(), stored.summary)) throw new Error("Save does not match its history.");
  return step.value;
}

export interface RunCatalog {
  catalog: ContentCatalog;
  hash: string;
}

const LEGACY_PACK = "507d94f7"; // Built-in content published with 0.12.0
const CONTINUATION_PACK = "b2e44aee"; // Updated definitions, original spawn tables
const ADDED_ITEMS = new Set(["item-026", "item-027", "item-028", "item-029", "item-030",
  "item-031", "item-032", "item-033", "item-034"]);

/**
 * Changing even a single weight can change the rest of a seeded run. Reuse the workbook,
 * excluding new entries for ongoing runs, and require an exact fingerprint of the resulting rules.
 * New runs and custom workbooks always use their own tables.
 */
export class RunCatalogs {
  readonly current: RunCatalog;
  private previous?: RunCatalog | null;

  constructor(catalog: ContentCatalog) {
    this.current = { catalog, hash: contentHash(catalog.pack) };
  }

  forSave(run: RunIdentity): RunCatalog | undefined {
    const oldEngine = run.engineVersion === "0.12.0";
    if (!oldEngine && run.engineVersion !== ENGINE_VERSION) return undefined;
    if (run.contentHash === this.current.hash) return this.current;
    if (run.contentHash !== (oldEngine ? LEGACY_PACK : CONTINUATION_PACK)) return undefined;
    if (this.previous === undefined) this.previous = this.previousTables();
    return this.previous ?? undefined;
  }

  private previousTables(): RunCatalog | null {
    const { pack } = this.current.catalog;
    const scenarios = pack.scenarios.map(scenario => ({
      ...scenario,
      floors: scenario.floors.map(floor => ({
        ...floor, itemSpawns: floor.itemSpawns.filter(item => !ADDED_ITEMS.has(item.definitionId)),
      })),
    }));
    const compatible = { ...pack, scenarios };
    const hash = contentHash(compatible);
    return hash === CONTINUATION_PACK ? { catalog: new ContentCatalog(compatible), hash } : null;
  }
}
