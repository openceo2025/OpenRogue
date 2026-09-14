import type { CellValue, Sheet } from "./fods";
import type {
  BoardDefinition,
  BoardEntry,
  EnemyAi,
  EntityDefinition,
  FixedMapDefinition,
  FloorDefinition,
  ItemCategory,
  ItemEffectType,
  ItemProperties,
  MapDefinition,
  PixelArt,
  Placement,
  RoomsMapDefinition,
  ScenarioDefinition,
  TileDefinition,
} from "../types";

export const WORKBOOK_FORMAT = "open-rogue-workbook";
export const WORKBOOK_FORMAT_VERSION = 3;
/** Every record type is numbered from 1 to this value. */
export const MAX_RECORD_NUMBER = 100;
export const MAX_MAP_SIZE = 200;
export const MAX_FLOORS = 20;
export const BGM_KEY = "bgm";
export const DEFAULT_ART_SIZE = 16;
export const MIN_ART_SIZE = 4;
export const MAX_ART_SIZE = 32;
export const MAX_ART_FRAMES = 16;
export const MAX_FRAME_RATE = 30;
/** Pixel grids start in this column (C); columns A and B of a frame row are free for labels. */
export const ART_FIRST_COLUMN = 2;

export const RECORD_KINDS = ["game", "tile", "player", "enemy", "item", "board", "map", "scenario"] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

const ENEMY_AI: readonly EnemyAi[] = ["chaser", "wander", "guard"];
const ITEM_CATEGORIES: readonly ItemCategory[] = ["consumable", "weapon", "armor"];
const ITEM_EFFECTS: readonly ItemEffectType[] = [
  "heal",
  "attackUp",
  "defenseUp",
  "maxHpUp",
  "weaponUp",
  "armorUp",
  "teleport",
  "blast",
  "reveal",
];
const EFFECTS_WITHOUT_AMOUNT: readonly ItemEffectType[] = ["teleport", "reveal"];
const MAP_GENERATORS = ["fixed", "rooms"] as const;
const PLACEABLE_KINDS = ["enemy", "item"] as const;
const SOUND_FIELDS = [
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
const ART_SECTIONS = ["palette", "frame"] as const;
const SECTIONS: Record<RecordKind, readonly string[]> = {
  game: [],
  tile: ART_SECTIONS,
  player: ART_SECTIONS,
  enemy: ART_SECTIONS,
  item: ART_SECTIONS,
  board: ["entries"],
  map: ["grid", "placements"],
  scenario: ["floors"],
};
/** Sections that may appear more than once, in order. */
const REPEATED_SECTIONS = new Set(["frame"]);
const AUDIO_EXTENSIONS = [".wav", ".ogg", ".mp3"];
const MAX_GRID_ISSUES = 5;

export interface GameDefinition {
  title: string;
  startScenarioId: string;
  bgmKey?: string;
}

export type RecordDefinition =
  | GameDefinition
  | TileDefinition
  | EntityDefinition
  | BoardDefinition
  | MapDefinition
  | ScenarioDefinition;

export interface SheetIssue {
  cell?: string;
  message: string;
  suggestion?: string;
}

/** A number written in a sheet that must name an existing record. */
export interface RecordRef {
  kind: RecordKind;
  number: number;
  field: string;
}

export interface AssetRef {
  key: string;
  path: string;
  type: "audio";
}

export interface ParsedRecord {
  kind: RecordKind;
  number: number;
  id: string;
  sheetName: string;
  issues: SheetIssue[];
  refs: RecordRef[];
  assets: AssetRef[];
  /** Pixel art drawn in the sheet, when it has [frame] sections and no issues. */
  art?: PixelArt;
  /** Cell addresses of fields, used to point diagnostics at the cell to fix. */
  cells: Record<string, string>;
  /** Present only when the sheet has no issues of its own. */
  definition?: RecordDefinition;
}

const RECORD_SHEET_NAME = /^(game|tile|player|enemy|item|board|map|scenario)[-_ ]?(\d{1,6})$/i;

export function recordId(kind: RecordKind, number: number): string {
  return `${kind}-${String(number).padStart(3, "0")}`;
}

/** Recognizes names like enemy-001; the number is returned even when it is outside 1 to MAX_RECORD_NUMBER. */
export function parseRecordSheetName(name: string): { kind: RecordKind; number: number } | undefined {
  const match = RECORD_SHEET_NAME.exec(name.trim());
  if (!match) return undefined;
  return { kind: match[1].toLowerCase() as RecordKind, number: Number(match[2]) };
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

export function parseRecordSheet(sheet: Sheet, kind: RecordKind, number: number): ParsedRecord {
  const id = recordId(kind, number);
  const reader = new RecordReader(readLayout(sheet));
  const definition = readDefinition(kind, reader, id);
  const art = SECTIONS[kind] === ART_SECTIONS ? reader.art() : undefined;
  reader.finish(SECTIONS[kind]);
  const valid = reader.issues.length === 0;
  return {
    kind,
    number,
    id,
    sheetName: sheet.name,
    issues: reader.issues,
    refs: reader.refs,
    assets: reader.assets,
    ...(valid && art ? { art } : {}),
    cells: reader.cells,
    definition: valid ? definition : undefined,
  };
}

/** Validates the "workbook" sheet that declares the workbook format and version. */
export function readWorkbookInfo(sheet: Sheet): SheetIssue[] {
  const reader = new RecordReader(readLayout(sheet));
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
      suggestion: `Use a workbook made for format version ${WORKBOOK_FORMAT_VERSION}. docs/workbook-format.md lists what changed.`,
    });
  }
  return reader.issues;
}

