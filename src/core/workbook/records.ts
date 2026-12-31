import { CARRY, TERRAIN, destination, isHazard, isPortal, readFeatures } from "../terrain";
import { readDialogue, type Dialogue } from "../dialogue";
import { PORTRAIT_SLOT, validPicture } from "../portraits";
import { ABILITIES, GROUPS, HAZARDS, ROLES, TRAITS, keysOf, readProgram, type JourneyFloor, type TrapDefinition, type SoundDefinition, type MusicDefinition, type Person, type Monster } from "../adventure";
import { PATTERNS, SEALS, sealsFor } from "../armory";
import { ELEMENTS, BAGS, VFX, needsFuel } from "../discovery";
import { readScore } from "../score";
import { EFFECT_RULES, ITEM_KINDS } from "../itemRules";
import { MAX_BAG_SIZE, MAX_STACK } from "../gameProtocol";
import type { CellValue, Sheet, Workbook } from "./fods";
import type {
  EnemyAi,
  EntityDefinition,
  FloorDefinition,
  ItemCategory,
  ItemEffectType,
  ItemProperties,
  Placement,
  Position,
  RoomsMapDefinition,
  SpawnEntry,
  TileDefinition,
} from "../types";

export const WORKBOOK_FORMAT = "open-rogue-workbook";
export const WORKBOOK_FORMAT_VERSION = 4;
/** Every record type is numbered from 1 to this value. */
export const MAX_RECORD_NUMBER = 255;
export const MAX_MAP_SIZE = 200;
export const MAX_FLOORS = 255;
export const BGM_KEY = "bgm";
export const DEFAULT_ART_SIZE = 16;
export const MIN_ART_SIZE = 4;
export const MAX_ART_SIZE = 32;
export const MAX_ART_FRAMES = 16;
export const MAX_FRAME_RATE = 30;
/** Pixels start in this column (C); columns A and B of a pixel row are free for labels. */
export const ART_FIRST_COLUMN = 2;
export const GAME_ID = "game";

export const LIST_KINDS = ["scenario", "map", "player", "enemy", "item", "tile", "trap", "music", "sound"] as const;
export type ListKind = (typeof LIST_KINDS)[number];
export const ART_KINDS = ["player", "enemy", "item", "tile"] as const;
export type ArtKind = (typeof ART_KINDS)[number];
export type UnitKind = ListKind | "game" | "floors" | "grid" | "art";

/** The sheet that lists each record type, one row per record. */
export const LIST_SHEETS: Record<ListKind, string> = {
  scenario: "scenarios",
  map: "maps",
  player: "players",
  enemy: "enemies",
  item: "items",
  tile: "tiles",
  trap: "traps",
  music: "music",
  sound: "sounds",
};

/** Columns of each list sheet in the order the default workbook writes them. */
export const LIST_COLUMNS: Record<ListKind, readonly string[]> = {
  scenario: ["no", "name", "objective", "player", "goalTile", "listed", "unidentified"],
  map: ["no", "name", "generator", "width", "height", "rooms", "floorTile", "wallTile"],
  player: [
    "no",
    "name",
    "maxHp",
    "attack",
    "defense",
    "hpPerLevel",
    "attackPerLevel",
    "defensePerLevel",
    "regen",
    "bagSize",
    "weapon",
    "armor",
    "fullness",
    "hungerTurns",
    "art",
    "colors", "role", "job", "sex", "rank", "trait", "bonus", "next", "speech", "stock", "gift", "promoteAt", "pass", "special", "gold", "lockpick",
  ],
  enemy: [
    "no",
    "name",
    "maxHp",
    "attack",
    "defense",
    "ai",
    "speed",
    "exp",
    "drop",
    "dropChance",
    "accuracy",
    "evasion",
    "art",
    "colors", "family", "rank", "lineage", "ability", "chance", "power", "trap", "flesh", "element", "weak", "resist", "undead",
  ],
  item: ["no", "name", "category", "effect", "amount", "attack", "critical", "defense", "count", "description", "art", "colors", "group", "program", "charges", "sourceNo", "trapNo", "price", "sound", "element", "visual", "alias", "storage", "fuel", "capacityGain", "pattern", "seal", "imprint", "purify"],
  tile: ["no", "name", "blocks", "art", "colors", "terrain", "blocksThrow", "power", "toFloor", "carry"],
  trap: ["no","name","hazard","amount","sound"],
  music: ["no","name","tempo","pulse","bass","drums"],
  sound: ["no","name","wave","from","to","ms"],
};

/** Columns a list sheet cannot be read without. */
export const REQUIRED_COLUMNS: Record<ListKind, readonly string[]> = {
  scenario: ["no", "name", "objective", "player", "goalTile"],
  map: ["no", "name", "generator"],
  player: ["no", "name", "maxHp", "attack", "defense", "hpPerLevel", "attackPerLevel", "defensePerLevel", "regen"],
  enemy: ["no", "name", "maxHp", "attack", "defense", "ai", "speed", "exp"],
  item: ["no", "name"],
  tile: ["no", "name", "blocks"],
  trap: ["no","name","hazard","amount"],
  music: ["no","name","tempo","pulse","bass","drums"],
  sound: ["no","name","wave","from","to","ms"],
};

export const FLOORS_SHEET = "floors";
export const FLOOR_COLUMNS = ["scenario", "floor", "map", "enemies", "items"] as const;
/** Columns of the floors sheet that may be left out; empty cells keep the behavior from before they existed. */
export const FLOOR_OPTIONAL_COLUMNS = ["spawnTurns", "spawnCap", "dropRate", "zone", "depth", "story", "ending", "peace", "court", "boss", "npc", "npc2", "npc3", "npc4", "traps", "trap", "music", "key", "prize", "hazard", "scale", "shop", "assistant", "wares", "vault", "features"] as const;
export const PALETTE_SHEET = "palette";
export const PORTRAITS_SHEET = "portraits";
export const DIALOGUES_SHEET = "dialogues";
export const DIALOGUE_COLUMNS = ["scenario", "floor", "speaker", "script"] as const;
export const GAME_SHEET = "game";
export const INFO_SHEET = "workbook";

export const ENEMY_AI: readonly EnemyAi[] = ["chaser", "wander", "guard"];
export const ITEM_CATEGORIES: readonly ItemCategory[] = Object.keys(ITEM_KINDS) as ItemCategory[];
export const ITEM_EFFECTS: readonly ItemEffectType[] = Object.keys(EFFECT_RULES) as ItemEffectType[];
export const MAP_GENERATORS = ["fixed", "rooms"] as const;
const PLACEABLE_KINDS = ["enemy", "item"] as const;
export const SOUND_FIELDS = [
  ["seMessage", "se.message"],
  ["seAttack", "se.attack"],
  ["seSwing", "se.swing"],
  ["seHit", "se.hit"],
  ["seItem", "se.item"],
  ["seEquip", "se.equip"],
  ["sePickup", "se.pickup"],
  ["seDefeat", "se.defeat"],
  ["seLevelUp", "se.levelup"],
  ["seStairs", "se.stairs"],
  ["seClear", "se.clear"],
  ["seGameOver", "se.gameover"],
] as const;
const AUDIO_EXTENSIONS = [".wav", ".ogg", ".mp3"];
const MAX_GRID_ISSUES = 5;

export interface GameDefinition {
  title: string;
  startScenarioId: string;
  bgmKey?: string;
}

/** A scenarios row; its floors come from the floors sheet. */
export interface ScenarioRowDefinition {
  id: string;
  name: string;
  objective: string;
  playerDefinitionId: string;
  goalTileId: string;
  /** Offered on the title screen; the start scenario always is. */
  listed: boolean;
  unidentified?: boolean;
}

/** Every floors row of one scenario, in floor order. */
export interface FloorsDefinition {
  scenarioId: string;
  floors: FloorDefinition[];
}

/** A maps row. A hand-drawn map's layout comes from its map-NNN sheet. */
export type MapRowDefinition = RoomsMapDefinition | { kind: "fixed"; id: string; name: string };

/** A map-NNN sheet: the hand-drawn layout of a map. */
export interface GridDefinition {
  mapId: string;
  width: number;
  height: number;
  cells: string[][];
  playerStart: Position;
  placements: Placement[];
}

/**
 * A list row that is drawn with the drawing of another record of the same kind (the art column),
 * optionally with palette keys swapped (the colors column).
 */
export interface ArtBorrow {
  number: number;
  /** Palette key swaps applied to every pixel at once, as [from, to] pairs. */
  colors: Array<[string, string]>;
}

/** Pixel art as palette keys; the palette sheet turns keys into colors. */
export interface ArtDefinition {
  /** Eight equal strips in ART_FACINGS order. Absent for a single animation. */
  directions?: 8;
  artKey: string;
  size: number;
  frameRate: number;
  /** Keys addressed as frames[frame][y][x]; undefined is transparent. */
  frames: Array<Array<Array<string | undefined>>>;
  /** The first cell that uses each key, for pointing at unknown keys. */
  keyCells: Record<string, string>;
}

export type UnitDefinition =
  | GameDefinition
  | TrapDefinition | MusicDefinition | SoundDefinition
  | ScenarioRowDefinition
  | FloorsDefinition
  | MapRowDefinition
  | GridDefinition
  | EntityDefinition
  | TileDefinition
  | ArtDefinition;

export interface SheetIssue {
  cell?: string;
  message: string;
  suggestion?: string;
}

export interface LocatedIssue extends SheetIssue {
  sheet: string;
}

/** A number written in a workbook that must name an existing record. */
export interface RecordRef {
  kind: ListKind;
  number: number;
  field: string;
}

export interface AssetRef {
  key: string;
  path: string;
  type: "audio";
}

/**
 * The part of a workbook that an override replaces as a whole: a list row, the floors of one
 * scenario, a map-NNN sheet, the drawing of one record, or the game sheet.
 */
export interface ParsedUnit {
  kind: UnitKind;
  id: string;
  /** The record the unit belongs to; absent only for the game sheet. */
  owner?: { kind: ListKind; number: number };
  sheetName: string;
  /** Set by the resolver: the workbook the unit was read from. */
  workbook?: string;
  issues: SheetIssue[];
  refs: RecordRef[];
  assets: AssetRef[];
  /** Cell addresses of fields, used to point diagnostics at the cell to fix. */
  cells: Record<string, string>;
  /** Present only when the unit has no issues of its own. */
  definition?: UnitDefinition;
  /** Set on a player, enemy, item, or tile row whose art column names another record's drawing. */
  borrow?: ArtBorrow;
}

export interface PaletteRow {
  key: string;
  color?: string;
  sheetName: string;
  cell: string;
  issues: SheetIssue[];
}

export interface ParsedWorkbook {
  info?: { sheet: string; issues: SheetIssue[] };
  units: ParsedUnit[];
  palette: PaletteRow[];
  dialogues: Array<{ id: string; scenario: number; floor: number; speaker: number; script?: Dialogue;
    sheetName: string; cell: string; speakerCell: string; floorCell: string; issues: SheetIssue[] }>;
  portraits: Array<{ slot: string; image: string; sheetName: string; cell: string; issues: SheetIssue[] }>;
  /** Sheets, rows, and blocks that could not be read at all, so nothing in them is used. */
  ignored: LocatedIssue[];
}

export function recordId(kind: ListKind, number: number): string {
  return `${kind}-${String(number).padStart(3, "0")}`;
}

export function floorsId(scenarioNumber: number): string {
  return `${recordId("scenario", scenarioNumber)}-floors`;
}

export function gridId(mapNumber: number): string {
  return `${recordId("map", mapNumber)}-grid`;
}

export function artId(kind: ArtKind, number: number): string {
  return `${recordId(kind, number)}-art`;
}

export function gridSheetName(mapNumber: number): string {
  return `map-${String(mapNumber).padStart(3, "0")}`;
}

