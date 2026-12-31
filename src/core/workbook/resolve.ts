import { speakers } from "../dialogue";
import type { TrapDefinition, MusicDefinition, SoundDefinition } from "../adventure";
import { checkMapRules, checkPlayerRules, checkScenarioRules, mapTileIds, type ContentLookup, type RuleIssue } from "../contentRules";
import type {
  AssetSource,
  ContentPack,
  EntityDefinition,
  MapDefinition,
  PixelArt,
  ScenarioDefinition,
  TileDefinition,
} from "../types";
import { parseFods, WorkbookParseError } from "./fods";
import {
  artId,
  describeUnit,
  GAME_ID,
  gridSheetName,
  LIST_KINDS,
  parseWorkbook,
  recordId,
  WORKBOOK_FORMAT,
  WORKBOOK_FORMAT_VERSION,
  type ArtDefinition,
  type ArtKind,
  type FloorsDefinition,
  type GameDefinition,
  type GridDefinition,
  type ListKind,
  type LocatedIssue,
  type MapRowDefinition,
  type ParsedUnit,
  type ParsedWorkbook,
  type ScenarioRowDefinition,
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

/** An override that was not used, so the default with the same number is used instead. */
export interface RecordFallback {
  id: string;
  sheet: string;
  issues: WorkbookIssue[];
}

export interface WorkbookReport {
  /** IDs of the rows, drawings, layouts, floors, and palette keys whose override is in use. */
  overrides: string[];
  fallbacks: RecordFallback[];
  /** Override sheets, rows, or workbooks that were ignored entirely. */
  warnings: WorkbookIssue[];
}

export interface ResolvedWorkbooks {
  pack: ContentPack;
  report: WorkbookReport;
}

export class DefaultWorkbookError extends Error {
  constructor(readonly issues: WorkbookIssue[]) {
    super(`The default workbook has problems, so the game cannot start:\n${issues.map((issue) => `- ${formatWorkbookIssue(issue)}`).join("\n")}`);
    this.name = "DefaultWorkbookError";
  }
}

export function formatWorkbookIssue(issue: WorkbookIssue): string {
  const sheet = issue.sheet ? (issue.cell ? `${issue.sheet}!${issue.cell}` : issue.sheet) : undefined;
  const location = sheet ? `${issue.workbook} › ${sheet}` : issue.workbook;
  return `${location}: ${issue.message}${issue.suggestion ? ` ${issue.suggestion}` : ""}`;
}

type Units = Map<string, ParsedUnit>;

// The workshop repeatedly validates small overrides against one large, unchanged default.
// Cache only the parse by immutable text, never a resolved pack or mutable user data.
const parsedDefaults = new WeakMap<WorkbookSource, {text:string; source:string; parsed:ParsedWorkbook}>();
function defaultBookFor(source:WorkbookSource): ParsedWorkbook {
  const result = parsedDefaults.get(source);
  if (result && result.text===source.text && result.source===source.source) return result.parsed;
  const parsed = parseWorkbook(parseFods(source.text,source.source));
  parsedDefaults.set(source,{text:source.text,source:source.source,parsed});
  return parsed;
}

export function defaultPaletteFor(source:WorkbookSource) {
  return new Map(defaultBookFor(source).palette.flatMap(row=>row.color?[[row.key,row.color] as const]:[]));
}

export function defaultDrawingRule(source:WorkbookSource,id:string) {
  const rule = defaultBookFor(source).units.find(unit=>unit.id===id)?.borrow;
  return rule && structuredClone(rule);
}
type Lookup = ContentLookup & { scenario(id: string): ScenarioDefinition | undefined };

/**
 * Combines the default workbook with an optional override workbook.
 *
 * The default workbook must be completely valid. Each override unit (a list row, the floors of a
 * scenario, a map layout sheet, a drawing, or a palette key) replaces the default with the same
 * number only when it is valid and keeps the start scenario playable; otherwise the default is used
 * and the reason is reported.
 */
export function resolveWorkbooks(defaults: WorkbookSource, override?: WorkbookSource): ResolvedWorkbooks {
  const defaultBook = structuredClone(defaultBookFor(defaults));
  const fatal: WorkbookIssue[] = [];
  if (!defaultBook.info) {
    fatal.push({
      workbook: defaults.source,
      message: 'The "workbook" sheet is missing.',
      suggestion: `Add a sheet named workbook with format ${WORKBOOK_FORMAT} and version ${WORKBOOK_FORMAT_VERSION}.`,
    });
  } else {
    const { sheet, issues } = defaultBook.info;
    fatal.push(...issues.map((issue) => ({ workbook: defaults.source, sheet, ...issue })));
  }
  fatal.push(...defaultBook.ignored.map((issue) => located(defaults.source, issue)));
  const defaultUnits = indexUnits(defaultBook, defaults.source);
  if (!defaultUnits.has(GAME_ID)) {
    fatal.push({ workbook: defaults.source, message: 'The "game" sheet is missing.', suggestion: "Add a game sheet with title and startScenario." });
  }
  const numbers = numberSets(defaultUnits);
  for (const unit of defaultUnits.values()) fatal.push(...unitIssues(unit, numbers));
  const portraits: NonNullable<ContentPack["portraits"]> = {};
  for (const row of defaultBook.portraits) {
    if (!defaultUnits.has(row.slot)) fatal.push({workbook: defaults.source, sheet: row.sheetName, cell: row.cell,
      message: "This portrait has no matching entity.", suggestion: "Use an existing record number."});
    fatal.push(...row.issues.map(issue => ({ workbook: defaults.source, sheet: row.sheetName, ...issue })));
    portraits[row.slot] = {image: row.image};
  }
  const defaultPalette = new Map<string, string>();
  for (const row of defaultBook.palette) {
    if (row.issues.length > 0) fatal.push(...row.issues.map((issue) => ({ workbook: defaults.source, sheet: row.sheetName, ...issue })));
    else defaultPalette.set(row.key, row.color as string);
  }
  if (fatal.length > 0) throw new DefaultWorkbookError(fatal);
  for (const unit of sortedUnits(defaultUnits)) {
    fatal.push(...compositionIssues(unit, defaultUnits));
    if (unit.kind === "art") fatal.push(...artKeyIssues(unit, defaultPalette));
    if (unit.borrow) {
      fatal.push(...colorKeyIssues(unit, defaultPalette));
      const lender = defaultUnits.get(lenderId(unit));
      if (lender?.borrow) fatal.push(chainIssue(unit, lender));
      const drawing = defaultUnits.get(`${unit.id}-art`);
      if (drawing) fatal.push(unusedDrawingIssue(drawing, unit));
    }
  }
  if (fatal.length > 0) throw new DefaultWorkbookError(fatal);
  // Every default map, player, and scenario must be playable, including ones the game does not use yet.
  const defaultLookup = lookupFor(defaultUnits);
  for (const unit of sortedUnits(defaultUnits)) {
    fatal.push(...playabilityIssues(unit, defaultLookup).map((problem) => ruleIssue(unit, problem, defaultUnits)));
  }
  if (fatal.length > 0) throw new DefaultWorkbookError(fatal);

  const warnings: WorkbookIssue[] = [];
  const fallbacks = new Map<string, RecordFallback>();
  const candidates: Units = new Map();
  const palette = new Map(defaultPalette);
  const paletteOverrides: string[] = [];
  const pictureOverrides: string[] = [];
  let scenes: ParsedWorkbook["dialogues"] = [];
  if (override) {
    const book = readOverride(override, warnings);
    if (book) {
      warnings.push(...book.ignored.map((issue) => located(override.source, issue)));
      for (const unit of indexUnits(book, override.source).values()) {
        const owner = unit.owner;
        if (owner && !numbers.get(owner.kind)?.has(owner.number)) {
          const described = describeUnit(unit);
          warnings.push({
            workbook: override.source,
            sheet: unit.sheetName,
            cell: firstCell(unit),
            message: `${owner.kind} ${owner.number} does not exist in the default workbook, so ${described[0].toLowerCase()}${described.slice(1)} was ignored.`,
            suggestion: `The override workbook can only replace existing records. Existing ${owner.kind} numbers: ${formatNumbers(numbers.get(owner.kind))}.`,
          });
          continue;
        }
        const issues = unitIssues(unit, numbers);
        if (issues.length > 0) addFallback(fallbacks, unit, issues);
        else candidates.set(unit.id, unit);
      }
      scenes = book.dialogues;
      for (const row of book.portraits) {
        const id = row.slot + "-portrait";
        const sheet = row.sheetName;
        const workbook = override.source;
        const fallback = portraits[row.slot]?.image;
        if (!defaultUnits.has(row.slot)) {
          warnings.push({workbook, sheet, cell: row.cell, message: "This portrait has no matching entity.",
            suggestion: "Use an existing record number."});
        } else if (row.issues.length) {
          addFallback(fallbacks, { id, sheetName: sheet }, row.issues.map(issue => ({ workbook, sheet, ...issue })));
        } else {
          portraits[row.slot] = {image: row.image, ...(fallback && {fallback})};
          pictureOverrides.push(id);
        }
      }
      for (const row of book.palette) {
        if (row.issues.length > 0) {
          addFallback(fallbacks, { id: `palette-${row.key}`, sheetName: row.sheetName }, row.issues.map((issue) => ({ workbook: override.source, sheet: row.sheetName, ...issue })));
        } else {
          palette.set(row.key, row.color as string);
          paletteOverrides.push(`palette-${row.key}`);
        }
      }
      for (const unit of [...candidates.values()]) {
        const issues = unit.kind === "art" ? artKeyIssues(unit, palette) : colorKeyIssues(unit, palette);
        if (issues.length === 0) continue;
        candidates.delete(unit.id);
        addFallback(fallbacks, unit, issues);
      }
    }
  }

  const conflicts = new Map<string, WorkbookIssue[]>();
  let selection: Units = new Map(defaultUnits);
  let contextFallbacks = new Map<string, WorkbookIssue[]>();
  for (let pass = 0; ; pass += 1) {
    if (pass > candidates.size + 1) throw new Error("Workbook resolution did not settle.");
    selection = new Map(defaultUnits);
    for (const [id, unit] of candidates) {
      if (!conflicts.has(id)) selection.set(id, unit);
    }
    contextFallbacks = new Map();
    // A hand-drawn map row needs a layout sheet, from either workbook.
    for (const unit of sortedUnits(selection)) {
      const fallback = defaultUnits.get(unit.id);
      if (unit.kind !== "map" || !fallback || unit === fallback) continue;
      const issues = compositionIssues(unit, selection);
      if (issues.length === 0) continue;
      contextFallbacks.set(unit.id, issues);
      selection.set(unit.id, fallback);
    }
    // Falling back for one rule can break the other, so apply both until neither changes anything.
    let newConflicts: Map<string, WorkbookIssue[]> | undefined;
    for (;;) {
      const settled = contextFallbacks.size;
      newConflicts = applyArtRules(selection, defaultUnits, contextFallbacks) ??
        shopConflicts(selection, defaultUnits) ?? applyPlayabilityRules(selection, defaultUnits, contextFallbacks);
      if (newConflicts || contextFallbacks.size === settled) break;
    }
    if (!newConflicts) break;
    for (const [id, issues] of newConflicts) conflicts.set(id, issues);
  }
  dropUnusedDrawings(selection, defaultUnits, contextFallbacks);
  for (const [id, issues] of [...contextFallbacks, ...conflicts]) {
    const unit = candidates.get(id);
    if (unit) addFallback(fallbacks, unit, issues);
  }

  const pack = buildPack(selection, defaultUnits, palette, defaults.baseUrl, override?.baseUrl ?? defaults.baseUrl);
  const floors = new Map(pack.scenarios.map(s => [s.id, s.floors]));
  const sceneOverrides: string[] = [];
  function attach(row: ParsedWorkbook["dialogues"][number], source: WorkbookSource, base: boolean) {
    const id = recordId("scenario", row.scenario);
    const floor = floors.get(id)?.[row.floor - 1];
    // A floor override may legitimately replace the original cast or shorten the story.
    const target = base ? composeScenario(defaultUnits, id)?.floors[row.floor - 1] : floor;
    const issues = [...row.issues];
    if (!target) issues.push({cell: row.floorCell, message: "This scenario has no such floor.", suggestion: "Choose a floor in the floors sheet."});
    else if (!speakers(target).includes(row.speaker))
      issues.push({cell: row.speakerCell, message: "No such speaker on this floor.", suggestion: "Choose a number from npc through npc4, shop or assistant."});
    for (const node of row.script ?? []) for (const {gift} of node.answers) {
      if (gift?.kind === "item" && !numbers.get("item")?.has(gift.amount))
        issues.push({cell: row.cell, message: "The dialogue refers to a missing item.", suggestion: "Use an existing item number."});
    }
    if (issues.length) {
      const located = issues.map(issue => ({workbook: source.source, sheet: row.sheetName, ...issue}));
      if (base) fatal.push(...located);
      else addFallback(fallbacks, row, located);
    } else if (floor && speakers(floor).includes(row.speaker)) {
      if (row.script) (floor.dialogues ??= {})[row.speaker] = row.script;
      else if (floor.dialogues) {
        delete floor.dialogues[row.speaker];
        if (!Object.keys(floor.dialogues).length) delete floor.dialogues;
      }
      if (!base) sceneOverrides.push(row.id);
    }
  }
  for (const row of defaultBook.dialogues) attach(row, defaults, true);
  if (fatal.length) throw new DefaultWorkbookError(fatal);
  if (override) for (const row of scenes) attach(row, override, false);
  const overrides = [
    ...sceneOverrides,
    ...[...selection].filter(([id, unit]) => unit !== defaultUnits.get(id)).map(([id]) => id),
    ...paletteOverrides,
    ...pictureOverrides,
  ].sort();
  return {
    pack: { ...pack,
      ...(Object.keys(portraits).length && {portraits}) },
    report: {
      overrides,
      fallbacks: [...fallbacks.values()].sort((left, right) => left.id.localeCompare(right.id)),
      warnings,
    },
  };
}

function readOverride(override: WorkbookSource, warnings: WorkbookIssue[]): ParsedWorkbook | undefined {
  let book: ParsedWorkbook;
  try {
    book = parseWorkbook(parseFods(override.text, override.source));
  } catch (error) {
    if (!(error instanceof WorkbookParseError)) throw error;
    warnings.push({
      workbook: override.source,
      message: `${error.detail} The whole override workbook was ignored.`,
      suggestion: "Open it in a spreadsheet application and save it as Flat XML ODF Spreadsheet (.fods).",
    });
    return undefined;
  }
  if (book.info && book.info.issues.length > 0) {
    const { sheet, issues } = book.info;
    warnings.push(...issues.map((issue) => ({ workbook: override.source, sheet, ...issue, message: `${issue.message} The whole override workbook was ignored.` })));
    return undefined;
  }
  return book;
}

function indexUnits(book: ParsedWorkbook, workbook: string): Units {
  const units: Units = new Map();
  for (const unit of book.units) {
    unit.workbook = workbook;
    units.set(unit.id, unit);
  }
  return units;
}

function sortedUnits(units: Units): ParsedUnit[] {
  return [...units.values()].sort((left, right) => left.id.localeCompare(right.id));
}

function located(workbook: string, issue: LocatedIssue): WorkbookIssue {
  const { sheet, ...rest } = issue;
  return { workbook, sheet, ...rest };
}

function firstCell(unit: ParsedUnit): string | undefined {
  return unit.cells.no ?? unit.cells.marker ?? unit.cells.scenario;
}

function unitIssues(unit: ParsedUnit, numbers: Map<ListKind, Set<number>>): WorkbookIssue[] {
  const workbook = unit.workbook as string;
  const issues: WorkbookIssue[] = unit.issues.map((issue) => ({ workbook, sheet: unit.sheetName, ...issue }));
  for (const ref of unit.refs) {
    if (numbers.get(ref.kind)?.has(ref.number)) continue;
    issues.push({
      workbook,
      sheet: unit.sheetName,
      cell: unit.cells[ref.field],
      message: `${ref.kind} ${ref.number} does not exist.`,
      suggestion: `Use an existing ${ref.kind} number: ${formatNumbers(numbers.get(ref.kind))}.`,
    });
  }
  return issues;
}

/** Either side of a shop reference may have changed. Diagnose the floor group
 * or, for default floors, the override that changed the keeper's occupation. */
function invalidShop(unit: ParsedUnit, units: Units) {
  if (unit.kind !== "floors") return;
  const { floors } = unit.definition as FloorsDefinition;
  for (const [index, floor] of floors.entries()) {
    if (!floor.shop) continue;
    for (const field of ["shop","assistant"] as const) {
      const no = floor[field];
      if (!no) continue;
      const actor = units.get(recordId("player",no))!;
      const person = (actor.definition as EntityDefinition).person;
      const seller = person && (person.role === "merchant" || person.role === "peddler");
      const stock = field === "assistant" || floor.wares?.length || person?.stock?.length;
      if (seller && stock) continue;
      const message = `Floor ${index+1} needs a merchant or peddler for ${field} and a nonempty shop inventory.`;
      const suggestion = "Choose a shopkeeper and set wares on the floor or stock on the keeper.";
      return { actor,
        floorIssue: ruleIssue(unit, { field: `floors.${index}.${field}`, message, suggestion }, units),
        personIssue: ruleIssue(actor, { field: seller ? "stock" : "role", message, suggestion }, units),
      };
    }
  }
}

function shopConflicts(units: Units, defaults: Units) {
  const problems = new Map<string, WorkbookIssue[]>();
  for (const unit of units.values()) {
    const invalid = invalidShop(unit, units);
    if (!invalid) continue;
    if (defaults.get(unit.id) !== unit) problems.set(unit.id, [invalid.floorIssue]);
    else problems.set(invalid.actor.id, [invalid.personIssue]);
  }
  return problems.size ? problems : undefined;
}

/** A hand-drawn map needs its layout sheet, and a scenario needs its floors. */
function compositionIssues(unit: ParsedUnit, units: Units): WorkbookIssue[] {
  const store = invalidShop(unit, units);
  if (store) return [store.floorIssue];
  if (unit.kind === "map" && (unit.definition as MapRowDefinition).kind === "fixed" && !units.has(`${unit.id}-grid`)) {
    return [ruleIssue(unit, missingLayout(unit), units)];
  }
  if (unit.kind === "scenario" && !units.has(`${unit.id}-floors`)) {
    return [ruleIssue(unit, missingFloors(unit), units)];
  }
  return [];
}

function missingLayout(unit: ParsedUnit): RuleIssue {
  const sheet = gridSheetName(unit.owner?.number ?? 0);
  return {
    field: "generator",
    message: `Map ${unit.owner?.number} is drawn by hand (generator fixed), but there is no ${sheet} sheet with its layout.`,
    suggestion: `Add a ${sheet} sheet with startX, startY, and a [grid], or set generator to rooms.`,
  };
}

function missingFloors(unit: ParsedUnit): RuleIssue {
  return {
    field: "no",
    message: `Scenario ${unit.owner?.number} has no rows in the floors sheet.`,
    suggestion: `Add a floors row for each floor of scenario ${unit.owner?.number}, starting with floor 1.`,
  };
}

function artKeyIssues(unit: ParsedUnit, palette: Map<string, string>): WorkbookIssue[] {
  const art = unit.definition as ArtDefinition;
  return Object.entries(art.keyCells)
    .filter(([key]) => !palette.has(key))
    .slice(0, 5)
    .map(([key, cell]) => ({
      workbook: unit.workbook as string,
      sheet: unit.sheetName,
      cell,
      message: `"${key}" is not a key in the palette sheet.`,
      suggestion: "Add the key and its color to the palette sheet, or draw with an existing key.",
    }));
}

/** The row whose drawing a row borrows with its art column. */
function lenderId(unit: ParsedUnit): string {
  const { owner, borrow } = unit;
  return owner && borrow ? recordId(owner.kind, borrow.number) : "";
}

function colorKeyIssues(unit: ParsedUnit, palette: Map<string, string>): WorkbookIssue[] {
  const missing = [...new Set(unit.borrow?.colors.flat() ?? [])].filter((key) => !palette.has(key));
  if (missing.length === 0) return [];
  const keys = missing.map((key) => `"${key}"`).join(", ");
  return [
    {
      workbook: unit.workbook as string,
      sheet: unit.sheetName,
      cell: unit.cells.colors,
      message: `"colors" uses ${keys}, which ${missing.length === 1 ? "is not a key" : "are not keys"} in the palette sheet.`,
      suggestion: "Add the key and its color to the palette sheet, or swap with keys the palette has.",
    },
  ];
}

function chainIssue(unit: ParsedUnit, lender: ParsedUnit): WorkbookIssue {
  const kind = unit.owner?.kind;
  return {
    workbook: unit.workbook as string,
    sheet: unit.sheetName,
    cell: unit.cells.art,
    message: `"art" points at ${kind} ${lender.owner?.number}, which borrows the drawing of ${kind} ${lender.borrow?.number} itself. A drawing can only be borrowed from a record that has its own.`,
    suggestion: `Set art to ${lender.borrow?.number}, or draw ${kind} ${lender.owner?.number}.`,
  };
}

/** Blames an override row that borrows a drawing when a default row borrows from it. */
function lentChainIssue(lender: ParsedUnit, borrower: ParsedUnit): WorkbookIssue {
  const kind = lender.owner?.kind;
  return {
    workbook: lender.workbook as string,
    sheet: lender.sheetName,
    cell: lender.cells.art,
    message: `Not used, because ${kind} ${borrower.owner?.number} in ${borrower.workbook} borrows the drawing of ${kind} ${lender.owner?.number}, and a drawing can only be borrowed from a record that has its own.`,
    suggestion: `Clear art here, or also override ${kind} ${borrower.owner?.number} so it no longer borrows from ${kind} ${lender.owner?.number}.`,
  };
}

function unusedDrawingIssue(drawing: ParsedUnit, row: ParsedUnit): WorkbookIssue {
  const kind = row.owner?.kind;
  return {
    workbook: drawing.workbook as string,
    sheet: drawing.sheetName,
    cell: firstCell(drawing),
    message: `This drawing is not used, because the row of ${kind} ${row.owner?.number} in ${row.workbook} sets art to ${row.borrow?.number}.`,
    suggestion: `Clear art to draw ${kind} ${row.owner?.number} with this drawing, or delete the drawing.`,
  };
}

/**
 * Applies the rule of borrowed drawings: a row can only borrow the drawing of a row that does not borrow
 * one itself.
 *
 * An override row that borrows from a borrower falls back to its default. If a default row does, the
 * override it borrows from caused the problem and is returned so the caller can disable it and try again.
 */
function applyArtRules(selection: Units, defaults: Units, contextFallbacks: Map<string, WorkbookIssue[]>): Map<string, WorkbookIssue[]> | undefined {
  const lenderOf = (unit: ParsedUnit) => {
    const lender = unit.borrow ? selection.get(lenderId(unit)) : undefined;
    return lender?.borrow ? lender : undefined;
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const id of [...selection.keys()].sort()) {
      let unit = selection.get(id) as ParsedUnit;
      let lender = lenderOf(unit);
      if (!lender) continue;
      const fallback = defaults.get(id) as ParsedUnit;
      if (unit !== fallback) {
        contextFallbacks.set(id, [chainIssue(unit, lender)]);
        selection.set(id, fallback);
        changed = true;
        unit = fallback;
        lender = lenderOf(unit);
      }
      // The default workbook has no chains, so the lender of a default row that borrows is an override.
      if (lender) return new Map([[lender.id, [lentChainIssue(lender, unit)]]]);
    }
  }
  return undefined;
}