function readDefinition(kind: RecordKind, reader: RecordReader, id: string): RecordDefinition | undefined {
  switch (kind) {
    case "game":
      return readGame(reader);
    case "tile":
      return readTile(reader, id);
    case "player":
      return readPlayer(reader, id);
    case "enemy":
      return readEnemy(reader, id);
    case "item":
      return readItem(reader, id);
    case "board":
      return readBoard(reader, id);
    case "map":
      return readMap(reader, id);
    case "scenario":
      return readScenario(reader, id);
  }
}

function readGame(reader: RecordReader): GameDefinition | undefined {
  const title = reader.text("title", 80);
  const startScenario = reader.reference("startScenario", "scenario");
  const hasBgm = reader.asset("bgm", BGM_KEY);
  for (const [field, key] of SOUND_FIELDS) reader.asset(field, key);
  if (title === undefined || startScenario === undefined) return undefined;
  return {
    title,
    startScenarioId: recordId("scenario", startScenario),
    ...(hasBgm ? { bgmKey: BGM_KEY } : {}),
  };
}

function readTile(reader: RecordReader, id: string): TileDefinition | undefined {
  const name = reader.text("name", 60);
  const blocks = reader.boolean("blocks");
  if (name === undefined || blocks === undefined) return undefined;
  return { id, name, blocks, artKey: id };
}

function readPlayer(reader: RecordReader, id: string): EntityDefinition | undefined {
  const name = reader.text("name", 60);
  const maxHp = reader.integer("maxHp", 1, 9999);
  const attack = reader.integer("attack", 0, 999);
  const defense = reader.integer("defense", 0, 999);
  const hpPerLevel = reader.integer("hpPerLevel", 0, 999);
  const attackPerLevel = reader.integer("attackPerLevel", 0, 99);
  const defensePerLevel = reader.integer("defensePerLevel", 0, 99);
  const regen = reader.integer("regen", 0, 100);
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
    name,
    artKey: id,
    stats: { hp: maxHp, maxHp, attack, defense },
    growth: { hp: hpPerLevel, attack: attackPerLevel, defense: defensePerLevel },
    regen,
    ...(weapon !== undefined ? { weaponId: recordId("item", weapon) } : {}),
    ...(armor !== undefined ? { armorId: recordId("item", armor) } : {}),
    blocks: true,
  };
}

