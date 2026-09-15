import type { CellValue, Sheet, Workbook } from "./fods";
import {
  artSheetName,
  DEFAULT_ART_SIZE,
  FLOORS_SHEET,
  gridSheetName,
  isBlank,
  LIST_COLUMNS,
  LIST_KINDS,
  LIST_SHEETS,
  PALETTE_SHEET,
  toInteger,
  WORKBOOK_FORMAT,
  type ArtKind,
  type ListKind,
} from "./records";

type Row = Array<CellValue | undefined>;
type Fields = Record<string, CellValue | undefined>;

export interface MigrationResult {
  workbook: Workbook;
  /** The palette of the converted workbook, for coloring pixel cells. */
  palette: Map<string, string>;
  /** Things a person should check, such as renamed palette keys or boards that were not found. */
  notes: string[];
}

export class MigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MigrationError";
  }
}

interface FloorRow {
  scenario: number;
  cells: { floor: number; map: CellValue | undefined; enemies: CellValue | undefined; items: CellValue | undefined };
  enemySpawns: Array<[CellValue | undefined, CellValue | undefined]>;
  itemSpawns: Array<[CellValue | undefined, CellValue | undefined]>;
}

interface SplitSheet {
  unused: boolean;
  fields: Array<{ key: string; value: CellValue | undefined }>;
  sections: Array<{ name: string; row: number; rows: Array<{ row: number; cells: Row }> }>;
}

const VERSION_3_RECORD = /^(game|tile|player|enemy|item|board|map|scenario)[-_ ]?(\d{1,6})$/i;
const ART_FIELDS = new Set(["size", "framerate"]);
/** Fields of a hand-drawn map that stay with its layout in the map-NNN sheet. */
const LAYOUT_FIELDS = new Set(["startx", "starty"]);

/**
 * Converts a workbook of format version 3, with one sheet per record, into format version 4.
 *
 * Records become rows of list sheets, scenario floors take their spawn lists from the boards they
 * named, hand-drawn maps keep their layout in map-NNN sheets, and drawings move to art sheets with a
 * shared palette. Boards are looked up in the workbook itself and then in options.boards, such as the
 * version 3 default workbook when converting an override workbook.
 */
