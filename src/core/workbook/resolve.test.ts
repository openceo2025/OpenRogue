import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadGameContent } from "../content";
import {
  defaultTestSheets,
  enemySheet,
  itemSheet,
  libreOfficeFixtureSheets,
  loadTestContent,
  mapSheet,
  playerSheet,
  roomsMapSheet,
  scenarioSheet,
  sheet,
  sideRoomSheets,
  SMALL_GRID,
  tileSheet,
  weaponSheet,
  withArt,
  withSheets,
  workbookSource,
} from "../fixtures/testWorkbooks";
import { DefaultWorkbookError, formatWorkbookIssue, resolveWorkbooks } from "./resolve";

describe("default and override workbooks", () => {
  it("reads a workbook re-saved by LibreOffice Calc the same as the original", () => {
    const sheets = libreOfficeFixtureSheets();
    const saved = readFileSync(resolve("src/core/workbook/fixtures/libreoffice-saved.fods"), "utf8");

    const fromLibreOffice = resolveWorkbooks({ text: saved, source: "default.fods", baseUrl: "/default/" });

    expect(saved).toContain("LibreOffice");
    expect(fromLibreOffice).toEqual(resolveWorkbooks(workbookSource(sheets)));
    expect(fromLibreOffice.pack.art["enemy-001"]?.frames).toHaveLength(2);
  });

  it("loads the shipped workbooks without problems, with art for everything the game shows", () => {
    const read = (path: string) => readFileSync(resolve(path), "utf8");
    const { catalog, report } = loadGameContent(
      { text: read("public/content/default/default.fods"), source: "default.fods", baseUrl: "/content/default/" },
      { text: read("public/content/override/override.fods"), source: "override.fods", baseUrl: "/content/override/" },
    );

    expect(report).toEqual({ overrides: [], fallbacks: [], warnings: [] });
    expect(catalog.pack.entryScenarioId).toBe("scenario-001");
    const { pack } = catalog;
    const ids = [...pack.scenarios, ...pack.maps, ...pack.boards, ...pack.entities, ...pack.tiles].map((record) => record.id);
    for (const kind of ["scenario", "map", "board", "player", "enemy", "item", "tile"]) {
      expect(ids.filter((id) => id.startsWith(`${kind}-`))).toHaveLength(100);
    }
    expect(catalog.scenarios.get("scenario-001")?.floors.length).toBeGreaterThanOrEqual(3);
    const sceneKeys = catalog.sceneArtKeys("scenario-001");
    expect(sceneKeys).toContain("player-001");
    expect(sceneKeys.filter((key) => key.startsWith("enemy-")).length).toBeGreaterThanOrEqual(4);
    expect(sceneKeys.filter((key) => !pack.art[key])).toEqual([]);
    expect(pack.art["player-001"].frames.length).toBeGreaterThan(1);
    expect(pack.entities.filter((entity) => entity.item?.category === "weapon").length).toBeGreaterThanOrEqual(3);
    for (const source of Object.values(pack.audio)) expect(existsSync(resolve("public", source.url.slice(1)))).toBe(true);
  });

  it("replaces a default record with a valid override sheet of the same number, art included", () => {
    const { catalog, report } = loadTestContent({ override: [withArt(enemySheet({ attack: 9 }))] });

    expect(report).toEqual({ overrides: ["enemy-001"], fallbacks: [], warnings: [] });
    expect(catalog.entities.get("enemy-001")?.stats?.attack).toBe(9);
    expect(catalog.pack.art["enemy-001"]).toEqual({
      size: 4,
      frameRate: 2,
      palette: ["#000000", "#33cc55"],
      frames: [
        [
          [1, 2, 2, 1],
          [2, 0, 0, 2],
          [2, 2, 2, 2],
          [0, 1, 1, 0],
        ],
        [
          [0, 0, 0, 0],
          [1, 2, 2, 1],
          [2, 2, 2, 2],
          [1, 0, 0, 1],
        ],
      ],
    });
  });

  it("animates art at one loop per second unless frameRate is set, and keeps single frames still", () => {
    const { catalog } = loadTestContent({
      override: [
        withArt(enemySheet(), [TEST_FRAME_A]),
        withArt(itemSheet(), [TEST_FRAME_A, TEST_FRAME_A, TEST_FRAME_A], [["size", 4], ["frameRate", 8]]),
        withArt(tileSheet(1, "Floor", false), [TEST_FRAME_A, TEST_FRAME_A], []),
      ],
    });

    expect(catalog.pack.art["enemy-001"]).toMatchObject({ size: 4, frameRate: 1 });
    expect(catalog.pack.art["enemy-001"].frames).toHaveLength(1);
    expect(catalog.pack.art["item-001"]).toMatchObject({ frameRate: 8 });
    expect(catalog.pack.art["tile-001"]).toMatchObject({ size: 16, frameRate: 2 });
    expect(catalog.pack.art["tile-001"].frames[0][0]).toEqual([1, 2, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(catalog.pack.art["player-001"]).toBeUndefined();
  });

  it("uses the whole default record, art included, when override art has a mistake", () => {
    const defaults = withSheets(defaultTestSheets(), withArt(enemySheet()));
    const broken = withArt(enemySheet({ name: "Angry Slime" }), [["kgxk"]]);

    const { catalog, report } = loadTestContent({ defaults, override: [broken] });

    expect(report.overrides).toEqual([]);
    expect(report.fallbacks[0].issues).toEqual([
      expect.objectContaining({ cell: "E14", message: '"x" is not a key in the [palette] section.' }),
    ]);
    expect(catalog.entities.get("enemy-001")?.name).toBe("Slime");
    expect(catalog.pack.art["enemy-001"].frames).toHaveLength(2);
  });

  it("reports pixels outside the frame size and in column B", () => {
    const override = withArt(enemySheet(), [["kggkg"]]);
    override.rows.push([1, "k"]);

    const { report } = loadTestContent({ override: [override] });

    expect(report.fallbacks[0].issues.map((issue) => `${issue.cell} ${issue.message}`)).toEqual([
      "G14 Frame 1 has a pixel outside its 4×4 area.",
      "B15 Column B of frame 1 must be empty, because pixels start in column C.",
    ]);
  });

  it("uses the whole default record when an override sheet has a mistake, pointing at the cell", () => {
    const { catalog, report } = loadTestContent({ override: [enemySheet({ name: "Angry Slime", attack: "strong" })] });

    expect(report.overrides).toEqual([]);
    expect(report.fallbacks).toHaveLength(1);
    expect(report.fallbacks[0]).toMatchObject({ id: "enemy-001", sheet: "enemy-001" });
    expect(report.fallbacks[0].issues).toEqual([
      expect.objectContaining({ workbook: "override.fods", sheet: "enemy-001", cell: "B3" }),
    ]);
    expect(formatWorkbookIssue(report.fallbacks[0].issues[0])).toBe(
      'override.fods › enemy-001!B3: "attack" must be a whole number from 0 to 999 (found "strong"). Enter a whole number from 0 to 999.',
    );
    expect(catalog.entities.get("enemy-001")).toMatchObject({ name: "Slime", stats: { attack: 2 } });
  });

  it("suggests the intended field name for a misspelled field", () => {
    const override = sheet(
      "enemy-001",
      enemySheet().rows.map((row) => (row[0] === "attack" ? ["atack", 5] : row)),
    );

    const { report } = loadTestContent({ override: [override] });

    const messages = report.fallbacks[0].issues.map((issue) => `${issue.cell ?? "-"} ${issue.message} ${issue.suggestion}`);
    expect(messages).toContain('A3 "atack" is not a field of this sheet. Did you mean "attack"? Rows starting with # are ignored.');
    expect(messages.some((message) => message.includes('The field "attack" is missing'))).toBe(true);
  });

  it("reads weapons and armor, and rejects fields that belong to another item category", () => {
    const { catalog, report } = loadTestContent({
      defaults: [...defaultTestSheets(), weaponSheet(2, 3, { critical: 10, description: "A trusty blade." })],
      override: [weaponSheet(2, 5, { effect: "heal" })],
    });

    expect(catalog.entities.get("item-002")?.item).toEqual({ category: "weapon", attack: 3, critical: 10, description: "A trusty blade." });
    expect(report.fallbacks[0].issues.map((issue) => issue.message)).toEqual(['"effect" is only used by consumable items.']);
  });

  it("does not use a player override whose starting weapon is not a weapon", () => {
    const { catalog, report } = loadTestContent({
      defaults: [...defaultTestSheets(), weaponSheet(2, 3)],
      override: [playerSheet({ name: "Clumsy", weapon: 1 })],
    });

    expect(report.fallbacks[0]).toMatchObject({ id: "player-001" });
    expect(report.fallbacks[0].issues[0]).toMatchObject({ cell: "B9", message: '"Herb" is not a weapon, so the player cannot start with it equipped.' });
    expect(catalog.entities.get("player-001")?.name).toBe("Hero");

    const recategorized = loadTestContent({
      defaults: withSheets(defaultTestSheets(), weaponSheet(2, 3), playerSheet({ weapon: 2 })),
      override: [itemSheet({ name: "Soft Sword" }, "item-002")],
    });
    expect(recategorized.report.fallbacks.map((fallback) => fallback.id)).toEqual(["item-002"]);
    expect(recategorized.report.fallbacks[0].issues[0].message).toContain("makes player-001 unplayable");
  });

  it("ignores override sheets that add new numbers or are not record sheets", () => {
    const { catalog, report } = loadTestContent({
      override: [
        sheet("enemy-007", enemySheet().rows),
        sheet("monsters", [["name", "Bat"]]),
        sheet("_my notes", [["anything goes here"]]),
      ],
    });

    expect(report.overrides).toEqual([]);
    expect(report.warnings.map((warning) => warning.sheet).sort()).toEqual(["enemy-007", "monsters"]);
    expect(report.warnings.find((warning) => warning.sheet === "enemy-007")?.message).toContain(
      "does not exist in the default workbook",
    );
    expect(catalog.entities.has("enemy-007")).toBe(false);
  });

  it("reports references to numbers that do not exist and keeps the default record", () => {
    const { catalog, report } = loadTestContent({ override: [scenarioSheet([[5, 1, 0, 2, 0]])] });

    expect(report.fallbacks[0].issues[0]).toMatchObject({
      cell: "A7",
      message: "map 5 does not exist.",
      suggestion: "Use an existing map number: 1.",
    });
    expect(catalog.scenarios.get("scenario-001")?.floors[0].mapId).toBe("map-001");
  });

  it("accepts record numbers from 1 to 100 only", () => {
    const { report } = loadTestContent({
      override: [sheet("enemy-101", enemySheet().rows), scenarioSheet([[101, 1, 0, 2, 0]])],
    });

    expect(report.warnings).toEqual([
      expect.objectContaining({ sheet: "enemy-101", message: "Record numbers run from 1 to 100, so this sheet was ignored." }),
    ]);
    expect(report.fallbacks[0].issues[0]).toMatchObject({
      cell: "A7",
      message: '"map" must be a whole number from 1 to 100 (found 101).',
    });
  });

  it("checks playability only for the scenario the game starts with and its maps", () => {
    const defaults = [...defaultTestSheets(), ...sideRoomSheets()];
    const blockingMoss = tileSheet(4, "Moss", true);

    const unused = loadTestContent({ defaults, override: [blockingMoss] });
    expect(unused.report).toEqual({ overrides: ["tile-004"], fallbacks: [], warnings: [] });

    const startInSideRoom = sheet("game-001", [
      ["title", "Test Game"],
      ["startScenario", 2],
    ]);
    const used = loadTestContent({ defaults, override: [startInSideRoom, blockingMoss] });
    expect(used.report.overrides).toEqual(["game-001"]);
    expect(used.report.fallbacks.map((fallback) => fallback.id)).toEqual(["tile-004"]);
    expect(used.report.fallbacks[0].issues[0].message).toContain("makes map-002 unplayable");
  });

  it("refuses to start when any default map is unplayable, even one the game does not start with", () => {
    expect.assertions(2);
    try {
      loadTestContent({ defaults: [...defaultTestSheets(), ...sideRoomSheets({ startX: 0 })] });
    } catch (error) {
      expect(error).toBeInstanceOf(DefaultWorkbookError);
      expect((error as DefaultWorkbookError).issues[0]).toMatchObject({ sheet: "map-002", cell: "B2" });
    }
  });

  it("checks the floor and wall tiles of a generated map while it is in use", () => {
    const defaults = withSheets(
      defaultTestSheets(),
      tileSheet(4, "Moss", false),
      roomsMapSheet(2, { floorTile: 4 }),
      scenarioSheet([[2, 1, 0, 2, 0]]),
    );

    expect(loadTestContent({ defaults }).catalog.maps.get("map-002")).toMatchObject({
      kind: "rooms",
      floorTileId: "tile-004",
      wallTileId: "tile-002",
    });
    const { report } = loadTestContent({ defaults, override: [tileSheet(4, "Lava", true)] });
    expect(report.fallbacks.map((fallback) => fallback.id)).toEqual(["tile-004"]);
    expect(report.fallbacks[0].issues[0].message).toContain("makes map-002 unplayable");
  });

  it("does not accept a grid on a generated map", () => {
    const override = sheet("map-001", [...roomsMapSheet(1).rows, ["[grid]"], [0, 2, 2]]);

    const { report } = loadTestContent({ override: [override] });

    expect(report.fallbacks[0].issues.map((issue) => issue.message)).toContain(
      "A map with generator rooms is generated each time, so it cannot have a [grid] section.",
    );
  });

  it("does not use a tile override that would make a default map unplayable", () => {
    const { catalog, report } = loadTestContent({ override: [tileSheet(1, "Lava", true)] });

    expect(report.overrides).toEqual([]);
    expect(report.fallbacks.map((fallback) => fallback.id)).toEqual(["tile-001"]);
    expect(report.fallbacks[0].issues[0].message).toContain("makes map-001 unplayable");
    expect(catalog.tiles.get("tile-001")?.blocks).toBe(false);
  });

  it("uses the default map when an override map leaves the goal unreachable", () => {
    const noGoal = SMALL_GRID.map((line) => line.map((tile) => (tile === 3 ? 1 : tile)));

    const { catalog, report } = loadTestContent({ override: [mapSheet({ grid: noGoal })] });

    expect(report.fallbacks.map((fallback) => fallback.id)).toEqual(["map-001"]);
    expect(report.fallbacks[0].issues[0].message).toContain("makes scenario-001 unplayable");
    const map = catalog.maps.get("map-001");
    expect(map?.kind === "fixed" && map.cells[3][3]).toBe("tile-003");
  });

  it("points map playability problems at the cell to change", () => {
    const { report } = loadTestContent({ override: [mapSheet({ startX: 0 })] });

    expect(report.fallbacks[0].issues[0]).toMatchObject({
      cell: "B2",
      message: 'The player start (0, 1) is on "Wall", which blocks movement.',
    });
  });

  it("keeps override records that work together", () => {
    const openGrid = SMALL_GRID.map((line, y) => line.map((tile, x) => (y === 2 && x === 4 ? 1 : tile)));
    const { report } = loadTestContent({
      override: [withArt(tileSheet(1, "Moss", false)), mapSheet({ grid: openGrid, placements: [] })],
    });

    expect(report).toEqual({ overrides: ["map-001", "tile-001"], fallbacks: [], warnings: [] });
  });

  it("ignores an override workbook that cannot be read", () => {
    const { catalog, report } = loadGameContent(workbookSource(defaultTestSheets()), {
      text: "<office:document",
      source: "override.fods",
      baseUrl: "/override/",
    });

    expect(report.warnings).toHaveLength(1);
    expect(report.warnings[0].message).toContain("The whole override workbook was ignored.");
    expect(catalog.pack.title).toBe("Test Game");
  });

  it("ignores an override workbook made for another format version", () => {
    const { report } = loadTestContent({
      override: [sheet("workbook", [["format", "open-rogue-workbook"], ["version", 2]]), enemySheet({ attack: 9 })],
    });

    expect(report.overrides).toEqual([]);
    expect(report.warnings[0].message).toContain("format version 2");
  });

  it("refuses to start from a default workbook with problems and names the sheet and cell", () => {
    const defaults = withSheets(defaultTestSheets(), enemySheet({ maxHp: 0 }));

    expect.assertions(2);
    try {
      loadTestContent({ defaults });
    } catch (error) {
      expect(error).toBeInstanceOf(DefaultWorkbookError);
      expect((error as DefaultWorkbookError).issues).toEqual([
        expect.objectContaining({ workbook: "default.fods", sheet: "enemy-001", cell: "B2" }),
      ]);
    }
  });
});

const TEST_FRAME_A = ["kggk"];