export function artSheetName(kind: ArtKind, number?: number): string {
  return number === undefined ? `${kind}-art` : `${kind}-art-${String(number).padStart(3, "0")}`;
}

/** Sheets for people rather than the game: README, notes, help, or names starting with _ or #. */
export function isNoteSheetName(name: string): boolean {
  const trimmed = name.trim();
  return /^[_#]/.test(trimmed) || /^(readme|notes?|help)$/i.test(trimmed);
}

export function cellAddress(row: number, column: number): string {
  let letters = "";
  for (let remaining = column + 1; remaining > 0; remaining = Math.floor((remaining - 1) / 26)) {
    letters = String.fromCharCode(65 + ((remaining - 1) % 26)) + letters;
  }
  return `${letters}${row + 1}`;
}

type SheetRole =
  | { type: "info" }
  | { type: "game" }
  | { type: "list"; kind: ListKind }
  | { type: "floors" }
  | { type: "palette" }
  | { type: "dialogues" }
  | { type: "portraits" }
  | { type: "grid"; number: number }
  | { type: "stacked-art"; kind: ArtKind }
  | { type: "art"; kind: ArtKind; number: number };

const NUMBERED_SHEET = /^(map|player-art|enemy-art|item-art|tile-art)[-_ ]?(\d{1,6})$/i;
const VERSION_3_SHEET = /^(game|scenario|board|player|enemy|item|tile)[-_ ]?\d{1,6}$/i;

function sheetRole(name: string): SheetRole | undefined {
  const lower = name.trim().toLowerCase();
  if (lower === INFO_SHEET) return { type: "info" };
  if (lower === GAME_SHEET) return { type: "game" };
  if (lower === FLOORS_SHEET) return { type: "floors" };
  if (lower === PALETTE_SHEET) return { type: "palette" };
  if (lower === DIALOGUES_SHEET) return { type: "dialogues" };
  if (lower === PORTRAITS_SHEET) return { type: "portraits" };
  const list = LIST_KINDS.find((kind) => LIST_SHEETS[kind] === lower);
  if (list) return { type: "list", kind: list };
  const stacked = ART_KINDS.find((kind) => artSheetName(kind) === lower);
  if (stacked) return { type: "stacked-art", kind: stacked };
  const numbered = NUMBERED_SHEET.exec(lower);
  if (!numbered) return undefined;
  const number = Number(numbered[2]);
  if (numbered[1] === "map") return { type: "grid", number };
  return { type: "art", kind: numbered[1].replace("-art", "") as ArtKind, number };
}

/** Reads every sheet of a workbook into units, palette rows, and problems that made parts unreadable. */
export function parseWorkbook(workbook: Workbook): ParsedWorkbook {
  const parsed: ParsedWorkbook = { units: [], palette: [], dialogues: [], portraits: [], ignored: [] };
  const seenSheets = new Map<string, string>();
  for (const sheet of workbook.sheets) {
    const name = sheet.name.trim();
    if (isNoteSheetName(name)) continue;
    const ignore = (message: string, suggestion?: string) => parsed.ignored.push({ sheet: sheet.name, message, suggestion });
    const role = sheetRole(name);
    if (!role) {
      ignore(
        "This sheet name is not part of the workbook format, so the sheet was ignored.",
        VERSION_3_SHEET.test(name)
          ? "This looks like a sheet from workbook format version 3. Version 4 keeps records as rows in list sheets such as enemies; npm run migrate:workbook converts old workbooks."
          : "Use the sheet names described in docs/workbook-format.md. Start the name of a note sheet with _.",
      );
      continue;
    }
    const normalized = name.toLowerCase().replace(/[-_ ]?0*(\d+)$/, "-$1");
    const previous = seenSheets.get(normalized);
    if (previous !== undefined) {
      ignore(`The sheet "${previous}" already has this role, so this sheet was ignored.`, "Delete or rename one of the sheets.");
      continue;
    }
    seenSheets.set(normalized, sheet.name);
    if ((role.type === "grid" || role.type === "art") && (role.number < 1 || role.number > MAX_RECORD_NUMBER)) {
      ignore(`Record numbers run from 1 to ${MAX_RECORD_NUMBER}, so this sheet was ignored.`, "Rename the sheet with a number from 1 to 255.");
      continue;
    }
    switch (role.type) {
      case "info":
        parsed.info = { sheet: sheet.name, issues: readWorkbookInfo(sheet) };
        break;
      case "game":
        parsed.units.push(readGameSheet(sheet));
        break;
      case "list":
        readListSheet(sheet, role.kind, parsed);
        break;
      case "floors":
        readFloorsSheet(sheet, parsed);
        break;
      case "palette":
        readPaletteSheet(sheet, parsed);
        break;
      case "dialogues":
        readDialogues(sheet, parsed);
        break;
      case "portraits":
        readPortraitSheet(sheet, parsed);
        break;
      case "grid":
        parsed.units.push(readGridSheet(sheet, role.number));
        break;
      case "stacked-art":
        readStackedArtSheet(sheet, role.kind, parsed);
        break;
      case "art":
        parsed.units.push(readArtSheet(sheet, role.kind, role.number));
        break;
    }
  }
  // A record defined twice keeps its first definition.
  const byId = new Map<string, ParsedUnit>();
  parsed.units = parsed.units.filter((unit) => {
    const existing = byId.get(unit.id);
    if (!existing) {
      byId.set(unit.id, unit);
      return true;
    }
    parsed.ignored.push({
      sheet: unit.sheetName,
      cell: firstCell(unit),
      message: `${describeUnit(unit)} is already defined in the sheet "${existing.sheetName}"${firstCell(existing) ? ` at ${firstCell(existing)}` : ""}, so this one was ignored.`,
      suggestion: "Keep one definition and delete the other.",
    });
    return false;
  });
  return parsed;
}

/** A readable name for a unit, such as "enemy 4" or "the drawing of enemy 4". */
export function describeUnit(unit: ParsedUnit): string {
  if (!unit.owner) return "The game sheet";
  const record = `${unit.owner.kind} ${unit.owner.number}`;
  switch (unit.kind) {
    case "floors":
      return `The floors of scenario ${unit.owner.number}`;
    case "grid":
      return `The layout of map ${unit.owner.number}`;
    case "art":
      return `The drawing of ${record}`;
    default:
      return `${record[0].toUpperCase()}${record.slice(1)}`;
  }
}

function firstCell(unit: ParsedUnit): string | undefined {
  return unit.cells.no ?? unit.cells.marker ?? unit.cells.scenario;
}

/** Validates the "workbook" sheet that declares the workbook format and version. */
export function readWorkbookInfo(sheet: Sheet): SheetIssue[] {
  const reader = new SheetReader(readSheetLayout(sheet));
  const format = reader.text("format", 60);
  const version = reader.integer("version", 1, 9999);
  reader.finish([]);
  if (format !== undefined && format !== WORKBOOK_FORMAT) {
    reader.issues.push({
      cell: reader.cells.format,
      message: `"format" must be ${WORKBOOK_FORMAT} (found ${JSON.stringify(format)}).`,
      suggestion: `Enter ${WORKBOOK_FORMAT}.`,
    });
  }
  if (version !== undefined && version !== WORKBOOK_FORMAT_VERSION) {
    reader.issues.push({
      cell: reader.cells.version,
      message: `This workbook uses format version ${version}, but this version of Open Rogue reads version ${WORKBOOK_FORMAT_VERSION}.`,
      suggestion:
        version < WORKBOOK_FORMAT_VERSION
          ? "Convert it with npm run migrate:workbook. docs/workbook-format.md lists what changed."
          : `Use a workbook made for format version ${WORKBOOK_FORMAT_VERSION}.`,
    });
  }
  return reader.issues;
}

function readGameSheet(sheet: Sheet): ParsedUnit {
  const reader = new SheetReader(readSheetLayout(sheet));
  const title = reader.text("title", 80);
  const startScenario = reader.reference("startScenario", "scenario");
  const hasBgm = reader.asset("bgm", BGM_KEY);
  for (const [field, key] of SOUND_FIELDS) reader.asset(field, key);
  reader.finish([]);
  const definition: GameDefinition | undefined =
    title === undefined || startScenario === undefined
      ? undefined
      : { title, startScenarioId: recordId("scenario", startScenario), ...(hasBgm ? { bgmKey: BGM_KEY } : {}) };
  return unitFrom(reader, { kind: "game", id: GAME_ID, sheetName: sheet.name }, definition);
}

function unitFrom(
  reader: FieldReader,
  base: Pick<ParsedUnit, "kind" | "id" | "sheetName" | "owner">,
  definition: UnitDefinition | undefined,
  cells: Record<string, string> = {},
): ParsedUnit {
  return {
    ...base,
    issues: reader.issues,
    refs: reader.refs,
    assets: reader.assets,
    cells: { ...cells, ...reader.cells },
    definition: reader.issues.length === 0 ? definition : undefined,
  };
}

type RowReader = (reader: FieldReader, id: string) => UnitDefinition | undefined;

const ROW_READERS: Record<ListKind, RowReader> = {
  scenario: readScenarioRow,
  map: readMapRow,
  player: readPlayerRow,
  enemy: readEnemyRow,
  item: readItemRow,
  tile: readTileRow,
  trap: readTrap,
  music: readMusic,
  sound: readSound,
};

function readListSheet(sheet: Sheet, kind: ListKind, parsed: ParsedWorkbook): void {
  const table = readHeaderTable(sheet, LIST_COLUMNS[kind], REQUIRED_COLUMNS[kind]);
  if (table.issues.length > 0) {
    parsed.ignored.push(...table.issues.map((issue) => ({ sheet: sheet.name, ...issue, message: `${issue.message} The whole ${sheet.name} sheet was ignored.` })));
    return;
  }
  for (const row of table.rows) {
    const number = rowNumber(sheet, row, "no", parsed);
    if (number === undefined) continue;
    const reader = new FieldReader(row.entries, "row");
    const id = recordId(kind, number);
    const definition = ROW_READERS[kind](reader, id);
    const borrow = isArtKind(kind) ? readArtBorrow(reader, kind, number) : undefined;
    const unit = unitFrom(reader, { kind, id, sheetName: sheet.name, owner: { kind, number } }, definition, { no: row.cellOf("no") });
    if (borrow && unit.definition) {
      unit.borrow = borrow;
      // Without recoloring, the row simply shows the other record's drawing.
      if (borrow.colors.length === 0) (unit.definition as EntityDefinition | TileDefinition).artKey = recordId(kind, borrow.number);
    }
    parsed.units.push(unit);
  }
}

function isArtKind(kind: ListKind): kind is ArtKind {
  return (ART_KINDS as readonly string[]).includes(kind);
}

/** Reads the art and colors columns of a player, enemy, item, or tile row. */
function readArtBorrow(reader: FieldReader, kind: ArtKind, number: number): ArtBorrow | undefined {
  const before = reader.issues.length;
  const art = reader.reference("art", kind, false);
  const artUnreadable = reader.issues.length > before;
  const colorsText = reader.text("colors", 200, false);
  if (art === number) {
    reader.invalid("art", `is this ${kind}'s own number`, `Clear art to use this ${kind}'s own drawing, or enter the number of another ${kind}.`);
    return undefined;
  }
  if (colorsText !== undefined && art === undefined) {
    if (!artUnreadable) {
      reader.invalid("colors", "is only used together with art", `Enter the number of the ${kind} whose drawing to recolor in art, or clear colors.`);
    }
    return undefined;
  }
  const colors = colorsText === undefined ? [] : parseColorSwaps(reader, colorsText);
  if (art === undefined || colors === undefined) return undefined;
  return { number: art, colors };
}

/** Parses palette key swaps such as "b>r c>o"; reports the first malformed or repeated one. */
function parseColorSwaps(reader: FieldReader, text: string): Array<[string, string]> | undefined {
  const swaps: Array<[string, string]> = [];
  const seen = new Set<string>();
  for (const token of text.split(/[\s,]+/).filter((part) => part !== "")) {
    const match = /^([^\s>]{1,3})>([^\s>]{1,3})$/.exec(token);
    if (!match) {
      reader.invalid(
        "colors",
        `has "${token}", which is not a key swap`,
        "Write each swap as the key to replace, >, and the key to use instead, separated by spaces, such as b>r c>o.",
      );
      return undefined;
    }
    if (seen.has(match[1])) {
      reader.invalid("colors", `swaps the key "${match[1]}" more than once`, "Keep one swap for each key.");
      return undefined;
    }
    seen.add(match[1]);
    swaps.push([match[1], match[2]]);
  }
  if (swaps.length === 0) {
    reader.invalid("colors", "has no key swaps", "Write swaps such as b>r c>o, or clear the cell.");
    return undefined;
  }
  return swaps;
}

/** Reads the record number of a row; rows without a usable number are reported and skipped. */
function rowNumber(sheet: Sheet, row: TableRow, column: string, parsed: ParsedWorkbook): number | undefined {
  const value = row.entries.get(column.toLowerCase())?.value;
  const number = toInteger(value);
  if (isBlank(value)) {
    parsed.ignored.push({
      sheet: sheet.name,
      cell: row.cellOf(column),
      message: `Row ${row.row + 1} has values but no number in the "${column}" column, so it was ignored.`,
      suggestion: `Enter a number from 1 to ${MAX_RECORD_NUMBER}, or clear the row.`,
    });
    return undefined;
  }
  if (number === undefined || number < 1 || number > MAX_RECORD_NUMBER) {
    parsed.ignored.push({
      sheet: sheet.name,
      cell: row.cellOf(column),
      message: `"${column}" must be a whole number from 1 to ${MAX_RECORD_NUMBER} (found ${describeValue(value)}), so row ${row.row + 1} was ignored.`,
      suggestion: `Record numbers run from 1 to ${MAX_RECORD_NUMBER}.`,
    });
    return undefined;
  }
  return number;
}

function readScenarioRow(reader: FieldReader, id: string): ScenarioRowDefinition | undefined {
  const name = reader.text("name", 60);
  const objective = reader.text("objective", 300);
  const player = reader.reference("player", "player");
  const goalTile = reader.reference("goalTile", "tile");
  const listed = reader.boolean("listed", false) ?? false;
  const unidentified = reader.boolean("unidentified",false);
  if (name === undefined || objective === undefined || player === undefined || goalTile === undefined) return undefined;
  return { id, name, objective, playerDefinitionId: recordId("player", player), goalTileId: recordId("tile", goalTile), listed, ...(unidentified && {unidentified}) };
}

function readMapRow(reader: FieldReader, id: string): MapRowDefinition | undefined {
  const name = reader.text("name", 60);
  const generator = reader.choice("generator", MAP_GENERATORS);
  if (generator === "fixed") {
    for (const field of ["width", "height", "rooms", "floorTile", "wallTile"]) {
      reader.unused(field, "is only used by maps with generator rooms", "Clear the cell, or set generator to rooms.");
    }
    return name === undefined ? undefined : { kind: "fixed", id, name };
  }
  const width = reader.integer("width", 20, 120, generator === "rooms");
  const height = reader.integer("height", 15, 80, generator === "rooms");
  const rooms = reader.integer("rooms", 2, 30, generator === "rooms");
  const floorTile = reader.reference("floorTile", "tile", generator === "rooms");
  const wallTile = reader.reference("wallTile", "tile", generator === "rooms");
  if (
    name === undefined ||
    generator === undefined ||
    width === undefined ||
    height === undefined ||
    rooms === undefined ||
    floorTile === undefined ||
    wallTile === undefined
  ) {
    return undefined;
  }
  return { kind: "rooms", id, name, width, height, rooms, floorTileId: recordId("tile", floorTile), wallTileId: recordId("tile", wallTile) };
}

function readTileRow(reader: FieldReader, id: string): TileDefinition | undefined {
  const name = reader.text("name", 60);
  const blocks = reader.boolean("blocks");
  if (name === undefined || blocks === undefined) return undefined;
  const terrain = reader.choice("terrain", keysOf(TERRAIN), false);
  const blocksThrow = reader.boolean("blocksThrow", false);
  const power = reader.integer("power", 1, 255, false);
  const text = reader.text("toFloor", 16, false);
  const toFloor = text && destination(text);
  const carry = reader.choice("carry", keysOf(CARRY), false);
  if (isPortal(terrain)) {
    if (blocks) reader.invalid("blocks", "would close a passage", "Set blocks to FALSE.");
    if (text && !toFloor) reader.invalid("toFloor", "is not a destination", "Use by +1, by -1, to 3 or exit.");
    if (terrain === "stairs" && carry === "allow") reader.invalid("carry", "cannot allow a hand item on stairs", "Use free or empty.");
  } else if (text || carry) reader.invalid(text ? "toFloor" : "carry", "requires a passage", "Use stairs, pit or warp in terrain.");
  if (power && !isHazard(terrain)) reader.invalid("power", "requires a hazard", "Use spikes, magma or poison in terrain.");
  if (blocks && isHazard(terrain)) reader.invalid("blocks", "would close a hazard", "Set blocks to FALSE.");
  return { id, name, blocks, artKey: id, ...(terrain && {terrain}), ...(power && {power}),
    ...(blocksThrow !== undefined && {blocksThrow}), ...(toFloor && {toFloor}), ...(carry && {carry}) };
}

function readPlayerRow(reader: FieldReader, id: string): EntityDefinition | undefined {
  const name = reader.text("name", 60);
  const maxHp = reader.integer("maxHp", 1, 9999);
  const attack = reader.integer("attack", 0, 999);
  const defense = reader.integer("defense", 0, 999);
  const hpPerLevel = reader.integer("hpPerLevel", 0, 999);
  const attackPerLevel = reader.integer("attackPerLevel", 0, 99);
  const defensePerLevel = reader.integer("defensePerLevel", 0, 99);
  const regen = reader.integer("regen", 0, 100);
  const bagSize = reader.integer("bagSize", 1, MAX_BAG_SIZE, false);
  const fullness = reader.integer("fullness", 1, 255, false);
  const hungerTurns = reader.integer("hungerTurns", 1, 1000, false);
  const person = readPerson(reader, id);
  const weapon = reader.reference("weapon", "item", false);
  const armor = reader.reference("armor", "item", false);
  if (
    name === undefined ||
    maxHp === undefined ||
    attack === undefined ||
    defense === undefined ||
    hpPerLevel === undefined ||
    attackPerLevel === undefined ||
    defensePerLevel === undefined ||
    regen === undefined
  ) {
    return undefined;
  }
  return {
    id,
    kind: "player",
    ...(person && {person}),
    name,
    artKey: id,
    stats: { hp: maxHp, maxHp, attack, defense },
    growth: { hp: hpPerLevel, attack: attackPerLevel, defense: defensePerLevel },
    regen,
    ...(bagSize !== undefined ? { bagSize } : {}),
    ...(fullness !== undefined ? { fullness, ...(hungerTurns !== undefined ? { hungerTurns } : {}) } : {}),
    ...(weapon !== undefined ? { weaponId: recordId("item", weapon) } : {}),
    ...(armor !== undefined ? { armorId: recordId("item", armor) } : {}),
    blocks: true,
  };
}

function readEnemyRow(reader: FieldReader, id: string): EntityDefinition | undefined {
  const name = reader.text("name", 60);
  const maxHp = reader.integer("maxHp", 1, 9999);
  const attack = reader.integer("attack", 0, 999);
  const defense = reader.integer("defense", 0, 999);
  const monster = readMonster(reader);
  const ai = reader.choice("ai", ENEMY_AI);
  const speed = reader.integer("speed", 1, 2);
  const exp = reader.integer("exp", 0, 9999);
  const drop = reader.reference("drop", "item", false);
  const dropChance = reader.integer("dropChance", 1, 100, drop !== undefined);
  if (drop === undefined && dropChance !== undefined) {
    reader.invalid("dropChance", "is only used together with drop", "Enter the item number in drop, or clear dropChance.");
  }
  const accuracy = reader.integer("accuracy", 1, 100, false);
  const evasion = reader.integer("evasion", 0, 99, false);
  if (
    name === undefined ||
    maxHp === undefined ||
    attack === undefined ||
    defense === undefined ||
    ai === undefined ||
    speed === undefined ||
    exp === undefined ||
    (drop !== undefined && dropChance === undefined)
  ) {
    return undefined;
  }
  return {
    id,
    kind: "enemy",
    ...(monster && {monster}),
    name,
    artKey: id,
    stats: { hp: maxHp, maxHp, attack, defense },
    ai,
    speed,
    exp,
    ...(drop !== undefined && dropChance !== undefined ? { drop: { itemId: recordId("item", drop), chance: dropChance } } : {}),
    ...(accuracy !== undefined && accuracy < 100 ? { accuracy } : {}),
    ...(evasion !== undefined && evasion > 0 ? { evasion } : {}),
    blocks: true,
  };
}

function readItemRow(reader: FieldReader, id: string): EntityDefinition | undefined {
  const name = reader.text("name", 60);
  const description = reader.text("description", 200, false);
  const category = reader.choice("category", ITEM_CATEGORIES, false) ?? "consumable";
  const onlyFor = (field: string, owner: string) =>
    reader.unused(field, `is only used by ${owner} items`, `Clear the cell, or set category to ${owner}.`);
  let item: ItemProperties | undefined;
  if (category !== "ammo") onlyFor("count", "ammo");
  if (!ITEM_KINDS[category].effect) {
    onlyFor("effect", "consumable, herb, scroll, or food");
    onlyFor("amount", "consumable, herb, scroll, or food");
  }
  if (category !== "weapon") onlyFor("critical", "weapon");
  if (category !== "armor") onlyFor("defense", "armor");
  if (category === "weapon") {
    const attack = reader.integer("attack", 0, 99);
    const critical = reader.integer("critical", 0, 50, false);
    if (attack !== undefined) item = { category, attack, critical: critical ?? 0 };
  } else if (category === "ammo") {
    const attack = reader.integer("attack", 1, 99);
    const count = reader.integer("count", 1, MAX_STACK, false) ?? 1;
    if (attack !== undefined) item = { category, attack, count };
  } else if (category === "armor") {
    onlyFor("attack", "weapon or ammo");
    const defense = reader.integer("defense", 0, 99);
    if (defense !== undefined) item = { category, defense };
  } else {
    onlyFor("attack", "weapon or ammo");
    const effect = reader.choice("effect", ITEM_EFFECTS);
    const maxAmount = effect && EFFECT_RULES[effect].maxAmount;
    const amount = reader.integer("amount", maxAmount ? 1 : 0, maxAmount || 999, !!maxAmount);
    if (effect !== undefined && (!maxAmount || amount !== undefined)) {
      item = { category, effect: { type: effect, amount: maxAmount ? (amount ?? 0) : 0 } };
    }
  }
  if (name === undefined || !item) return undefined;
  readProperties(reader, item, name);
  return { id, kind: "item", name, artKey: id, item: description !== undefined ? { ...item, description } : item, blocks: false };
}

function readPerson(r:FieldReader, id:string):Person|undefined {
  const role=r.choice("role",keysOf(ROLES),false);
  const job=r.text("job",32,false);
  const sex=r.choice("sex",["male","female"] as const,false);
  const rank=r.integer("rank",1,4,false);
  const trait=r.choice("trait",keysOf(TRAITS),false);
  const bonus=r.integer("bonus",1,99,false);
  const next=r.reference("next","player",false);
  const speech=r.text("speech",240,false);
  const gift=r.reference("gift","item",false);
  const promoteAt=r.integer("promoteAt",2,999,false);
  const pass=r.reference("pass","item",false);
  const special=r.reference("special","item",false);
  const gold=r.integer("gold",0,99999,false);
  const lockpick=r.boolean("lockpick",false);
  if(lockpick && role!=="hero")r.invalid("lockpick","requires a hero","Enable lockpick for the playable profession only.");
  if(promoteAt && !next) r.invalid("promoteAt","requires an upper form","Enter the next hero number or clear promoteAt.");
  if((pass||special) && (role!=="merchant" && role!=="peddler" || !pass || !special))
    r.invalid("pass","a special offer needs a merchant, pass and special item","Set both item numbers or clear them.");
  if(gold!==undefined && role!=="king" && role!=="lost") r.invalid("gold","needs a king or a lost traveller","Clear gold for other roles.");
  const stock=r.text("stock",64,false)?.split(",").map(c=>Number(c.trim()));
  if(stock) {
    if(special && (stock.length>7 || stock.includes(special))) r.invalid("special","must be a distinct eighth offer or earlier","Use up to seven ordinary offers plus a different special.");
    if(stock.length>8 || stock.some(n=>!Number.isInteger(n)||n<1||n>MAX_RECORD_NUMBER)) {
      r.invalid("stock","needs one to eight item numbers","Use comma-separated numbers, for example 1,16,35.");
    } else for(const n of stock) r.addReference("item",n,"stock",r.cells.stock);
  }
  if(next && (recordId("player",next)===id || rank===4)) r.invalid("next","must point to a higher form","Clear next at the final rank.");
  if(!role) {
    if(job||sex||rank||trait||bonus||next||speech||gift||stock) r.invalid("role","is required for character settings","Select a role, such as hero.");
    return;
  }
  return {role,job,sex,rank:rank??1,trait,bonus,next,promoteAt,speech,gift,stock,pass,special,gold,lockpick};
}

// Read 0.20 overrides as well. New rows and the workshop use the five current names.
function readElement(r:FieldReader, field:string) {
  const value = r.choice(field, [...keysOf(ELEMENTS), "grass", "storm"] as const, false);
  return value === "grass" ? "wood" : value === "storm" ? "metal" : value;
}

function readMonster(r:FieldReader):Monster|undefined {
  const family=r.text("family",48,false);
  const type=r.choice("lineage",["line","single","unique"] as const,false);
  const rank=r.integer("rank",1,4,false);
  const ability=r.choice("ability",keysOf(ABILITIES),false);
  const chance=r.integer("chance",1,100,false);
  const power=r.integer("power",1,999,false);
  const trap=r.reference("trap","trap",false);
  const flesh=r.reference("flesh","item",false);
  if(ability==="snare" && !trap) r.invalid("trap","is required for snare","Choose a trap number.");
  const element=readElement(r,"element");
  const weak=readElement(r,"weak");
  const resist=readElement(r,"resist");
  const undead=r.boolean("undead",false);
  if(weak && weak===resist)r.invalid("resist","cannot also be a weakness","Select another resistance or leave it blank.");
  if(!family && !type && !rank && !ability && !chance && !power && !trap && !flesh && !element && !weak && !resist && !undead) return;
  return {family:family??"",type:type??"single",rank:rank??1,ability,chance:chance??25,power:power??1,trap,flesh,...(element&&{element}),...(weak&&{weak}),...(resist&&{resist}),...(undead&&{undead})};
}

function readProperties(r:FieldReader,item:ItemProperties,name:string) {
  const group=r.choice("group",keysOf(GROUPS),false);
  const program=r.text("program",240,false);
  const charges=r.integer("charges",1,99,false);
  const sourceNo=r.reference("sourceNo","enemy",false);
  const trapNo=r.reference("trapNo","trap",false);
  const sound=r.reference("sound","sound",false);
  const price=r.integer("price",1,99999,false);
  const invoke=item.effect?.type==="invoke";
  const element=readElement(r,"element");
  const visual=r.choice("visual",keysOf(VFX),false);
  const alias=r.text("alias",32,false);
  const storage=r.choice("storage",keysOf(BAGS),false);
  const fuel=r.integer("fuel",1,99,false);
  const capacityGain=r.integer("capacityGain",1,255,false);
  const purify=r.boolean("purify",false);
  if (purify && (item.category !== "herb" || item.effect?.type !== "heal"))
    r.invalid("purify","requires a healing herb","Set category to herb and effect to heal, or clear purify.");
  if (purify) item.purify=true;
  const pattern=r.choice("pattern",keysOf(PATTERNS),false);
  const seal=r.choice("seal",keysOf(SEALS),false);
  const imprint=r.choice("imprint",keysOf(SEALS),false);
  if (pattern && item.category!=="weapon") r.invalid("pattern","only weapons have attack shapes","Clear the pattern or choose weapon.");
  if (pattern) item.pattern=pattern;
  if (seal && !sealsFor(item.category,group).includes(seal)) r.invalid("seal","not available for this item","Choose a compatible equipment seal or leave it empty.");
  if (seal) item.seal=seal;
  const slot=item.effect?.type==="weaponUp"?"weapon":item.effect?.type==="armorUp"?"armor":"";
  if (imprint && !sealsFor(slot).includes(imprint)) r.invalid("imprint","invalid imprint for this tool","Choose weaponUp or armorUp and an imprint for that type.");
  if (imprint) item.imprint=imprint;
  if(element)item.element=element;
  if(visual)item.visual=visual;
  if(alias){
    if(!(["herb","scroll"].includes(item.category)||group==="staff"||group==="accessory")||
      !item.effect||["store","identify","weaponUp","armorUp","fuse"].includes(item.effect.type)||name.includes("{enemy}"))
      r.invalid("alias","requires a herb, untargeted scroll, staff or accessory","Leave the alias blank for tools and quest items.");
    item.alias=alias;
  }
  if(storage && item.effect?.type!=="store")r.invalid("storage","requires a storage item","Set effect to store.");
  if(storage)item.storage=storage;
  if(needsFuel(storage)!==!!fuel)r.invalid("fuel","limited storage powers need a use count","Set fuel to 1–99 for limited powers only.");
  if(fuel)item.fuel=fuel;
  if(capacityGain && item.effect?.type!=="food")r.invalid("capacityGain","requires food","Set effect to food or clear this field.");
  if(capacityGain)item.capacityGain=capacityGain;
  if(program) {
    try {
      const blocks=readProgram(program);
      if (group==="accessory" && blocks.some(c=>c.trigger==="use")) r.invalid("program","accessories trigger while worn","Use step, hit or guard on accessories.");
      if (blocks.some(c=>c.verb==="unlock") && (group!=="key" || charges)) r.invalid("group","unlock needs a single-use key","Select key, remove charges and use only use/self/unlock/1.");
      if(blocks.some(c=>c.verb==="trap")&&!trapNo) r.invalid("trapNo","is required for trap blocks","Enter a trap number.");
      if(blocks.some(c=>c.verb==="shape")&&!sourceNo) r.invalid("sourceNo","is required for shape","Enter a default monster number.");
      if(invoke && group!=="accessory" && !blocks.some(c=>c.trigger==="use"))
        r.invalid("program","needs a use block","Choose the use trigger for a usable item.");
      if(blocks.some(c=>c.trigger==="use") && !invoke)
        r.invalid("program","use requires effect invoke","Choose effect invoke on a consumable or use hit on equipment.");
      if(blocks.some(c=>["step","guard","hit"].includes(c.trigger)) && group!=="accessory" && !["weapon","armor"].includes(item.category))
        r.invalid("program","a passive trigger requires equipment","Choose a weapon, armor or accessory.");
    } catch {
      r.invalid("program","contains an invalid block","Use at most four trigger/target/action/value/chance blocks separated by |, e.g. use/line/damage/12/100.");
    }
    item.program=program;
  }
  if(invoke && !program) r.invalid("program","is required by invoke","Add a use block, e.g. use/self/heal/12.");
  if(charges && (!invoke || group==="accessory")) r.invalid("charges","requires a usable program","Use effect invoke or clear charges.");
  if(group==="accessory" && !invoke) r.invalid("group","accessories require invoke","Choose consumable, invoke and a passive trigger.");
  if(name.includes("{enemy}") && !sourceNo) r.invalid("sourceNo","is required for {enemy}","Enter a monster number or remove the name token.");
  if(group) item.group=group;
  if(charges) item.charges=charges;
  if(sourceNo) item.sourceNo=sourceNo;
  if(trapNo) item.trapNo=trapNo;
  if(price) item.price=price;
  if(sound) item.sound=sound;
}

function readJourney(r:FieldReader,enemies?:number,spawnTurns?:number):JourneyFloor {
  const wares=r.text("wares",64,false)?.split(",").map(no=>Number(no.trim()));
  if (wares) {
    if (wares.length>8 || new Set(wares).size!==wares.length || wares.some(n=>!Number.isInteger(n)||n<1||n>MAX_RECORD_NUMBER)) {
      r.invalid("wares","must list 1–8 different item numbers","Separate item numbers with commas, for example 16,35,112.");
    } else for(const n of wares) r.addReference("item",n,"wares",r.cells.wares);
  }
  const fields:JourneyFloor = {
    shop:r.reference("shop","player",false),assistant:r.reference("assistant","player",false),
    wares,vault:r.boolean("vault",false),
    zone:r.text("zone",48,false),depth:r.integer("depth",1,MAX_FLOORS,false),story:r.text("story",300,false),ending:r.text("ending",300,false),
    peace:r.boolean("peace",false),court:r.boolean("court",false),boss:r.reference("boss","enemy",false),
    npc:r.reference("npc","player",false),npc2:r.reference("npc2","player",false),npc3:r.reference("npc3","player",false),
    npc4:r.reference("npc4","player",false),trap:r.reference("trap","trap",false),traps:r.integer("traps",1,32,false),
    key:r.reference("key","item",false),prize:r.reference("prize","item",false),music:r.reference("music","music",false),
    hazard:r.integer("hazard",0,100,false),scale:r.integer("scale",1,255,false),
  };
  if(fields.peace && (enemies||spawnTurns||fields.boss||fields.traps)) r.invalid("peace","a peaceful floor cannot spawn danger","Clear boss, traps and spawnTurns, and set enemies to 0.");
  if(fields.court && !fields.peace) r.invalid("court","must be peaceful","Set peace to TRUE.");
  if(fields.traps && !fields.trap) r.invalid("traps","requires a trap type","Enter the trap number in trap.");
  if ((fields.assistant || fields.wares) && !fields.shop) r.invalid("shop","must specify a keeper","Enter a player number for shop or remove wares and assistant.");
  if (fields.vault && !fields.key) r.invalid("vault","needs a key and a prize","Specify the key and prize or leave vault blank.");
  if(!!fields.key !== !!fields.prize) r.invalid(fields.key?"key":"prize","an optional chest needs both a key and a prize","Specify both numbers or leave both blank.");
  return Object.fromEntries(Object.entries(fields).filter(([,v])=>v!==undefined));
}

function readTrap(r:FieldReader,id:string):TrapDefinition|undefined {
  const name=r.text("name",60);
  const hazard=r.choice("hazard",keysOf(HAZARDS));
  const amount=r.integer("amount",1,99);
  const sound=r.reference("sound","sound",false);
  return name && hazard && amount ? {id,name,hazard,amount,sound}:undefined;
}

function readSound(r:FieldReader,id:string):SoundDefinition|undefined {
  const name=r.text("name",60);
  const wave=r.choice("wave",["sine","triangle","square","sawtooth"] as const);
  const from=r.integer("from",40,4000),to=r.integer("to",40,4000),ms=r.integer("ms",20,1200);
  return name&&wave&&from&&to&&ms ? {id,name,wave,from,to,ms}:undefined;
}

function readMusic(r:FieldReader,id:string):MusicDefinition|undefined {
  const name=r.text("name",60);
  const bpm=r.integer("tempo",50,220);
  const voice=(field:string)=>{
    const cells=r.text(field,64)??"";
    if(![16,32,48,64].includes(cells.length) || !(field==="drums"?/^[.012]+$/:/^[.0-7]+$/).test(cells))
      r.invalid(field,"is not a valid score","Write 16, 32, 48 or 64 steps with . for rests and 0-7 for pitches (0-2 for drums).");
    return [...cells].map(ch=>ch==="."?null:Number(ch));
  };
  const tracks={pulse:voice("pulse"),bass:voice("bass"),drums:voice("drums")};
  if(!name||!bpm||r.issues.length) return;
  if(!Object.values(tracks).some(steps=>steps.some(n=>n!==null))) {
    r.invalid("pulse","the entire score is silent","Enter at least one note.");
    return;
  }
  try { return {id,name,score:readScore({version:1,bpm,bars:tracks.pulse.length/16,tracks})}; }
  catch { r.invalid("pulse","track lengths differ","Use the same number of steps on all tracks."); return; }
}

interface SpawnColumn {
  kind: "enemy" | "item";
  noIndex: number;
  weightIndex: number;
}

interface FloorRowRead {
  scenario: number;
  floor?: number;
  row: number;
  reader: FieldReader;
  definition?: FloorDefinition;
  cells: Record<string, string>;
}

/**
 * Reads the floors sheet: one row per floor, grouped into one unit per scenario. After the
 * enemies and items columns, repeated enemy and item columns, each followed by a weight column,
 * list what the floor draws random spawns from.
 */
function readFloorsSheet(sheet: Sheet, parsed: ParsedWorkbook): void {
  const header = findHeaderRow(sheet);
  if (header === undefined) return;
  const issues: SheetIssue[] = [];
  const columns = new Map<string, number>();
  const spawns: SpawnColumn[] = [];
  let open: { kind: "enemy" | "item"; index: number } | undefined;
  (sheet.rows[header] ?? []).forEach((value, column) => {
    if (isBlank(value)) return;
    const label = String(value).trim();
    const lower = label.toLowerCase();
    if (lower === "note" || label.startsWith("#")) return;
    if (lower === "enemy" || lower === "item") {
      if (open) issues.push(missingWeight(header, open.index, sheet.rows[header]?.[open.index]));
      open = { kind: lower, index: column };
      return;
    }
    if (lower === "weight") {
      if (!open) {
        issues.push({
          cell: cellAddress(header, column),
          message: 'This "weight" column does not follow an enemy or item column.',
          suggestion: "Put each weight column right after the enemy or item column it belongs to.",
        });
        return;
      }
      spawns.push({ kind: open.kind, noIndex: open.index, weightIndex: column });
      open = undefined;
      return;
    }
    const match = [...FLOOR_COLUMNS, ...FLOOR_OPTIONAL_COLUMNS].find((candidate) => candidate.toLowerCase() === lower);
    if (!match || columns.has(match)) {
      const closest = closestMatch(label, [...FLOOR_COLUMNS, ...FLOOR_OPTIONAL_COLUMNS, "enemy", "item", "weight"]);
      issues.push({
        cell: cellAddress(header, column),
        message: match ? `The column "${label}" appears more than once.` : `"${label}" is not a column of the floors sheet.`,
        suggestion: closest && !match ? `Did you mean "${closest}"?` : `Use the columns ${FLOOR_COLUMNS.join(", ")}, then enemy and weight pairs and item and weight pairs.`,
      });
      return;
    }
    columns.set(match, column);
  });
  if (open) issues.push(missingWeight(header, open.index, sheet.rows[header]?.[open.index]));
  for (const column of FLOOR_COLUMNS) {
    if (columns.has(column)) continue;
    issues.push({
      cell: cellAddress(header, 0),
      message: `The header row has no "${column}" column.`,
      suggestion: `The floors sheet needs the columns ${FLOOR_COLUMNS.join(", ")}.`,
    });
  }
  if (issues.length > 0) {
    parsed.ignored.push(...issues.map((issue) => ({ sheet: sheet.name, ...issue, message: `${issue.message} The whole floors sheet was ignored.` })));
    return;
  }

  const groups = new Map<number, FloorRowRead[]>();
  for (const row of dataRows(sheet, header)) {
    const entries = new Map<string, FieldEntry>();
    for (const [name, index] of columns) entries.set(name.toLowerCase(), { key: name, value: row.cells[index], cell: cellAddress(row.row, index), row: row.row });
    const tableRow: TableRow = { row: row.row, cells: row.cells, entries, cellOf: (name) => cellAddress(row.row, columns.get(name) ?? 0) };
    const scenario = rowNumber(sheet, tableRow, "scenario", parsed);
    if (scenario === undefined) continue;
    const reader = new FieldReader(entries, "row");
    reader.addReference("scenario", scenario, "scenario", tableRow.cellOf("scenario"));
    const floor = reader.integer("floor", 1, MAX_FLOORS);
    const map = reader.reference("map", "map");
    const enemies = reader.integer("enemies", 0, 100);
    const items = reader.integer("items", 0, 100);
    const spawnTurns = reader.integer("spawnTurns", 1, 10000, false);
    const spawnCap = reader.integer("spawnCap", 0, 100, false);
    const dropRate = reader.integer("dropRate", 0, 100, false);
    const journey = readJourney(reader, enemies, spawnTurns);
    let features: FloorDefinition["features"];
    const overlay = reader.text("features", 256, false);
    if (overlay) {
      try {
        features = readFeatures(overlay);
        for (const mark of features) reader.addReference("tile", Number(mark.tileId.slice(-3)), "features", reader.cells.features);
      } catch (e) { reader.invalid("features", "contains an invalid tile placement", (e as Error).message); }
    }
    const enemySpawns: SpawnEntry[] = [];
    const itemSpawns: SpawnEntry[] = [];
    spawns.forEach((column, index) => {
      const numberValue = row.cells[column.noIndex];
      const weightValue = row.cells[column.weightIndex];
      if (isBlank(numberValue) && isBlank(weightValue)) return;
      const numberCell = cellAddress(row.row, column.noIndex);
      const number = reader.cellInteger(numberValue, numberCell, column.kind, 1, MAX_RECORD_NUMBER);
      const weight = reader.cellInteger(weightValue, cellAddress(row.row, column.weightIndex), "weight", 1, 10000);
      if (number !== undefined) reader.addReference(column.kind, number, `spawn.${index}`, numberCell);
      if (number !== undefined && weight !== undefined) {
        (column.kind === "enemy" ? enemySpawns : itemSpawns).push({ definitionId: recordId(column.kind, number), weight });
      }
    });
    if (enemies !== undefined && enemies > 0 && enemySpawns.length === 0 && reader.issues.length === 0) {
      reader.issues.push({
        cell: tableRow.cellOf("enemies"),
        message: `This floor places ${enemies} random enem${enemies === 1 ? "y" : "ies"} but lists no enemy to draw ${enemies === 1 ? "it" : "them"} from.`,
        suggestion: "Fill in an enemy column and its weight, or set enemies to 0.",
      });
    }
    if (spawnTurns !== undefined && enemySpawns.length === 0 && reader.issues.length === 0) {
      reader.issues.push({
        cell: tableRow.cellOf("spawnTurns"),
        message: `An enemy appears every ${spawnTurns} turn${spawnTurns === 1 ? "" : "s"} on this floor, but the floor lists no enemy to draw it from.`,
        suggestion: "Fill in an enemy column and its weight, or clear spawnTurns.",
      });
    }
    if (spawnTurns !== undefined && enemies !== undefined && (spawnCap ?? enemies) === 0 && reader.issues.length === 0) {
      reader.issues.push(
        spawnCap === undefined
          ? {
              cell: tableRow.cellOf("spawnTurns"),
              message: "No enemy would ever appear: enemies stop appearing once spawnCap of them are on the floor, and an empty spawnCap means the same as enemies, which is 0.",
              suggestion: "Set spawnCap to the most enemies the floor may hold, such as 3.",
            }
          : {
              cell: tableRow.cellOf("spawnCap"),
              message: "No enemy would ever appear: spawnCap 0 stops every enemy that spawnTurns would add.",
              suggestion: "Set spawnCap to at least 1, or clear spawnTurns.",
            },
      );
    }
    if (items !== undefined && items > 0 && itemSpawns.length === 0 && reader.issues.length === 0) {
      reader.issues.push({
        cell: tableRow.cellOf("items"),
        message: `This floor places ${items} random item${items === 1 ? "" : "s"} but lists no item to draw ${items === 1 ? "it" : "them"} from.`,
        suggestion: "Fill in an item column and its weight, or set items to 0.",
      });
    }
    const definition =
      map !== undefined && enemies !== undefined && items !== undefined
        ? {
            ...journey,
            ...(features && {features}),
            mapId: recordId("map", map),
            enemies,
            enemySpawns,
            items,
            itemSpawns,
            ...(spawnTurns !== undefined ? { spawnTurns, spawnCap: spawnCap ?? enemies } : {}),
            ...(dropRate !== undefined ? { dropRate } : {}),
          }
        : undefined;
    const read: FloorRowRead = { scenario, floor, row: row.row, reader, definition, cells: { scenario: tableRow.cellOf("scenario"), floor: tableRow.cellOf("floor"), map: tableRow.cellOf("map") } };
    groups.set(scenario, [...(groups.get(scenario) ?? []), read]);
  }

  for (const [scenario, rows] of groups) {
    const issues = rows.flatMap((row) => row.reader.issues);
    const refs: RecordRef[] = [];
    const cells: Record<string, string> = { scenario: rows[0].cells.scenario };
    // Rows share field names, so each row's references and cells are kept under its own prefix.
    rows.forEach((row, rowIndex) => {
      for (const ref of row.reader.refs) refs.push({ ...ref, field: `rows.${rowIndex}.${ref.field}` });
      for (const [field, cell] of Object.entries(row.reader.cells)) cells[`rows.${rowIndex}.${field}`] = cell;
    });
    const sorted = [...rows].filter((row) => row.floor !== undefined).sort((left, right) => (left.floor as number) - (right.floor as number) || left.row - right.row);
    sorted.forEach((row, index) => {
      cells[`floors.${index}`] = row.cells.map;
      for (const field of ["shop", "assistant", "features"]) {
        cells[`floors.${index}.${field}`] = row.reader.cells[field];
      }
      if (index > 0 && row.floor === sorted[index - 1].floor) {
        issues.push({
          cell: row.cells.floor,
          message: `Scenario ${scenario} has more than one row for floor ${row.floor}.`,
          suggestion: "Give every floor of a scenario its own number.",
        });
      }
    });
    const numbers = new Set(sorted.map((row) => row.floor as number));
    if (issues.length === 0) {
      for (let floor = 1; floor <= numbers.size; floor += 1) {
        if (numbers.has(floor)) continue;
        issues.push({
          cell: rows[0].cells.scenario,
          message: `Scenario ${scenario} has no row for floor ${floor}, but it has ${numbers.size} floors.`,
          suggestion: `Number the floors of scenario ${scenario} from 1 without gaps.`,
        });
        break;
      }
    }
    const definition: FloorsDefinition | undefined =
      issues.length === 0 ? { scenarioId: recordId("scenario", scenario), floors: sorted.map((row) => row.definition as FloorDefinition) } : undefined;
    parsed.units.push({
      kind: "floors",
      id: floorsId(scenario),
      owner: { kind: "scenario", number: scenario },
      sheetName: sheet.name,
      issues,
      refs,
      assets: [],
      cells,
      definition,
    });
  }
}

function missingWeight(header: number, column: number, label: CellValue | undefined): SheetIssue {
  return {
    cell: cellAddress(header, column),
    message: `The "${String(label).trim()}" column has no weight column right after it.`,
    suggestion: "Put a weight column right after every enemy and item column.",
  };
}

function readDialogues(sheet: Sheet, parsed: ParsedWorkbook): void {
  const table = readHeaderTable(sheet, DIALOGUE_COLUMNS, DIALOGUE_COLUMNS);
  parsed.ignored.push(...table.issues.map(issue => ({sheet: sheet.name, ...issue})));
  const byKey = new Map<string, ParsedWorkbook["dialogues"][number]>();
  for (const row of table.rows) {
    const scenario = rowNumber(sheet, row, "scenario", parsed);
    const floor = rowNumber(sheet, row, "floor", parsed);
    const speaker = rowNumber(sheet, row, "speaker", parsed);
    if (!scenario || !floor || !speaker) continue;
    const id = "dialogue-" + [scenario, floor, speaker].join("-");
    const cell = row.cellOf("script");
    const existing = byKey.get(id);
    if (existing) {
      existing.issues.push({cell, message: "Duplicate dialogue for this speaker and floor.", suggestion: "Keep one script per speaker per floor."});
      continue;
    }
    const issues: SheetIssue[] = [];
    const source = String(row.entries.get("script")?.value ?? "").trim();
    let script: Dialogue | undefined;
    try {
      // An explicit dash restores the character's ordinary one-line dialogue.
      if (source !== "-") script = readDialogue(source);
    } catch (e) {
      issues.push({cell, message: "Invalid dialogue.", suggestion: (e as Error).message});
    }
    const scene = {id, scenario, floor, speaker, script, cell, sheetName: sheet.name,
      floorCell: row.cellOf("floor"), speakerCell: row.cellOf("speaker"), issues};
    byKey.set(id, scene);
    parsed.dialogues.push(scene);
  }
}

function readPortraitSheet(sheet: Sheet, parsed: ParsedWorkbook): void {
  const columns = ["slot", "image"];
  const table = readHeaderTable(sheet, columns, columns);
  if (table.issues.length) {
    parsed.ignored.push(...table.issues.map(issue => ({ sheet: sheet.name, ...issue, message: issue.message + " The whole portraits sheet was ignored." })));
    return;
  }
  const seen = new Set<string>();
  for (const row of table.rows) {
    const slot = String(row.entries.get("slot")?.value ?? "").trim();
    const image = String(row.entries.get("image")?.value ?? "").trim();
    const cell = row.cellOf("slot");
    if (!PORTRAIT_SLOT.test(slot) || seen.has(slot)) {
      parsed.ignored.push({sheet: sheet.name, cell, message: seen.has(slot) ? "This portrait slot was already defined." : "Invalid portrait slot.",
        suggestion: "Use player-001, enemy-001 or item-001 through 255, once per record."});
      continue;
    }
    seen.add(slot);
    const issues: SheetIssue[] = [];
    if (!validPicture(image)) issues.push({cell: row.cellOf("image"), message: "Invalid detail picture.",
      suggestion: "Use an atlas cell such as player-01:01 (01–16) or import a picture through the workshop."});
    parsed.portraits.push({slot, image, sheetName: sheet.name, cell, issues});
  }
}

function readPaletteSheet(sheet: Sheet, parsed: ParsedWorkbook): void {
  const table = readHeaderTable(sheet, ["key", "color"], ["key", "color"]);
  if (table.issues.length > 0) {
    parsed.ignored.push(...table.issues.map((issue) => ({ sheet: sheet.name, ...issue, message: `${issue.message} The whole palette sheet was ignored.` })));
    return;
  }
  const seen = new Map<string, string>();
  for (const row of table.rows) {
    const keyValue = row.entries.get("key")?.value;
    const colorValue = row.entries.get("color")?.value;
    const keyCell = row.cellOf("key");
    const key = isBlank(keyValue) ? "" : String(keyValue).trim();
    const issues: SheetIssue[] = [];
    if (key === "" || key.length > 3) {
      parsed.ignored.push({
        sheet: sheet.name,
        cell: keyCell,
        message: `A palette key must be 1 to 3 characters (found ${describeValue(keyValue)}), so row ${row.row + 1} was ignored.`,
        suggestion: "Use a short key such as k or g.",
      });
      continue;
    }
    if (seen.has(key)) {
      parsed.ignored.push({
        sheet: sheet.name,
        cell: keyCell,
        message: `The palette key "${key}" is already defined at ${seen.get(key)}, so row ${row.row + 1} was ignored.`,
        suggestion: "Give every color its own key.",
      });
      continue;
    }
    seen.set(key, keyCell);
    const color = parseColor(colorValue);
    if (!color) {
      issues.push({
        cell: row.cellOf("color"),
        message: `"color" must be a color such as #3b5dc9 (found ${describeValue(colorValue)}).`,
        suggestion: "Enter # followed by six hexadecimal digits for red, green, and blue.",
      });
    }
    parsed.palette.push({ key, ...(color ? { color } : {}), sheetName: sheet.name, cell: keyCell, issues });
  }
}

function parseColor(value: CellValue | undefined): string | undefined {
  const match = isBlank(value) ? null : /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(String(value).trim());
  if (!match) return undefined;
  const hex = match[1].length === 3 ? [...match[1]].map((digit) => digit + digit).join("") : match[1];
  return `#${hex.toLowerCase()}`;
}

function readGridSheet(sheet: Sheet, number: number): ParsedUnit {
  const reader = new SheetReader(readSheetLayout(sheet));
  const mapId = recordId("map", number);
  reader.addReference("map", number, "map", "A1");
  const startX = reader.integer("startX", 0, MAX_MAP_SIZE - 1);
  const startY = reader.integer("startY", 0, MAX_MAP_SIZE - 1);
  const grid = reader.grid();
  if (grid) {
    const seen = new Set<number>();
    grid.numbers.forEach((line, y) =>
      line.forEach((tile, x) => {
        if (seen.has(tile)) return;
        seen.add(tile);
        reader.addReference("tile", tile, `grid.${tile}`, grid.cellOf(y, x));
      }),
    );
  }
  const rows = reader.table("placements", ["type", "no", "x", "y"], false) ?? [];
  const placements: Placement[] = [];
  rows.forEach((row, index) => {
    const field = `placements.${index}`;
    reader.cells[field] = row.cell("type");
    const type = reader.tableChoice(row, "type", PLACEABLE_KINDS);
    const placed = reader.tableInteger(row, "no", 1, MAX_RECORD_NUMBER);
    const x = reader.tableInteger(row, "x", 0, MAX_MAP_SIZE - 1);
    const y = reader.tableInteger(row, "y", 0, MAX_MAP_SIZE - 1);
    if (type && placed !== undefined) reader.addReference(type, placed, field, row.cell("no"));
    if (type && placed !== undefined && x !== undefined && y !== undefined) placements.push({ definitionId: recordId(type, placed), x, y });
  });
  reader.finish(["grid", "placements"]);
  const definition: GridDefinition | undefined =
    startX === undefined || startY === undefined || !grid || placements.length !== rows.length
      ? undefined
      : {
          mapId,
          width: grid.numbers[0].length,
          height: grid.numbers.length,
          cells: grid.numbers.map((line) => line.map((tile) => recordId("tile", tile))),
          playerStart: { x: startX, y: startY },
          placements,
        };
  return unitFrom(reader, { kind: "grid", id: gridId(number), owner: { kind: "map", number }, sheetName: sheet.name }, definition);
}

/**
 * Reads a sheet that draws one record, such as enemy-art-004: size, frames, and frameRate fields,
 * then a [frames] section whose rows hold every frame side by side, one empty column apart.
 */
function readArtSheet(sheet: Sheet, kind: ArtKind, number: number): ParsedUnit {
  const layout = readSheetLayout(sheet);
  const reader = new SheetReader(layout);
  const size = reader.integer("size", MIN_ART_SIZE, MAX_ART_SIZE, false) ?? DEFAULT_ART_SIZE;
  const frames = reader.integer("frames", 1, MAX_ART_FRAMES, false) ?? 1;
  const frameRate = reader.integer("frameRate", 1, MAX_FRAME_RATE, false);
  const directions = reader.integer("directions", 8, 8, false);
  if (directions && (frames % directions !== 0 || (kind !== "player" && kind !== "enemy"))) {
    reader.issues.push({
      cell: reader.cells.directions,
      message: "Eight directions require a player or enemy drawing with 8 or 16 frames.",
      suggestion: "Clear directions for a single animation, or supply one or two frames per direction.",
    });
  }
  const length = frames / (directions ?? 1);
  reader.addReference(kind, number, "record", "A1");
  const section = layout.sections.get("frames");
  let pixels: ReturnType<typeof readPixels> | undefined;
  if (!section) {
    reader.issues.push({
      message: "The [frames] section is missing.",
      suggestion: `Add a row with [frames] in column A, then ${size} rows of pixels starting in column C.`,
    });
  } else {
    pixels = readPixels(section.rows, section.row, size, frames, reader.issues);
  }
  reader.finish(["frames"]);
  const definition: ArtDefinition | undefined = pixels && {
    artKey: recordId(kind, number),
    size,
    ...(directions && { directions: 8 as const }),
    frameRate: length === 1 ? 1 : (frameRate ?? length),
    frames: pixels.frames,
    keyCells: pixels.keyCells,
  };
  return unitFrom(reader, { kind: "art", id: artId(kind, number), owner: { kind, number }, sheetName: sheet.name }, definition, section ? { marker: cellAddress(section.row, 0) } : {});
}

/**
 * Reads a sheet that stacks one still drawing per record, such as item-art: an optional size
 * field, then for each record a marker row such as [item 5] followed by its rows of pixels.
 */
function readStackedArtSheet(sheet: Sheet, kind: ArtKind, parsed: ParsedWorkbook): void {
  const marker = /^\[\s*([a-z]+)\s*[-_ ]?\s*(\d{1,6})\s*\]$/i;
  const blocks: Array<{ row: number; kind: string; number: number; rows: SectionRow[] }> = [];
  const preamble = new Map<string, FieldEntry>();
  for (let row = 0; row < sheet.rows.length; row += 1) {
    const cells = sheet.rows[row] ?? [];
    const first = typeof cells[0] === "string" ? cells[0].trim() : undefined;
    if (first?.startsWith("#")) continue;
    const match = first ? marker.exec(first) : null;
    if (match) {
      blocks.push({ row, kind: match[1].toLowerCase(), number: Number(match[2]), rows: [] });
      continue;
    }
    const blank = cells.every(isBlank);
    const block = blocks[blocks.length - 1];
    if (block) {
      block.rows.push({ row, cells, blank });
    } else if (!blank) {
      const key = String(cells[0] ?? "").trim();
      if (key.toLowerCase() !== "size") {
        parsed.ignored.push({
          sheet: sheet.name,
          cell: cellAddress(row, 0),
          message: `Row ${row + 1} is not a field of this sheet and comes before the first drawing, so it was ignored.`,
          suggestion: `Only size can come before the first marker row such as [${kind} 1].`,
        });
        continue;
      }
      preamble.set("size", { key, value: cells[1], cell: cellAddress(row, 1), row });
    }
  }
  const fields = new FieldReader(preamble, "sheet");
  const size = fields.integer("size", MIN_ART_SIZE, MAX_ART_SIZE, false) ?? DEFAULT_ART_SIZE;
  if (fields.issues.length > 0) {
    parsed.ignored.push(...fields.issues.map((issue) => ({ sheet: sheet.name, ...issue, message: `${issue.message} The whole ${sheet.name} sheet was ignored.` })));
    return;
  }
  for (const block of blocks) {
    const markerCell = cellAddress(block.row, 0);
    if (block.kind !== kind) {
      parsed.ignored.push({
        sheet: sheet.name,
        cell: markerCell,
        message: `The ${sheet.name} sheet only draws ${kind} records, so the [${block.kind} ${block.number}] drawing was ignored.`,
        suggestion: `Move it to the ${block.kind}-art sheet, or change the marker to [${kind} ${block.number}].`,
      });
      continue;
    }
    if (block.number < 1 || block.number > MAX_RECORD_NUMBER) {
      parsed.ignored.push({
        sheet: sheet.name,
        cell: markerCell,
        message: `Record numbers run from 1 to ${MAX_RECORD_NUMBER}, so the [${block.kind} ${block.number}] drawing was ignored.`,
      });
      continue;
    }
    const issues: SheetIssue[] = [];
    const pixels = readPixels(block.rows, block.row, size, 1, issues);
    parsed.units.push({
      kind: "art",
      id: artId(kind, block.number),
      owner: { kind, number: block.number },
      sheetName: sheet.name,
      issues,
      refs: [{ kind, number: block.number, field: "marker" }],
      assets: [],
      cells: { marker: markerCell },
      definition: issues.length === 0 ? { artKey: recordId(kind, block.number), size, frameRate: 1, frames: pixels.frames, keyCells: pixels.keyCells } : undefined,
    });
  }
}

/** Reads rows of pixels below a marker row; frames sit side by side with one empty column between them. */
function readPixels(
  rows: SectionRow[],
  markerRow: number,
  size: number,
  frameCount: number,
  issues: SheetIssue[],
): { frames: Array<Array<Array<string | undefined>>>; keyCells: Record<string, string> } {
  const frames = Array.from({ length: frameCount }, () => Array.from({ length: size }, () => new Array<string | undefined>(size).fill(undefined)));
  const keyCells: Record<string, string> = {};
  let problems = 0;
  const report = (issue: SheetIssue) => {
    problems += 1;
    if (problems <= MAX_GRID_ISSUES) issues.push(issue);
  };
  for (const row of rows) {
    const y = row.row - markerRow - 1;
    if (!isBlank(row.cells[1])) {
      report({
        cell: cellAddress(row.row, 1),
        message: "Column B of a pixel row must be empty, because pixels start in column C.",
        suggestion: "Move the pixels one column to the right, or clear the cell.",
      });
    }
    for (let column = ART_FIRST_COLUMN; column < row.cells.length; column += 1) {
      const value = row.cells[column];
      if (isBlank(value)) continue;
      const cell = cellAddress(row.row, column);
      const offset = column - ART_FIRST_COLUMN;
      const frame = Math.floor(offset / (size + 1));
      const x = offset % (size + 1);
      if (x === size) {
        report({
          cell,
          message: `This cell is in the empty column between frame ${frame + 1} and frame ${frame + 2}.`,
          suggestion: `Each frame is ${size} columns wide, and one empty column separates frames.`,
        });
        continue;
      }
      if (frame >= frameCount || y >= size) {
        report({
          cell,
          message: `This pixel is outside the drawing, which has ${frameCount} frame${frameCount === 1 ? "" : "s"} of ${size}×${size} pixels.`,
          suggestion: `Keep pixels within ${size} rows below the marker row${frameCount > 1 ? ", or raise frames" : ""}.`,
        });
        continue;
      }
      const key = String(value).trim();
      if (key.length > 3) {
        report({ cell, message: `"${key}" is not a palette key; keys are 1 to 3 characters.`, suggestion: "Put a key from the palette sheet in the cell, or clear it." });
        continue;
      }
      frames[frame][y][x] = key;
      keyCells[key] ??= cell;
    }
  }
  if (problems > MAX_GRID_ISSUES) {
    issues.push({ cell: cellAddress(markerRow, 0), message: `The drawing has ${problems - MAX_GRID_ISSUES} more problems like the ones above.` });
  }
  return { frames, keyCells };
}

export interface FieldEntry {
  key: string;
  value: CellValue | undefined;
  cell: string;
  row: number;
}

export interface SectionRow {
  row: number;
  cells: Array<CellValue | undefined>;
  blank: boolean;
}

export interface Section {
  row: number;
  rows: SectionRow[];
}

export interface SheetLayout {
  keys: Map<string, FieldEntry>;
  sections: Map<string, Section>;
  issues: SheetIssue[];
}

interface TableRow {
  row: number;
  cells: Array<CellValue | undefined>;
  entries: Map<string, FieldEntry>;
  cellOf(column: string): string;
}

interface SectionTableRow {
  values: Record<string, CellValue | undefined>;
  cell(column: string): string;
}

/**
 * Splits a field sheet into field rows (column A name, column B value, column C note) and
 * [section] rows below them. Rows whose first cell starts with # are comments.
 */
export function readSheetLayout(sheet: Sheet): SheetLayout {
  const layout: SheetLayout = { keys: new Map(), sections: new Map(), issues: [] };
  let section: Section | undefined;
  for (let row = 0; row < sheet.rows.length; row += 1) {
    const cells = sheet.rows[row] ?? [];
    const blank = cells.every(isBlank);
    const first = cells[0];
    const firstText = typeof first === "string" ? first.trim() : undefined;
    if (firstText?.startsWith("#")) continue;
    const marker = firstText ? /^\[([a-z]+)\]$/i.exec(firstText) : null;
    if (marker) {
      const name = marker[1].toLowerCase();
      section = { row, rows: [] };
      if (layout.sections.has(name)) {
        layout.issues.push({
          cell: cellAddress(row, 0),
          message: `The [${name}] section appears more than once.`,
          suggestion: "Keep all rows of the section under one marker.",
        });
      } else {
        layout.sections.set(name, section);
      }
      continue;
    }
    if (section) {
      section.rows.push({ row, cells, blank });
      continue;
    }
    if (blank) continue;
    if (isBlank(first)) {
      if (!isBlank(cells[1])) {
        layout.issues.push({
          cell: cellAddress(row, 1),
          message: `Row ${row + 1} has a value but no field name in column A.`,
          suggestion: "Put the field name in column A or delete the row.",
        });
      }
      continue;
    }
    const key = String(first).trim();
    const normalized = key.toLowerCase();
    if (layout.keys.has(normalized)) {
      layout.issues.push({ cell: cellAddress(row, 0), message: `The field "${key}" appears more than once.`, suggestion: "Keep one row for each field." });
      continue;
    }
    layout.keys.set(normalized, { key, value: cells[1], cell: cellAddress(row, 1), row });
  }
  return layout;
}

function findHeaderRow(sheet: Sheet): number | undefined {
  for (let row = 0; row < sheet.rows.length; row += 1) {
    const cells = sheet.rows[row] ?? [];
    if (cells.every(isBlank)) continue;
    if (typeof cells[0] === "string" && cells[0].trim().startsWith("#")) continue;
    return row;
  }
  return undefined;
}

function dataRows(sheet: Sheet, header: number): SectionRow[] {
  const rows: SectionRow[] = [];
  for (let row = header + 1; row < sheet.rows.length; row += 1) {
    const cells = sheet.rows[row] ?? [];
    if (cells.every(isBlank)) continue;
    if (typeof cells[0] === "string" && cells[0].trim().startsWith("#")) continue;
    rows.push({ row, cells, blank: false });
  }
  return rows;
}

/** Reads a list sheet: a header row naming the columns, in any order, then one row per record. */
function readHeaderTable(
  sheet: Sheet,
  allowed: readonly string[],
  required: readonly string[],
): { issues: SheetIssue[]; rows: TableRow[] } {
  const header = findHeaderRow(sheet);
  if (header === undefined) return { issues: [], rows: [] };
  const issues: SheetIssue[] = [];
  const columns = new Map<string, number>();
  (sheet.rows[header] ?? []).forEach((value, column) => {
    if (isBlank(value)) return;
    const label = String(value).trim();
    if (label.startsWith("#") || label.toLowerCase() === "note") return;
    const match = allowed.find((candidate) => candidate.toLowerCase() === label.toLowerCase());
    if (!match || columns.has(match)) {
      const closest = match ? undefined : closestMatch(label, allowed);
      issues.push({
        cell: cellAddress(header, column),
        message: match ? `The column "${label}" appears more than once.` : `"${label}" is not a column of the ${sheet.name} sheet.`,
        suggestion: closest
          ? `Did you mean "${closest}"? Columns named note or starting with # are ignored.`
          : `Use the columns ${allowed.join(", ")}. Columns named note or starting with # are ignored.`,
      });
      return;
    }
    columns.set(match, column);
  });
  for (const column of required) {
    if (columns.has(column)) continue;
    issues.push({
      cell: cellAddress(header, 0),
      message: `The header row has no "${column}" column.`,
      suggestion: `The ${sheet.name} sheet needs the columns ${required.join(", ")}.`,
    });
  }
  if (issues.length > 0) return { issues, rows: [] };
  const rows = dataRows(sheet, header).map((row): TableRow => {
    const entries = new Map<string, FieldEntry>();
    for (const [name, index] of columns) entries.set(name.toLowerCase(), { key: name, value: row.cells[index], cell: cellAddress(row.row, index), row: row.row });
    return { row: row.row, cells: row.cells, entries, cellOf: (name) => cellAddress(row.row, columns.get(name) ?? 0) };
  });
  return { issues, rows };
}

/** Reads typed values from a field sheet (column A name, column B value) or a list row (header name, cell). */
class FieldReader {
  readonly issues: SheetIssue[] = [];
  readonly refs: RecordRef[] = [];
  readonly assets: AssetRef[] = [];
  readonly cells: Record<string, string> = {};
  protected readonly fieldNames: string[] = [];

  constructor(
    protected readonly entries: Map<string, FieldEntry>,
    private readonly mode: "sheet" | "row",
  ) {}

  text(field: string, maxLength: number, required = true): string | undefined {
    const value = this.value(field);
    if (isBlank(value)) {
      if (required) this.missing(field, "text");
      return undefined;
    }
    const text = String(value).trim();
    if (text.length > maxLength) {
      this.invalid(field, `is ${text.length} characters long`, `Shorten it to at most ${maxLength} characters.`);
      return undefined;
    }
    return text;
  }

  integer(field: string, min: number, max: number, required = true): number | undefined {
    const value = this.value(field);
    if (isBlank(value)) {
      if (required) this.missing(field, `a whole number from ${min} to ${max}`);
      return undefined;
    }
    const number = toInteger(value);
    if (number === undefined || number < min || number > max) {
      this.invalid(field, `must be a whole number from ${min} to ${max} (found ${describeValue(value)})`, `Enter a whole number from ${min} to ${max}.`);
      return undefined;
    }
    return number;
  }

  boolean(field: string, required = true): boolean | undefined {
    const value = this.value(field);
    if (isBlank(value)) {
      if (required) this.missing(field, "TRUE or FALSE");
      return undefined;
    }
    const result = toBoolean(value);
    if (result === undefined) this.invalid(field, `must be TRUE or FALSE (found ${describeValue(value)})`, "Enter TRUE or FALSE.");
    return result;
  }

  choice<T extends string>(field: string, options: readonly T[], required = true): T | undefined {
    const value = this.value(field);
    if (isBlank(value)) {
      if (required) this.missing(field, `one of ${options.join(", ")}`);
      return undefined;
    }
    const match = matchChoice(value, options);
    if (match === undefined) {
      this.invalid(field, `must be one of ${options.join(", ")} (found ${describeValue(value)})`, `Enter ${options.join(" or ")}.`);
    }
    return match;
  }

  reference(field: string, kind: ListKind, required = true): number | undefined {
    const number = this.integer(field, 1, MAX_RECORD_NUMBER, required);
    if (number !== undefined) this.refs.push({ kind, number, field });
    return number;
  }

  /** Marks a field this record does not use; reports it when the cell has a value. */
  unused(field: string, problem: string, suggestion: string): void {
    if (!isBlank(this.value(field))) this.invalid(field, problem, suggestion);
  }

  asset(field: string, key: string): boolean {
    const value = this.value(field);
    if (isBlank(value)) return false;
    const path = String(value).trim().replace(/\\/g, "/");
    const problem = assetPathProblem(path);
    if (problem) {
      this.invalid(field, problem, "Use a path relative to the workbook's folder, such as assets/audio/se-hit.wav.");
      return false;
    }
    this.assets.push({ key, path, type: "audio" });
    return true;
  }

  /** Validates a whole number in a cell that is not a named field, such as a spawn column. */
  cellInteger(value: CellValue | undefined, cell: string, label: string, min: number, max: number): number | undefined {
    const number = toInteger(value);
    if (isBlank(value) || number === undefined || number < min || number > max) {
      this.issues.push({
        cell,
        message: `"${label}" must be a whole number from ${min} to ${max} (found ${describeValue(value)}).`,
        suggestion: `Enter a whole number from ${min} to ${max}.`,
      });
      return undefined;
    }
    return number;
  }

  addReference(kind: ListKind, number: number, field: string, cell: string): void {
    this.cells[field] ??= cell;
    this.refs.push({ kind, number, field });
  }

  invalid(field: string, problem: string, suggestion: string): void {
    this.issues.push({ cell: this.cells[field], message: `"${field}" ${problem}.`, suggestion });
  }

  protected value(field: string): CellValue | undefined {
    this.fieldNames.push(field);
    const entry = this.entries.get(field.toLowerCase());
    if (!entry) return undefined;
    this.cells[field] = entry.cell;
    return entry.value;
  }

  private missing(field: string, expected: string): void {
    if (this.mode === "sheet") {
      this.issues.push({
        cell: this.cells[field],
        message: `The field "${field}" is missing or empty.`,
        suggestion: `Put "${field}" in column A and ${expected} in column B.`,
      });
    } else if (this.cells[field]) {
      this.issues.push({ cell: this.cells[field], message: `The "${field}" cell is empty.`, suggestion: `Enter ${expected}.` });
    } else {
      this.issues.push({ message: `The sheet has no "${field}" column, which this row needs.`, suggestion: `Add a "${field}" column to the header row.` });
    }
  }
}

/** A field reader for a whole sheet, with the [section] tables and grids below its fields. */
class SheetReader extends FieldReader {
  constructor(private readonly layout: SheetLayout) {
    super(layout.keys, "sheet");
    this.issues.push(...layout.issues);
  }

  sectionCell(name: string): string | undefined {
    const section = this.layout.sections.get(name);
    return section ? cellAddress(section.row, 0) : undefined;
  }

  /** Reads a [section] whose first row names its columns; returns undefined when it is missing or malformed. */
  table(name: string, columns: readonly string[], required: boolean): SectionTableRow[] | undefined {
    const section = this.layout.sections.get(name);
    if (!section) {
      if (required) {
        this.issues.push({ message: `The [${name}] section is missing.`, suggestion: `Add a row with [${name}] in column A, then a header row with ${columns.join(", ")}.` });
      }
      return undefined;
    }
    const rows = section.rows.filter((row) => !row.blank);
    const header = rows.shift();
    if (!header) {
      if (required) {
        this.issues.push({ cell: cellAddress(section.row, 0), message: `The [${name}] section has no header row.`, suggestion: `Add a header row with ${columns.join(", ")} below [${name}].` });
      }
      return rows.length === 0 && !required ? [] : undefined;
    }
    const indexes = new Map<string, number>();
    let valid = true;
    header.cells.forEach((value, column) => {
      if (isBlank(value)) return;
      const label = String(value).trim();
      if (label.startsWith("#") || label.toLowerCase() === "note") return;
      const match = columns.find((candidate) => candidate.toLowerCase() === label.toLowerCase());
      if (!match || indexes.has(match)) {
        valid = false;
        this.issues.push({
          cell: cellAddress(header.row, column),
          message: match ? `The column "${label}" appears more than once.` : `"${label}" is not a column of the [${name}] section.`,
          suggestion: `Use the columns ${columns.join(", ")}.`,
        });
        return;
      }
      indexes.set(match, column);
    });
    for (const column of columns) {
      if (indexes.has(column)) continue;
      valid = false;
      this.issues.push({ cell: cellAddress(header.row, 0), message: `The [${name}] header row has no "${column}" column.`, suggestion: `Use the columns ${columns.join(", ")}.` });
    }
    if (!valid) return undefined;
    return rows.map((row) => ({
      values: Object.fromEntries(columns.map((column) => [column, row.cells[indexes.get(column) ?? 0]])),
      cell: (column: string) => cellAddress(row.row, indexes.get(column) ?? 0),
    }));
  }

  tableInteger(row: SectionTableRow, column: string, min: number, max: number): number | undefined {
    return this.cellInteger(row.values[column], row.cell(column), column, min, max);
  }

  tableChoice<T extends string>(row: SectionTableRow, column: string, options: readonly T[]): T | undefined {
    const value = row.values[column];
    const match = isBlank(value) ? undefined : matchChoice(value, options);
    if (match === undefined) {
      this.issues.push({
        cell: row.cell(column),
        message: `"${column}" must be one of ${options.join(", ")} (found ${describeValue(value)}).`,
        suggestion: `Enter ${options.join(" or ")}.`,
      });
    }
    return match;
  }

  /** Reads the [grid] section: one map row per sheet row, tile numbers from column B rightward. */
  grid(): { numbers: number[][]; cellOf(y: number, x: number): string } | undefined {
    const section = this.layout.sections.get("grid");
    if (!section) {
      this.issues.push({
        message: "The [grid] section is missing.",
        suggestion: "Add a row with [grid] in column A, then one row per map row with tile numbers starting in column B.",
      });
      return undefined;
    }
    const rows: SectionRow[] = [];
    for (const row of section.rows) {
      if (row.blank) {
        if (rows.length > 0) break;
        continue;
      }
      rows.push(row);
    }
    const lastGridRow = rows[rows.length - 1]?.row ?? section.row;
    const stray = section.rows.find((row) => row.row > lastGridRow && !row.blank);
    if (stray) {
      this.issues.push({
        cell: cellAddress(stray.row, 0),
        message: "Map rows must not be separated by blank rows.",
        suggestion: "Delete the blank row inside the grid, or start a new section such as [placements] before this row.",
      });
      return undefined;
    }
    const width = rows.length === 0 ? 0 : leadingValueCount(rows[0].cells);
    if (width === 0) {
      this.issues.push({
        cell: cellAddress(rows[0]?.row ?? section.row, 1),
        message: "The [grid] section has no tile numbers.",
        suggestion: "Enter tile numbers from column B rightward, one sheet row per map row.",
      });
      return undefined;
    }
    if (width > MAX_MAP_SIZE || rows.length > MAX_MAP_SIZE) {
      this.issues.push({ cell: cellAddress(section.row, 0), message: `The map is ${width}×${rows.length}, larger than the ${MAX_MAP_SIZE}×${MAX_MAP_SIZE} limit.`, suggestion: "Make the map smaller." });
      return undefined;
    }
    const numbers: number[][] = [];
    let problems = 0;
    const report = (issue: SheetIssue) => {
      problems += 1;
      if (problems <= MAX_GRID_ISSUES) this.issues.push(issue);
    };
    rows.forEach((row, y) => {
      const line: number[] = [];
      for (let x = 0; x < width; x += 1) {
        const value = row.cells[x + 1];
        const number = toInteger(value);
        if (isBlank(value) || number === undefined || number < 1 || number > MAX_RECORD_NUMBER) {
          report({
            cell: cellAddress(row.row, x + 1),
            message: `Map cell (${x}, ${y}) must be a tile number (found ${describeValue(value)}).`,
            suggestion: "Enter the number of a tile, such as 1 for tile 1 in the tiles sheet. Every map row needs the same width.",
          });
        } else {
          line.push(number);
        }
      }
      const extra = row.cells.findIndex((value, column) => column > width && !isBlank(value));
      if (extra !== -1) {
        report({ cell: cellAddress(row.row, extra), message: `Map row ${y} is wider than the first map row (${width} tiles).`, suggestion: "Make every map row the same width." });
      }
      numbers.push(line);
    });
    if (problems > MAX_GRID_ISSUES) {
      this.issues.push({ cell: cellAddress(section.row, 0), message: `The grid has ${problems - MAX_GRID_ISSUES} more problems like the ones above.` });
    }
    if (problems > 0) return undefined;
    return { numbers, cellOf: (y, x) => cellAddress(rows[y].row, x + 1) };
  }

  finish(allowedSections: readonly string[]): void {
    const read = new Set(this.fieldNames.map((field) => field.toLowerCase()));
    for (const [normalized, entry] of this.layout.keys) {
      if (read.has(normalized)) continue;
      const closest = closestMatch(entry.key, this.fieldNames);
      this.issues.push({
        cell: cellAddress(entry.row, 0),
        message: `"${entry.key}" is not a field of this sheet.`,
        suggestion: closest
          ? `Did you mean "${closest}"? Rows starting with # are ignored.`
          : `Use one of: ${[...new Set(this.fieldNames)].join(", ")}. Rows starting with # are ignored.`,
      });
    }
    for (const [name, section] of this.layout.sections) {
      if (allowedSections.includes(name)) continue;
      this.issues.push({
        cell: cellAddress(section.row, 0),
        message: `[${name}] is not a section of this sheet.`,
        suggestion: allowedSections.length > 0 ? `Use ${allowedSections.map((allowed) => `[${allowed}]`).join(" or ")}.` : "Remove the section.",
      });
    }
  }
}

export function isBlank(value: CellValue | undefined): boolean {
  return value === undefined || (typeof value === "string" && value.trim() === "");
}

function leadingValueCount(cells: Array<CellValue | undefined>): number {
  let count = 0;
  while (!isBlank(cells[count + 1])) count += 1;
  return count;
}

export function toInteger(value: CellValue | undefined): number | undefined {
  if (typeof value === "number") return Number.isInteger(value) ? value : undefined;
  if (typeof value === "string" && /^\s*[+-]?\d{1,9}\s*$/.test(value)) return Number.parseInt(value, 10);
  return undefined;
}

function toBoolean(value: CellValue | undefined): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (value === 1 || value === 0) return value === 1;
  if (typeof value !== "string") return undefined;
  const text = value.trim().toLowerCase();
  if (text === "true" || text === "yes" || text === "1") return true;
  if (text === "false" || text === "no" || text === "0") return false;
  return undefined;
}

