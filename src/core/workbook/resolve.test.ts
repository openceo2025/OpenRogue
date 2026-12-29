import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadGameContent } from "../content";
import { GameEngine } from "../GameEngine";
import {
  addSideRoom,
  bookSheets,
  defaultTestBook,
  emptyBook,
  type FloorRow,
  enemy,
  fixedMap,
  herb,
  libreOfficeFixtureBook,
  loadTestContent,
  player,
  roomsMap,
  scenario,
  SMALL_GRID,
  smallGrid,
  TEST_FRAMES,
  tile,
  weapon,
  withChanges,
  workbookSource,
} from "../fixtures/testWorkbooks";
import { DefaultWorkbookError, formatWorkbookIssue, resolveWorkbooks } from "./resolve";

const override = (changes: Parameters<typeof withChanges>[0]) => withChanges(changes, emptyBook());

describe("default and override workbooks", () => {
  it("reads a workbook re-saved by LibreOffice Calc the same as the original", () => {
    const saved = readFileSync(resolve("src/core/workbook/fixtures/libreoffice-saved.fods"), "utf8");

    const fromLibreOffice = resolveWorkbooks({ text: saved, source: "default.fods", baseUrl: "/default/" });

    expect(saved).toContain("LibreOffice");
    expect(fromLibreOffice).toEqual(resolveWorkbooks(workbookSource(bookSheets(libreOfficeFixtureBook()))));
    expect(fromLibreOffice.pack.art["enemy-001"]).toMatchObject({ frameRate: 3 });
    expect(fromLibreOffice.pack.art["item-001"]?.frames).toHaveLength(1);
    expect(fromLibreOffice.pack.scenarios[0].floors[0].itemSpawns).toEqual([
      { definitionId: "item-001", weight: 2 },
      { definitionId: "item-002", weight: 1 },
    ]);
  });

  it("loads the shipped workbooks without problems, with art for everything the game shows", () => {
    const read = (path: string) => readFileSync(resolve(path), "utf8");
    const { catalog, report } = loadGameContent(
      { text: read("public/content/default/default.fods"), source: "default.fods", baseUrl: "/content/default/" },
      { text: read("public/content/override/override.fods"), source: "override.fods", baseUrl: "/content/override/" },
    );

    expect(report).toEqual({ overrides: [], fallbacks: [], warnings: [] });
    const { pack } = catalog;
    expect(pack.entryScenarioId).toBe("scenario-001");
    expect(pack.scenarios).toHaveLength(255);
    for (const table of [pack.traps,pack.music,pack.sounds]) expect(table).toHaveLength(255);
    expect(pack.scenarios.every(s=>s.floors.length>0)).toBe(true);
    expect(pack.entities.filter(e=>!pack.art[e.artKey]).map(e=>e.name)).toEqual([]);
    expect(pack.tiles.filter(e=>!pack.art[e.artKey]).map(e=>e.name)).toEqual([]);
    expect(pack.maps).toHaveLength(255);
    expect(pack.tiles).toHaveLength(255);
    for (const kind of ["player", "enemy", "item"]) expect(pack.entities.filter((entity) => entity.kind === kind)).toHaveLength(255);
    expect(catalog.scenarios.get("scenario-001")?.floors.length).toBeGreaterThanOrEqual(3);
    const sceneKeys = catalog.sceneArtKeys("scenario-001");
    expect(sceneKeys).toContain("player-001");
    expect(sceneKeys.filter((key) => key.startsWith("enemy-")).length).toBeGreaterThanOrEqual(4);
    expect(sceneKeys.filter((key) => !pack.art[key])).toEqual([]);
    // The long dungeon: 99 floors, offered on the title screen, and everything in it drawn.
    const shaft = catalog.scenarios.get("scenario-002");
    expect(shaft).toMatchObject({ name: "果てなき縦穴", listed: true });
    expect(shaft?.floors).toHaveLength(99);
    expect(catalog.sceneArtKeys("scenario-002").filter((key) => !pack.art[key])).toEqual([]);
    const actors = new Set(["player-001", "player-002", ...Array.from({ length: 29 }, (_, i) =>
      "enemy-" + String(i + 1).padStart(3, "0"))]);
    for (const id of actors) {
      const art = pack.art[id];
      expect(art.directions, id).toBe(8);
      expect(art.frames, id).toHaveLength(16);
      expect(new Set(art.frames.map(frame => JSON.stringify(frame))).size, id).toBe(16);
    }
    const practice = new GameEngine(catalog, "scenario-003").snapshot();
    expect(practice.bagSize).toBe(new GameEngine(catalog, "scenario-001").snapshot().bagSize);
    expect(practice.bagSize).toBe(20);
    expect(practice.entities.filter(e => e.item?.effect?.type === "fuse")).toHaveLength(2);
    expect(practice.entities.some(e => e.item?.effect?.type === "store")).toBe(true);
    expect(practice.entities.filter(e => e.item?.category === "ammo")).toHaveLength(2);
    expect(pack.entities.filter((entity) => entity.item?.category === "weapon").length).toBeGreaterThanOrEqual(3);
    for (const source of Object.values(pack.audio)) expect(existsSync(resolve("public", source.url.slice(1)))).toBe(true);
  });

  it("replaces a default row and a default drawing independently", () => {
    const { catalog, report } = loadTestContent({
      override: override((book) => {
        book.enemies.set(1, enemy({ attack: 9 }));
        book.art.set("enemy-1", { frames: TEST_FRAMES });
      }),
    });

    expect(report).toEqual({ overrides: ["enemy-001", "enemy-001-art"], fallbacks: [], warnings: [] });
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

    const statsOnly = loadTestContent({
      defaults: withChanges((book) => book.art.set("enemy-1", { frames: TEST_FRAMES })),
      override: override((book) => book.enemies.set(1, enemy({ name: "Big Slime" }))),
    });
    expect(statsOnly.catalog.entities.get("enemy-001")?.name).toBe("Big Slime");
    expect(statsOnly.catalog.pack.art["enemy-001"].frames).toHaveLength(2);
  });

  it("animates drawings once per second unless frameRate is set, and keeps single frames and stacked drawings still", () => {
    const { catalog } = loadTestContent({
      override: override((book) => {
        book.art.set("enemy-1", { frames: [TEST_FRAMES[0]] });
        book.art.set("item-1", { frames: [TEST_FRAMES[0], TEST_FRAMES[1], TEST_FRAMES[0]], frameRate: 8 });
        book.art.set("tile-1", { frames: [["kggk"]], size: 16, stacked: true });
      }),
    });

    expect(catalog.pack.art["enemy-001"]).toMatchObject({ size: 4, frameRate: 1 });
    expect(catalog.pack.art["enemy-001"].frames).toHaveLength(1);
    expect(catalog.pack.art["item-001"]).toMatchObject({ frameRate: 8 });
    expect(catalog.pack.art["item-001"].frames).toHaveLength(3);
    expect(catalog.pack.art["tile-001"]).toMatchObject({ size: 16, frameRate: 1 });
    expect(catalog.pack.art["tile-001"].frames[0][0]).toEqual([1, 2, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(catalog.pack.art["player-001"]).toBeUndefined();
  });

  it("uses the default drawing when an override drawing uses a key the palette does not have", () => {
    const { catalog, report } = loadTestContent({
      defaults: withChanges((book) => book.art.set("enemy-1", { frames: TEST_FRAMES })),
      override: override((book) => book.art.set("enemy-1", { frames: [["kgxk"]] })),
    });

    expect(report.overrides).toEqual([]);
    expect(report.fallbacks).toEqual([
      {
        id: "enemy-001-art",
        sheet: "enemy-art-001",
        issues: [expect.objectContaining({ cell: "E4", message: '"x" is not a key in the palette sheet.' })],
      },
    ]);
    expect(catalog.pack.art["enemy-001"].frames).toHaveLength(2);
  });

  it("reports pixels in the gap between frames and in column B", () => {
    const sheets = bookSheets(override((book) => book.art.set("enemy-1", { frames: [["kggk"]] })));
    const art = sheets.find((sheet) => sheet.name === "enemy-art-001");
    art?.rows[3].push("g");
    art?.rows.push([1, "k"]);

    const { report } = loadTestContent({ override: sheets });

    expect(report.fallbacks[0].issues.map((issue) => `${issue.cell} ${issue.message}`)).toEqual([
      "G4 This cell is in the empty column between frame 1 and frame 2.",
      "B5 Column B of a pixel row must be empty, because pixels start in column C.",
    ]);
  });

  it("reads stacked drawings block by block and ignores blocks of another kind", () => {
    const { catalog, report } = loadTestContent({
      override: [
        {
          name: "item-art",
          rows: [["size", 4], ["[item 1]", "Herb"], [0, undefined, "k", "g", "g", "k"], [], ["[enemy 1]"], [0, undefined, "k"]],
        },
      ],
    });

    expect(report.overrides).toEqual(["item-001-art"]);
    expect(report.warnings).toEqual([expect.objectContaining({ sheet: "item-art", cell: "A5" })]);
    expect(report.warnings[0].message).toContain("only draws item records");
    expect(catalog.pack.art["item-001"].frames[0][0]).toEqual([1, 2, 2, 1]);
  });

  it("uses the default row when an override row has a mistake, pointing at the cell", () => {
    const { catalog, report } = loadTestContent({ override: override((book) => book.enemies.set(1, enemy({ name: "Angry Slime", attack: "strong" }))) });

    expect(report.overrides).toEqual([]);
    expect(report.fallbacks).toHaveLength(1);
    expect(report.fallbacks[0]).toMatchObject({ id: "enemy-001", sheet: "enemies" });
    expect(formatWorkbookIssue(report.fallbacks[0].issues[0])).toBe(
      'override.fods › enemies!D2: "attack" must be a whole number from 0 to 999 (found "strong"). Enter a whole number from 0 to 999.',
    );
    expect(catalog.entities.get("enemy-001")).toMatchObject({ name: "Slime", stats: { attack: 2 } });
  });

  it("ignores a list sheet whose header has an unknown column, and suggests the intended one", () => {
    const row = enemy({ attack: undefined, atack: 5 });

    const { report } = loadTestContent({ override: override((book) => book.enemies.set(1, row)) });

    expect(report.overrides).toEqual([]);
    expect(report.warnings).toEqual([
      expect.objectContaining({
        sheet: "enemies",
        cell: "I1",
        message: '"atack" is not a column of the enemies sheet. The whole enemies sheet was ignored.',
      }),
    ]);
    expect(report.warnings[0].suggestion).toContain('Did you mean "attack"?');
  });

  it("ignores rows that add new numbers and sheets that are not part of the format", () => {
    const { catalog, report } = loadTestContent({
      override: override((book) => {
        book.enemies.set(7, enemy());
        book.extraSheets.push(
          { name: "monsters", rows: [["name", "Bat"]] },
          { name: "enemy-001", rows: [["name", "Slime"]] },
          { name: "_my notes", rows: [["anything goes here"]] },
        );
      }),
    });

    expect(report.overrides).toEqual([]);
    expect(report.warnings.map((warning) => warning.sheet).sort()).toEqual(["enemies", "enemy-001", "monsters"]);
    expect(report.warnings.find((warning) => warning.sheet === "enemies")).toMatchObject({
      cell: "A2",
      message: "enemy 7 does not exist in the default workbook, so enemy 7 was ignored.",
    });
    expect(report.warnings.find((warning) => warning.sheet === "enemy-001")?.suggestion).toContain("version 3");
    expect(catalog.entities.has("enemy-007")).toBe(false);
  });

  it("reports references to numbers that do not exist and keeps the default floors", () => {
    const { catalog, report } = loadTestContent({ override: override((book) => book.floors.push({ scenario: 1, floor: 1, map: 5 })) });

    expect(report.fallbacks[0]).toMatchObject({ id: "scenario-001-floors", sheet: "floors" });
    expect(report.fallbacks[0].issues[0]).toMatchObject({ cell: "C2", message: "map 5 does not exist.", suggestion: "Use an existing map number: 1." });
    expect(catalog.scenarios.get("scenario-001")?.floors[0].mapId).toBe("map-001");
  });

  it("accepts record numbers from 1 to 255 only", () => {
    const { report } = loadTestContent({
      override: override((book) => {
        book.enemies.set(256, enemy());
        book.floors.push({ scenario: 1, floor: 1, map: 256 });
        book.extraSheets.push({ name: "enemy-art-256", rows: [] });
      }),
    });

    expect(report.warnings.map((warning) => `${warning.sheet}!${warning.cell ?? "-"} ${warning.message}`)).toEqual([
      'enemies!A2 "no" must be a whole number from 1 to 255 (found 256), so row 2 was ignored.',
      "enemy-art-256!- Record numbers run from 1 to 255, so this sheet was ignored.",
    ]);
    expect(report.fallbacks[0].issues[0]).toMatchObject({ cell: "C2", message: '"map" must be a whole number from 1 to 255 (found 256).' });
  });

  it("numbers floors from 1 without gaps and needs a spawn list for random spawns", () => {
    const gap = loadTestContent({
      override: override((book) => {
        book.floors.push({ scenario: 1, floor: 1, map: 1 }, { scenario: 1, floor: 3, map: 1 });
      }),
    });
    expect(gap.report.fallbacks[0].issues[0]).toMatchObject({ cell: "A2", message: "Scenario 1 has no row for floor 2, but it has 2 floors." });

    const empty = loadTestContent({ override: override((book) => book.floors.push({ scenario: 1, floor: 1, map: 1, enemies: 2 })) });
    expect(empty.report.fallbacks[0].issues[0]).toMatchObject({ cell: "D2" });
    expect(empty.report.fallbacks[0].issues[0].message).toContain("lists no enemy");
  });

  it("reads scenarios of up to 255 floors, one row each, and plays down to the last", () => {
    const rows = (count: number) => Array.from({ length: count }, (_, index) => ({ scenario: 1, floor: index + 1, map: 1 }));
    const emptyRoom = withChanges((book) => book.grids.set(1, smallGrid({ placements: [] })));
    const deep = loadTestContent({ defaults: emptyRoom, override: override((book) => book.floors.push(...rows(255))) });
    expect(deep.report).toEqual({ overrides: ["scenario-001-floors"], fallbacks: [], warnings: [] });
    expect(deep.catalog.scenarios.get("scenario-001")?.floors).toHaveLength(255);

    const engine = new GameEngine(deep.catalog, "scenario-001", { seed: 5 });
    for (let floor = 1; floor < 255; floor += 1) {
      engine.dispatch({ type: "MovePlayer", direction: "southeast" });
      engine.dispatch({ type: "MovePlayer", direction: "southeast" });
      engine.dispatch({ type: "Descend" });
    }
    expect(engine.snapshot()).toMatchObject({ floor: 255, floorCount: 255, status: "playing" });

    const tooDeep = loadTestContent({ override: override((book) => book.floors.push(...rows(256))) });
    expect(tooDeep.report.overrides).toEqual([]);
    expect(tooDeep.report.fallbacks[0].issues[0]).toMatchObject({ cell: "B257" });
    expect(tooDeep.report.fallbacks[0].issues[0].message).toContain("from 1 to 255");
  });

  it("reads natural spawns, with spawnCap as many as enemies when empty, and reports floors where none could appear", () => {
    const floor = (fields: Partial<FloorRow>) => override((book) => book.floors.push({ scenario: 1, floor: 1, map: 1, enemySpawns: [[1, 1]], ...fields }));
    const read = (fields: Partial<FloorRow>) => loadTestContent({ override: floor(fields) });
    expect(read({ dropRate: 0 }).catalog.scenarios.get("scenario-001")?.floors[0].dropRate).toBe(0);
    expect(read({ dropRate: 101 }).report.fallbacks[0].issues[0]).toMatchObject({ cell: "D2" });

    expect(read({ enemies: 2, spawnTurns: 30 }).catalog.scenarios.get("scenario-001")?.floors[0]).toMatchObject({ spawnTurns: 30, spawnCap: 2 });
    expect(read({ enemies: 0, spawnTurns: 30, spawnCap: 4 }).catalog.scenarios.get("scenario-001")?.floors[0]).toMatchObject({ spawnTurns: 30, spawnCap: 4 });
    expect(read({ enemies: 1 }).catalog.scenarios.get("scenario-001")?.floors[0].spawnTurns).toBeUndefined();

    const noList = read({ spawnTurns: 30, spawnCap: 2, enemySpawns: [] }).report.fallbacks[0].issues[0];
    expect(noList).toMatchObject({ sheet: "floors", cell: "D2" });
    expect(noList.message).toContain("lists no enemy");
    const noCap = read({ enemies: 0, spawnTurns: 30 }).report.fallbacks[0].issues[0];
    expect(noCap).toMatchObject({ cell: "D2" });
    expect(noCap.suggestion).toContain("Set spawnCap");
    expect(read({ enemies: 2, spawnTurns: 30, spawnCap: 0 }).report.fallbacks[0].issues[0]).toMatchObject({ cell: "E2" });
    expect(read({ enemies: 2, spawnTurns: 0 }).report.fallbacks[0].issues[0]).toMatchObject({ cell: "D2" });
  });

  it("ignores a floors sheet whose enemy column has no weight column", () => {
    const { report } = loadTestContent({
      override: [{ name: "floors", rows: [["scenario", "floor", "map", "enemies", "enemy", "items"], [1, 1, 1, 0, undefined, 0]] }],
    });

    expect(report.warnings[0]).toMatchObject({ sheet: "floors", cell: "E1" });
    expect(report.warnings[0].message).toContain("has no weight column right after it");
  });

  it("checks playability only for the scenario the game starts with and its maps", () => {
    const blockingMoss = (book: ReturnType<typeof emptyBook>) => book.tiles.set(4, tile("Moss", true));

    const unused = loadTestContent({ defaults: addSideRoom(defaultTestBook()), override: override(blockingMoss) });
    expect(unused.report).toEqual({ overrides: ["tile-004"], fallbacks: [], warnings: [] });

    const used = loadTestContent({
      defaults: addSideRoom(defaultTestBook()),
      override: override((book) => {
        blockingMoss(book);
        book.game = { title: "Test Game", startScenario: 2 };
      }),
    });
    expect(used.report.overrides).toEqual(["game"]);
    expect(used.report.fallbacks.map((fallback) => fallback.id)).toEqual(["tile-004"]);
    expect(used.report.fallbacks[0].issues[0].message).toContain("makes map-002 unplayable");
  });

  it("offers scenarios marked listed on the title screen and checks them like the start scenario", () => {
    const blockingMoss = (book: ReturnType<typeof emptyBook>) => book.tiles.set(4, tile("Moss", true));

    const listed = loadTestContent({ defaults: addSideRoom(defaultTestBook()), override: override((book) => book.scenarios.set(2, scenario({ listed: true }))) });
    expect(listed.report).toEqual({ overrides: ["scenario-002"], fallbacks: [], warnings: [] });
    expect(listed.catalog.scenarios.get("scenario-002")?.listed).toBe(true);
    expect(listed.catalog.scenarios.get("scenario-001")?.listed).toBe(false);

    const broken = loadTestContent({
      defaults: addSideRoom(defaultTestBook()),
      override: override((book) => {
        blockingMoss(book);
        book.scenarios.set(2, scenario({ listed: true }));
      }),
    });
    expect(broken.report.overrides).toEqual(["scenario-002"]);
    expect(broken.report.fallbacks.map((fallback) => fallback.id)).toEqual(["tile-004"]);
    expect(broken.report.fallbacks[0].issues[0].message).toContain("makes map-002 unplayable");

    const unreachable = loadTestContent({
      defaults: addSideRoom(defaultTestBook()),
      override: override((book) => book.scenarios.set(2, scenario({ listed: true, goalTile: 2 }))),
    });
    expect(unreachable.report.overrides).toEqual([]);
    expect(unreachable.report.fallbacks.map((fallback) => fallback.id)).toEqual(["scenario-002"]);
    expect(unreachable.catalog.scenarios.get("scenario-002")?.listed).toBe(false);
  });

  it("refuses to start when any default map is unplayable, even one the game does not start with", () => {
    expect.assertions(2);
    try {
      loadTestContent({ defaults: addSideRoom(defaultTestBook(), { startX: 0 }) });
    } catch (error) {
      expect(error).toBeInstanceOf(DefaultWorkbookError);
      expect((error as DefaultWorkbookError).issues[0]).toMatchObject({ sheet: "map-002", cell: "B1" });
    }
  });

  it("checks the floor and wall tiles of a generated map while it is in use", () => {
    const defaults = withChanges((book) => {
      book.tiles.set(4, tile("Moss", false));
      book.maps.set(2, roomsMap({ floorTile: 4 }));
      book.floors = [{ scenario: 1, floor: 1, map: 2 }];
    });

    expect(loadTestContent({ defaults }).catalog.maps.get("map-002")).toMatchObject({ kind: "rooms", floorTileId: "tile-004", wallTileId: "tile-002" });
    const { report } = loadTestContent({ defaults, override: override((book) => book.tiles.set(4, tile("Lava", true))) });
    expect(report.fallbacks.map((fallback) => fallback.id)).toEqual(["tile-004"]);
    expect(report.fallbacks[0].issues[0].message).toContain("makes map-002 unplayable");
  });

  it("uses a hand-drawn override map only together with a layout sheet", () => {
    const defaults = withChanges((book) => {
      book.maps.set(2, roomsMap());
      book.floors = [{ scenario: 1, floor: 1, map: 2 }];
    });

    const withoutLayout = loadTestContent({ defaults, override: override((book) => book.maps.set(2, fixedMap("Drawn"))) });
    expect(withoutLayout.report.fallbacks.map((fallback) => fallback.id)).toEqual(["map-002"]);
    expect(withoutLayout.report.fallbacks[0].issues[0].message).toContain("there is no map-002 sheet");

    const withLayout = loadTestContent({
      defaults,
      override: override((book) => {
        book.maps.set(2, fixedMap("Drawn"));
        book.grids.set(2, smallGrid({ placements: [] }));
      }),
    });
    expect(withLayout.report).toEqual({ overrides: ["map-002", "map-002-grid"], fallbacks: [], warnings: [] });
    expect(withLayout.catalog.maps.get("map-002")).toMatchObject({ kind: "fixed", name: "Drawn" });
  });

  it("rejects fields that only generated maps use on a hand-drawn map", () => {
    const { report } = loadTestContent({ override: override((book) => book.maps.set(1, { ...fixedMap(), width: 30 })) });

    expect(report.fallbacks[0].issues[0]).toMatchObject({ cell: "D2", message: '"width" is only used by maps with generator rooms.' });
  });

  it("does not use a tile override that would make a default map unplayable", () => {
    const { catalog, report } = loadTestContent({ override: override((book) => book.tiles.set(1, tile("Lava", true))) });

    expect(report.overrides).toEqual([]);
    expect(report.fallbacks.map((fallback) => fallback.id)).toEqual(["tile-001"]);
    expect(report.fallbacks[0].issues[0].message).toContain("makes map-001 unplayable");
    expect(catalog.tiles.get("tile-001")?.blocks).toBe(false);
  });

  it("uses the default layout when an override layout leaves the goal unreachable", () => {
    const noGoal = SMALL_GRID.map((line) => line.map((cell) => (cell === 3 ? 1 : cell)));

    const { catalog, report } = loadTestContent({ override: override((book) => book.grids.set(1, smallGrid({ grid: noGoal }))) });

    expect(report.fallbacks.map((fallback) => fallback.id)).toEqual(["map-001-grid"]);
    expect(report.fallbacks[0].issues[0].message).toContain("makes scenario-001 unplayable");
    const map = catalog.maps.get("map-001");
    expect(map?.kind === "fixed" && map.cells[3][3]).toBe("tile-003");
  });

  it("points layout playability problems at the cell to change", () => {
    const { report } = loadTestContent({ override: override((book) => book.grids.set(1, smallGrid({ startX: 0 }))) });

    expect(report.fallbacks[0]).toMatchObject({ id: "map-001-grid", sheet: "map-001" });
    expect(report.fallbacks[0].issues[0]).toMatchObject({ cell: "B1" });
    expect(report.fallbacks[0].issues[0].message).toContain('The player start (0, 1) is on "Wall", which blocks movement.');
  });

  it("keeps override records that work together", () => {
    const openGrid = SMALL_GRID.map((line, y) => line.map((cell, x) => (y === 2 && x === 4 ? 1 : cell)));

    const { report } = loadTestContent({
      override: override((book) => {
        book.tiles.set(1, tile("Moss", false));
        book.art.set("tile-1", { frames: [["kkkk", "kggk"]], stacked: true });
        book.grids.set(1, smallGrid({ grid: openGrid, placements: [] }));
      }),
    });

    expect(report).toEqual({ overrides: ["map-001-grid", "tile-001", "tile-001-art"], fallbacks: [], warnings: [] });
  });

  it("reads weapons and armor, and rejects fields that belong to another item category", () => {
    const { catalog, report } = loadTestContent({
      defaults: withChanges((book) => book.items.set(2, weapon(3, { critical: 10, description: "A trusty blade." }))),
      override: override((book) => book.items.set(2, weapon(5, { effect: "heal" }))),
    });

    expect(catalog.entities.get("item-002")?.item).toEqual({ category: "weapon", attack: 3, critical: 10, description: "A trusty blade." });
    expect(report.fallbacks[0].issues.map((issue) => issue.message)).toEqual(['"effect" is only used by consumable, herb, scroll, or food items.']);
  });

  it.each([["store", 8], ["fuse", 99]] as const)("checks %s bounds and retains the original item on an invalid override", (effect, max) => {
    const read = (amount: number) => loadTestContent({ override: override(book => book.items.set(1, herb({ effect, amount }))) });
    expect(read(max).catalog.entities.get("item-001")?.item?.effect).toEqual({ type: effect, amount: max });
    for (const bad of [0, max + 1]) {
      const { report, catalog } = read(bad);
      expect(report.fallbacks[0].issues[0]).toMatchObject({ cell: "D2" });
      expect(catalog.entities.get("item-001")?.item?.effect?.type).toBe("heal");
    }
  });

  it("reads optional arrow stacks and new effect categories, with cell-level fallback", () => {
    const defaults = withChanges((book) => {
      book.items.set(1, { name: "Arrow", category: "ammo", attack: 4 });
      book.items.set(2, herb({ category: "herb" }));
      book.items.set(3, herb({ category: "scroll" }));
      book.items.set(4, herb({ category: "food" }));
    });
    const { catalog, report } = loadTestContent({ defaults, override: override(book => {
      book.items.set(1, { name: "Bolt", category: "ammo", attack: 99, count: 99 });
      book.items.set(2, herb({ category: "herb", count: 1 }));
    }) });
    expect(catalog.entities.get("item-001")?.item).toEqual({ category: "ammo", attack: 99, count: 99 });
    expect(catalog.entities.get("item-002")?.item?.category).toBe("herb");
    expect(report.fallbacks[0].issues[0]).toMatchObject({ cell: "G3", sheet: "items", message: '"count" is only used by ammo items.' });
    for (const fields of [{ attack: 0 }, { count: 100 }, { count: 0 }, { effect: "heal" }, { defense: 3 }]) {
      const rejected = loadTestContent({ defaults, override: override(book =>
        book.items.set(1, { name: "Bolt", category: "ammo", attack: 1, ...fields })) });
      expect(rejected.catalog.entities.get("item-001")?.item).toEqual({ category: "ammo", attack: 4, count: 1 });
      expect(rejected.report.fallbacks).toHaveLength(1);
    }
  });

  it("reads the bag size from the player row and rejects sizes the game cannot hold", () => {
    const larger = loadTestContent({ override: override((book) => book.players.set(1, player({ name: "Packer", bagSize: 30 }))) });
    expect(larger.report.overrides).toEqual(["player-001"]);
    expect(larger.catalog.entities.get("player-001")?.bagSize).toBe(30);

    const tooLarge = loadTestContent({ override: override((book) => book.players.set(1, player({ name: "Hoarder", bagSize: 99 }))) });
    expect(tooLarge.report.fallbacks[0]).toMatchObject({ id: "player-001", sheet: "players" });
    expect(tooLarge.report.fallbacks[0].issues[0].message).toContain("from 1 to 40");
    expect(tooLarge.catalog.entities.get("player-001")?.bagSize).toBeUndefined();
  });

  it("reads fullness and hungerTurns from the player row, and food items that need an amount", () => {
    const hungry = loadTestContent({ override: override((book) => book.players.set(1, player({ fullness: 100, hungerTurns: 12 }))) });
    expect(hungry.catalog.entities.get("player-001")).toMatchObject({ fullness: 100, hungerTurns: 12 });
    const plain = loadTestContent({ override: override((book) => book.players.set(1, player({ hungerTurns: 12 }))) });
    expect(plain.report.fallbacks).toEqual([]);
    expect(plain.catalog.entities.get("player-001")?.fullness).toBeUndefined();
    expect(plain.catalog.entities.get("player-001")?.hungerTurns).toBeUndefined();
    const empty = loadTestContent({ override: override((book) => book.players.set(1, player({ fullness: 0 }))) });
    expect(empty.report.fallbacks[0].issues[0].message).toContain('"fullness"');

    const bread = loadTestContent({ override: override((book) => book.items.set(1, herb({ name: "Bread", effect: "food", amount: 30 }))) });
    expect(bread.catalog.entities.get("item-001")?.item?.effect).toEqual({ type: "food", amount: 30 });
    const noAmount = loadTestContent({ override: override((book) => book.items.set(1, herb({ name: "Bread", effect: "food", amount: undefined }))) });
    expect(noAmount.report.fallbacks[0].issues[0].message).toContain('"amount"');
  });

  it("reads accuracy and evasion from the enemy row, and plays an override that changes them", () => {
    const keen = loadTestContent({ override: override((book) => book.enemies.set(1, enemy({ accuracy: 60, evasion: 25 }))) });
    expect(keen.report.fallbacks).toEqual([]);
    expect(keen.catalog.entities.get("enemy-001")).toMatchObject({ accuracy: 60, evasion: 25 });

    // Empty cells, 100 percent accuracy, and 0 percent evasion all mean every attack hits, as before the columns existed.
    const certain = loadTestContent({ override: override((book) => book.enemies.set(1, enemy({ accuracy: 100, evasion: 0 }))) });
    expect(certain.catalog.entities.get("enemy-001")?.accuracy).toBeUndefined();
    expect(certain.catalog.entities.get("enemy-001")?.evasion).toBeUndefined();

    const impossible = loadTestContent({ override: override((book) => book.enemies.set(1, enemy({ accuracy: 0 }))) });
    expect(formatWorkbookIssue(impossible.report.fallbacks[0].issues[0])).toContain('"accuracy" must be a whole number from 1 to 100');
    const untouchable = loadTestContent({ override: override((book) => book.enemies.set(1, enemy({ evasion: 100 }))) });
    expect(formatWorkbookIssue(untouchable.report.fallbacks[0].issues[0])).toContain('"evasion" must be a whole number from 0 to 99');
    expect(untouchable.catalog.entities.get("enemy-001")?.evasion).toBeUndefined();

    // The override decides how the player's attacks land: with evasion 99 the swing misses and does no damage.
    const engine = new GameEngine(loadTestContent({ override: override((book) => book.enemies.set(1, enemy({ evasion: 99 }))) }).catalog, "scenario-001", { seed: 3 });
    engine.turn("east");
    const swing = engine.attack();
    expect(swing.events.find((event) => event.type === "AttackMade")).toMatchObject({ outcome: "evaded" });
    expect(swing.events.some((event) => event.type === "DamageDealt" && event.defenderId !== swing.snapshot.player.id)).toBe(false);
  });

  it("does not use a player override whose starting weapon is not a weapon", () => {
    const { catalog, report } = loadTestContent({
      defaults: withChanges((book) => book.items.set(2, weapon(3))),
      override: override((book) => book.players.set(1, player({ name: "Clumsy", weapon: 1 }))),
    });

    expect(report.fallbacks[0]).toMatchObject({ id: "player-001" });
    expect(report.fallbacks[0].issues[0]).toMatchObject({ cell: "J2", message: '"Herb" is not a weapon, so the player cannot start with it equipped.' });
    expect(catalog.entities.get("player-001")?.name).toBe("Hero");

    const recategorized = loadTestContent({
      defaults: withChanges((book) => {
        book.items.set(2, weapon(3));
        book.players.set(1, player({ weapon: 2 }));
      }),
      override: override((book) => book.items.set(2, herb({ name: "Soft Sword" }))),
    });
    expect(recategorized.report.fallbacks.map((fallback) => fallback.id)).toEqual(["item-002"]);
    expect(recategorized.report.fallbacks[0].issues[0].message).toContain("makes player-001 unplayable");
  });

  it("recolors drawings with palette overrides and keeps the default color of a bad one", () => {
    const { catalog, report } = loadTestContent({
      defaults: withChanges((book) => book.art.set("enemy-1", { frames: TEST_FRAMES })),
      override: override((book) => {
        book.palette.set("k", "#ff0000");
        book.palette.set("g", "green");
      }),
    });

    expect(catalog.pack.art["enemy-001"].palette).toEqual(["#ff0000", "#33cc55"]);
    expect(report.overrides).toEqual(["palette-k"]);
    expect(report.fallbacks).toEqual([expect.objectContaining({ id: "palette-g", sheet: "palette" })]);
    expect(report.fallbacks[0].issues[0]).toMatchObject({ cell: "B3" });
  });

  describe("borrowed and recolored drawings", () => {
    /** Enemy 1 is drawn; enemies 2 and 3 have no drawings of their own; the palette also has r. */
    const lenders = (changes: (book: ReturnType<typeof defaultTestBook>) => void = () => {}) =>
      withChanges((book) => {
        book.art.set("enemy-1", { frames: TEST_FRAMES });
        book.palette.set("r", "#cc3333");
        book.enemies.set(2, enemy({ name: "Red Slime" }));
        book.enemies.set(3, enemy({ name: "Blue Slime" }));
        changes(book);
      });
    const defaultError = (defaults: ReturnType<typeof defaultTestBook>): DefaultWorkbookError => {
      try {
        loadTestContent({ defaults });
      } catch (error) {
        if (error instanceof DefaultWorkbookError) return error;
        throw error;
      }
      throw new Error("The default workbook was accepted.");
    };

    it("shows the drawing of another record of the same kind without recoloring", () => {
      const { catalog, report } = loadTestContent({
        defaults: lenders((book) => {
          book.enemies.set(2, enemy({ name: "Red Slime", art: 1 }));
          book.tiles.set(4, { ...tile("Dark Floor", false), art: 1 });
        }),
      });

      expect(report).toEqual({ overrides: [], fallbacks: [], warnings: [] });
      expect(catalog.entities.get("enemy-002")?.artKey).toBe("enemy-001");
      expect(catalog.tiles.get("tile-004")?.artKey).toBe("tile-001");
      expect(catalog.pack.art["enemy-002"]).toBeUndefined();
    });

    it("recolors the drawing with key swaps applied to every pixel at once", () => {
      const { catalog, report } = loadTestContent({ defaults: lenders(), override: override((book) => book.enemies.set(2, enemy({ art: 1, colors: "k>g g>k" }))) });

      expect(report.overrides).toEqual(["enemy-002"]);
      expect(catalog.entities.get("enemy-002")?.artKey).toBe("enemy-002");
      const original = catalog.pack.art["enemy-001"];
      expect(catalog.pack.art["enemy-002"]).toEqual({ ...original, palette: ["#33cc55", "#000000"] });

      const red = loadTestContent({ defaults: lenders((book) => book.enemies.set(3, enemy({ art: 1, colors: "g>r,  k>k" }))) });
      expect(red.catalog.pack.art["enemy-003"].palette).toEqual(["#000000", "#cc3333"]);
    });

    it("follows an override that redraws the lender, and a palette override of the new keys", () => {
      const { catalog, report } = loadTestContent({
        defaults: lenders((book) => {
          book.enemies.set(2, enemy({ art: 1, colors: "g>r" }));
          book.enemies.set(3, enemy({ art: 1 }));
        }),
        override: override((book) => {
          book.art.set("enemy-1", { frames: [["gggg"]] });
          book.palette.set("r", "#ff8800");
        }),
      });

      expect(report.overrides).toEqual(["enemy-001-art", "palette-r"]);
      expect(catalog.pack.art["enemy-002"].frames).toHaveLength(1);
      expect(catalog.pack.art["enemy-002"].palette).toEqual(["#ff8800"]);
      expect(catalog.entities.get("enemy-003")?.artKey).toBe("enemy-001");
    });

    it("does not borrow from a record that borrows itself", () => {
      const chained = loadTestContent({
        defaults: lenders((book) => book.enemies.set(2, enemy({ art: 1 }))),
        override: override((book) => book.enemies.set(3, enemy({ attack: 9, art: 2, colors: "g>r" }))),
      });
      expect(chained.report.overrides).toEqual([]);
      expect(chained.report.fallbacks).toEqual([
        {
          id: "enemy-003",
          sheet: "enemies",
          issues: [
            expect.objectContaining({
              cell: "I2",
              message: '"art" points at enemy 2, which borrows the drawing of enemy 1 itself. A drawing can only be borrowed from a record that has its own.',
              suggestion: "Set art to 1, or draw enemy 2.",
            }),
          ],
        },
      ]);
      expect(chained.catalog.entities.get("enemy-003")?.stats?.attack).toBe(2);

      // A default row borrows from enemy 2, so an override that makes enemy 2 borrow is not used.
      const lent = loadTestContent({
        defaults: lenders((book) => {
          book.art.set("enemy-2", { frames: TEST_FRAMES });
          book.enemies.set(3, enemy({ art: 2 }));
        }),
        override: override((book) => book.enemies.set(2, enemy({ attack: 9, art: 1 }))),
      });
      expect(lent.report.overrides).toEqual([]);
      expect(lent.report.fallbacks).toEqual([
        { id: "enemy-002", sheet: "enemies", issues: [expect.objectContaining({ cell: "I2", message: expect.stringContaining("Not used, because enemy 3 in default.fods borrows") })] },
      ]);

      const error = defaultError(lenders((book) => {
        book.enemies.set(2, enemy({ art: 1 }));
        book.enemies.set(3, enemy({ art: 2 }));
      }));
      expect(error.issues).toEqual([expect.objectContaining({ sheet: "enemies", cell: "I4", message: expect.stringContaining('"art" points at enemy 2') })]);
    });

    it("reports numbers that do not exist and a record's own number", () => {
      const { report } = loadTestContent({
        defaults: lenders(),
        override: override((book) => {
          book.enemies.set(2, enemy({ art: 7 }));
          book.enemies.set(3, enemy({ art: 3 }));
        }),
      });

      expect(report.fallbacks.map((fallback) => [fallback.id, fallback.issues.map((issue) => `${issue.cell} ${issue.message}`)])).toEqual([
        ["enemy-002", ["I2 enemy 7 does not exist."]],
        ["enemy-003", ['I3 "art" is this enemy\'s own number.']],
      ]);
    });

    it("reports keys the palette does not have and swaps that cannot be read", () => {
      const { report } = loadTestContent({
        defaults: lenders(),
        override: override((book) => {
          book.enemies.set(1, enemy({ colors: "g>r" }));
          book.enemies.set(2, enemy({ art: 1, colors: "g>z x>k" }));
          book.enemies.set(3, enemy({ art: 1, colors: "g-r" }));
        }),
      });
      const problems = (source: typeof report) =>
        source.fallbacks.map((fallback) => [fallback.id, fallback.issues.map((issue) => `${issue.cell} ${issue.message}`)]);

      expect(problems(report)).toEqual([
        ["enemy-001", ['J2 "colors" is only used together with art.']],
        ["enemy-002", ['J3 "colors" uses "z", "x", which are not keys in the palette sheet.']],
        ["enemy-003", ['J4 "colors" has "g-r", which is not a key swap.']],
      ]);

      const twice = loadTestContent({ defaults: lenders(), override: override((book) => book.enemies.set(2, enemy({ art: 1, colors: "g>r g>k" }))) });
      expect(problems(twice.report)).toEqual([["enemy-002", ['J2 "colors" swaps the key "g" more than once.']]]);

      const error = defaultError(lenders((book) => book.enemies.set(2, enemy({ art: 1, colors: "g>z" }))));
      expect(error.issues).toEqual([expect.objectContaining({ sheet: "enemies", cell: "J3", message: '"colors" uses "z", which is not a key in the palette sheet.' })]);
    });

    it("prefers art over the record's own drawing and reports the drawing that is not used", () => {
      const { catalog, report } = loadTestContent({
        defaults: lenders((book) => book.art.set("enemy-2", { frames: [["kkkk"]] })),
        override: override((book) => {
          book.enemies.set(2, enemy({ art: 1 }));
          book.art.set("enemy-2", { frames: [["gggg"]] });
          book.enemies.set(3, enemy({ art: 1, colors: "g>r" }));
        }),
      });

      expect(report.overrides).toEqual(["enemy-002", "enemy-003"]);
      expect(report.fallbacks).toEqual([
        {
          id: "enemy-002-art",
          sheet: "enemy-art-002",
          issues: [expect.objectContaining({ message: "This drawing is not used, because the row of enemy 2 in override.fods sets art to 1." })],
        },
      ]);
      expect(catalog.entities.get("enemy-002")?.artKey).toBe("enemy-001");
      // The default drawing of a record that borrows is not used either.
      expect(catalog.pack.art["enemy-002"]).toBeUndefined();
      expect(catalog.pack.art["enemy-003"].frames).toHaveLength(2);

      const error = defaultError(lenders((book) => {
        book.enemies.set(2, enemy({ art: 1 }));
        book.art.set("enemy-2", { frames: [["kkkk"]] });
      }));
      expect(error.issues).toEqual([expect.objectContaining({ sheet: "enemy-art-002", message: expect.stringContaining("This drawing is not used") })]);
    });

    it("leaves a placeholder when the lender of a recolor has no drawing", () => {
      const { catalog, report } = loadTestContent({ defaults: lenders((book) => book.enemies.set(3, enemy({ art: 2, colors: "g>r" }))) });

      expect(report.fallbacks).toEqual([]);
      expect(catalog.entities.get("enemy-003")?.artKey).toBe("enemy-003");
      expect(catalog.pack.art["enemy-003"]).toBeUndefined();
    });
  });

  it("ignores an override workbook that cannot be read", () => {
    const { catalog, report } = loadGameContent(workbookSource(bookSheets(defaultTestBook())), {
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
      override: override((book) => {
        book.version = 3;
        book.enemies.set(1, enemy({ attack: 9 }));
      }),
    });

    expect(report.overrides).toEqual([]);
    expect(report.warnings[0].message).toContain("format version 3");
    expect(report.warnings[0].suggestion).toContain("npm run migrate:workbook");
  });

  it("refuses to start from a default workbook with problems and names the sheet and cell", () => {
    expect.assertions(2);
    try {
      loadTestContent({ defaults: withChanges((book) => book.enemies.set(1, enemy({ maxHp: 0 }))) });
    } catch (error) {
      expect(error).toBeInstanceOf(DefaultWorkbookError);
      expect((error as DefaultWorkbookError).issues).toEqual([expect.objectContaining({ workbook: "default.fods", sheet: "enemies", cell: "C2" })]);
    }
  });
});
