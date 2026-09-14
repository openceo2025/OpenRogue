import {
  checkMapRules,
  checkPlayerRules,
  checkScenarioRules,
  mapTileIds,
  type ContentLookup,
  type RuleIssue,
} from "../contentRules";
import type {
  AssetSource,
  BoardDefinition,
  ContentPack,
  EntityDefinition,
  MapDefinition,
  PixelArt,
  ScenarioDefinition,
  TileDefinition,
} from "../types";
import { parseFods, WorkbookParseError, type Workbook } from "./fods";
import {
  isNoteSheetName,
  MAX_RECORD_NUMBER,
  parseRecordSheet,
  parseRecordSheetName,
  readWorkbookInfo,
  recordId,
  WORKBOOK_FORMAT,
  WORKBOOK_FORMAT_VERSION,
  type GameDefinition,
  type ParsedRecord,
  type RecordKind,
} from "./records";

export const CONTENT_ID = "open-rogue-workbook";

export interface WorkbookSource {
  text: string;
  /** File name shown in diagnostics, such as default.fods. */
  source: string;
  /** URL that relative asset paths in this workbook are resolved against. */
  baseUrl: string;
}

export interface WorkbookIssue {
  workbook: string;
  sheet?: string;
  cell?: string;
  message: string;
  suggestion?: string;
}

/** An override sheet that was not used, so the default record with the same number is used instead. */
export interface RecordFallback {
  id: string;
  sheet: string;
  issues: WorkbookIssue[];
}

export interface WorkbookReport {
  /** Record IDs whose override sheet is in use. */
  overrides: string[];
  fallbacks: RecordFallback[];
  /** Override sheets or workbooks that were ignored entirely. */
  warnings: WorkbookIssue[];
}

export interface ResolvedWorkbooks {
  pack: ContentPack;
  report: WorkbookReport;
}

export class DefaultWorkbookError extends Error {
  constructor(readonly issues: WorkbookIssue[]) {
    super(
      `The default workbook has problems, so the game cannot start:\n${issues.map((issue) => `- ${formatWorkbookIssue(issue)}`).join("\n")}`,
    );
    this.name = "DefaultWorkbookError";
  }
}

export function formatWorkbookIssue(issue: WorkbookIssue): string {
  const sheet = issue.sheet ? (issue.cell ? `${issue.sheet}!${issue.cell}` : issue.sheet) : undefined;
  const location = sheet ? `${issue.workbook} › ${sheet}` : issue.workbook;
  return `${location}: ${issue.message}${issue.suggestion ? ` ${issue.suggestion}` : ""}`;
}

/**
 * Combines the default workbook with an optional override workbook.
 *
 * The default workbook must be completely valid. An override sheet replaces the default record
 * with the same number only when the sheet is valid and keeps the start scenario playable;
 * otherwise the default record is used and the reason is reported.
 */
