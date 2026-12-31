import { frameLabel, framesPerFacing } from "../directionalArt";
import type { ContentPack } from "../types";
import { writeFods, type CellValue, type Sheet, type Workbook } from "./fods";
import { workbookPresentation } from "./presentation";
import {
  artId,
  artSheetName,
  DEFAULT_ART_SIZE,
  DIALOGUES_SHEET, DIALOGUE_COLUMNS,
  FLOORS_SHEET,
  gridId,
  gridSheetName,
  isBlank,
  LIST_SHEETS,
  MAX_ART_FRAMES,
  MAX_ART_SIZE,
  MAX_FRAME_RATE,
  MAX_MAP_SIZE,
  MAX_RECORD_NUMBER,
  MIN_ART_SIZE,
  parseWorkbook,
  readSheetLayout,
  toInteger,
  type ArtDefinition,
  type ArtKind,
  type GridDefinition,
} from "./records";

/**
 * Changes a parsed workbook in place: rows of list sheets, columns, floors, drawings, and map layouts.
 * Used by `npm run workbook`, which reads a workbook, applies one change, checks the result the way the
 * game reads it, and writes it back. Cells the change does not touch keep their values.
 */

export class WorkbookEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkbookEditError";
  }
}

/** New cell values by column name. An empty string or undefined clears the cell. */
export type CellUpdates = Record<string, CellValue | undefined>;

/** A drawing with its frames side by side, as palette keys addressed as frames[frame][y][x]; undefined is transparent. */
export interface Drawing {
  /** Eight equal strips in ART_FACINGS order. Absent for a single animation. */
  directions?: 8;
  size: number;
  /** Frames per second; only drawings with several frames use it. */
  frameRate?: number;
  frames: Array<Array<Array<string | undefined>>>;
}

export interface Placement {
  type: "enemy" | "item";
  no: number;
  x: number;
  y: number;
}

/** A hand-drawn map: the player start, tile numbers addressed as grid[y][x], and fixed placements. */
export interface Layout {
  startX: number;
  startY: number;
  grid: number[][];
  placements: Placement[];
}

export interface SpawnPair {
  no: number;
  weight: number;
}

export interface FloorUpdate {
  cells?: CellUpdates;
  enemySpawns?: SpawnPair[];
  itemSpawns?: SpawnPair[];
}

type Row = Array<CellValue | undefined>;

interface Header {
  row: number;
  /** Lowercase labels by column; blank columns are "". */
  labels: string[];
}

// ---------------------------------------------------------------------------------------------- rows

function dialogueRow(sheet: Workbook["sheets"][number], scenario: number, floor: number, speaker: number) {
  const header = readHeader(sheet);
  const [s,f,n,t] = DIALOGUE_COLUMNS.map(field => column(header, sheet, field));
  const i = findDataRow(sheet, header, row => toInteger(row[s]) === scenario && toInteger(row[f]) === floor && toInteger(row[n]) === speaker);
  return {i,s,f,n,t};
}

/** Read the author's text, including non-executable comments. */
export function dialogueSource(book: Workbook, scenario: number, floor: number, speaker: number): string | undefined {
  const sheet = findSheet(book, DIALOGUES_SHEET);
  if (!sheet) return;
  const {i,t} = dialogueRow(sheet, scenario, floor, speaker);
  if (i !== undefined) return String(sheet.rows[i][t] ?? "");
}

/** Update one script, preserving comments and the author's column order. */
export function setDialogue(book: Workbook, scenario: number, floor: number, speaker: number, script: string): void {
  for (const n of [scenario, floor, speaker]) checkNumber(n, "Dialogue references");
  let sheet = findSheet(book, DIALOGUES_SHEET);
  if (!sheet) {
    sheet = {name: DIALOGUES_SHEET, rows: [[...DIALOGUE_COLUMNS, "note"]]};
    book.sheets.push(sheet);
  }
  const {i: existing,s,f,n,t} = dialogueRow(sheet, scenario, floor, speaker);
  let i = existing;
  if (i === undefined) {
    i = sheet.rows.length;
    sheet.rows.push([]);
    setCell(sheet.rows[i],s,scenario);
    setCell(sheet.rows[i],f,floor);
    setCell(sheet.rows[i],n,speaker);
  }
  setCell(sheet.rows[i],t,script);
}