function readEnemy(reader: RecordReader, id: string): EntityDefinition | undefined {
  const name = reader.text("name", 60);
  const maxHp = reader.integer("maxHp", 1, 9999);
  const attack = reader.integer("attack", 0, 999);
  const defense = reader.integer("defense", 0, 999);
  const ai = reader.choice("ai", ENEMY_AI);
  const speed = reader.integer("speed", 1, 2);
  const exp = reader.integer("exp", 0, 9999);
  const drop = reader.reference("drop", "item", false);
  const dropChance = reader.integer("dropChance", 1, 100, drop !== undefined);
  if (drop === undefined && dropChance !== undefined) {
    reader.invalid("dropChance", "is only used together with drop", "Enter the item number in drop, or clear dropChance.");
  }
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
    name,
    artKey: id,
    stats: { hp: maxHp, maxHp, attack, defense },
    ai,
    speed,
    exp,
    ...(drop !== undefined && dropChance !== undefined ? { drop: { itemId: recordId("item", drop), chance: dropChance } } : {}),
    blocks: true,
  };
}

function readItem(reader: RecordReader, id: string): EntityDefinition | undefined {
  const name = reader.text("name", 60);
  const description = reader.text("description", 200, false);
  const category = reader.choice("category", ITEM_CATEGORIES, false) ?? "consumable";
  const onlyFor = (field: string, owner: string) =>
    reader.unused(field, `is only used by ${owner} items`, `Clear the cell, or set category to ${owner}.`);
  let item: ItemProperties | undefined;
  if (category === "consumable") {
    const effect = reader.choice("effect", ITEM_EFFECTS);
    const needsAmount = effect !== undefined && !EFFECTS_WITHOUT_AMOUNT.includes(effect);
    const amount = reader.integer("amount", needsAmount ? 1 : 0, 999, needsAmount);
    onlyFor("attack", "weapon");
    onlyFor("critical", "weapon");
    onlyFor("defense", "armor");
    if (effect !== undefined && (!needsAmount || amount !== undefined)) {
      item = { category, effect: { type: effect, amount: needsAmount ? (amount ?? 0) : 0 } };
    }
  } else if (category === "weapon") {
    const attack = reader.integer("attack", 0, 99);
    const critical = reader.integer("critical", 0, 50, false);
    onlyFor("effect", "consumable");
    onlyFor("amount", "consumable");
    onlyFor("defense", "armor");
    if (attack !== undefined) item = { category, attack, critical: critical ?? 0 };
  } else {
    const defense = reader.integer("defense", 0, 99);
    onlyFor("effect", "consumable");
    onlyFor("amount", "consumable");
    onlyFor("attack", "weapon");
    onlyFor("critical", "weapon");
    if (defense !== undefined) item = { category, defense };
  }
  if (name === undefined || !item) return undefined;
  return {
    id,
    kind: "item",
    name,
    artKey: id,
    item: description !== undefined ? { ...item, description } : item,
    blocks: false,
  };
}

function readBoard(reader: RecordReader, id: string): BoardDefinition | undefined {
  const name = reader.text("name", 60);
  const rows = reader.table("entries", ["type", "no", "weight"], true);
  if (rows?.length === 0) {
    reader.issues.push({
      cell: reader.sectionCell("entries"),
      message: "The [entries] section has no rows.",
      suggestion: "Add at least one row with a type (enemy or item), a number, and a weight.",
    });
  }
  const entries: BoardEntry[] = [];
  rows?.forEach((row, index) => {
    const type = reader.cellChoice(row, "type", PLACEABLE_KINDS);
    const number = reader.cellInteger(row, "no", 1, MAX_RECORD_NUMBER);
    const weight = reader.cellInteger(row, "weight", 1, 10000);
    if (type && number !== undefined) reader.addReference(type, number, `entries.${index}`, row.cell("no"));
    if (type && number !== undefined && weight !== undefined) entries.push({ definitionId: recordId(type, number), weight });
  });
  if (name === undefined || !rows || entries.length !== rows.length || entries.length === 0) return undefined;
  return { id, name, entries };
}

