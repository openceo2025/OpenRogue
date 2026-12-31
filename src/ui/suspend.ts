import { decodeTokens, MAX_TOKEN_LENGTH } from "../core/commandCode";
import { MAX_SESSION_COMMANDS, type GameCommand, type PriorRules } from "../core/gameProtocol";
import type { GameSnapshot } from "../core/types";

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
  prior?: PriorRules;
}

export interface StoredRun extends RunIdentity {
  tokens: string;
  summary?: RunSummary;
  /** Compare against the exact previous read before replacing a save, including on resume. */
  raw: string;
  revision: number;
  legacyTail?: string;
  damaged?: boolean;
}

export type SaveResult = { status: "saved"; run: StoredRun } | { status: "failed" | "conflict" };
const FORMAT = "open-rogue-suspend";
const VERSION = 2;

function key(scenarioId: string, part = "meta"): string {
  return `open-rogue.run.${scenarioId}.${part}`;
}

function validSummary(s: RunSummary | undefined): s is RunSummary {
  return !!s && [s.floor, s.floorCount, s.level, s.turn].every(n => Number.isSafeInteger(n) && n > 0)
    && s.floor <= s.floorCount && s.floorCount <= 255 && Number.isFinite(s.savedAt);
}

export function matchesSummary(snapshot: GameSnapshot, summary: RunSummary): boolean {
  return snapshot.status === "playing" && snapshot.floor === summary.floor && snapshot.floorCount === summary.floorCount
    && snapshot.turn === summary.turn && snapshot.progress.level === summary.level;
}

/** Detect truncated or casually edited histories. This isn't authentication: the player owns the device. */
function checksum(payload: string): string {
  let value = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) value = Math.imul(value ^ payload.charCodeAt(i), 0x01000193);
  return (value >>> 0).toString(16);
}

/**
 * One synchronous replacement per action, including stairs and free actions. There is no
 * selectable save point. Only the seed, inputs and display summary are kept: the game rebuilds
 * state with the real rules. Version 1's four keys are retired after a successful conversion.
 */
export class SuspendStore {
  constructor(private readonly storage: Storage | undefined | null = browserStorage()) {}

  get available(): boolean { return this.storage != null; }

  /** Index only metadata keys. Do not parse 251 command histories just to draw a picker. */
  storedScenarios(ids:readonly string[]):Set<string> {
    const found = new Set<string>();
    if (!ids.length || !this.storage) return found;
    const wanted = new Map(ids.map(id=>[key(id),id]));
    try {
      for (let i=0;i<this.storage.length;i++) {
        const id=wanted.get(this.storage.key(i) ?? "");
        if (id) found.add(id);
      }
    } catch {
      // Storage can be unavailable in a private tab. load() still handles the current selection.
    }
    return found;
  }

  load(scenarioId: string): StoredRun | undefined {
    let raw: string | null | undefined;
    try {
      raw = this.storage?.getItem(key(scenarioId));
      if (raw == null) return undefined;
      if (raw.length > MAX_SESSION_COMMANDS * MAX_TOKEN_LENGTH + 8192) throw new Error("Oversized save.");
      const meta = JSON.parse(raw);
      const { format, version, seed, engineVersion, contentHash } = meta;
      if (format !== FORMAT || meta.scenarioId !== scenarioId || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff
        || typeof engineVersion !== "string" || typeof contentHash !== "string") throw new Error("Invalid save.");
      const { prior } = meta;
      if (prior !== undefined && (!prior || !Number.isSafeInteger(prior.count) || prior.count < 0 || prior.count > MAX_SESSION_COMMANDS
        || (prior.fieldAt !== undefined && (!Number.isSafeInteger(prior.fieldAt) || prior.fieldAt < 0 || prior.fieldAt > (prior.kingdomAt ?? prior.discoveryAt ?? prior.marketAt ?? prior.roomsAt ?? prior.phasesAt ?? prior.folioAt ?? prior.count)))
        || (prior.kingdomAt !== undefined && (!Number.isSafeInteger(prior.kingdomAt) || prior.kingdomAt < 0 || prior.kingdomAt > (prior.discoveryAt ?? prior.marketAt ?? prior.roomsAt ?? prior.phasesAt ?? prior.folioAt ?? prior.count)))
        || (prior.discoveryAt !== undefined && (!Number.isSafeInteger(prior.discoveryAt) || prior.discoveryAt < 0 || prior.discoveryAt > (prior.marketAt ?? prior.roomsAt ?? prior.phasesAt ?? prior.folioAt ?? prior.count)))
        || (prior.marketAt !== undefined && (!Number.isSafeInteger(prior.marketAt) || prior.marketAt < 0 || prior.marketAt > (prior.roomsAt ?? prior.phasesAt ?? prior.folioAt ?? prior.count)))
        || (prior.roomsAt !== undefined && (!Number.isSafeInteger(prior.roomsAt) || prior.roomsAt < 0 || prior.roomsAt > (prior.phasesAt ?? prior.folioAt ?? prior.count)))
        || (prior.phasesAt !== undefined && (!Number.isSafeInteger(prior.phasesAt) || prior.phasesAt < 0 || prior.phasesAt > (prior.folioAt ?? prior.count)))
        || (prior.folioAt !== undefined && (!Number.isSafeInteger(prior.folioAt) || prior.folioAt < 0 || prior.folioAt > prior.count))
        || typeof prior.hash !== "string" || !/^[a-f0-9]{8}$/.test(prior.hash))) throw new Error("Invalid historical rules.");
      const identity = { scenarioId, seed, engineVersion, contentHash, ...(prior && { prior }) };
      if (version === 1 && typeof meta.before === "string") {
        const legacyTail = this.storage?.getItem(key(scenarioId, "tail"));
        if (legacyTail == null) throw new Error("Missing current floor.");
        const summary = JSON.parse(this.storage?.getItem(key(scenarioId, "summary")) ?? "null");
        if (!validSummary(summary)) throw new Error("Invalid old summary.");
        return { ...identity, tokens: meta.before + legacyTail, summary, raw, revision: 0, legacyTail };
      }
      const { check, ...payload } = meta;
      const { tokens, summary, revision } = payload;
      if (version !== VERSION || typeof tokens !== "string" || !Number.isSafeInteger(revision) || revision < 1
        || !validSummary(summary) || checksum(JSON.stringify(payload)) !== check) throw new Error("Save mismatch.");
      return { ...identity, tokens, summary, raw, revision };
    } catch {
      // Keep the bytes for explicit replacement. Never silently start over on a bad save.
      if (raw != null) return { scenarioId, raw, damaged: true, seed: 0, tokens: "", engineVersion: "", contentHash: "", revision: 0 };
      return undefined;
    }
  }