export function resolveWorkbooks(defaults: WorkbookSource, override?: WorkbookSource): ResolvedWorkbooks {
  const defaultSet = collectRecords(parseFods(defaults.text, defaults.source), defaults.source);
  const fatal = [...defaultSet.issues, ...defaultSet.infoIssues];
  if (!defaultSet.hasInfoSheet) {
    fatal.push({
      workbook: defaults.source,
      message: 'The "workbook" sheet is missing.',
      suggestion: `Add a sheet named workbook with format ${WORKBOOK_FORMAT} and version ${WORKBOOK_FORMAT_VERSION}.`,
    });
  }
  if (!defaultSet.records.has(recordId("game", 1))) {
    fatal.push({
      workbook: defaults.source,
      message: "The game-001 sheet is missing.",
      suggestion: "Add a game-001 sheet with title and startScenario.",
    });
  }
  const numbers = numberSets(defaultSet.records);
  for (const record of defaultSet.records.values()) fatal.push(...recordIssues(record, numbers, defaults.source));
  if (fatal.length > 0) throw new DefaultWorkbookError(fatal);
  // Every default map, player, and scenario must be playable on its own, including ones the game does not use yet.
  const defaultLookup = recordLookup(defaultSet.records);
  for (const record of [...defaultSet.records.values()].sort((left, right) => left.id.localeCompare(right.id))) {
    fatal.push(...playabilityIssues(record, defaultLookup).map((problem) => ruleIssue(record, problem, defaults.source)));
  }
  if (fatal.length > 0) throw new DefaultWorkbookError(fatal);

  const defaultRecords = defaultSet.records;
  const warnings: WorkbookIssue[] = [];
  const fallbacks = new Map<string, RecordFallback>();
  const candidates = new Map<string, ParsedRecord>();
  const overrideSource = override?.source ?? "override workbook";

  if (override) {
    const overrideSet = readOverride(override, warnings);
    if (overrideSet) {
      warnings.push(...overrideSet.issues);
      for (const record of overrideSet.records.values()) {
        if (!defaultRecords.has(record.id)) {
          warnings.push({
            workbook: override.source,
            sheet: record.sheetName,
            message: `${record.kind} ${record.number} does not exist in the default workbook, so this sheet was ignored.`,
            suggestion: `The override workbook can only replace existing records. Existing ${record.kind} numbers: ${formatNumbers(numbers.get(record.kind))}.`,
          });
          continue;
        }
        const issues = recordIssues(record, numbers, override.source);
        if (issues.length > 0) addFallback(fallbacks, record, issues);
        else candidates.set(record.id, record);
      }
    }
  }

  const conflicts = new Map<string, WorkbookIssue[]>();
  let selection = new Map(defaultRecords);
  let contextFallbacks = new Map<string, WorkbookIssue[]>();
  for (let pass = 0; ; pass += 1) {
    if (pass > candidates.size + 1) throw new Error("Workbook resolution did not settle.");
    selection = new Map(defaultRecords);
    for (const [id, record] of candidates) {
      if (!conflicts.has(id)) selection.set(id, record);
    }
    contextFallbacks = new Map();
    const newConflicts = applyPlayabilityRules(selection, defaultRecords, contextFallbacks, defaults.source, overrideSource);
    if (!newConflicts) break;
    for (const [id, issues] of newConflicts) conflicts.set(id, issues);
  }
  for (const [id, issues] of [...contextFallbacks, ...conflicts]) {
    const record = candidates.get(id);
    if (record) addFallback(fallbacks, record, issues);
  }

  const overrides = [...selection]
    .filter(([id, record]) => record !== defaultRecords.get(id))
    .map(([id]) => id)
    .sort();
  return {
    pack: buildPack(selection, defaultRecords, defaults.baseUrl, override?.baseUrl ?? defaults.baseUrl),
    report: {
      overrides,
      fallbacks: [...fallbacks.values()].sort((left, right) => left.id.localeCompare(right.id)),
      warnings,
    },
  };
}

interface RecordSet {
  records: Map<string, ParsedRecord>;
  issues: WorkbookIssue[];
  infoIssues: WorkbookIssue[];
  hasInfoSheet: boolean;
}

function readOverride(override: WorkbookSource, warnings: WorkbookIssue[]): RecordSet | undefined {
  let workbook: Workbook;
  try {
    workbook = parseFods(override.text, override.source);
  } catch (error) {
    if (!(error instanceof WorkbookParseError)) throw error;
    warnings.push({
      workbook: override.source,
      message: `${error.detail} The whole override workbook was ignored.`,
      suggestion: "Open it in a spreadsheet application and save it as Flat XML ODF Spreadsheet (.fods).",
    });
    return undefined;
  }
  const overrideSet = collectRecords(workbook, override.source);
  if (overrideSet.infoIssues.length > 0) {
    warnings.push(
      ...overrideSet.infoIssues.map((issue) => ({ ...issue, message: `${issue.message} The whole override workbook was ignored.` })),
    );
    return undefined;
  }
  return overrideSet;
}

function collectRecords(workbook: Workbook, source: string): RecordSet {
  const set: RecordSet = { records: new Map(), issues: [], infoIssues: [], hasInfoSheet: false };
  for (const sheet of workbook.sheets) {
    const name = sheet.name.trim();
    if (name.toLowerCase() === "workbook") {
      if (set.hasInfoSheet) {
        set.issues.push({ workbook: source, sheet: sheet.name, message: 'There is more than one "workbook" sheet.', suggestion: "Delete the extra sheet." });
        continue;
      }
      set.hasInfoSheet = true;
      set.infoIssues = readWorkbookInfo(sheet).map((issue) => ({ workbook: source, sheet: sheet.name, ...issue }));
      continue;
    }
    if (isNoteSheetName(name)) continue;
    const parsedName = parseRecordSheetName(name);
    if (!parsedName) {
      set.issues.push({
        workbook: source,
        sheet: sheet.name,
        message: "This sheet name is not a record type, so the sheet was ignored.",
        suggestion: "Name record sheets like enemy-001 or map-001. Start the name of a note sheet with _.",
      });
      continue;
    }
    if (parsedName.number < 1 || parsedName.number > MAX_RECORD_NUMBER) {
      set.issues.push({
        workbook: source,
        sheet: sheet.name,
        message: `Record numbers run from 1 to ${MAX_RECORD_NUMBER}, so this sheet was ignored.`,
        suggestion: `Rename the sheet with a number from 1 to ${MAX_RECORD_NUMBER}, such as ${recordId(parsedName.kind, 1)}.`,
      });
      continue;
    }
    if (parsedName.kind === "game" && parsedName.number !== 1) {
      set.issues.push({
        workbook: source,
        sheet: sheet.name,
        message: "Only game-001 is used, so this sheet was ignored.",
        suggestion: "Rename it to game-001 or delete it.",
      });
      continue;
    }
    const record = parseRecordSheet(sheet, parsedName.kind, parsedName.number);
    const existing = set.records.get(record.id);
    if (existing) {
      set.issues.push({
        workbook: source,
        sheet: sheet.name,
        message: `${record.id} is already defined by the sheet "${existing.sheetName}", so this sheet was ignored.`,
        suggestion: "Delete or renumber one of the sheets.",
      });
      continue;
    }
    set.records.set(record.id, record);
  }
  return set;
}