function readMap(reader: RecordReader, id: string): MapDefinition | undefined {
  const name = reader.text("name", 60);
  const generator = reader.choice("generator", MAP_GENERATORS, false) ?? "fixed";
  return generator === "rooms" ? readRoomsMap(reader, id, name) : readFixedMap(reader, id, name);
}

function readRoomsMap(reader: RecordReader, id: string, name: string | undefined): RoomsMapDefinition | undefined {
  const width = reader.integer("width", 20, 120);
  const height = reader.integer("height", 15, 80);
  const rooms = reader.integer("rooms", 2, 30);
  const floorTile = reader.reference("floorTile", "tile");
  const wallTile = reader.reference("wallTile", "tile");
  for (const section of ["grid", "placements"]) {
    const cell = reader.sectionCell(section);
    if (!cell) continue;
    reader.issues.push({
      cell,
      message: `A map with generator rooms is generated each time, so it cannot have a [${section}] section.`,
      suggestion: "Delete the section, or set generator to fixed to draw the map by hand.",
    });
  }
  if (
    name === undefined ||
    width === undefined ||
    height === undefined ||
    rooms === undefined ||
    floorTile === undefined ||
    wallTile === undefined
  ) {
    return undefined;
  }
  return {
    kind: "rooms",
    id,
    name,
    width,
    height,
    rooms,
    floorTileId: recordId("tile", floorTile),
    wallTileId: recordId("tile", wallTile),
  };
}

function readFixedMap(reader: RecordReader, id: string, name: string | undefined): FixedMapDefinition | undefined {
  const startX = reader.integer("startX", 0, MAX_MAP_SIZE - 1);
  const startY = reader.integer("startY", 0, MAX_MAP_SIZE - 1);
  const grid = reader.grid();
  if (grid) {
    const seen = new Set<number>();
    grid.numbers.forEach((line, y) =>
      line.forEach((number, x) => {
        if (seen.has(number)) return;
        seen.add(number);
        reader.addReference("tile", number, `grid.${number}`, grid.cellOf(y, x));
      }),
    );
  }
  const rows = reader.table("placements", ["type", "no", "x", "y"], false) ?? [];
  const placements: Placement[] = [];
  rows.forEach((row, index) => {
    const field = `placements.${index}`;
    reader.cells[field] = row.cell("type");
    const type = reader.cellChoice(row, "type", PLACEABLE_KINDS);
    const number = reader.cellInteger(row, "no", 1, MAX_RECORD_NUMBER);
    const x = reader.cellInteger(row, "x", 0, MAX_MAP_SIZE - 1);
    const y = reader.cellInteger(row, "y", 0, MAX_MAP_SIZE - 1);
    if (type && number !== undefined) reader.addReference(type, number, field, row.cell("no"));
    if (type && number !== undefined && x !== undefined && y !== undefined) {
      placements.push({ definitionId: recordId(type, number), x, y });
    }
  });
  if (name === undefined || startX === undefined || startY === undefined || !grid || placements.length !== rows.length) {
    return undefined;
  }
  return {
    kind: "fixed",
    id,
    name,
    width: grid.numbers[0].length,
    height: grid.numbers.length,
    cells: grid.numbers.map((line) => line.map((number) => recordId("tile", number))),
    playerStart: { x: startX, y: startY },
    placements,
  };
}

