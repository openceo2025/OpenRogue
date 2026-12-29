import type { ContentCatalog } from "./content";
import { GameEngine } from "./GameEngine";
import { assertSessionCompatibility, parseGameReplay, SessionIntegrityError } from "./gameSerialization";

export interface Challenge {
  scenarioId: string;
  seed: number;
  /** A challenge uses one fixed ruleset from beginning to end. */
  hero?: number;
}

/**
 * Verify a finished adventure without retaining a snapshot per command. No data is written.
 * The caller supplies the accepted workbook and (for a race) the assignment independently.
 * This proves the outcome of a sequence of commands, never elapsed time or player identity.
 */
export function verifyRun(catalog: ContentCatalog, input: unknown, challenge?: Challenge) {
  const replay = parseGameReplay(input);
  assertSessionCompatibility(replay, catalog);
  const { scenarioId, seed, commands, prior } = replay;
  if (challenge && (challenge.scenarioId !== scenarioId || challenge.seed !== seed || prior)) {
    throw new SessionIntegrityError("Replay does not match the assigned scenario, seed or rules.");
  }
  const first = commands[0];
  const hero =
    first?.type === "ChooseHero" ? first.no : Number(catalog.scenarios.get(scenarioId)!.playerDefinitionId.slice(-3));
  if (first?.type === "ChooseHero") {
    const def = catalog.entities.get("player-" + String(hero).padStart(3, "0"))?.person;
    if (!catalog.scenarios.get(scenarioId)!.floors[0].court || def?.role !== "hero" || def.rank !== 1) {
      throw new SessionIntegrityError("The selected hero cannot start this adventure.");
    }
  }
  if (challenge?.hero !== undefined && hero !== challenge.hero) throw new SessionIntegrityError("Wrong starting hero.");
  if (commands.some((c, i) => i > 0 && c.type === "ChooseHero")) throw new SessionIntegrityError("Unexpected hero change.");
  const history = GameEngine.rebuild(catalog, replay);
  let step = history.next();
  while (!step.done) step = history.next();
  const s = step.value.snapshot();
  if (s.status === "playing") throw new SessionIntegrityError("This adventure is unfinished.");
  if (challenge && s.status !== "won") throw new SessionIntegrityError("Only a victory completes a challenge.");
  return {
    scenarioId,
    seed,
    hero,
    result: s.status,
    floor: s.floor,
    turns: s.turn,
    commands: commands.length,
    level: s.progress.level,
    kills: s.progress.kills,
    rescues: s.journey?.rescued ?? 0,
    thefts: s.journey?.thefts ?? 0,
    engine: replay.engineVersion,
    rules: replay.contentHash,
    migrated: !!prior,
  };
}
