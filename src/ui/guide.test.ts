import { describe, expect, it } from "vitest";
import { ContentCatalog } from "../core/content";
import { readProgram } from "../core/adventure";
import type { CellUpdates } from "../core/workbook/edit";
import { loadTestContent } from "../core/fixtures/testWorkbooks";
import type { EntityDefinition } from "../core/types";
import { guideRows, matchesEntry } from "./guideRows";
import { blockAction, blockChange } from "./studioBlocks";
import { updateField } from "./studioFields";
import { regionProgress } from "./kingdom";
import { problemHtml } from "./workbookHelp";
import { escapeHtml } from "./html";

function collection(entities: EntityDefinition[]) {
  const { pack } = loadTestContent().catalog;
  return new ContentCatalog({
    ...pack,
    entities: [...pack.entities.filter((e) => !entities.some((custom) => custom.id === e.id)), ...entities],
  });
}

describe("guide and workbench share the loaded records", () => {
  it("substitutes custom names as text and finds the last byte and full-width numbers", () => {
    const source = "氷の竜 $& <角>";
    const content = collection([
      {
        id: "enemy-255",
        artKey: "e",
        name: source,
        kind: "enemy",
        blocks: true,
        stats: { hp: 10, maxHp: 10, attack: 2, defense: 1 },
      },
      {
        id: "item-112",
        artKey: "i",
        name: "{enemy}の肉",
        kind: "item",
        blocks: false,
        item: {
          group: "food",
          category: "food",
          sourceNo: 255,
          effect: { type: "invoke", amount: 0 },
          program: "use/self/shape/25",
        },
      },
    ]);
    const item = guideRows(content, "item").find((e) => e.no === "112")!;
    const monster = guideRows(content, "enemy").find((e) => e.no === "255")!;
    expect(item.name).toBe(source + "の肉");
    expect(escapeHtml(item.name)).toBe("氷の竜 $&amp; &lt;角&gt;の肉");
    expect(matchesEntry(monster, "＃２５５")).toBe(true);
    expect(matchesEntry(monster, "25")).toBe(false);
    expect(matchesEntry(item, "変身")).toBe(true);
    expect(matchesEntry(item, "氷の竜")).toBe(true);
  });

  it("uses the current stretch of a region and only counts later peaceful floors", () => {
    const base = { mapId: "map-001", enemies: 0, items: 0, enemySpawns: [], itemSpawns: [], zone: "風の谷" };
    const floors = [base, base, { ...base, peace: true }, base, base, base];
    expect(regionProgress(floors, 1)).toEqual({ current: 1, total: 2, safe: 2, remaining: 5 });
    expect(regionProgress(floors, 3)).toMatchObject({ current: 1, total: 1, safe: undefined });
    expect(regionProgress(floors, 6)).toEqual({ current: 3, total: 3, safe: undefined, remaining: 0 });
    expect(regionProgress([base], 1)).toBeUndefined();
  });

  it("explains a rejected edit with its workbook location and safe diagnostic", () => {
    const report = problemHtml("item-037 は初期データを使用", {
      workbook: "override.fods",
      sheet: "items",
      cell: "N2",
      message: '"program" contains an invalid block. <img src=x>',
      suggestion: "Choose a valid target.",
    });
    expect(report).toContain("items!N2");
    expect(report).toContain("効果ブロック");
    expect(report).toContain("Choose a valid target.");
    expect(report).not.toContain("<img");
  });

  it("edits, moves and limits a weapon's sentences while keeping each step parsable", () => {
    const cells: CellUpdates = { category: "weapon", group: "weapon", attack: 5 };
    blockAction(cells, "add");
    blockChange(cells, 0, "target", "nearby");
    blockChange(cells, 0, "verb", "slow");
    blockChange(cells, 0, "value", "135");
    blockChange(cells, 0, "chance", "100");
    expect(cells.program).toBe("hit/nearby/slow/99/100");
    blockAction(cells, "add");
    blockChange(cells, 1, "trigger", "guard");
    blockChange(cells, 1, "target", "attacker");
    blockAction(cells, "up", 1);
    expect(readProgram(String(cells.program))[0].target).toBe("attacker");
    blockChange(cells, 0, "trigger", "step");
    expect(readProgram(String(cells.program))[0].target).toBe("front");
    for (let n = 0; n < 5; n++) blockAction(cells, "add");
    expect(readProgram(String(cells.program))).toHaveLength(4);
    for (let n = 0; n < 4; n++) blockAction(cells, "remove");
    expect(cells).toEqual({ category: "weapon", group: "weapon", attack: 5 });
  });

  it("makes safe targets, a storage upgrade, a key, and a reversible meat preset", () => {
    const cells: CellUpdates = { category: "armor", group: "armor", defense: 9 };
    updateField(cells, "group", "staff");
    expect(cells).toMatchObject({ charges: 4, effect: "invoke" });
    blockChange(cells, 0, "target", "friend");
    expect(readProgram(String(cells.program))[0]).toMatchObject({ target: "friend", verb: "heal" });
    blockChange(cells, 0, "target", "floor");
    expect(cells.trapNo).toBe(1);
    updateField(cells, "group", "storage");
    expect(cells).toMatchObject({ category: "consumable", effect: "store", amount: 4 });
    expect(cells.charges).toBeUndefined();
    expect(cells.program).toBeUndefined();
    blockAction(cells, "key");
    expect(readProgram(String(cells.program))[0].verb).toBe("unlock");
    updateField(cells, "group", "medicine");
    expect(cells.program).toBeUndefined();
    blockAction(cells, "meat");
    expect(cells).toMatchObject({ sourceNo: 4, name: "{enemy}の肉", effect: "invoke", group: "food" });
    blockChange(cells, 1, "value", "32");
    expect(readProgram(String(cells.program))[1].value).toBe(32);
    blockAction(cells, "remove", 1);
    expect(readProgram(String(cells.program))[0].verb).toBe("eat");
  });
});