/** Sets aside override drawings of rows that borrow another drawing; drawings never affect the other rules. */
function dropUnusedDrawings(selection: Units, defaults: Units, contextFallbacks: Map<string, WorkbookIssue[]>): void {
  for (const unit of [...selection.values()]) {
    if (!unit.borrow) continue;
    const drawingId = `${unit.id}-art`;
    const drawing = selection.get(drawingId);
    const fallback = defaults.get(drawingId);
    if (!drawing || drawing === fallback) continue;
    contextFallbacks.set(drawingId, [unusedDrawingIssue(drawing, unit)]);
    if (fallback) selection.set(drawingId, fallback);
    else selection.delete(drawingId);
  }
}

/**
 * Checks that the scenario the game starts with and every scenario the title screen offers, their players,
 * and the maps they are played on are playable with the overrides applied. Records the game does not use are not checked here, so
 * placeholder records never block overrides of the records they happen to use.
 *
 * A failing override row falls back to its default. If a default fails, the overrides it depends on
 * caused the problem; those are returned so the caller can disable them and try again.
 */
function applyPlayabilityRules(
  selection: Units,
  defaults: Units,
  contextFallbacks: Map<string, WorkbookIssue[]>,
): Map<string, WorkbookIssue[]> | undefined {
  const lookup = lookupFor(selection);
  const resolveRecord = (id: string): Map<string, WorkbookIssue[]> | undefined => {
    const selected = selection.get(id) as ParsedUnit;
    const fallback = defaults.get(id) as ParsedUnit;
    let problems = playabilityIssues(selected, lookup);
    if (problems.length === 0) return undefined;
    if (selected !== fallback) {
      contextFallbacks.set(id, problems.map((problem) => ruleIssue(selected, problem, selection)));
      selection.set(id, fallback);
      problems = playabilityIssues(fallback, lookup);
      if (problems.length === 0) return undefined;
    }
    let culprits = overriddenDependencies(fallback, selection, defaults);
    const tile = problems[0].destinationTile;
    if (tile && selection.get(tile) !== defaults.get(tile)) {
      culprits = culprits.filter(c => c.id === tile);
    } else if (fallback.kind === "scenario" && culprits.length > 1) {
      // A bad placement should not erase the author's art or a valid second stair.
      // Try the floor list and edited passages first, bounding work on hostile files.
      const possible = culprits.filter(c => c.kind === "floors" ||
        (c.kind === "tile" && (c.definition as TileDefinition).terrain));
      for (const candidate of possible.slice(0,8)) {
        const trial = new Map(selection);
        trial.set(candidate.id, defaults.get(candidate.id)!);
        if (!playabilityIssues(fallback,lookupFor(trial)).length) {
          culprits = [candidate];
          break;
        }
      }
    }
    if (culprits.length === 0) throw new DefaultWorkbookError(problems.map((problem) => ruleIssue(fallback, problem, selection)));
    // Point at the cell that causes the problem when it is in the culprit itself, such as startX of a layout sheet.
    const pointed = ruleIssue(fallback, problems[0], selection);
    return new Map(
      culprits.map((culprit) => [
        culprit.id,
        [
          {
            workbook: culprit.workbook as string,
            sheet: culprit.sheetName,
            cell: tile === culprit.id && culprit.cells.toFloor ? culprit.cells.toFloor :
              pointed.workbook === culprit.workbook && pointed.sheet === culprit.sheetName ? pointed.cell : firstCell(culprit),
            message: `Not used, because it makes ${fallback.id} unplayable: ${problems[0].message}`,
            suggestion: `Change it so ${fallback.id} still works, or delete it.`,
          },
        ],
      ]),
    );
  };

  const startId = (selection.get(GAME_ID)?.definition as GameDefinition).startScenarioId;
  // A court lets the player pick any career. Also check every route offered by the anthology.
  const anthology = [...selection.values()].some(u=>u.kind==="floors" && (u.definition as FloorsDefinition).floors?.some(f=>f.court));
  const heroes = [...selection.values()].filter(u=>u.kind==="player" && (u.definition as EntityDefinition).person?.role==="hero").map(u=>u.id);
  const played = () => [
    startId,
    ...[...selection.values()]
      .filter((unit) => unit.kind === "scenario" && unit.id !== startId && (anthology || (unit.definition as ScenarioRowDefinition).listed))
      .map((unit) => unit.id)
      .sort(),
  ];
  const dependencies = (scenarioId: string) => {
    const scenario = selection.get(scenarioId)?.definition as ScenarioRowDefinition;
    const floors = selection.get(`${scenarioId}-floors`)?.definition as FloorsDefinition | undefined;
    return [...new Set(floors?.floors.map((floor) => floor.mapId) ?? []), scenario.playerDefinitionId];
  };
  const order = () => [...new Set([...heroes,...played().flatMap((scenarioId) => [...dependencies(scenarioId), scenarioId])])];
  for (;;) {
    const ids = order();
    for (const id of ids) {
      const conflicts = resolveRecord(id);
      if (conflicts) return conflicts;
    }
    // A scenario that fell back to its default may use other maps or another player, or leave the title screen.
    if (order().join() === ids.join()) return undefined;
  }
}

