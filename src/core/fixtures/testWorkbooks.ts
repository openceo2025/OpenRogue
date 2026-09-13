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

export function defaultTestSheets(): Sheet[] {
  return [
    sheet("workbook", [
      ["format", "open-rogue-workbook"],
      ["version", 1],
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
    sheet("player-001", [
      ["name", "Hero"],
      ["image", "hero.svg"],
      ["maxHp", 10],
      ["attack", 4],
      ["defense", 1],
    ]),
    enemySheet(),
    sheet("item-001", [
      ["name", "Herb"],
      ["image", "herb.svg"],
      ["effect", "heal"],
      ["amount", 4],
    ]),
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

/** enemy-001 with fields in the order name, image, maxHp, attack, defense, ai (rows 1–6). */
export function enemySheet(fields: Record<string, CellValue> = {}): Sheet {
  const base: Record<string, CellValue> = { name: "Slime", image: "slime.svg", maxHp: 3, attack: 2, defense: 0, ai: "chaser" };
  return sheet(
    "enemy-001",
    Object.entries({ ...base, ...fields }).map(([key, value]) => [key, value]),
  );
}

/** map-001 with fields name, startX, startY on rows 1–3 and the grid starting on row 5. */
export function mapSheet(
  options: { grid?: number[][]; startX?: number; startY?: number; placements?: Row[] } = {},
): Sheet {
  const {
    grid = SMALL_GRID,
    startX = 1,
    startY = 1,
    placements = [
      ["enemy", 1, 2, 1],
      ["item", 1, 1, 2],
    ],
  } = options;
  return sheet("map-001", [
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

export function scenarioSheet(spawns?: Row[]): Sheet {
  return sheet("scenario-001", [
    ["name", "Scenario"],
    ["objective", "Exit"],
    ["map", 1],
    ["player", 1],
    ["goalTile", 3],
    ...(spawns ? [["[spawns]"], ["board", "count"], ...spawns] : []),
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
    sheet("scenario-002", [
      ["name", "Side Room"],
      ["objective", "Exit"],
      ["map", 2],
      ["player", 1],
      ["goalTile", 3],
    ]),
  ];
}

/** Loads content through the real .fods writer, reader, and resolver. */
export function loadTestContent(options: { defaults?: Sheet[]; override?: Sheet[] } = {}): LoadedGameContent {
  return loadGameContent(
    workbookSource(options.defaults ?? defaultTestSheets()),
    options.override ? workbookSource(options.override, "override") : undefined,
  );
}