function recordIssues(record: ParsedRecord, numbers: Map<RecordKind, Set<number>>, workbook: string): WorkbookIssue[] {
  const issues: WorkbookIssue[] = record.issues.map((issue) => ({ workbook, sheet: record.sheetName, ...issue }));
  for (const ref of record.refs) {
    if (numbers.get(ref.kind)?.has(ref.number)) continue;
    issues.push({
      workbook,
      sheet: record.sheetName,
      cell: record.cells[ref.field],
      message: `${ref.kind} ${ref.number} does not exist.`,
      suggestion: `Use an existing ${ref.kind} number: ${formatNumbers(numbers.get(ref.kind))}.`,
    });
  }
  return issues;
}

/**
 * Checks that the scenario the game starts with, its player, and the maps it is played on are
 * playable with the overrides applied. Records the game does not use are not checked here, so
 * placeholder records never block overrides of the records they happen to use.
 *
 * A failing override falls back to its default. If a default record fails, the override sheets it
 * depends on caused the problem; those are returned so the caller can disable them and try again.
 */
function applyPlayabilityRules(
  selection: Map<string, ParsedRecord>,
  defaults: Map<string, ParsedRecord>,
  contextFallbacks: Map<string, WorkbookIssue[]>,
  defaultSource: string,
  overrideSource: string,
): Map<string, WorkbookIssue[]> | undefined {
  const lookup = recordLookup(selection);
  const resolveRecord = (id: string): Map<string, WorkbookIssue[]> | undefined => {
    const selected = selection.get(id) as ParsedRecord;
    const fallback = defaults.get(id) as ParsedRecord;
    let problems = playabilityIssues(selected, lookup);
    if (problems.length === 0) return undefined;
    if (selected !== fallback) {
      contextFallbacks.set(id, problems.map((problem) => ruleIssue(selected, problem, overrideSource)));
      selection.set(id, fallback);
      problems = playabilityIssues(fallback, lookup);
      if (problems.length === 0) return undefined;
    }
    const culprits = overriddenDependencies(fallback, selection, defaults);
    if (culprits.length === 0) {
      throw new DefaultWorkbookError(problems.map((problem) => ruleIssue(fallback, problem, defaultSource)));
    }
    return new Map(
      culprits.map((culprit) => [
        culprit.id,
        [
          {
            workbook: overrideSource,
            sheet: culprit.sheetName,
            message: `This sheet was not used because it makes ${fallback.id} unplayable: ${problems[0].message}`,
            suggestion: `Change this sheet so ${fallback.id} still works, or delete it.`,
          },
        ],
      ]),
    );
  };

  const scenarioId = (selection.get(recordId("game", 1))?.definition as GameDefinition).startScenarioId;
  const dependenciesOfScenario = () => {
    const scenario = selection.get(scenarioId)?.definition as ScenarioDefinition;
    return [...new Set(scenario.floors.map((floor) => floor.mapId)), scenario.playerDefinitionId];
  };
  for (;;) {
    const ids = dependenciesOfScenario();
    for (const id of ids) {
      const conflicts = resolveRecord(id);
      if (conflicts) return conflicts;
    }
    const conflicts = resolveRecord(scenarioId);
    if (conflicts) return conflicts;
    // A scenario that fell back to its default may use other maps or another player, which need checking too.
    if (dependenciesOfScenario().join() === ids.join()) return undefined;
  }
}

function recordLookup(records: Map<string, ParsedRecord>): ContentLookup {
  return {
    tile: (id) => records.get(id)?.definition as TileDefinition | undefined,
    map: (id) => records.get(id)?.definition as MapDefinition | undefined,
    entity: (id) => records.get(id)?.definition as EntityDefinition | undefined,
  };
}

function playabilityIssues(record: ParsedRecord, lookup: ContentLookup): RuleIssue[] {
  if (record.kind === "map") return checkMapRules(record.definition as MapDefinition, lookup);
  if (record.kind === "player") return checkPlayerRules(record.definition as EntityDefinition, lookup);
  if (record.kind === "scenario") return checkScenarioRules(record.definition as ScenarioDefinition, lookup);
  return [];
}