function lookupFor(units: Units): Lookup {
  return {
    tile: (id) => units.get(id)?.definition as TileDefinition | undefined,
    entity: (id) => units.get(id)?.definition as EntityDefinition | undefined,
    map: (id) => composeMap(units, id),
    scenario: (id) => composeScenario(units, id),
  };
}

function composeMap(units: Units, id: string): MapDefinition | undefined {
  const row = units.get(id)?.definition as MapRowDefinition | undefined;
  if (!row) return undefined;
  if (row.kind === "rooms") return row;
  const grid = units.get(`${id}-grid`)?.definition as GridDefinition | undefined;
  if (!grid) return undefined;
  return {
    kind: "fixed",
    id,
    name: row.name,
    width: grid.width,
    height: grid.height,
    cells: grid.cells,
    playerStart: grid.playerStart,
    placements: grid.placements,
  };
}

function composeScenario(units: Units, id: string): ScenarioDefinition | undefined {
  const row = units.get(id)?.definition as ScenarioRowDefinition | undefined;
  const floors = units.get(`${id}-floors`)?.definition as FloorsDefinition | undefined;
  if (!row || !floors) return undefined;
  return {
    id,
    name: row.name,
    objective: row.objective,
    playerDefinitionId: row.playerDefinitionId,
    goalTileId: row.goalTileId,
    listed: row.listed,
    ...(row.unidentified && { unidentified: true }),
    floors: floors.floors,
  };
}

