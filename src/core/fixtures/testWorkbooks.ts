import { loadGameContent, type LoadedGameContent } from "../content";
import { writeFods, type CellValue, type Sheet } from "../workbook/fods";
import type { WorkbookSource } from "../workbook/resolve";

export type Row = Array<CellValue | undefined>;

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

/** Colors for TEST_FRAMES. */
export const TEST_PALETTE: Record<string, string> = { k: "#000000", g: "#33cc55" };

/** Two 4×4 frames; each string is a pixel row with one palette key per character and "." for transparent. */
export const TEST_FRAMES = [
  ["kggk", "g..g", "gggg", ".kk."],
  ["....", "kggk", "gggg", "k..k"],
];

export function sheet(name: string, rows: Row[]): Sheet {
  return { name, rows };
}

/** A one-floor test game on SMALL_GRID with a slime at (2, 1) and a herb at (1, 2), and no random spawns. */
export function defaultTestSheets(): Sheet[] {
  return [
    sheet("workbook", [
      ["format", "open-rogue-workbook"],
      ["version", 3],
    ]),
    sheet("game-001", [
      ["title", "Test Game"],
      ["startScenario", 1],
      ["seItem", "item.wav"],
    ]),
    tileSheet(1, "Floor", false),
    tileSheet(2, "Wall", true),
    tileSheet(3, "Portal", false),
    playerSheet(),
    enemySheet(),
    itemSheet(),
    boardSheet(1, [["enemy", 1, 1]]),
    boardSheet(2, [["item", 1, 1]]),
    mapSheet(),
    scenarioSheet(),
  ];
}

export function tileSheet(number: number, name: string, blocks: boolean): Sheet {
  return sheet(`tile-00${number}`, [
    ["name", name],
    ["blocks", blocks],
  ]);
}

function recordSheet(name: string, base: Record<string, CellValue>, fields: Record<string, CellValue>): Sheet {
  return sheet(
    name,
    Object.entries({ ...base, ...fields }).map(([key, value]) => [key, value]),
  );
}

/** player-001 with fields in the order name, maxHp, attack, defense, then growth and regen (rows 1–8). */
export function playerSheet(fields: Record<string, CellValue> = {}): Sheet {
  return recordSheet(
    "player-001",
    {
      name: "Hero",
      maxHp: 10,
      attack: 4,
      defense: 1,
      hpPerLevel: 3,
      attackPerLevel: 1,
      defensePerLevel: 0,
      regen: 0,
    },
    fields,
  );
}

/** enemy-001 with fields in the order name, maxHp, attack, defense, ai, speed, exp (rows 1–7). */
export function enemySheet(fields: Record<string, CellValue> = {}, name = "enemy-001"): Sheet {
  return recordSheet(name, { name: "Slime", maxHp: 3, attack: 2, defense: 0, ai: "chaser", speed: 1, exp: 5 }, fields);
}

/** item-001, a consumable herb, with fields in the order name, effect, amount. */
export function itemSheet(fields: Record<string, CellValue> = {}, name = "item-001"): Sheet {
  return recordSheet(name, { name: "Herb", effect: "heal", amount: 4 }, fields);
}

/** A weapon item sheet: name, category, attack, and optional critical. */
export function weaponSheet(number: number, attack: number, fields: Record<string, CellValue> = {}): Sheet {
  return recordSheet(`item-00${number}`, { name: `Sword ${number}`, category: "weapon", attack }, fields);
}

/** An armor item sheet: name, category, defense. */
export function armorSheet(number: number, defense: number): Sheet {
  return recordSheet(`item-00${number}`, { name: `Shield ${number}`, category: "armor", defense }, {});
}

/**
 * Appends pixel art to a record sheet: optional extra fields, then a [palette] table and one
 * [frame] section per frame. Frame rows put a row label in column A and pixels from column C.
 */
export function withArt(target: Sheet, frames: string[][] = TEST_FRAMES, fields: Row[] = [["size", 4]], palette = TEST_PALETTE): Sheet {
  return sheet(target.name, [
    ...target.rows,
    ...fields,
    ["[palette]"],
    ["key", "color"],
    ...Object.entries(palette).map(([key, color]): Row => [key, color]),
    ...frames.flatMap((frame): Row[] => [
      ["[frame]"],
      ...frame.map((line, y): Row => [y, undefined, ...[...line].map((key) => (key === "." ? undefined : key))]),
    ]),
  ]);
}