/** Adds or changes the row of a record in a list sheet such as enemies. New rows keep the sheet ordered by number. */
export function setRow(workbook: Workbook, sheetName: string, number: number, updates: CellUpdates): void {
  const sheet = requireSheet(workbook, sheetName);
  if (sameName(sheet.name, FLOORS_SHEET)) throw new WorkbookEditError("Change floors rows with the floor command, which knows the scenario and floor columns.");
  checkNumber(number, "Record numbers");
  const header = readHeader(sheet);
  const noColumn = column(header, sheet, "no");
  const targets = Object.entries(updates).map(([field, value]) => {
    if (field.trim().toLowerCase() === "no") throw new WorkbookEditError('The "no" column names the row; it cannot be changed.');
    return [column(header, sheet, field), value] as const;
  });
  let row = findDataRow(sheet, header, (cells) => toInteger(cells[noColumn]) === number);
  if (row === undefined) {
    row = insertionRow(sheet, header, (cells) => (toInteger(cells[noColumn]) ?? 0) > number);
    sheet.rows.splice(row, 0, []);
    setCell(sheet.rows[row], noColumn, number);
  }
  for (const [index, value] of targets) setCell(sheet.rows[row], index, value);
  trimRow(sheet.rows[row]);
}

/** Adds a column to a list sheet or the floors sheet: after the column named by `after`, or else before note, or else at the end. */
export function addColumn(workbook: Workbook, sheetName: string, name: string, options: { after?: string } = {}): number {
  const sheet = requireSheet(workbook, sheetName);
  const header = readHeader(sheet);
  const label = name.trim();
  if (label === "") throw new WorkbookEditError("Give the new column a name.");
  if (header.labels.includes(label.toLowerCase())) throw new WorkbookEditError(`The ${sheet.name} sheet already has a "${label}" column.`);
  let index: number;
  if (options.after) {
    const after = header.labels.lastIndexOf(options.after.trim().toLowerCase());
    if (after === -1) throw new WorkbookEditError(`The ${sheet.name} sheet has no "${options.after}" column.`);
    index = after + 1;
  } else {
    const note = header.labels.indexOf("note");
    index = note === -1 ? header.labels.length : note;
  }
  insertColumns(sheet, index, [label], header.row);
  return index;
}

/** Adds or changes the floors row of one floor of a scenario, adding enemy and item columns when the spawn lists need them. */
export function setFloor(workbook: Workbook, scenario: number, floor: number, update: FloorUpdate): void {
  const sheet = requireSheet(workbook, FLOORS_SHEET);
  checkNumber(scenario, "Scenario numbers");
  if (update.enemySpawns) ensurePairs(sheet, "enemy", update.enemySpawns.length);
  if (update.itemSpawns) ensurePairs(sheet, "item", update.itemSpawns.length);
  const header = readHeader(sheet);
  const scenarioColumn = column(header, sheet, "scenario");
  const floorColumn = column(header, sheet, "floor");
  const targets = Object.entries(update.cells ?? {}).map(([field, value]) => {
    const lower = field.trim().toLowerCase();
    if (["scenario", "floor", "enemy", "item", "weight"].includes(lower)) {
      throw new WorkbookEditError(`Set "${field}" through the floor command's own arguments, not as a cell.`);
    }
    return [column(header, sheet, field), value] as const;
  });
  const key = (cells: Row) => (toInteger(cells[scenarioColumn]) ?? 0) * 1000 + (toInteger(cells[floorColumn]) ?? 0);
  const wanted = scenario * 1000 + floor;
  let row = findDataRow(sheet, header, (cells) => key(cells) === wanted);
  if (row === undefined) {
    row = insertionRow(sheet, header, (cells) => key(cells) > wanted);
    sheet.rows.splice(row, 0, []);
    setCell(sheet.rows[row], scenarioColumn, scenario);
    setCell(sheet.rows[row], floorColumn, floor);
  }
  const cells = sheet.rows[row];
  for (const [index, value] of targets) setCell(cells, index, value);
  for (const [kind, spawns] of [["enemy", update.enemySpawns], ["item", update.itemSpawns]] as const) {
    if (!spawns) continue;
    pairColumns(header.labels, kind).forEach((pair, index) => {
      setCell(cells, pair.no, spawns[index]?.no);
      setCell(cells, pair.weight, spawns[index]?.weight);
    });
  }
  trimRow(cells);
}

// ------------------------------------------------------------------------------------------ drawings