  static commands(run: StoredRun): GameCommand[] {
    if (run.damaged || run.tokens.length > MAX_SESSION_COMMANDS * MAX_TOKEN_LENGTH) throw new Error("Invalid command history.");
    const commands = decodeTokens(run.tokens);
    if (commands.length > MAX_SESSION_COMMANDS) throw new Error("Too many commands.");
    return commands;
  }

  /** A stale tab (including a back/forward cache entry) must not resurrect a finished or replaced run. */
  check(scenarioId: string, expected?: StoredRun): "current" | "failed" | "conflict" {
    try {
      if (!this.storage) return "failed";
      if (this.storage.getItem(key(scenarioId)) !== (expected?.raw ?? null)) return "conflict";
      if (expected?.legacyTail !== undefined && this.storage.getItem(key(scenarioId, "tail")) !== expected.legacyTail) return "conflict";
      return "current";
    } catch { return "failed"; }
  }

  save(identity: RunIdentity, tokens: string, summary: RunSummary, expected?: StoredRun): SaveResult {
    const { scenarioId, seed, contentHash, engineVersion } = identity;
    const previous = this.check(scenarioId, expected);
    if (previous !== "current") return { status: previous };
    const revision = (expected?.revision ?? 0) + 1;
    const next = { scenarioId, seed, contentHash, engineVersion, ...(identity.prior && { prior: identity.prior }), tokens, summary, revision };
    const payload = { format: FORMAT, version: VERSION, ...next };
    const raw = JSON.stringify({ ...payload, check: checksum(JSON.stringify(payload)) });
    try {
      this.storage!.setItem(key(scenarioId), raw);
      if (this.storage!.getItem(key(scenarioId)) !== raw) return { status: "conflict" };
    } catch {
      return { status: "failed" };
    }
    if (expected?.legacyTail !== undefined || expected?.damaged) this.retireLegacy(scenarioId);
    return { status: "saved", run: { ...next, raw } };
  }

  /** Called synchronously before any victory or defeat animation. */
  finish(expected: StoredRun): "cleared" | "failed" | "conflict" {
    const previous = this.check(expected.scenarioId, expected);
    if (previous !== "current") return previous;
    try {
      this.storage!.removeItem(key(expected.scenarioId));
      return this.storage!.getItem(key(expected.scenarioId)) === null ? "cleared" : "conflict";
    } catch { return "failed"; }
  }

  private retireLegacy(scenarioId: string): void {
    for (const part of ["tail", "summary", "state"]) {
      try { this.storage?.removeItem(key(scenarioId, part)); } catch { /* Inert once meta is version 2. */ }
    }
  }
}

export function browserStorage(): Storage | undefined {
  try {
    // Reading an existing save must work even if there is no space for a new key.
    return window.localStorage;
  } catch {
    return undefined;
  }
}
