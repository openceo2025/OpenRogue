import { ContentCatalog } from "../core/content";
import { ENGINE_VERSION } from "../core/gameProtocol";
import { priorCatalog } from "../core/priorRules";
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
  // An already migrated run contains a prefix from the oldest engine plus the actions
  // taken since its first upgrade. Neither part can be replayed with today's rules.
  const prior = stored.engineVersion === ENGINE_VERSION ? stored.prior : {
    ...(["0.16.0","0.17.0","0.18.0","0.19.0","0.20.0","0.21.0","0.22.0"].includes(stored.engineVersion) && stored.prior
      ? stored.prior : { hash: stored.contentHash }),
    count: commands.length,
    ...(stored.engineVersion === "0.22.0" && stored.prior && { folioAt: stored.prior.count }),
    ...(stored.engineVersion === "0.21.0" && stored.prior && { phasesAt: stored.prior.count }),
    ...(stored.engineVersion === "0.20.0" && stored.prior && { roomsAt: stored.prior.count }),
    ...(stored.engineVersion === "0.19.0" && stored.prior && { marketAt: stored.prior.count }),
    ...(stored.engineVersion === "0.18.0" && stored.prior && { discoveryAt: stored.prior.count }),
    ...(stored.engineVersion === "0.16.0" && stored.prior && { fieldAt: stored.prior.count }),
    ...(stored.engineVersion === "0.17.0" && stored.prior && { kingdomAt: stored.prior.count }),
  };
  const replay = GameEngine.rebuild(catalog, { scenarioId: stored.scenarioId, seed: stored.seed, commands, prior });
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

/** Keep the historical rule boundary even after the first new action or a second suspend. */
export class RunCatalogs {
  readonly current: RunCatalog;
  private compatible = new Map<string, boolean>();

  constructor(catalog: ContentCatalog) {
    this.current = { catalog, hash: contentHash(catalog.pack) };
  }

  forSave(run: RunIdentity): RunCatalog | undefined {
    const oldEngine = ["0.12.0","0.15.0","0.16.0","0.17.0","0.18.0","0.19.0","0.20.0","0.21.0","0.22.0"].includes(run.engineVersion);
    if (!oldEngine && (run.engineVersion !== ENGINE_VERSION || run.contentHash !== this.current.hash)) return;
    const hash = oldEngine ? run.contentHash : run.prior?.hash;
    if (!hash || hash === this.current.hash) return this.current;
    if (!this.compatible.has(hash)) this.compatible.set(hash, !!priorCatalog(this.current.catalog, hash));
    return this.compatible.get(hash) ? this.current : undefined;
  }
}