/** The drawing of a record as the game reads it, or undefined when the record has none. */
export function getDrawing(workbook: Workbook, kind: ArtKind, number: number): Drawing | undefined {
  const unit = parseWorkbook(workbook).units.find((candidate) => candidate.id === artId(kind, number));
  if (!unit) return undefined;
  if (!unit.definition) {
    throw new WorkbookEditError(`The drawing of ${kind} ${number} in ${unit.sheetName} cannot be read: ${unit.issues[0]?.message ?? "unknown problem"}`);
  }
  const art = unit.definition as ArtDefinition;
  // A frame rate equal to the number of frames is the default, which the sheet leaves empty.
  const length = framesPerFacing(art);
  const frameRate = length > 1 && art.frameRate !== length ? art.frameRate : undefined;
  return { size: art.size, ...(art.directions && { directions: art.directions }), ...(frameRate !== undefined ? { frameRate } : {}), frames: art.frames };
}

/**
 * Draws a record. A one-frame drawing goes into the stacked sheet of its kind, such as item-art, when that
 * sheet uses the same size; anything else goes into a sheet of its own, such as enemy-art-004. A record is
 * never left drawn in both places.
 */
export function setDrawing(workbook: Workbook, kind: ArtKind, number: number, drawing: Drawing): void {
  checkNumber(number, "Record numbers");
  checkDrawing(drawing);
  if (drawing.directions && kind !== "player" && kind !== "enemy") throw new WorkbookEditError("Only players and enemies have directions.");
  const label = recordName(workbook, kind, number) ?? `${kind} ${number}`;
  const own = workbook.sheets.find((sheet) => numberedSheet(sheet.name, `${kind}-art`) === number);
  const stacked = findSheet(workbook, artSheetName(kind));
  if (own) {
    writeArtSheet(own, drawing, label);
    if (stacked) removeStackedBlock(stacked, kind, number);
  } else if (stacked && drawing.frames.length === 1 && stackedSize(stacked) === drawing.size) {
    writeStackedBlock(stacked, kind, number, drawing, label);
  } else {
    const sheet: Sheet = { name: artSheetName(kind, number), rows: [] };
    writeArtSheet(sheet, drawing, label);
    if (stacked) removeStackedBlock(stacked, kind, number);
    insertSheet(workbook, sheet, `${kind}-art`, number, (candidate) => /-art/i.test(candidate.name));
  }
}

function checkDrawing(drawing: Drawing): void {
  const { size, frames, frameRate } = drawing;
  if (!Number.isInteger(size) || size < MIN_ART_SIZE || size > MAX_ART_SIZE) {
    throw new WorkbookEditError(`A drawing is ${MIN_ART_SIZE} to ${MAX_ART_SIZE} pixels square (found ${size}).`);
  }
  if (drawing.directions !== undefined && (drawing.directions !== 8 || frames.length % 8 !== 0)) {
    throw new WorkbookEditError("Eight directions need 8 or 16 frames.");
  }
  if (frames.length < 1 || frames.length > MAX_ART_FRAMES) throw new WorkbookEditError(`A drawing has 1 to ${MAX_ART_FRAMES} frames (found ${frames.length}).`);
  if (frameRate !== undefined && (!Number.isInteger(frameRate) || frameRate < 1 || frameRate > MAX_FRAME_RATE)) {
    throw new WorkbookEditError(`frameRate is 1 to ${MAX_FRAME_RATE} frames per second (found ${frameRate}).`);
  }
  frames.forEach((frame, index) => {
    if (frame.length > size || frame.some((line) => line.length > size)) {
      throw new WorkbookEditError(`Frame ${index + 1} is larger than ${size}×${size} pixels.`);
    }
    for (const line of frame) {
      for (const key of line) {
        if (key !== undefined && (key.length < 1 || key.length > 3 || /\s/.test(key))) throw new WorkbookEditError(`"${key}" is not a palette key; keys are 1 to 3 characters.`);
      }
    }
  });
}

function pixelRows(drawing: Drawing): Row[] {
  return Array.from({ length: drawing.size }, (_, y): Row => [
    y,
    undefined,
    ...drawing.frames.flatMap((frame, index) => [
      ...(index > 0 ? [undefined] : []),
      ...Array.from({ length: drawing.size }, (__, x) => frame[y]?.[x]),
    ]),
  ]);
}