export function migrateVersion3Workbook(input: Workbook, options: { boards?: Workbook } = {}): MigrationResult {
  const info = input.sheets.find((sheet) => sheet.name.trim().toLowerCase() === "workbook");
  const version = info ? splitSheet(info).fields.find((field) => field.key.toLowerCase() === "version")?.value : undefined;
  if (toInteger(version) !== 3) {
    throw new MigrationError(`Only workbooks of format version 3 can be converted (found ${info ? `version ${String(version)}` : "no workbook sheet"}).`);
  }
  const notes = new Set<string>();
  const boards = collectBoards([input, ...(options.boards ? [options.boards] : [])]);
  const lists = new Map<ListKind, Map<number, Fields>>(LIST_KINDS.map((kind) => [kind, new Map()]));
  const floors: FloorRow[] = [];
  const grids: Sheet[] = [];
  const palette = new Map<string, string>();
  const stacked = new Map<ArtKind, Row[]>();
  const artSheets: Sheet[] = [];
  const leading: Sheet[] = [];
  const trailing: Sheet[] = [];
  let game: Sheet | undefined;

  const globalKey = (record: string, key: string, color: string): string => {
    const candidates = [key, key.toUpperCase(), key.toLowerCase(), ...Array.from({ length: 99 }, (_, index) => `${key.slice(0, 1)}${index + 1}`)];
    for (const candidate of new Set(candidates)) {
      if (candidate.length > 3) continue;
      const existing = palette.get(candidate);
      if (existing === undefined) palette.set(candidate, color);
      else if (existing !== color) continue;
      if (candidate !== key) notes.add(`${record}: palette key "${key}" (${color}) became "${candidate}", because "${key}" already means ${palette.get(key)}.`);
      return candidate;
    }
    throw new MigrationError(`${record}: no free palette key was left for "${key}".`);
  };

  for (const sheet of input.sheets) {
    const name = sheet.name.trim();
    if (name.toLowerCase() === "workbook") continue;
    const match = VERSION_3_RECORD.exec(name);
    if (!match) {
      (/^(readme|notes?|help)$|^[_#]/i.test(name) ? leading : trailing).push(sheet);
      continue;
    }
    const kind = match[1].toLowerCase();
    const number = Number(match[2]);
    const split = splitSheet(sheet);
    const note = split.unused ? "Unused slot" : undefined;
    if (kind === "board") continue;
    if (kind === "game") {
      game = { name: "game", rows: sheet.rows.map((row) => [...row]) };
      continue;
    }
    if (kind === "scenario") {
      lists.get("scenario")?.set(number, { ...listFields("scenario", split, name, notes), ...(note ? { note } : {}) });
      readFloors(split, number, boards, notes, floors);
      continue;
    }
    if (kind === "map") {
      const fields = listFields("map", split, name, notes);
      const generator = String(fields.generator ?? "fixed").trim().toLowerCase();
      lists.get("map")?.set(number, { ...fields, generator, ...(note ? { note } : {}) });
      if (generator !== "rooms") {
        grids.push({
          name: gridSheetName(number),
          rows: sheet.rows.filter((row) => !["name", "generator"].includes(String(row[0] ?? "").trim().toLowerCase())).map((row) => [...row]),
        });
      }
      continue;
    }
    const listKind = kind as ArtKind;
    lists.get(listKind)?.set(number, { ...listFields(listKind, split, name, notes), ...(note ? { note } : {}) });
    const frames = split.sections.filter((section) => section.name === "frame");
    if (frames.length === 0) continue;
    const field = (key: string) => split.fields.find((candidate) => candidate.key.toLowerCase() === key)?.value;
    const size = toInteger(field("size")) ?? DEFAULT_ART_SIZE;
    const frameRate = toInteger(field("framerate"));
    const keys = new Map<string, string>();
    const paletteSection = split.sections.find((section) => section.name === "palette");
    if (paletteSection) {
      const [header, ...rows] = paletteSection.rows.filter((row) => !row.cells.every(isBlank));
      const keyColumn = header?.cells.findIndex((value) => String(value ?? "").trim().toLowerCase() === "key") ?? -1;
      const colorColumn = header?.cells.findIndex((value) => String(value ?? "").trim().toLowerCase() === "color") ?? -1;
      for (const row of rows) {
        const key = String(row.cells[keyColumn] ?? "").trim();
        const color = String(row.cells[colorColumn] ?? "").trim().toLowerCase();
        if (key && /^#[0-9a-f]{6}$/.test(color)) keys.set(key, globalKey(name, key, color));
      }
    }
    const pixels = frames.map((section) =>
      Array.from({ length: size }, (_, y): Row => {
        const cells = section.rows.find((row) => row.row - section.row - 1 === y)?.cells ?? [];
        return Array.from({ length: size }, (_, x) => {
          const value = cells[x + 2];
          if (isBlank(value)) return undefined;
          const key = String(value).trim();
          if (!keys.has(key)) notes.add(`${name}: the pixel key "${key}" is not in its [palette], so it was kept and needs a palette row.`);
          return keys.get(key) ?? key;
        });
      }),
    );
    if (pixels.length === 1 && size === DEFAULT_ART_SIZE) {
      const rows = stacked.get(listKind) ?? [["size", DEFAULT_ART_SIZE]];
      rows.push([`[${listKind} ${number}]`], ...pixels[0].map((line, y): Row => [y, undefined, ...line]));
      stacked.set(listKind, rows);
    } else {
      artSheets.push({
        name: artSheetName(listKind, number),
        rows: [
          ["size", size],
          ["frames", pixels.length],
          ...(frameRate !== undefined ? [["frameRate", frameRate] as Row] : []),
          ["[frames]", undefined, ...pixels.flatMap((_, index) => [...(index > 0 ? [undefined] : []), `frame ${index + 1}`, ...new Array<undefined>(size - 1)])],
          ...Array.from({ length: size }, (_, y): Row => [y, undefined, ...pixels.flatMap((frame, index) => [...(index > 0 ? [undefined] : []), ...frame[y]])]),
        ],
      });
    }
  }

  const sheets: Sheet[] = [...leading, { name: "workbook", rows: [["format", WORKBOOK_FORMAT], ["version", 4]] }];
  if (game) sheets.push(game);
  const listSheet = (kind: ListKind): Sheet | undefined => {
    const records = lists.get(kind) as Map<number, Fields>;
    if (records.size === 0) return undefined;
    const columns = [...LIST_COLUMNS[kind], "note"];
    const rows = [...records].sort((left, right) => left[0] - right[0]).map(([number, fields]): Row => columns.map((column) => (column === "no" ? number : fields[column])));
    return { name: LIST_SHEETS[kind], rows: [columns, ...rows] };
  };
  for (const kind of ["scenario"] as const) {
    const list = listSheet(kind);
    if (list) sheets.push(list);
  }
  if (floors.length > 0) sheets.push(floorsSheet(floors));
  for (const kind of ["map"] as const) {
    const list = listSheet(kind);
    if (list) sheets.push(list);
  }
  sheets.push(...grids.sort((left, right) => left.name.localeCompare(right.name)));
  for (const kind of ["player", "enemy", "item", "tile"] as const) {
    const list = listSheet(kind);
    if (list) sheets.push(list);
  }
  if (palette.size > 0) sheets.push({ name: PALETTE_SHEET, rows: [["key", "color"], ...[...palette].map(([key, color]): Row => [key, color])] });
  sheets.push(...[...stacked].map(([kind, rows]) => ({ name: artSheetName(kind), rows })));
  sheets.push(...artSheets.sort((left, right) => left.name.localeCompare(right.name)), ...trailing);
  return { workbook: { sheets }, palette, notes: [...notes] };
}

function splitSheet(sheet: Sheet): SplitSheet {
  const split: SplitSheet = { unused: false, fields: [], sections: [] };
  sheet.rows.forEach((cells, row) => {
    const first = typeof cells[0] === "string" ? cells[0].trim() : undefined;
    if (first?.startsWith("#")) {
      if (/^#\s*unused/i.test(first)) split.unused = true;
      return;
    }
    const marker = first ? /^\[([a-z]+)\]$/i.exec(first) : null;
    if (marker) {
      split.sections.push({ name: marker[1].toLowerCase(), row, rows: [] });
      return;
    }
    const section = split.sections[split.sections.length - 1];
    if (section) section.rows.push({ row, cells });
    else if (!isBlank(cells[0])) split.fields.push({ key: String(cells[0]).trim(), value: cells[1] });
  });
  return split;
}

/** Field values of a record sheet under list column names; fields the list has no column for are noted. */
function listFields(kind: ListKind, split: SplitSheet, sheetName: string, notes: Set<string>): Fields {
  const fields: Fields = {};
  for (const { key, value } of split.fields) {
    const column = LIST_COLUMNS[kind].find((candidate) => candidate.toLowerCase() === key.toLowerCase());
    if (column && column !== "no") fields[column] = value;
    else if (!ART_FIELDS.has(key.toLowerCase()) && !(kind === "map" && LAYOUT_FIELDS.has(key.toLowerCase()))) notes.add(`${sheetName}: the field "${key}" has no column in the ${LIST_SHEETS[kind]} sheet, so it was left out.`);
  }
  return fields;
}

function collectBoards(workbooks: Workbook[]): Map<number, Array<{ type: string; no: CellValue | undefined; weight: CellValue | undefined }>> {
  const boards = new Map<number, Array<{ type: string; no: CellValue | undefined; weight: CellValue | undefined }>>();
  for (const workbook of workbooks) {
    for (const sheet of workbook.sheets) {
      const match = /^board[-_ ]?(\d{1,6})$/i.exec(sheet.name.trim());
      if (!match || boards.has(Number(match[1]))) continue;
      const entries = splitSheet(sheet).sections.find((section) => section.name === "entries");
      const [header, ...rows] = (entries?.rows ?? []).filter((row) => !row.cells.every(isBlank));
      const column = (label: string) => header?.cells.findIndex((value) => String(value ?? "").trim().toLowerCase() === label) ?? -1;
      boards.set(
        Number(match[1]),
        rows.map((row) => ({ type: String(row.cells[column("type")] ?? "").trim().toLowerCase(), no: row.cells[column("no")], weight: row.cells[column("weight")] })),
      );
    }
  }
  return boards;
}

function readFloors(
  split: SplitSheet,
  scenario: number,
  boards: ReturnType<typeof collectBoards>,
  notes: Set<string>,
  floors: FloorRow[],
): void {
  const section = split.sections.find((candidate) => candidate.name === "floors");
  const [header, ...rows] = (section?.rows ?? []).filter((row) => !row.cells.every(isBlank));
  if (!header) return;
  const column = (label: string) => header.cells.findIndex((value) => String(value ?? "").trim().toLowerCase() === label.toLowerCase());
  rows.forEach((row, index) => {
    const spawns = (boardColumn: string, type: "enemy" | "item") => {
      const board = toInteger(row.cells[column(boardColumn)]);
      const entries = board === undefined ? undefined : boards.get(board);
      if (!entries) {
        notes.add(`Scenario ${scenario}, floor ${index + 1}: board ${String(row.cells[column(boardColumn)])} was not found, so the floor has no ${type} spawn list. Pass the version 3 default workbook with --boards.`);
        return [];
      }
      if (entries.some((entry) => entry.type !== type)) {
        notes.add(`Board ${board} lists entries other than ${type}s, which a ${type} spawn list cannot hold, so those were left out.`);
      }
      return entries.filter((entry) => entry.type === type).map((entry): [CellValue | undefined, CellValue | undefined] => [entry.no, entry.weight]);
    };
    floors.push({
      scenario,
      cells: { floor: index + 1, map: row.cells[column("map")], enemies: row.cells[column("enemies")], items: row.cells[column("items")] },
      enemySpawns: spawns("enemyBoard", "enemy"),
      itemSpawns: spawns("itemBoard", "item"),
    });
  });
}

function floorsSheet(rows: FloorRow[]): Sheet {
  const enemyPairs = Math.max(1, ...rows.map((row) => row.enemySpawns.length));
  const itemPairs = Math.max(1, ...rows.map((row) => row.itemSpawns.length));
  const pairs = (spawns: Array<[CellValue | undefined, CellValue | undefined]>, count: number): Row =>
    Array.from({ length: count }, (_, index) => spawns[index] ?? [undefined, undefined]).flat();
  return {
    name: FLOORS_SHEET,
    rows: [
      ["scenario", "floor", "map", "enemies", ...Array.from({ length: enemyPairs }, () => ["enemy", "weight"]).flat(), "items", ...Array.from({ length: itemPairs }, () => ["item", "weight"]).flat()],
      ...rows.map((row): Row => [row.scenario, row.cells.floor, row.cells.map, row.cells.enemies, ...pairs(row.enemySpawns, enemyPairs), row.cells.items, ...pairs(row.itemSpawns, itemPairs)]),
    ],
  };
}