/** map-001 with fields name, startX, startY on rows 1–3 and the grid starting on row 5. */
export function mapSheet(
  options: { grid?: number[][]; startX?: number; startY?: number; placements?: Row[]; name?: string } = {},
): Sheet {
  const {
    grid = SMALL_GRID,
    startX = 1,
    startY = 1,
    placements = [
      ["enemy", 1, 2, 1],
      ["item", 1, 1, 2],
    ],
    name = "map-001",
  } = options;
  return sheet(name, [
    ["name", "Test Map"],
    ["startX", startX],
    ["startY", startY],
    ["[grid]", ...grid[0].map((_, x) => x)],
    ...grid.map((line, y) => [y, ...line]),
    [],
    ["[placements]"],
    ["type", "no", "x", "y"],
    ...placements,
  ]);
}

export function roomsMapSheet(number: number, fields: Record<string, CellValue> = {}): Sheet {
  return recordSheet(
    `map-00${number}`,
    { name: "Test Rooms", generator: "rooms", width: 24, height: 16, rooms: 4, floorTile: 1, wallTile: 2 },
    fields,
  );
}

/**
 * scenario-001 with name, objective, player, and goalTile on rows 1–4, the [floors] marker on row 5,
 * its header on row 6, and one row per floor from row 7. Each floor row is map, enemyBoard,
 * enemies, itemBoard, items.
 */
export function scenarioSheet(floors: Row[] = [[1, 1, 0, 2, 0]], name = "scenario-001"): Sheet {
  return sheet(name, [
    ["name", "Scenario"],
    ["objective", "Exit"],
    ["player", 1],
    ["goalTile", 3],
    ["[floors]"],
    ["map", "enemyBoard", "enemies", "itemBoard", "items"],
    ...floors,
  ]);
}

export function boardSheet(number: number, entries: Row[]): Sheet {
  return sheet(`board-00${number}`, [["name", `Board ${number}`], ["[entries]"], ["type", "no", "weight"], ...entries]);
}

/** Replaces the sheet with the same name, or appends the sheet when there is none. */
export function withSheets(sheets: Sheet[], ...replacements: Sheet[]): Sheet[] {
  let result = sheets;
  for (const replacement of replacements) {
    result = result.some((candidate) => candidate.name === replacement.name)
      ? result.map((candidate) => (candidate.name === replacement.name ? replacement : candidate))
      : [...result, replacement];
  }
  return result;
}

export function workbookSource(sheets: Sheet[], role: "default" | "override" = "default"): WorkbookSource {
  return { text: writeFods({ sheets }), source: `${role}.fods`, baseUrl: `/${role}/` };
}

/** A side room the test game does not start in: tile-004 (Moss), map-002 built from it, and scenario-002. */
export function sideRoomSheets(options: { startX?: number } = {}): Sheet[] {
  return [
    tileSheet(4, "Moss", false),
    sheet("map-002", [
      ["name", "Side Room"],
      ["startX", options.startX ?? 1],
      ["startY", 1],
      ["[grid]"],
      [0, 2, 2, 2, 2],
      [1, 2, 4, 3, 2],
      [2, 2, 2, 2, 2],
    ]),
    scenarioSheet([[2, 1, 0, 2, 0]], "scenario-002"),
  ];
}

/** The sheets saved through LibreOffice Calc as src/core/workbook/fixtures/libreoffice-saved.fods. */
export function libreOfficeFixtureSheets(): Sheet[] {
  return withSheets(
    [sheet("README", [["Unit test workbook re-saved by LibreOffice Calc."]]), ...defaultTestSheets()],
    withArt(enemySheet()),
    weaponSheet(2, 3, { critical: 5 }),
    playerSheet({ weapon: 2 }),
    roomsMapSheet(2),
    scenarioSheet([
      [1, 1, 1, 2, 1],
      [2, 1, 2, 2, 1],
    ]),
  );
}

/** Loads content through the real .fods writer, reader, and resolver. */
export function loadTestContent(options: { defaults?: Sheet[]; override?: Sheet[] } = {}): LoadedGameContent {
  return loadGameContent(
    workbookSource(options.defaults ?? defaultTestSheets()),
    options.override ? workbookSource(options.override, "override") : undefined,
  );
}