function writeArtSheet(sheet: Sheet, drawing: Drawing, label: string): void {
  if (sheet.rows.length === 0) {
    sheet.rows.push(
      [`# ${label}の絵。1コマは${drawing.size}列で、コマの間に空の列が1つあります。`],
      ["size", undefined, "各コマの幅と高さ（ピクセル、4〜32）"],
      ["frames", undefined, "下に横に並んでいるコマの数"],
      ["frameRate", undefined, "1秒あたりのコマ数。空欄なら各コマを1秒ずつ表示"],
      [],
      ["[frames]"],
    );
  }
  const frameRate = framesPerFacing(drawing) > 1 ? drawing.frameRate : undefined;
  setField(sheet, "size", drawing.size);
  setField(sheet, "frames", drawing.frames.length);
  setField(sheet, "frameRate", frameRate);
  setField(sheet, "directions", drawing.directions);
  const marker = readSheetLayout(sheet).sections.get("frames")?.row ?? sheet.rows.length;
  const markerRow: Row = [
    "[frames]",
    undefined,
    ...drawing.frames.flatMap((_, index) => [...(index > 0 ? [undefined] : []), drawing.directions ? frameLabel(drawing, index) : `frame ${index + 1}`, ...new Array<undefined>(drawing.size - 1)]),
  ];
  sheet.rows.splice(marker, sheet.rows.length - marker, trimRow(markerRow), ...pixelRows(drawing).map(trimRow));
}

/** Sets a field row such as size; a missing field row is added before the first section. */
function setField(sheet: Sheet, field: string, value: CellValue | undefined): void {
  const layout = readSheetLayout(sheet);
  const entry = layout.keys.get(field.toLowerCase());
  if (entry) {
    setCell(sheet.rows[entry.row], 1, value);
    return;
  }
  if (value === undefined) return;
  const firstSection = Math.min(...[...layout.sections.values()].map((section) => section.row), sheet.rows.length);
  sheet.rows.splice(firstSection, 0, [field, value]);
}

function stackedSize(sheet: Sheet): number {
  for (const cells of sheet.rows) {
    const first = typeof cells[0] === "string" ? cells[0].trim() : "";
    if (/^\[.*\]$/.test(first)) break;
    if (first.toLowerCase() === "size") return toInteger(cells[1]) ?? DEFAULT_ART_SIZE;
  }
  return DEFAULT_ART_SIZE;
}

interface Block {
  number: number;
  /** The marker row, and the row after its last non-blank row. */
  start: number;
  end: number;
}

function stackedBlocks(sheet: Sheet, kind: ArtKind): Block[] {
  const marker = /^\[\s*([a-z]+)\s*[-_ ]?\s*(\d{1,6})\s*\]$/i;
  const starts: Array<{ row: number; number: number; ours: boolean }> = [];
  sheet.rows.forEach((cells, row) => {
    const match = typeof cells[0] === "string" ? marker.exec(cells[0].trim()) : null;
    if (match) starts.push({ row, number: Number(match[2]), ours: match[1].toLowerCase() === kind });
  });
  return starts.flatMap((start, index) => {
    if (!start.ours) return [];
    let end = starts[index + 1]?.row ?? sheet.rows.length;
    while (end > start.row + 1 && (sheet.rows[end - 1] ?? []).every(isBlank)) end -= 1;
    return [{ number: start.number, start: start.row, end }];
  });
}

function writeStackedBlock(sheet: Sheet, kind: ArtKind, number: number, drawing: Drawing, label: string): void {
  const blocks = stackedBlocks(sheet, kind);
  const existing = blocks.find((block) => block.number === number);
  const markerRow: Row = [`[${kind} ${number}]`, existing ? sheet.rows[existing.start][1] : label, ...Array.from({ length: drawing.size }, (_, x) => x)];
  const rows = [markerRow, ...pixelRows(drawing)].map(trimRow);
  if (existing) {
    sheet.rows.splice(existing.start, existing.end - existing.start, ...rows);
    return;
  }
  const next = blocks.find((block) => block.number > number);
  if (next) {
    const at = next.start > 0 && (sheet.rows[next.start - 1] ?? []).every(isBlank) ? next.start - 1 : next.start;
    sheet.rows.splice(at, 0, [], ...rows);
    return;
  }
  while (sheet.rows.length > 0 && sheet.rows[sheet.rows.length - 1].every(isBlank)) sheet.rows.pop();
  sheet.rows.push([], ...rows);
}

