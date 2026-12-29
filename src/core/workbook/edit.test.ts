import { ART_FACINGS, facingStart, frameLabel, framesPerFacing } from "../directionalArt";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { bookSheets, fixedMap, TEST_FRAMES, withChanges, workbookSource } from "../fixtures/testWorkbooks";
import {
  addColumn,
  changedRecords,
  formatDrawing,
  formatLayout,
  getDrawing,
  getLayout,
  paletteColors,
  parseDrawing,
  parseLayout,
  setDrawing,
  setFloor,
  setLayout,
  setRow,
  tileColorsFromStyles,
  WorkbookEditError,
  writeWorkbook,
  type Drawing,
} from "./edit";
import { parseFods, type Workbook } from "./fods";
import { resolveWorkbooks } from "./resolve";

function testWorkbook(changes: Parameters<typeof withChanges>[0] = () => undefined): Workbook {
  return { sheets: bookSheets(withChanges(changes)) };
}

function packOf(workbook: Workbook) {
  return resolveWorkbooks(workbookSource(workbook.sheets)).pack;
}

const keys = (rows: string[]) => rows.map((line) => [...line].map((key) => (key === "." ? undefined : key)));

describe("editing workbooks", () => {
  it("round-trips eight independent character facings through the sheet, text and runtime", () => {
    const book = testWorkbook();
    const drawing: Drawing = {
      directions: 8, size: 4, frames: Array.from({ length: 8 }, () => TEST_FRAMES.map(keys)).flat(),
    };
    setDrawing(book, "player", 1, drawing);
    expect(getDrawing(book, "player", 1)).toEqual(drawing);
    expect(parseDrawing(formatDrawing(drawing))).toEqual(drawing);
    const art = packOf(book).art["player-001"];
    expect(art.frameRate).toBe(2);
    expect(framesPerFacing(art)).toBe(2);
    expect(ART_FACINGS.map(d => facingStart(art, d))).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);
    expect(frameLabel(drawing, 13)).toBe("東 2 / 2");
    expect(() => setDrawing(book, "item", 1, drawing)).toThrow(/Only players/);
    expect(() => setDrawing(book, "player", 1, { ...drawing, frames: drawing.frames.slice(2) })).toThrow(/8 or 16/);
    const sheet = book.sheets.find(s => s.name === "player-art-001")!;
    sheet.rows.find(row => row[0] === "frames")![1] = 7;
    expect(() => packOf(book)).toThrow(/Eight directions/);
  });

  it("writes the shipped default workbook back with the same content, and a second time byte for byte", () => {
    const text = readFileSync(resolve("public/content/default/default.fods"), "utf8");
    const workbook = parseFods(text, "default.fods");
    const options = { role: "default" as const, palette: paletteColors(workbook), tileColors: tileColorsFromStyles(text) };
    const once = writeWorkbook(workbook, options);
    const twice = writeWorkbook(parseFods(once, "default.fods"), options);

    expect(twice).toBe(once);
    const source = { source: "default.fods", baseUrl: "content/default/" };
    expect(resolveWorkbooks({ text: once, ...source }).pack).toEqual(resolveWorkbooks({ text, ...source }).pack);
  }, 30_000); // Parse and write the complete 255-slot workbook twice.

  it("changes one row and adds a new one in number order", () => {
    const workbook = testWorkbook((book) => book.enemies.set(3, { name: "Bat", maxHp: 2, attack: 1, defense: 0, ai: "wander", speed: 2, exp: 1 }));
    const before = packOf(workbook);

    setRow(workbook, "enemies", 1, { attack: 7 });
    setRow(workbook, "ENEMIES", 2, { name: "Ghost", maxHp: 4, attack: 3, defense: 0, ai: "chaser", speed: 1, exp: 2 });

    const after = packOf(workbook);
    expect(changedRecords(before, after)).toEqual(["enemy-001", "enemy-002"]);
    expect(after.entities.find((entity) => entity.id === "enemy-001")?.stats?.attack).toBe(7);
    const enemies = workbook.sheets.find((sheet) => sheet.name === "enemies");
    expect(enemies?.rows.slice(1).map((row) => row[0])).toEqual([1, 2, 3]);
  });

  it("refuses columns the sheet does not have and changes to the number", () => {
    const workbook = testWorkbook();
    expect(() => setRow(workbook, "enemies", 1, { sneaky: 1 })).toThrow(WorkbookEditError);
    expect(() => setRow(workbook, "enemies", 1, { no: 2 })).toThrow(/cannot be changed/);
    expect(() => setRow(workbook, "enemies", 256, { attack: 1 })).toThrow(/1 to 255/);
  });

  it("adds a column before note and keeps every value under its header", () => {
    const workbook = testWorkbook((book) => book.players.set(1, { ...book.players.get(1), note: "the hero" }));

    addColumn(workbook, "players", "bagSize");
    setRow(workbook, "players", 1, { bagSize: 12 });

    const players = workbook.sheets.find((sheet) => sheet.name === "players");
    const header = players?.rows[0] ?? [];
    expect(header.indexOf("bagSize")).toBe(header.indexOf("note") - 1);
    expect(players?.rows[1][header.indexOf("note")]).toBe("the hero");
    expect(packOf(workbook).entities.find((entity) => entity.id === "player-001")?.bagSize).toBe(12);
  });

  it("adds a floor and the enemy and item columns its spawn lists need", () => {
    const workbook = testWorkbook((book) => {
      book.enemies.set(2, { name: "Ghost", maxHp: 4, attack: 3, defense: 0, ai: "chaser", speed: 1, exp: 2 });
      book.floors = [{ scenario: 1, floor: 1, map: 1, enemies: 1, enemySpawns: [[1, 1]] }];
    });

    setFloor(workbook, 1, 2, { cells: { map: 1, enemies: 3, items: 1 }, enemySpawns: [{ no: 1, weight: 5 }, { no: 2, weight: 2 }], itemSpawns: [{ no: 1, weight: 1 }] });
    setFloor(workbook, 1, 1, { enemySpawns: [{ no: 2, weight: 1 }] });

    const floors = packOf(workbook).scenarios[0].floors;
    expect(floors).toHaveLength(2);
    expect(floors[0].enemySpawns).toEqual([{ definitionId: "enemy-002", weight: 1 }]);
    expect(floors[1]).toMatchObject({
      enemies: 3,
      enemySpawns: [
        { definitionId: "enemy-001", weight: 5 },
        { definitionId: "enemy-002", weight: 2 },
      ],
      items: 1,
      itemSpawns: [{ definitionId: "item-001", weight: 1 }],
    });
  });

  it("keeps one-frame drawings in the stacked sheet and moves animated ones to a sheet of their own", () => {
    const workbook = testWorkbook((book) => book.art.set("item-1", { frames: [TEST_FRAMES[0]], stacked: true }));
    const still: Drawing = { size: 4, frames: [keys(["gggg", "g..g", "g..g", "gggg"])] };
    const animated: Drawing = { size: 4, frameRate: 3, frames: [keys(TEST_FRAMES[0]), keys(TEST_FRAMES[1])] };

    setDrawing(workbook, "item", 1, still);
    expect(workbook.sheets.map((sheet) => sheet.name)).not.toContain("item-art-001");
    expect(getDrawing(workbook, "item", 1)).toEqual(still);

    setDrawing(workbook, "item", 1, animated);
    expect(workbook.sheets.map((sheet) => sheet.name)).toContain("item-art-001");
    const stacked = workbook.sheets.find((sheet) => sheet.name === "item-art");
    expect(stacked?.rows.some((row) => row[0] === "[item 1]")).toBe(false);
    expect(getDrawing(workbook, "item", 1)).toEqual(animated);
    expect(packOf(workbook).art["item-001"]).toMatchObject({ frameRate: 3 });

    setDrawing(workbook, "enemy", 1, still);
    expect(getDrawing(workbook, "enemy", 1)).toEqual(still);
  });

  it("refuses drawings that cannot be read back", () => {
    const workbook = testWorkbook();
    expect(() => setDrawing(workbook, "item", 1, { size: 2, frames: [keys(["gg", "gg"])] })).toThrow(/4 to 32/);
    expect(() => setDrawing(workbook, "item", 1, { size: 4, frames: [keys(["ggggg"])] })).toThrow(/larger/);
  });

  it("draws a new map layout in a sheet of its own after the other maps", () => {
    const workbook = testWorkbook((book) => book.maps.set(2, fixedMap("Side Room")));
    const layout = { startX: 1, startY: 1, grid: [[2, 2, 2, 2], [2, 1, 3, 2], [2, 2, 2, 2]], placements: [{ type: "item" as const, no: 1, x: 2, y: 1 }] };

    setLayout(workbook, 2, layout);

    const names = workbook.sheets.map((sheet) => sheet.name);
    expect(names.indexOf("map-002")).toBe(names.indexOf("map-001") + 1);
    expect(getLayout(workbook, 2)).toEqual(layout);
    expect(packOf(workbook).maps.find((map) => map.id === "map-002")).toMatchObject({ kind: "fixed", width: 4, height: 3 });
  });

  it("reads and writes drawings and layouts as text", () => {
    const wide: Drawing = { size: 4, frameRate: 2, frames: [[["k", "gg", undefined, "k"], [], [], []], [["gg"], [], [], ["k"]]] };
    expect(parseDrawing(formatDrawing(wide))).toEqual({
      ...wide,
      frames: wide.frames.map((frame) => Array.from({ length: 4 }, (_, y) => Array.from({ length: 4 }, (__, x) => frame[y]?.[x]))),
    });
    expect(parseDrawing("# a comment\nkg\n.k\n")).toEqual({ size: 4, frames: [[["k", "g"], [undefined, "k"]]] });

    const layout = { startX: 0, startY: 1, grid: [[1, 2], [3, 1]], placements: [{ type: "enemy" as const, no: 4, x: 1, y: 0 }] };
    expect(parseLayout(formatLayout(layout))).toEqual(layout);
    expect(() => parseLayout("grid\n1 1\n")).toThrow(/startX/);
  });
});