function playabilityIssues(unit: ParsedUnit, lookup: Lookup): RuleIssue[] {
  switch (unit.kind) {
    case "map": {
      const map = lookup.map(unit.id);
      return map ? checkMapRules(map, lookup) : [missingLayout(unit)];
    }
    case "player":
      return checkPlayerRules(unit.definition as EntityDefinition, lookup);
    case "scenario": {
      const scenario = lookup.scenario(unit.id);
      return scenario ? checkScenarioRules(scenario, lookup) : [missingFloors(unit)];
    }
    default:
      return [];
  }
}

/** Points a rule issue at the cell to change, which may be in the unit's layout sheet or floors rows. */
function ruleIssue(unit: ParsedUnit, problem: RuleIssue, units: Units): WorkbookIssue {
  const related = [unit, units.get(`${unit.id}-grid`), units.get(`${unit.id}-floors`)].filter(
    (candidate): candidate is ParsedUnit => candidate !== undefined,
  );
  const owner = related.find((candidate) => candidate.cells[problem.field] !== undefined) ?? unit;
  return {
    workbook: owner.workbook as string,
    sheet: owner.sheetName,
    cell: owner.cells[problem.field],
    message: problem.message,
    suggestion: problem.suggestion,
  };
}

function overriddenDependencies(unit: ParsedUnit, selection: Units, defaults: Units): ParsedUnit[] {
  const ids = new Set<string>();
  const addMap = (mapId: string) => {
    ids.add(mapId);
    ids.add(`${mapId}-grid`);
    const map = composeMap(selection, mapId);
    if (map) for (const tileId of mapTileIds(map)) ids.add(tileId);
  };
  if (unit.kind === "map") {
    addMap(unit.id);
  } else if (unit.kind === "player") {
    const player = unit.definition as EntityDefinition;
    if (player.weaponId) ids.add(player.weaponId);
    if (player.armorId) ids.add(player.armorId);
    if (player.person?.next) ids.add(recordId("player", player.person.next));
  } else if (unit.kind === "scenario") {
    ids.add(`${unit.id}-floors`);
    const scenario = composeScenario(selection, unit.id);
    if (scenario) {
      ids.add(scenario.goalTileId);
      for (const floor of scenario.floors) {
        addMap(floor.mapId);
        for (const mark of floor.features ?? []) ids.add(mark.tileId);
      }
    }
  }
  ids.delete(unit.id);
  return [...ids]
    .map((id) => selection.get(id))
    .filter((candidate): candidate is ParsedUnit => candidate !== undefined && candidate !== defaults.get(candidate.id));
}