function removeStackedBlock(sheet: Sheet, kind: ArtKind, number: number): void {
  const block = stackedBlocks(sheet, kind).find((candidate) => candidate.number === number);
  if (!block) return;
  const start = block.start > 0 && (sheet.rows[block.start - 1] ?? []).every(isBlank) ? block.start - 1 : block.start;
  sheet.rows.splice(start, block.end - start);
}

// -------------------------------------------------------------------------------------- map layouts

/** The hand-drawn layout of a map as the game reads it, or undefined when the map has no layout sheet. */
export function getLayout(workbook: Workbook, number: number): Layout | undefined {
  const unit = parseWorkbook(workbook).units.find((candidate) => candidate.id === gridId(number));
  if (!unit) return undefined;
  if (!unit.definition) {
    throw new WorkbookEditError(`The layout of map ${number} in ${unit.sheetName} cannot be read: ${unit.issues[0]?.message ?? "unknown problem"}`);
  }
  const grid = unit.definition as GridDefinition;
  const numberOf = (id: string) => Number(id.slice(id.lastIndexOf("-") + 1));
  return {
    startX: grid.playerStart.x,
    startY: grid.playerStart.y,
    grid: grid.cells.map((line) => line.map(numberOf)),
    placements: grid.placements.map((placement) => ({
      type: placement.definitionId.startsWith("enemy") ? "enemy" : "item",
      no: numberOf(placement.definitionId),
      x: placement.x,
      y: placement.y,
    })),
  };
}

/** Draws the layout of a map in its map-NNN sheet, adding the sheet when it is missing. Notes and comments above the grid are kept. */
export function setLayout(workbook: Workbook, number: number, layout: Layout): void {
  checkNumber(number, "Map numbers");
  const width = layout.grid[0]?.length ?? 0;
  if (width === 0 || layout.grid.length === 0) throw new WorkbookEditError("The grid is empty.");
  if (width > MAX_MAP_SIZE || layout.grid.length > MAX_MAP_SIZE) throw new WorkbookEditError(`The largest map is ${MAX_MAP_SIZE}×${MAX_MAP_SIZE}.`);
  layout.grid.forEach((line, y) => {
    if (line.length !== width) throw new WorkbookEditError(`Grid row ${y} has ${line.length} tiles, but the first row has ${width}.`);
  });
  let sheet = workbook.sheets.find((candidate) => numberedSheet(candidate.name, "map") === number);
  if (!sheet) {
    sheet = {
      name: gridSheetName(number),
      rows: [
        ["startX", undefined, "プレイヤーが始まる列（0から数える）"],
        ["startY", undefined, "プレイヤーが始まる行（0から数える）"],
        ["# グリッドにはタイル番号を書きます。A列と [grid] の行は0から始まる座標です。"],
      ],
    };
    insertSheet(workbook, sheet, "map", number, (candidate) => sameName(candidate.name, LIST_SHEETS.map));
  }
  setField(sheet, "startX", layout.startX);
  setField(sheet, "startY", layout.startY);
  const sections = [...readSheetLayout(sheet).sections.values()].map((section) => section.row);
  const first = Math.min(...sections, sheet.rows.length);
  sheet.rows.splice(
    first,
    sheet.rows.length - first,
    ["[grid]", ...Array.from({ length: width }, (_, x) => x)],
    ...layout.grid.map((line, y): Row => [y, ...line]),
    [],
    ["[placements]"],
    ["type", "no", "x", "y"],
    ...layout.placements.map((placement): Row => [placement.type, placement.no, placement.x, placement.y]),
  );
}

// ------------------------------------------------------------------------------------- text formats

/**
 * A drawing as text: optional "size N" and "frameRate N" lines, then each frame as rows of keys, frames
 * separated by a blank line. "." is a transparent pixel. Keys are one character each, unless a row
 * separates them with spaces, which keys longer than one character need. Lines starting with # are comments.
 */
export function formatDrawing(drawing: Drawing): string {
  const wide = drawing.frames.some((frame) => frame.some((line) => line.some((key) => key !== undefined && key.length > 1)));
  const lines = [`size ${drawing.size}`];
  if (drawing.directions) lines.push("directions 8");
  if (framesPerFacing(drawing) > 1 && drawing.frameRate !== undefined) lines.push(`frameRate ${drawing.frameRate}`);
  for (const frame of drawing.frames) {
    lines.push("");
    for (let y = 0; y < drawing.size; y += 1) {
      const keys = Array.from({ length: drawing.size }, (_, x) => frame[y]?.[x] ?? ".");
      lines.push(keys.join(wide ? " " : ""));
    }
  }
  return `${lines.join("\n")}\n`;
}

