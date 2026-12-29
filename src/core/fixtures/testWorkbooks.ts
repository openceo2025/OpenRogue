import { loadGameContent, type LoadedGameContent } from "../content";
import { writeFods, type CellValue, type Sheet } from "../workbook/fods";
import {
  artSheetName,
  gridSheetName,
  LIST_COLUMNS,
  LIST_KINDS,
  LIST_SHEETS,
  REQUIRED_COLUMNS,
  type ArtKind,
  type ListKind,
} from "../workbook/records";
import type { WorkbookSource } from "../workbook/resolve";

export type Row = Array<CellValue | undefined>;
export type Fields = Record<string, CellValue | undefined>;

/**
 * A 5×5 room: walls around the edge, the player start at (1, 1), and the portal goal at (3, 3).
 * Tile numbers: 1 floor, 2 wall, 3 portal.
 */
export const SMALL_GRID = [
  [2, 2, 2, 2, 2],
  [2, 1, 1, 1, 2],
  [2, 1, 1, 1, 2],
  [2, 1, 1, 3, 2],
  [2, 2, 2, 2, 2],
];

/** Colors of the test palette sheet. */
export const TEST_PALETTE: Record<string, string> = { k: "#000000", g: "#33cc55" };

/** Two 4×4 frames; each string is a pixel row with one palette key per character and "." for transparent. */
export const TEST_FRAMES = [
  ["kggk", "g..g", "gggg", ".kk."],
  ["....", "kggk", "gggg", "k..k"],
];

export interface FloorRow {
  scenario: number;
  floor: number;
  map: number;
  enemies?: number;
  enemySpawns?: Array<[number, number]>;
  items?: number;
  itemSpawns?: Array<[number, number]>;
  spawnTurns?: number;
  spawnCap?: number;
  dropRate?: number;
}

export interface GridSpec {
  startX?: number;
  startY?: number;
  grid?: number[][];
  placements?: Row[];
}

export interface ArtSpec {
  frames: string[][];
  size?: number;
  frameRate?: number;
  /** Draw in the stacked sheet, such as item-art, instead of a sheet of its own. */
  stacked?: boolean;
}

/** A workbook described as records; bookSheets turns it into the sheets of workbook format version 4. */
export interface TestBook {
  version?: CellValue;
  game?: Fields;
  scenarios: Map<number, Fields>;
  maps: Map<number, Fields>;
  players: Map<number, Fields>;
  enemies: Map<number, Fields>;
  items: Map<number, Fields>;
  tiles: Map<number, Fields>;
  floors: FloorRow[];
  grids: Map<number, GridSpec>;
  palette: Map<string, string>;
  /** Drawings keyed like "enemy-1". */
  art: Map<string, ArtSpec>;
  extraSheets: Sheet[];
}

export const player = (fields: Fields = {}): Fields => ({
  name: "Hero",
  maxHp: 10,
  attack: 4,
  defense: 1,
  hpPerLevel: 3,
  attackPerLevel: 1,
  defensePerLevel: 0,
  regen: 0,
  ...fields,
});
export const enemy = (fields: Fields = {}): Fields => ({ name: "Slime", maxHp: 3, attack: 2, defense: 0, ai: "chaser", speed: 1, exp: 5, ...fields });
export const herb = (fields: Fields = {}): Fields => ({ name: "Herb", effect: "heal", amount: 4, ...fields });
export const weapon = (attack: number, fields: Fields = {}): Fields => ({ name: "Sword", category: "weapon", attack, ...fields });
export const armor = (defense: number, fields: Fields = {}): Fields => ({ name: "Shield", category: "armor", defense, ...fields });
export const tile = (name: string, blocks: boolean): Fields => ({ name, blocks });
export const fixedMap = (name = "Test Map"): Fields => ({ name, generator: "fixed" });
export const roomsMap = (fields: Fields = {}): Fields => ({ name: "Test Rooms", generator: "rooms", width: 24, height: 16, rooms: 4, floorTile: 1, wallTile: 2, ...fields });
export const scenario = (fields: Fields = {}): Fields => ({ name: "Scenario", objective: "Exit", player: 1, goalTile: 3, ...fields });

/** The layout of SMALL_GRID with a slime at (2, 1) and a herb at (1, 2), unless options say otherwise. */
export const smallGrid = (options: GridSpec = {}): GridSpec => ({
  startX: 1,
  startY: 1,
  grid: SMALL_GRID,
  placements: [
    ["enemy", 1, 2, 1],
    ["item", 1, 1, 2],
  ],
  ...options,
});