function addFallback(fallbacks: Map<string, RecordFallback>, unit: { id: string; sheetName: string }, issues: WorkbookIssue[]): void {
  const existing = fallbacks.get(unit.id);
  if (existing) existing.issues.push(...issues);
  else fallbacks.set(unit.id, { id: unit.id, sheet: unit.sheetName, issues: [...issues] });
}

function buildPack(
  selection: Units,
  defaults: Units,
  palette: Map<string, string>,
  defaultBaseUrl: string,
  overrideBaseUrl: string,
): ContentPack {
  const units = sortedUnits(selection);
  const audio: Record<string, AssetSource> = {};
  const art: Record<string, PixelArt> = {};
  // A row that borrows a drawing is never drawn with its own.
  const unusedDrawings = new Set(units.filter((unit) => unit.borrow).map((unit) => `${unit.id}-art`));
  for (const unit of units) {
    const defaultUnit = defaults.get(unit.id);
    const isOverride = unit !== defaultUnit;
    for (const asset of unit.assets) {
      const url = assetUrl(isOverride ? overrideBaseUrl : defaultBaseUrl, asset.path);
      const fallback = isOverride ? defaultUnit?.assets.find((candidate) => candidate.key === asset.key) : undefined;
      audio[asset.key] = fallback ? { url, fallbackUrl: assetUrl(defaultBaseUrl, fallback.path) } : { url };
    }
    if (unit.kind === "art" && !unusedDrawings.has(unit.id)) {
      const drawing = unit.definition as ArtDefinition;
      art[drawing.artKey] = toPixelArt(drawing, palette);
    }
  }
  // Recolored drawings start from the lender's drawing with overrides applied; a lender without one leaves a placeholder.
  for (const unit of units) {
    if (!unit.owner || !unit.borrow || unit.borrow.colors.length === 0) continue;
    const lender = selection.get(artId(unit.owner.kind as ArtKind, unit.borrow.number))?.definition as ArtDefinition | undefined;
    if (lender) art[unit.id] = toPixelArt(recolored(lender, unit.borrow.colors), palette);
  }
  const definitions = <T>(kind: ListKind): T[] => units.filter((unit) => unit.kind === kind).map((unit) => unit.definition as T);
  const game = selection.get(GAME_ID)?.definition as GameDefinition;
  return {
    id: CONTENT_ID,
    formatVersion: WORKBOOK_FORMAT_VERSION,
    title: game.title,
    entryScenarioId: game.startScenarioId,
    ...(game.bgmKey ? { bgmKey: game.bgmKey } : {}),
    audio,
    art,
    tiles: definitions<TileDefinition>("tile"),
    ...(definitions("trap").length && {traps: definitions<TrapDefinition>("trap")}),
    ...(definitions("music").length && {music: definitions<MusicDefinition>("music")}),
    ...(definitions("sound").length && {sounds: definitions<SoundDefinition>("sound")}),
    entities: [...definitions<EntityDefinition>("player"), ...definitions<EntityDefinition>("enemy"), ...definitions<EntityDefinition>("item")],
    maps: units.filter((unit) => unit.kind === "map").flatMap((unit) => composeMap(selection, unit.id) ?? []),
    scenarios: units.filter((unit) => unit.kind === "scenario").flatMap((unit) => composeScenario(selection, unit.id) ?? []),
  };
}