export function parseDrawing(text: string): Drawing {
  let size: number | undefined;
  let frameRate: number | undefined;
  let directions: 8 | undefined;
  const frames: string[][][] = [];
  let current: string[][] | undefined;
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trimEnd();
    if (line.trim().startsWith("#")) return;
    if (line.trim() === "") {
      current = undefined;
      return;
    }
    const field = /^(size|framerate|directions)\s+(\S+)$/i.exec(line.trim());
    if (field && frames.length === 0 && !current) {
      const value = Number(field[2]);
      if (!Number.isInteger(value)) throw new WorkbookEditError(`Line ${index + 1}: ${field[1]} must be a whole number.`);
      if (field[1].toLowerCase() === "size") size = value;
      else if (field[1].toLowerCase() === "directions") {
        if (value !== 8) throw new WorkbookEditError("Use directions 8 for directional drawings.");
        directions = value;
      } else frameRate = value;
      return;
    }
    if (!current) {
      current = [];
      frames.push(current);
    }
    current.push(/\s/.test(line.trim()) ? line.trim().split(/\s+/) : [...line.trim()]);
  });
  if (frames.length === 0) throw new WorkbookEditError("The drawing has no rows of pixels.");
  const widest = Math.max(...frames.flatMap((frame) => [frame.length, ...frame.map((line) => line.length)]));
  const drawing: Drawing = {
    size: size ?? Math.max(widest, MIN_ART_SIZE),
    ...(directions && { directions }),
    ...(frameRate !== undefined ? { frameRate } : {}),
    frames: frames.map((frame) => frame.map((line) => line.map((key) => (key === "." ? undefined : key)))),
  };
  checkDrawing(drawing);
  return drawing;
}

/** A layout as text: "startX N" and "startY N" lines, a "grid" line followed by rows of tile numbers, and a "placements" line followed by "type no x y" rows. */
export function formatLayout(layout: Layout): string {
  return [
    `startX ${layout.startX}`,
    `startY ${layout.startY}`,
    "",
    "grid",
    ...layout.grid.map((line) => line.join(" ")),
    "",
    "placements",
    ...layout.placements.map((placement) => `${placement.type} ${placement.no} ${placement.x} ${placement.y}`),
    "",
  ].join("\n");
}

export function parseLayout(text: string): Layout {
  const layout: Layout = { startX: -1, startY: -1, grid: [], placements: [] };
  let section: "grid" | "placements" | undefined;
  const whole = (value: string, line: number) => {
    const number = Number(value);
    if (!Number.isInteger(number) || number < 0) throw new WorkbookEditError(`Line ${line}: "${value}" is not a whole number.`);
    return number;
  };
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) return;
    const words = line.split(/\s+/);
    const head = words[0].toLowerCase();
    if (head === "startx" || head === "starty") {
      if (words.length !== 2) throw new WorkbookEditError(`Line ${index + 1}: write ${words[0]} and one number.`);
      if (head === "startx") layout.startX = whole(words[1], index + 1);
      else layout.startY = whole(words[1], index + 1);
    } else if (head === "grid" || head === "placements") {
      section = head;
    } else if (section === "grid") {
      layout.grid.push(words.map((word) => whole(word, index + 1)));
    } else if (section === "placements") {
      if (words.length !== 4 || (words[0] !== "enemy" && words[0] !== "item")) {
        throw new WorkbookEditError(`Line ${index + 1}: a placement is "enemy" or "item", then its number, x, and y.`);
      }
      layout.placements.push({ type: words[0], no: whole(words[1], index + 1), x: whole(words[2], index + 1), y: whole(words[3], index + 1) });
    } else {
      throw new WorkbookEditError(`Line ${index + 1}: expected startX, startY, grid, or placements.`);
    }
  });
  if (layout.startX < 0 || layout.startY < 0) throw new WorkbookEditError("The layout needs startX and startY lines.");
  if (layout.grid.length === 0) throw new WorkbookEditError("The layout needs a grid line followed by rows of tile numbers.");
  return layout;
}

// ------------------------------------------------------------------------------------------ writing

export interface WriteOptions {
  role: "default" | "override";
  /** Palette colors by key, so pixel cells show their color. */
  palette: Map<string, string>;
  /** Colors of tile numbers, so map layout cells show their tile. */
  tileColors: Map<number, string>;
}