function matchChoice<T extends string>(value: CellValue | undefined, options: readonly T[]): T | undefined {
  const text = String(value).trim().toLowerCase();
  return options.find((option) => option.toLowerCase() === text);
}

function describeValue(value: CellValue | undefined): string {
  if (value === undefined) return "an empty cell";
  return typeof value === "string" ? JSON.stringify(value) : String(value);
}

function assetPathProblem(path: string): string | undefined {
  const shown = JSON.stringify(path);
  if (path.length > 200) return "is longer than 200 characters";
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith("/")) return `must be a relative path inside the workbook's folder (found ${shown})`;
  if (path.split("/").some((segment) => segment === "" || segment === "." || segment === "..")) {
    return `must not contain empty, "." or ".." folder names (found ${shown})`;
  }
  if (/[?#%]/.test(path)) return `must not contain ?, #, or % (found ${shown})`;
  if (!AUDIO_EXTENSIONS.some((extension) => path.toLowerCase().endsWith(extension))) {
    return `must be a ${AUDIO_EXTENSIONS.join(", ")} file (found ${shown})`;
  }
  return undefined;
}

export function closestMatch(input: string, options: readonly string[]): string | undefined {
  const target = input.toLowerCase();
  let best: string | undefined;
  let bestDistance = 3;
  for (const option of options) {
    const distance = editDistance(target, option.toLowerCase());
    if (distance < bestDistance) {
      best = option;
      bestDistance = distance;
    }
  }
  return best;
}

function editDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= right.length; j += 1) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[right.length];
}