/** A one-floor test game on SMALL_GRID with a slime and a herb, and no random spawns. */
export function defaultTestBook(): TestBook {
  return {
    version: 4,
    game: { title: "Test Game", startScenario: 1, seItem: "item.wav" },
    scenarios: new Map([[1, scenario()]]),
    maps: new Map([[1, fixedMap()]]),
    players: new Map([[1, player()]]),
    enemies: new Map([[1, enemy()]]),
    items: new Map([[1, herb()]]),
    tiles: new Map([
      [1, tile("Floor", false)],
      [2, tile("Wall", true)],
      [3, tile("Portal", false)],
    ]),
    floors: [{ scenario: 1, floor: 1, map: 1 }],
    grids: new Map([[1, smallGrid()]]),
    palette: new Map(Object.entries(TEST_PALETTE)),
    art: new Map(),
    extraSheets: [],
  };
}

/** An override workbook with nothing in it yet. */
export function emptyBook(): TestBook {
  return {
    scenarios: new Map(),
    maps: new Map(),
    players: new Map(),
    enemies: new Map(),
    items: new Map(),
    tiles: new Map(),
    floors: [],
    grids: new Map(),
    palette: new Map(),
    art: new Map(),
    extraSheets: [],
  };
}

/** Applies changes to a book, the default test book unless another is given. */
export function withChanges(changes: (book: TestBook) => void, base: TestBook = defaultTestBook()): TestBook {
  changes(base);
  return base;
}

/** Adds tile 4 (Moss), map 2 (a hand-drawn side room built from it), and scenario 2 on that map. */
export function addSideRoom(book: TestBook, options: { startX?: number } = {}): TestBook {
  book.tiles.set(4, tile("Moss", false));
  book.maps.set(2, fixedMap("Side Room"));
  book.grids.set(2, {
    startX: options.startX ?? 1,
    startY: 1,
    grid: [
      [2, 2, 2, 2],
      [2, 4, 3, 2],
      [2, 2, 2, 2],
    ],
    placements: [],
  });
  book.scenarios.set(2, scenario());
  book.floors.push({ scenario: 2, floor: 1, map: 2 });
  return book;
}

function listOf(book: TestBook, kind: ListKind): Map<number, Fields> {
  const lists: Record<ListKind, Map<number, Fields>> = {
    scenario: book.scenarios,
    map: book.maps,
    player: book.players,
    enemy: book.enemies,
    item: book.items,
    tile: book.tiles,
    trap: new Map(), music: new Map(), sound: new Map(),
  };
  return lists[kind];
}

export function bookSheets(book: TestBook): Sheet[] {
  const sheets: Sheet[] = [];
  if (book.version !== undefined) {
    sheets.push({ name: "workbook", rows: [["format", "open-rogue-workbook"], ["version", book.version]] });
  }
  if (book.game) sheets.push({ name: "game", rows: Object.entries(book.game).map(([key, value]): Row => [key, value]) });
  for (const kind of LIST_KINDS) {
    const records = listOf(book, kind);
    if (records.size > 0) sheets.push(listSheet(kind, records));
  }
  if (book.floors.length > 0) sheets.push(floorsSheet(book.floors));
  for (const [number, spec] of book.grids) sheets.push(gridSheet(number, spec));
  if (book.palette.size > 0) sheets.push({ name: "palette", rows: [["key", "color"], ...[...book.palette].map(([key, color]): Row => [key, color])] });
  sheets.push(...artSheets(book.art), ...book.extraSheets);
  return sheets;
}

/**
 * A list sheet with the columns in their usual order: required columns always, other known columns
 * when a record uses them, and unknown field names last.
 */
function listSheet(kind: ListKind, records: Map<number, Fields>): Sheet {
  const used = new Set<string>();
  for (const fields of records.values()) {
    for (const [key, value] of Object.entries(fields)) if (value !== undefined) used.add(key);
  }
  const known = LIST_COLUMNS[kind].filter((column) => REQUIRED_COLUMNS[kind].includes(column) || used.has(column));
  const columns = [...known, ...[...used].filter((key) => !LIST_COLUMNS[kind].includes(key))];
  return {
    name: LIST_SHEETS[kind],
    rows: [columns, ...[...records].map(([number, fields]): Row => columns.map((column) => (column === "no" ? number : fields[column])))],
  };
}

/**
 * The floors sheet: scenario, floor, map, enemies, enemy and weight pairs, items, item and weight pairs (columns A–D, then E onward).
 * When a row sets natural spawns, spawnTurns and spawnCap come right after map.
 */
function floorsSheet(rows: FloorRow[]): Sheet {
  const enemyPairs = Math.max(1, ...rows.map((row) => row.enemySpawns?.length ?? 0));
  const itemPairs = Math.max(1, ...rows.map((row) => row.itemSpawns?.length ?? 0));
  const drops = rows.some(row => row.dropRate !== undefined);
  const natural = rows.some((row) => row.spawnTurns !== undefined || row.spawnCap !== undefined);
  const pairs = (spawns: Array<[number, number]> | undefined, count: number): Row =>
    Array.from({ length: count }, (_, index) => spawns?.[index] ?? [undefined, undefined]).flat();
  return {
    name: "floors",
    rows: [
      [
        "scenario",
        "floor",
        "map",
        ...(drops ? ["dropRate"] : []),
        ...(natural ? ["spawnTurns", "spawnCap"] : []),
        "enemies",
        ...Array.from({ length: enemyPairs }, () => ["enemy", "weight"]).flat(),
        "items",
        ...Array.from({ length: itemPairs }, () => ["item", "weight"]).flat(),
      ],
      ...rows.map((row): Row => [
        row.scenario,
        row.floor,
        row.map,
        ...(drops ? [row.dropRate] : []),
        ...(natural ? [row.spawnTurns, row.spawnCap] : []),
        row.enemies ?? 0,
        ...pairs(row.enemySpawns, enemyPairs),
        row.items ?? 0,
        ...pairs(row.itemSpawns, itemPairs),
      ]),
    ],
  };
}