function readScenario(reader: RecordReader, id: string): ScenarioDefinition | undefined {
  const name = reader.text("name", 60);
  const objective = reader.text("objective", 300);
  const player = reader.reference("player", "player");
  const goalTile = reader.reference("goalTile", "tile");
  const rows = reader.table("floors", ["map", "enemyBoard", "enemies", "itemBoard", "items"], true);
  if (rows?.length === 0 || (rows && rows.length > MAX_FLOORS)) {
    reader.issues.push({
      cell: reader.sectionCell("floors"),
      message: `The [floors] section must have from 1 to ${MAX_FLOORS} rows (found ${rows.length}).`,
      suggestion: "Add one row per floor, from the first floor to the last.",
    });
  }
  const floors: FloorDefinition[] = [];
  rows?.forEach((row, index) => {
    const field = `floors.${index}`;
    reader.cells[field] = row.cell("map");
    const map = reader.cellInteger(row, "map", 1, MAX_RECORD_NUMBER);
    const enemyBoard = reader.cellInteger(row, "enemyBoard", 1, MAX_RECORD_NUMBER);
    const enemies = reader.cellInteger(row, "enemies", 0, 100);
    const itemBoard = reader.cellInteger(row, "itemBoard", 1, MAX_RECORD_NUMBER);
    const items = reader.cellInteger(row, "items", 0, 100);
    if (map !== undefined) reader.addReference("map", map, field, row.cell("map"));
    if (enemyBoard !== undefined) reader.addReference("board", enemyBoard, `${field}.enemyBoard`, row.cell("enemyBoard"));
    if (itemBoard !== undefined) reader.addReference("board", itemBoard, `${field}.itemBoard`, row.cell("itemBoard"));
    if (map !== undefined && enemyBoard !== undefined && enemies !== undefined && itemBoard !== undefined && items !== undefined) {
      floors.push({
        mapId: recordId("map", map),
        enemyBoardId: recordId("board", enemyBoard),
        enemies,
        itemBoardId: recordId("board", itemBoard),
        items,
      });
    }
  });
  if (
    name === undefined ||
    objective === undefined ||
    player === undefined ||
    goalTile === undefined ||
    !rows ||
    floors.length !== rows.length ||
    floors.length === 0 ||
    floors.length > MAX_FLOORS
  ) {
    return undefined;
  }
  return {
    id,
    name,
    objective,
    playerDefinitionId: recordId("player", player),
    goalTileId: recordId("tile", goalTile),
    floors,
  };
}

interface KeyEntry {
  key: string;
  value: CellValue | undefined;
  row: number;
}

interface SectionRow {
  row: number;
  cells: Array<CellValue | undefined>;
  blank: boolean;
}

interface Section {
  row: number;
  rows: SectionRow[];
}

interface SheetLayout {
  keys: Map<string, KeyEntry>;
  sections: Map<string, Section>;
  /** Sections that may repeat, such as [frame], in sheet order. */
  repeated: Map<string, Section[]>;
  issues: SheetIssue[];
}

interface TableRow {
  values: Record<string, CellValue | undefined>;
  cell(column: string): string;
}

/**
 * Splits a record sheet into field rows (column A name, column B value, column C note) and
 * [section] tables below them. Rows whose first cell starts with # are comments.
 */
function readLayout(sheet: Sheet): SheetLayout {
  const layout: SheetLayout = { keys: new Map(), sections: new Map(), repeated: new Map(), issues: [] };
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
      if (REPEATED_SECTIONS.has(name)) {
        layout.repeated.set(name, [...(layout.repeated.get(name) ?? []), section]);
      } else if (layout.sections.has(name)) {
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
      layout.issues.push({
        cell: cellAddress(row, 0),
        message: `The field "${key}" appears more than once.`,
        suggestion: "Keep one row for each field.",
      });
      continue;
    }
    layout.keys.set(normalized, { key, value: cells[1], row });
  }
  return layout;
}

