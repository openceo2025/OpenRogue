import { describe, expect, it } from "vitest";
import { type Workbook, writeFods } from "./fods";
import { MigrationError, migrateVersion3Workbook } from "./migrate";
import { resolveWorkbooks } from "./resolve";

/** A small format version 3 workbook: one sheet per record, boards, and art with its own palette per sheet. */
function version3Workbook(): Workbook {
  return {
    sheets: [
      { name: "README", rows: [["An old workbook."]] },
      { name: "workbook", rows: [["format", "open-rogue-workbook"], ["version", 3]] },
      { name: "game-001", rows: [["title", "Old Game"], ["startScenario", 1], ["seItem", "item.wav", "Sound effect file (optional)"]] },
      {
        name: "scenario-001",
        rows: [
          ["name", "Old Delve"],
          ["objective", "Exit"],
          ["player", 1],
          ["goalTile", 3],
          ["[floors]"],
          ["map", "enemyBoard", "enemies", "itemBoard", "items"],
          [1, 1, 2, 2, 1],
          [2, 1, 1, 2, 0],
        ],
      },
      {
        name: "map-001",
        rows: [
          ["name", "Room"],
          ["generator", "fixed"],
          ["startX", 1],
          ["startY", 1],
          ["[grid]", 0, 1, 2, 3, 4],
          [0, 2, 2, 2, 2, 2],
          [1, 2, 1, 1, 1, 2],
          [2, 2, 1, 1, 1, 2],
          [3, 2, 1, 1, 3, 2],
          [4, 2, 2, 2, 2, 2],
          [],
          ["[placements]"],
          ["type", "no", "x", "y"],
          ["enemy", 1, 3, 1],
        ],
      },
      { name: "map-002", rows: [["name", "Caves"], ["generator", "rooms"], ["width", 30], ["height", 20], ["rooms", 4], ["floorTile", 1], ["wallTile", 2]] },
      { name: "board-001", rows: [["name", "Monsters"], ["[entries]"], ["type", "no", "weight"], ["enemy", 1, 3], ["item", 1, 1]] },
      { name: "board-002", rows: [["name", "Supplies"], ["[entries]"], ["type", "no", "weight"], ["item", 1, 2]] },
      {
        name: "player-001",
        rows: [
          ["name", "Hero"],
          ["maxHp", 10],
          ["attack", 4],
          ["defense", 1],
          ["hpPerLevel", 3],
          ["attackPerLevel", 1],
          ["defensePerLevel", 0],
          ["regen", 0],
          ["size", 4],
          ["[palette]"],
          ["key", "color"],
          ["k", "#000000"],
          ["g", "#33cc55"],
          ["[frame]"],
          [0, undefined, "k", "g"],
          ["[frame]"],
          [0, undefined, "g", "k"],
        ],
      },
      { name: "enemy-001", rows: [["name", "Slime"], ["maxHp", 3], ["attack", 2], ["defense", 0], ["ai", "chaser"], ["speed", 1], ["exp", 5]] },
      {
        name: "item-001",
        rows: [["name", "Herb"], ["effect", "heal"], ["amount", 4], ["[palette]"], ["key", "color"], ["k", "#ff0000"], ["[frame]"], [0, undefined, "k", "k"]],
      },
      { name: "enemy-002", rows: [["# Unused enemy slot."], ["name", "Enemy 002"], ["maxHp", 5], ["attack", 2], ["defense", 0], ["ai", "chaser"], ["speed", 1], ["exp", 1]] },
      { name: "tile-001", rows: [["name", "Floor"], ["blocks", false]] },
      { name: "tile-002", rows: [["name", "Wall"], ["blocks", true]] },
      { name: "tile-003", rows: [["name", "Stairs"], ["blocks", false]] },
    ],
  };
}

describe("migrating version 3 workbooks", () => {
  it("converts records to list rows, boards to floor spawn lists, and art to art sheets with one palette", () => {
    const { workbook, notes } = migrateVersion3Workbook(version3Workbook());

    expect(workbook.sheets.map((sheet) => sheet.name)).toEqual([
      "README",
      "workbook",
      "game",
      "scenarios",
      "floors",
      "maps",
      "map-001",
      "players",
      "enemies",
      "items",
      "tiles",
      "palette",
      "item-art",
      "player-art-001",
    ]);
    const { pack, report } = resolveWorkbooks({ text: writeFods(workbook), source: "migrated.fods", baseUrl: "/" });
    expect(report).toEqual({ overrides: [], fallbacks: [], warnings: [] });
    expect(pack.scenarios[0].floors).toEqual([
      { mapId: "map-001", enemies: 2, enemySpawns: [{ definitionId: "enemy-001", weight: 3 }], items: 1, itemSpawns: [{ definitionId: "item-001", weight: 2 }] },
      { mapId: "map-002", enemies: 1, enemySpawns: [{ definitionId: "enemy-001", weight: 3 }], items: 0, itemSpawns: [{ definitionId: "item-001", weight: 2 }] },
    ]);
    expect(pack.maps.find((map) => map.id === "map-001")).toMatchObject({ kind: "fixed", name: "Room", playerStart: { x: 1, y: 1 } });
    expect(pack.art["player-001"]).toMatchObject({ size: 4, frameRate: 2, palette: ["#000000", "#33cc55"] });
    expect(pack.art["player-001"].frames[1][0]).toEqual([2, 1, 0, 0]);
    expect(pack.art["item-001"]).toMatchObject({ size: 16, frameRate: 1, palette: ["#ff0000"] });
    const enemyRows = workbook.sheets.find(sheet => sheet.name === "enemies")!.rows;
    expect(enemyRows[2].slice(0,8)).toEqual([2, "Enemy 002", 5, 2, 0, "chaser", 1, 1]);
    expect(enemyRows[2].slice(8,-1).every(cell=>cell===undefined)).toBe(true);
    expect(enemyRows[2][enemyRows[0].indexOf("note")]).toBe("Unused slot");
    expect(notes).toEqual([
      'Board 1 lists entries other than enemys, which a enemy spawn list cannot hold, so those were left out.',
      'item-001: palette key "k" (#ff0000) became "K", because "k" already means #000000.',
    ]);
  });

  it("finds boards in another workbook, such as the version 3 default workbook for an override", () => {
    const defaults = version3Workbook();
    const override: Workbook = {
      sheets: [defaults.sheets[1], defaults.sheets[3]],
    };

    const withoutBoards = migrateVersion3Workbook(override);
    expect(withoutBoards.notes[0]).toContain("board 1 was not found");

    const withBoards = migrateVersion3Workbook(override, { boards: defaults });
    expect(withBoards.workbook.sheets.find((sheet) => sheet.name === "floors")?.rows[1]).toEqual([1, 1, 1, 2, 1, 3, 1, 1, 2]);
  });

  it("refuses workbooks of other versions", () => {
    expect(() => migrateVersion3Workbook({ sheets: [{ name: "workbook", rows: [["version", 4]] }] })).toThrow(MigrationError);
  });
});