/** Swaps palette keys in every pixel at once, so b>r r>b exchanges two colors. */
function recolored(drawing: ArtDefinition, colors: Array<[string, string]>): ArtDefinition {
  const swaps = new Map(colors);
  return { ...drawing, frames: drawing.frames.map((frame) => frame.map((row) => row.map((key) => (key === undefined ? undefined : (swaps.get(key) ?? key))))) };
}

/** Turns a drawing's palette keys into the colors of the resolved palette, numbered in order of first use. */
function toPixelArt(drawing: ArtDefinition, palette: Map<string, string>): PixelArt {
  const keys: string[] = [];
  const indexes = new Map<string, number>();
  const frames = drawing.frames.map((frame) =>
    frame.map((row) =>
      row.map((key) => {
        if (key === undefined) return 0;
        let index = indexes.get(key);
        if (index === undefined) {
          keys.push(key);
          index = keys.length;
          indexes.set(key, index);
        }
        return index;
      }),
    ),
  );
  return {
    size: drawing.size, frameRate: drawing.frameRate, palette: keys.map((key) => palette.get(key) as string), frames,
    ...(drawing.directions && { directions: drawing.directions }),
  };
}

function numberSets(units: Units): Map<ListKind, Set<number>> {
  const numbers = new Map<ListKind, Set<number>>(LIST_KINDS.map((kind) => [kind, new Set<number>()]));
  for (const unit of units.values()) {
    if (unit.owner && unit.kind === unit.owner.kind) numbers.get(unit.owner.kind)?.add(unit.owner.number);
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