class RecordReader {
  readonly issues: SheetIssue[];
  readonly refs: RecordRef[] = [];
  readonly assets: AssetRef[] = [];
  readonly cells: Record<string, string> = {};
  private readonly fieldNames: string[] = [];

  constructor(private readonly layout: SheetLayout) {
    this.issues = [...layout.issues];
  }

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
      this.invalid(
        field,
        `must be a whole number from ${min} to ${max} (found ${describeValue(value)})`,
        `Enter a whole number from ${min} to ${max}.`,
      );
      return undefined;
    }
    return number;
  }

  boolean(field: string): boolean | undefined {
    const value = this.value(field);
    if (isBlank(value)) {
      this.missing(field, "TRUE or FALSE");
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

  reference(field: string, kind: RecordKind, required = true): number | undefined {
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

  addReference(kind: RecordKind, number: number, field: string, cell: string): void {
    this.cells[field] ??= cell;
    this.refs.push({ kind, number, field });
  }

  sectionCell(name: string): string | undefined {
    const section = this.layout.sections.get(name);
    return section ? cellAddress(section.row, 0) : undefined;
  }

  /** Reads a [section] whose first row names its columns; returns undefined when it is missing or malformed. */
  table(name: string, columns: readonly string[], required: boolean): TableRow[] | undefined {
    const section = this.layout.sections.get(name);
    if (!section) {
      if (required) {
        this.issues.push({
          message: `The [${name}] section is missing.`,
          suggestion: `Add a row with [${name}] in column A, then a header row with ${columns.join(", ")}.`,
        });
      }
      return undefined;
    }
    const rows = section.rows.filter((row) => !row.blank);
    const header = rows.shift();
    if (!header) {
      if (required) {
        this.issues.push({
          cell: cellAddress(section.row, 0),
          message: `The [${name}] section has no header row.`,
          suggestion: `Add a header row with ${columns.join(", ")} below [${name}].`,
        });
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
      this.issues.push({
        cell: cellAddress(header.row, 0),
        message: `The [${name}] header row has no "${column}" column.`,
        suggestion: `Use the columns ${columns.join(", ")}.`,
      });
    }
    if (!valid) return undefined;
    return rows.map((row) => ({
      values: Object.fromEntries(columns.map((column) => [column, row.cells[indexes.get(column) ?? 0]])),
      cell: (column: string) => cellAddress(row.row, indexes.get(column) ?? 0),
    }));
  }

  cellInteger(row: TableRow, column: string, min: number, max: number): number | undefined {
    const value = row.values[column];
    const number = toInteger(value);
    if (isBlank(value) || number === undefined || number < min || number > max) {
      this.issues.push({
        cell: row.cell(column),
        message: `"${column}" must be a whole number from ${min} to ${max} (found ${describeValue(value)}).`,
        suggestion: `Enter a whole number from ${min} to ${max}.`,
      });
      return undefined;
    }
    return number;
  }

  cellChoice<T extends string>(row: TableRow, column: string, options: readonly T[]): T | undefined {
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

  /**
   * Reads pixel art: a [palette] table of keys and colors, and one [frame] section per animation
   * frame. Each frame row is a row of pixels, with palette keys from column C rightward; empty cells
   * are transparent. Returns undefined when the sheet has no frames or the art has problems.
   */
  art(): PixelArt | undefined {
    const size = this.integer("size", MIN_ART_SIZE, MAX_ART_SIZE, false) ?? DEFAULT_ART_SIZE;
    const frameRate = this.integer("frameRate", 1, MAX_FRAME_RATE, false);
    const frames = this.layout.repeated.get("frame") ?? [];
    const paletteRows = this.table("palette", ["key", "color"], frames.length > 0);
    if (frames.length === 0) {
      const paletteCell = this.sectionCell("palette");
      if (paletteCell && paletteRows && paletteRows.length > 0) {
        this.issues.push({
          cell: paletteCell,
          message: "The sheet has a [palette] but no [frame] to draw with it.",
          suggestion: "Add a [frame] section with pixels, or delete the [palette] section.",
        });
      }
      return undefined;
    }
    const issueCount = this.issues.length;
    if (frames.length > MAX_ART_FRAMES) {
      this.issues.push({
        cell: cellAddress(frames[MAX_ART_FRAMES].row, 0),
        message: `Art can have at most ${MAX_ART_FRAMES} frames (found ${frames.length}).`,
        suggestion: "Delete the extra [frame] sections.",
      });
    }
    const keys = new Map<string, number>();
    const palette: string[] = [];
    paletteRows?.forEach((row) => {
      const key = isBlank(row.values.key) ? "" : String(row.values.key).trim();
      const colorText = isBlank(row.values.color) ? "" : String(row.values.color).trim();
      const color = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(colorText)?.[1];
      if (key === "" || key.length > 3) {
        this.issues.push({
          cell: row.cell("key"),
          message: `A palette key must be 1 to 3 characters (found ${describeValue(row.values.key)}).`,
          suggestion: "Use a short key such as k or g, and draw pixels with it.",
        });
      } else if (keys.has(key)) {
        this.issues.push({
          cell: row.cell("key"),
          message: `The palette key "${key}" appears more than once.`,
          suggestion: "Give every color its own key.",
        });
      } else if (!color) {
        this.issues.push({
          cell: row.cell("color"),
          message: `"color" must be a color such as #3b5dc9 (found ${describeValue(row.values.color)}).`,
          suggestion: "Enter # followed by six hexadecimal digits for red, green, and blue.",
        });
      } else {
        const hex = color.length === 3 ? [...color].map((digit) => digit + digit).join("") : color;
        palette.push(`#${hex.toLowerCase()}`);
        keys.set(key, palette.length);
      }
    });
    let problems = 0;
    const report = (issue: SheetIssue) => {
      problems += 1;
      if (problems <= MAX_GRID_ISSUES) this.issues.push(issue);
    };
    const pixels = frames.slice(0, MAX_ART_FRAMES).map((section, index) => {
      const frame = Array.from({ length: size }, () => new Array<number>(size).fill(0));
      for (const row of section.rows) {
        const y = row.row - section.row - 1;
        if (!isBlank(row.cells[1])) {
          report({
            cell: cellAddress(row.row, 1),
            message: `Column B of frame ${index + 1} must be empty, because pixels start in column C.`,
            suggestion: "Move the pixels one column to the right, or clear the cell.",
          });
        }
        for (let column = ART_FIRST_COLUMN; column < row.cells.length; column += 1) {
          const value = row.cells[column];
          if (isBlank(value)) continue;
          const x = column - ART_FIRST_COLUMN;
          if (x >= size || y >= size) {
            report({
              cell: cellAddress(row.row, column),
              message: `Frame ${index + 1} has a pixel outside its ${size}×${size} area.`,
              suggestion: `Keep pixels within ${size} rows below [frame] and ${size} columns from column C, or change size.`,
            });
            continue;
          }
          const key = String(value).trim();
          const colorIndex = keys.get(key);
          if (colorIndex === undefined) {
            const closest = closestMatch(key, [...keys.keys()]);
            report({
              cell: cellAddress(row.row, column),
              message: `"${key}" is not a key in the [palette] section.`,
              suggestion:
                closest && key.length > 1 ? `Did you mean "${closest}"?` : "Add the key to [palette], or clear the cell.",
            });
            continue;
          }
          frame[y][x] = colorIndex;
        }
      }
      return frame;
    });
    if (problems > MAX_GRID_ISSUES) {
      this.issues.push({
        cell: cellAddress(frames[0].row, 0),
        message: `The frames have ${problems - MAX_GRID_ISSUES} more problems like the ones above.`,
      });
    }
    if (this.issues.length > issueCount || !paletteRows) return undefined;
    return {
      size,
      frameRate: pixels.length === 1 ? 1 : (frameRate ?? pixels.length),
      palette,
      frames: pixels,
    };
  }

  /** Reads the [grid] section: one map row per sheet row, tile numbers from column B rightward. */
  grid(): { numbers: number[][]; cellOf(y: number, x: number): string } | undefined {
    const section = this.layout.sections.get("grid");
    if (!section) {
      this.issues.push({
        message: "The [grid] section is missing.",
        suggestion:
          "Add a row with [grid] in column A, then one row per map row with tile numbers starting in column B. To generate the map instead, set generator to rooms.",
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
      this.issues.push({
        cell: cellAddress(section.row, 0),
        message: `The map is ${width}×${rows.length}, larger than the ${MAX_MAP_SIZE}×${MAX_MAP_SIZE} limit.`,
        suggestion: "Make the map smaller.",
      });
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
            suggestion: "Enter the number of a tile sheet, such as 1 for tile-001. Every map row needs the same width.",
          });
        } else {
          line.push(number);
        }
      }
      const extra = row.cells.findIndex((value, column) => column > width && !isBlank(value));
      if (extra !== -1) {
        report({
          cell: cellAddress(row.row, extra),
          message: `Map row ${y} is wider than the first map row (${width} tiles).`,
          suggestion: "Make every map row the same width.",
        });
      }
      numbers.push(line);
    });
    if (problems > MAX_GRID_ISSUES) {
      this.issues.push({
        cell: cellAddress(section.row, 0),
        message: `The grid has ${problems - MAX_GRID_ISSUES} more problems like the ones above.`,
      });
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
    const sections = [
      ...this.layout.sections,
      ...[...this.layout.repeated].flatMap(([name, list]) => list.map((section): [string, Section] => [name, section])),
    ];
    for (const [name, section] of sections) {
      if (allowedSections.includes(name)) continue;
      this.issues.push({
        cell: cellAddress(section.row, 0),
        message: `[${name}] is not a section of this sheet.`,
        suggestion: allowedSections.length > 0 ? `Use ${allowedSections.map((s) => `[${s}]`).join(" or ")}.` : "Remove the section.",
      });
    }
  }

  invalid(field: string, problem: string, suggestion: string): void {
    this.issues.push({ cell: this.cells[field], message: `"${field}" ${problem}.`, suggestion });
  }

  private value(field: string): CellValue | undefined {
    this.fieldNames.push(field);
    const entry = this.layout.keys.get(field.toLowerCase());
    if (!entry) return undefined;
    this.cells[field] = cellAddress(entry.row, 1);
    return entry.value;
  }

  private missing(field: string, expected: string): void {
    this.issues.push({
      cell: this.cells[field],
      message: `The field "${field}" is missing or empty.`,
      suggestion: `Put "${field}" in column A and ${expected} in column B.`,
    });
  }
}

function isBlank(value: CellValue | undefined): boolean {
  return value === undefined || (typeof value === "string" && value.trim() === "");
}

function leadingValueCount(cells: Array<CellValue | undefined>): number {
  let count = 0;
  while (!isBlank(cells[count + 1])) count += 1;
  return count;
}

function toInteger(value: CellValue | undefined): number | undefined {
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
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith("/")) {
    return `must be a relative path inside the workbook's folder (found ${shown})`;
  }
  if (path.split("/").some((segment) => segment === "" || segment === "." || segment === "..")) {
    return `must not contain empty, "." or ".." folder names (found ${shown})`;
  }
  if (/[?#%]/.test(path)) return `must not contain ?, #, or % (found ${shown})`;
  if (!AUDIO_EXTENSIONS.some((extension) => path.toLowerCase().endsWith(extension))) {
    return `must be a ${AUDIO_EXTENSIONS.join(", ")} file (found ${shown})`;
  }
  return undefined;
}

function closestMatch(input: string, options: readonly string[]): string | undefined {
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