function overriddenDependencies(
  record: ParsedRecord,
  selection: Map<string, ParsedRecord>,
  defaults: Map<string, ParsedRecord>,
): ParsedRecord[] {
  const ids = new Set<string>();
  if (record.kind === "map") {
    for (const tileId of mapTileIds(record.definition as MapDefinition)) ids.add(tileId);
  } else if (record.kind === "player") {
    const player = record.definition as EntityDefinition;
    if (player.weaponId) ids.add(player.weaponId);
    if (player.armorId) ids.add(player.armorId);
  } else if (record.kind === "scenario") {
    const scenario = record.definition as ScenarioDefinition;
    ids.add(scenario.goalTileId);
    for (const floor of scenario.floors) {
      ids.add(floor.mapId);
      const map = selection.get(floor.mapId)?.definition as MapDefinition | undefined;
      if (map) for (const tileId of mapTileIds(map)) ids.add(tileId);
    }
  }
  return [...ids]
    .map((id) => selection.get(id))
    .filter((candidate): candidate is ParsedRecord => candidate !== undefined && candidate !== defaults.get(candidate.id));
}

function ruleIssue(record: ParsedRecord, problem: RuleIssue, workbook: string): WorkbookIssue {
  return {
    workbook,
    sheet: record.sheetName,
    cell: record.cells[problem.field],
    message: problem.message,
    suggestion: problem.suggestion,
  };
}

function addFallback(fallbacks: Map<string, RecordFallback>, record: ParsedRecord, issues: WorkbookIssue[]): void {
  const existing = fallbacks.get(record.id);
  if (existing) existing.issues.push(...issues);
  else fallbacks.set(record.id, { id: record.id, sheet: record.sheetName, issues: [...issues] });
}

function buildPack(
  selection: Map<string, ParsedRecord>,
  defaults: Map<string, ParsedRecord>,
  defaultBaseUrl: string,
  overrideBaseUrl: string,
): ContentPack {
  const records = [...selection.values()].sort((left, right) => left.id.localeCompare(right.id));
  const audio: Record<string, AssetSource> = {};
  const art: Record<string, PixelArt> = {};
  for (const record of records) {
    const defaultRecord = defaults.get(record.id);
    const isOverride = record !== defaultRecord;
    for (const asset of record.assets) {
      const url = assetUrl(isOverride ? overrideBaseUrl : defaultBaseUrl, asset.path);
      const fallback = isOverride ? defaultRecord?.assets.find((candidate) => candidate.key === asset.key) : undefined;
      audio[asset.key] = fallback ? { url, fallbackUrl: assetUrl(defaultBaseUrl, fallback.path) } : { url };
    }
    if (record.art) art[record.id] = record.art;
  }
  const definitions = <T>(kind: RecordKind): T[] =>
    records.filter((record) => record.kind === kind).map((record) => record.definition as T);
  const game = selection.get(recordId("game", 1))?.definition as GameDefinition;
  return {
    id: CONTENT_ID,
    formatVersion: WORKBOOK_FORMAT_VERSION,
    title: game.title,
    entryScenarioId: game.startScenarioId,
    ...(game.bgmKey ? { bgmKey: game.bgmKey } : {}),
    audio,
    art,
    tiles: definitions<TileDefinition>("tile"),
    entities: [
      ...definitions<EntityDefinition>("player"),
      ...definitions<EntityDefinition>("enemy"),
      ...definitions<EntityDefinition>("item"),
    ],
    boards: definitions<BoardDefinition>("board"),
    maps: definitions<MapDefinition>("map"),
    scenarios: definitions<ScenarioDefinition>("scenario"),
  };
}

function numberSets(records: Map<string, ParsedRecord>): Map<RecordKind, Set<number>> {
  const numbers = new Map<RecordKind, Set<number>>();
  for (const record of records.values()) {
    const set = numbers.get(record.kind) ?? new Set<number>();
    set.add(record.number);
    numbers.set(record.kind, set);
  }
  return numbers;
}

function formatNumbers(numbers: Set<number> | undefined): string {
  if (!numbers || numbers.size === 0) return "none";
  const sorted = [...numbers].sort((left, right) => left - right);
  const ranges: string[] = [];
  let start = sorted[0];
  let previous = start;
  for (const number of [...sorted.slice(1), Number.NaN]) {
    if (number === previous + 1) {
      previous = number;
      continue;
    }
    ranges.push(start === previous ? `${start}` : `${start}-${previous}`);
    start = number;
    previous = number;
  }
  return ranges.join(", ");
}

function assetUrl(baseUrl: string, path: string): string {
  const base = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return `${base}${path.split("/").map(encodeURIComponent).join("/")}`;
}
