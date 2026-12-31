import Ajv2020, { type ErrorObject } from "ajv/dist/2020.js";
import gameReplayV1Schema from "../../schemas/game-replay-v3.schema.json";
import gameSaveV1Schema from "../../schemas/game-save-v3.schema.json";
import type { ContentCatalog } from "./content";
import { ENGINE_VERSION, type GameReplay, type GameSave, type SerializableGameState } from "./gameProtocol";
import type { ContentPack } from "./types";

export interface SessionValidationIssue {
  path: string;
  message: string;
  suggestion: string;
}

export class SessionValidationError extends Error {
  readonly issues: SessionValidationIssue[];

  constructor(readonly source: string, issues: SessionValidationIssue[]) {
    super(`${source} is not a valid Open Rogue session:\n${issues.map(formatIssue).join("\n")}`);
    this.name = "SessionValidationError";
    this.issues = issues;
  }
}

export class SessionCompatibilityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SessionCompatibilityError";
  }
}

export class SessionIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SessionIntegrityError";
  }
}

const ajv = new Ajv2020({ allErrors: true, strict: true });
const validateSaveV1 = ajv.compile(gameSaveV1Schema);
const validateReplayV1 = ajv.compile(gameReplayV1Schema);

export function parseGameSave(input: string | unknown, source = "game save", previousVersion?: string): GameSave {
  const document = parseDocument(input, source);
  if (typeof document === "object" && document !== null && "engineVersion" in document &&
      typeof document.engineVersion === "string" && document.engineVersion !== ENGINE_VERSION && document.engineVersion !== previousVersion) {
    throw new SessionCompatibilityError(`Session requires engine ${document.engineVersion}, but this build is ${ENGINE_VERSION}.`);
  }
  if (!validateSaveV1(document)) {
    throw new SessionValidationError(source, (validateSaveV1.errors ?? []).map(issueFromSchemaError));
  }
  return document as unknown as GameSave;
}

export function parseGameReplay(input: string | unknown, source = "game replay"): GameReplay {
  const document = parseDocument(input, source);
  if (!validateReplayV1(document)) {
    throw new SessionValidationError(source, (validateReplayV1.errors ?? []).map(issueFromSchemaError));
  }
  return document as unknown as GameReplay;
}

export function assertSessionCompatibility(
  session: Pick<
    GameSave | GameReplay,
    "engineVersion" | "contentPackId" | "contentPackSchemaVersion" | "contentHash" | "scenarioId"
  >,
  catalog: ContentCatalog,
  expectedVersion: string = ENGINE_VERSION,
): void {
  if (session.engineVersion !== expectedVersion) {
    throw new SessionCompatibilityError(
      `Session requires engine ${session.engineVersion}, but this build is ${ENGINE_VERSION}.`,
    );
  }
  if (session.contentPackId !== catalog.pack.id) {
    throw new SessionCompatibilityError(
      `Session requires content "${session.contentPackId}", but "${catalog.pack.id}" is loaded.`,
    );
  }
  if (session.contentPackSchemaVersion !== catalog.pack.formatVersion) {
    throw new SessionCompatibilityError(
      `Session uses workbook format ${session.contentPackSchemaVersion}, but the loaded workbooks use ${catalog.pack.formatVersion}.`,
    );
  }
  const currentHash = contentHash(catalog.pack);
  if (session.contentHash !== currentHash) {
    throw new SessionCompatibilityError(
      `The workbooks have changed since this session was recorded. Expected content ${session.contentHash}, received ${currentHash}.`,
    );
  }
  if (!catalog.scenarios.has(session.scenarioId)) {
    throw new SessionCompatibilityError(`Session references missing scenario "${session.scenarioId}".`);
  }
}

/**
 * A hash of the content that decides how a run plays: records, maps, and scenarios. Sounds and drawings do not
 * count, so the same workbooks give the same hash wherever the game loads them from, whether the dev server,
 * the published site, or the standalone build.
 */
export function contentHash(pack: ContentPack): string {
  const { id, formatVersion, entryScenarioId, tiles, entities, maps, scenarios } = pack;
  const canonical = canonicalJson({ id, formatVersion, entryScenarioId, tiles, entities, maps, scenarios, ...(pack.traps && {traps:pack.traps}) });
  let hash = 0x811c9dc5;
  for (let index = 0; index < canonical.length; index += 1) {
    hash ^= canonical.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function statesEqual(left: SerializableGameState, right: SerializableGameState): boolean {
  return canonicalJson(left) === canonicalJson(right);
}

function parseDocument(input: string | unknown, source: string): unknown {
  if (typeof input !== "string") return input;
  try {
    return JSON.parse(input) as unknown;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new SessionValidationError(source, [
      {
        path: "/",
        message: `The document is not valid JSON: ${detail}`,
        suggestion: "Repair the JSON syntax or restore an earlier save.",
      },
    ]);
  }
}

function issueFromSchemaError(error: ErrorObject): SessionValidationIssue {
  const missingProperty =
    error.keyword === "required" ? String((error.params as { missingProperty: string }).missingProperty) : undefined;
  const additionalProperty =
    error.keyword === "additionalProperties"
      ? String((error.params as { additionalProperty: string }).additionalProperty)
      : undefined;
  const property = missingProperty ?? additionalProperty;
  const path = property ? `${error.instancePath}/${escapeJsonPointer(property)}` : error.instancePath || "/";
  return {
    path,
    message: error.message ?? `Failed the ${error.keyword} validation rule.`,
    suggestion: schemaErrorSuggestion(error),
  };
}

function schemaErrorSuggestion(error: ErrorObject): string {
  if (error.keyword === "required") {
    return `Add the required field "${String((error.params as { missingProperty: string }).missingProperty)}".`;
  }
  if (error.keyword === "additionalProperties") {
    return `Remove the unsupported field "${String((error.params as { additionalProperty: string }).additionalProperty)}".`;
  }
  if (error.keyword === "const") {
    return `Use the supported value ${JSON.stringify((error.params as { allowedValue: unknown }).allowedValue)}.`;
  }
  if (error.keyword === "enum") {
    return `Use one of: ${(error.params as { allowedValues: unknown[] }).allowedValues.map(String).join(", ")}.`;
  }
  if (error.keyword === "type") {
    return `Change this value to ${String((error.params as { type: string }).type)}.`;
  }
  return "Restore this field to the value written by Open Rogue or use an earlier session file.";
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const child = (value as Record<string, unknown>)[key];
      if (child !== undefined) sorted[key] = sortValue(child);
    }
    return sorted;
  }
  return value;
}

function escapeJsonPointer(value: string): string {
  return value.replace(/~/g, "~0").replace(/\//g, "~1");
}

function formatIssue(issue: SessionValidationIssue): string {
  return `- ${issue.path}: ${issue.message} ${issue.suggestion}`;
}