/** A map-NNN sheet: startX on row 1, startY on row 2, [grid] on row 3, then the grid and [placements]. */
function gridSheet(number: number, spec: GridSpec): Sheet {
  const grid = spec.grid ?? SMALL_GRID;
  return {
    name: gridSheetName(number),
    rows: [
      ["startX", spec.startX ?? 1],
      ["startY", spec.startY ?? 1],
      ["[grid]", ...grid[0].map((_, x) => x)],
      ...grid.map((line, y): Row => [y, ...line]),
      [],
      ["[placements]"],
      ["type", "no", "x", "y"],
      ...(spec.placements ?? []),
    ],
  };
}

function pixelRow(line: string | undefined, size: number): Row {
  return Array.from({ length: size }, (_, x) => {
    const key = line?.[x];
    return key === undefined || key === "." ? undefined : key;
  });
}

/**
 * Drawings: a stacked sheet per kind (size on row 1, then a marker row and pixel rows per record), and
 * a sheet per drawing that is not stacked (size, frames, and optional frameRate fields, then [frames]).
 */
function artSheets(art: Map<string, ArtSpec>): Sheet[] {
  const stacked = new Map<ArtKind, Row[]>();
  const sheets: Sheet[] = [];
  for (const [key, spec] of art) {
    const [kind, numberText] = key.split("-") as [ArtKind, string];
    const number = Number(numberText);
    const size = spec.size ?? 4;
    if (spec.stacked) {
      const rows = stacked.get(kind) ?? [["size", size]];
      rows.push([`[${kind} ${number}]`], ...spec.frames[0].map((line, y): Row => [y, undefined, ...pixelRow(line, size)]));
      stacked.set(kind, rows);
      continue;
    }
    sheets.push({
      name: artSheetName(kind, number),
      rows: [
        ["size", size],
        ["frames", spec.frames.length],
        ...(spec.frameRate !== undefined ? [["frameRate", spec.frameRate] as Row] : []),
        ["[frames]"],
        ...Array.from({ length: Math.max(...spec.frames.map((frame) => frame.length)) }, (_, y): Row => [
          y,
          undefined,
          ...spec.frames.flatMap((frame, index) => [...(index > 0 ? [undefined] : []), ...pixelRow(frame[y], size)]),
        ]),
      ],
    });
  }
  return [...[...stacked].map(([kind, rows]) => ({ name: artSheetName(kind), rows })), ...sheets];
}

export function workbookSource(sheets: Sheet[], role: "default" | "override" = "default"): WorkbookSource {
  return { text: writeFods({ sheets }), source: `${role}.fods`, baseUrl: `/${role}/` };
}

/** The book saved through LibreOffice Calc as src/core/workbook/fixtures/libreoffice-saved.fods. */
export function libreOfficeFixtureBook(): TestBook {
  return withChanges((book) => {
    book.extraSheets.push({ name: "README", rows: [["Unit test workbook re-saved by LibreOffice Calc."]] });
    book.items.set(2, weapon(3, { critical: 5, description: "A trusty blade." }));
    book.players.set(1, player({ weapon: 2 }));
    book.maps.set(2, roomsMap());
    book.floors = [
      { scenario: 1, floor: 1, map: 1, enemies: 1, enemySpawns: [[1, 3]], items: 1, itemSpawns: [[1, 2], [2, 1]] },
      { scenario: 1, floor: 2, map: 2, enemies: 2, enemySpawns: [[1, 1]], items: 1, itemSpawns: [[1, 1]] },
    ];
    book.art.set("enemy-1", { frames: TEST_FRAMES, frameRate: 3 });
    book.art.set("item-1", { frames: [TEST_FRAMES[0]], stacked: true });
  });
}

/** Loads content through the real .fods writer, reader, and resolver. */
export function loadTestContent(options: { defaults?: TestBook | Sheet[]; override?: TestBook | Sheet[] } = {}): LoadedGameContent {
  const sheetsOf = (source: TestBook | Sheet[]) => (Array.isArray(source) ? source : bookSheets(source));
  return loadGameContent(
    workbookSource(sheetsOf(options.defaults ?? defaultTestBook())),
    options.override ? workbookSource(sheetsOf(options.override), "override") : undefined,
  );
}