/** Writes a workbook with the look and guards of the shipped workbooks. */
export function writeWorkbook(workbook: Workbook, options: WriteOptions): string {
  return writeFods(workbook, workbookPresentation({ role: options.role, sheets: workbook.sheets, palette: options.palette, tileColors: options.tileColors }));
}

/** Palette colors by key from a workbook's palette sheet. */
export function paletteColors(workbook: Workbook): Map<string, string> {
  return new Map(parseWorkbook(workbook).palette.flatMap((row) => (row.color ? [[row.key, row.color] as const] : [])));
}

/** Tile colors a workbook was written with, read from its Tile_N cell styles. */
export function tileColorsFromStyles(text: string): Map<number, string> {
  const colors = new Map<number, string>();
  for (const match of text.matchAll(/<style:style style:name="Tile_(\d+)"[^>]*><style:table-cell-properties fo:background-color="(#[0-9a-fA-F]{6})"/g)) {
    colors.set(Number(match[1]), match[2].toLowerCase());
  }
  return colors;
}

/** The most common color of the first frame of every tile drawing, by tile number. */
export function tileColorsFromArt(pack: ContentPack): Map<number, string> {
  const colors = new Map<number, string>();
  for (const tile of pack.tiles) {
    const art = pack.art[tile.artKey];
    if (!art) continue;
    const counts = new Map<number, number>();
    for (const line of art.frames[0]) for (const index of line) if (index > 0) counts.set(index, (counts.get(index) ?? 0) + 1);
    const top = [...counts].sort((left, right) => right[1] - left[1] || left[0] - right[0])[0];
    if (top) colors.set(Number(tile.id.slice(tile.id.lastIndexOf("-") + 1)), art.palette[top[0] - 1]);
  }
  return colors;
}

/** IDs of the records, drawings, sounds, and game settings that differ between two resolved packs. */
export function changedRecords(before: ContentPack, after: ContentPack): string[] {
  const entries = (pack: ContentPack) =>
    new Map<string, string>([
      ["game", JSON.stringify([pack.title, pack.entryScenarioId, pack.bgmKey ?? null])],
      ...[...pack.tiles, ...pack.entities, ...pack.maps, ...pack.scenarios].map((record): [string, string] => [record.id, JSON.stringify(record)]),
      ...Object.entries(pack.art).map(([key, art]): [string, string] => [`${key}-art`, JSON.stringify(art)]),
      ...Object.entries(pack.audio).map(([key, source]): [string, string] => [`sound ${key}`, JSON.stringify(source)]),
    ]);
  const left = entries(before);
  const right = entries(after);
  return [...new Set([...left.keys(), ...right.keys()])].filter((id) => left.get(id) !== right.get(id)).sort();
}

// ---------------------------------------------------------------------------------------- utilities

