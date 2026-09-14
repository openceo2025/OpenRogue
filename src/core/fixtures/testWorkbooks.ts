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

export function sheet(name: string, rows: Row[]): Sheet {
  return { name, rows };
}

/** A one-floor test game on SMALL_GRID with a slime at (2, 1) and a herb at (1, 2), and no random spawns. */
export function defaultTestSheets(): Sheet[] {
  return [
    sheet("workbook", [
      ["format", "open-rogue-workbook"],
      ["version", 2],
    ]),
    sheet("game-001", [
      ["title", "Test Game"],
      ["startScenario", 1],
      ["systemPortrait", "system.svg"],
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

export function tileSheet(number: number, name: string, blocks: boolean, image = `${name.toLowerCase()}.svg`): Sheet {
  return sheet(`tile-00${number}`, [
    ["name", name],
    ["image", image],
    ["blocks", blocks],
  ]);
}

function recordSheet(name: string, base: Record<string, CellValue>, fields: Record<string, CellValue>): Sheet {
  return sheet(
    name,
    Object.entries({ ...base, ...fields }).map(([key, value]) => [key, value]),
  );
}

/** player-001 with fields in the order name, image, maxHp, attack, defense, then growth and regen. */
export function playerSheet(fields: Record<string, CellValue> = {}): Sheet {
  return recordSheet(
    "player-001",
    {
      name: "Hero",
      image: "hero.svg",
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

/** enemy-001 with fields in the order name, image, maxHp, attack, defense, ai, speed, exp (rows 1–8). */
export function enemySheet(fields: Record<string, CellValue> = {}, name = "enemy-001"): Sheet {
  return recordSheet(
    name,
    { name: "Slime", image: "slime.svg", maxHp: 3, attack: 2, defense: 0, ai: "chaser", speed: 1, exp: 5 },
    fields,
  );
}

export function itemSheet(fields: Record<string, CellValue> = {}, name = "item-001"): Sheet {
  return recordSheet(name, { name: "Herb", image: "herb.svg", effect: "heal", amount: 4 }, fields);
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

/** Loads content through the real .fods writer, reader, and resolver. */
export function loadTestContent(options: { defaults?: Sheet[]; override?: Sheet[] } = {}): LoadedGameContent {
  return loadGameContent(
    workbookSource(options.defaults ?? defaultTestSheets()),
    options.override ? workbookSource(options.override, "override") : undefined,
  );
}