function sameName(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

function findSheet(workbook: Workbook, name: string): Sheet | undefined {
  return workbook.sheets.find((sheet) => sameName(sheet.name, name));
}

function requireSheet(workbook: Workbook, name: string): Sheet {
  const sheet = findSheet(workbook, name);
  if (!sheet) throw new WorkbookEditError(`The workbook has no "${name}" sheet.`);
  return sheet;
}

function checkNumber(number: number, what: string): void {
  if (!Number.isInteger(number) || number < 1 || number > MAX_RECORD_NUMBER) throw new WorkbookEditError(`${what} run from 1 to ${MAX_RECORD_NUMBER} (found ${number}).`);
}

/** The number of a sheet named like map-001 or enemy-art-4 for the given prefix, or undefined. */
function numberedSheet(name: string, prefix: string): number | undefined {
  const match = new RegExp(`^${prefix}[-_ ]?(\\d{1,6})$`, "i").exec(name.trim());
  return match ? Number(match[1]) : undefined;
}

/** Puts a new numbered sheet among the sheets of the same prefix in number order, or after the last sheet `anchor` accepts. */
function insertSheet(workbook: Workbook, sheet: Sheet, prefix: string, number: number, anchor: (sheet: Sheet) => boolean): void {
  const siblings = workbook.sheets.flatMap((candidate, index) => {
    const found = numberedSheet(candidate.name, prefix);
    return found === undefined ? [] : [{ index, number: found }];
  });
  const higher = siblings.find((sibling) => sibling.number > number);
  if (higher) {
    workbook.sheets.splice(higher.index, 0, sheet);
    return;
  }
  const last = siblings.length > 0 ? siblings[siblings.length - 1].index : workbook.sheets.map(anchor).lastIndexOf(true);
  workbook.sheets.splice(last === -1 ? workbook.sheets.length : last + 1, 0, sheet);
}

function readHeader(sheet: Sheet): Header {
  for (let row = 0; row < sheet.rows.length; row += 1) {
    const cells = sheet.rows[row] ?? [];
    if (cells.every(isBlank) || (typeof cells[0] === "string" && cells[0].trim().startsWith("#"))) continue;
    const labels = cells.map((value) => (isBlank(value) ? "" : String(value).trim().toLowerCase()));
    while (labels.length > 0 && labels[labels.length - 1] === "") labels.pop();
    return { row, labels };
  }
  throw new WorkbookEditError(`The ${sheet.name} sheet has no header row.`);
}

function column(header: Header, sheet: Sheet, name: string): number {
  const index = header.labels.indexOf(name.trim().toLowerCase());
  if (index === -1) throw new WorkbookEditError(`"${name}" is not a column of the ${sheet.name} sheet. Add it first with the column command.`);
  return index;
}

function isDataRow(cells: Row): boolean {
  return !cells.every(isBlank) && !(typeof cells[0] === "string" && cells[0].trim().startsWith("#"));
}

function findDataRow(sheet: Sheet, header: Header, matches: (cells: Row) => boolean): number | undefined {
  for (let row = header.row + 1; row < sheet.rows.length; row += 1) {
    if (isDataRow(sheet.rows[row]) && matches(sheet.rows[row])) return row;
  }
  return undefined;
}

/** Where a new row goes: before the first data row that `after` accepts, or after the last row with values. */
function insertionRow(sheet: Sheet, header: Header, after: (cells: Row) => boolean): number {
  let last = header.row;
  for (let row = header.row + 1; row < sheet.rows.length; row += 1) {
    if (!isDataRow(sheet.rows[row])) continue;
    if (after(sheet.rows[row])) return row;
    last = row;
  }
  return last + 1;
}

function setCell(cells: Row, index: number, value: CellValue | undefined): void {
  const cleared = value === undefined || value === "";
  if (cleared && index >= cells.length) return;
  while (cells.length <= index) cells.push(undefined);
  cells[index] = cleared ? undefined : value;
}

function trimRow(cells: Row): Row {
  while (cells.length > 0 && isBlank(cells[cells.length - 1])) cells.pop();
  return cells;
}

function insertColumns(sheet: Sheet, index: number, labels: string[], headerRow: number): void {
  for (const cells of sheet.rows) if (cells.length > index) cells.splice(index, 0, ...new Array<undefined>(labels.length));
  labels.forEach((label, offset) => setCell(sheet.rows[headerRow], index + offset, label));
}

function pairColumns(labels: string[], kind: "enemy" | "item"): Array<{ no: number; weight: number }> {
  const pairs: Array<{ no: number; weight: number }> = [];
  labels.forEach((label, index) => {
    if (label === kind && labels[index + 1] === "weight") pairs.push({ no: index, weight: index + 1 });
  });
  return pairs;
}

/** Adds enemy or item columns, each with its weight column, until the floors sheet has `count` pairs of them. */
function ensurePairs(sheet: Sheet, kind: "enemy" | "item", count: number): void {
  const header = readHeader(sheet);
  const pairs = pairColumns(header.labels, kind);
  if (pairs.length >= count) return;
  const counter = header.labels.indexOf(kind === "enemy" ? "enemies" : "items");
  const after = pairs.length > 0 ? pairs[pairs.length - 1].weight : counter;
  if (after === -1) throw new WorkbookEditError(`The floors sheet has no ${kind === "enemy" ? "enemies" : "items"} column.`);
  insertColumns(sheet, after + 1, Array.from({ length: count - pairs.length }, () => [kind, "weight"]).flat(), header.row);
}

/** The name in a record's list row, for labels of new drawings. */
function recordName(workbook: Workbook, kind: ArtKind, number: number): string | undefined {
  const sheet = findSheet(workbook, LIST_SHEETS[kind]);
  if (!sheet) return undefined;
  const header = readHeader(sheet);
  const no = header.labels.indexOf("no");
  const name = header.labels.indexOf("name");
  if (no === -1 || name === -1) return undefined;
  const row = findDataRow(sheet, header, (cells) => toInteger(cells[no]) === number);
  const value = row === undefined ? undefined : sheet.rows[row][name];
  return isBlank(value) ? undefined : String(value).trim();
}
