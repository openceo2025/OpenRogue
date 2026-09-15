import { describe, expect, it } from "vitest";
import { parseFods, writeFods, type Sheet } from "./fods";
import { workbookPresentation } from "./presentation";

describe("workbook presentation", () => {
  it("gives every drawing and layout sheet color styles of its own, which LibreOffice needs to color each sheet", () => {
    const sheets: Sheet[] = [
      { name: "item-art", rows: [["size", 4], ["[item 1]"], [0, undefined, "k", "g"]] },
      { name: "enemy-art-001", rows: [["size", 4], ["frames", 1], ["[frames]"], [0, undefined, "g", "k"]] },
      { name: "tile-art", rows: [["size", 4], ["[tile 1]"], [0, undefined, "k"]] },
      { name: "map-001", rows: [["startX", 1], ["startY", 1], ["[grid]", 0, 1], [0, 2, 2], [1, 2, 1]] },
      { name: "map-002", rows: [["startX", 1], ["startY", 1], ["[grid]", 0, 1], [0, 2, 1]] },
    ];
    const palette = new Map([
      ["k", "#000000"],
      ["g", "#33cc55"],
    ]);

    const text = writeFods({ sheets }, workbookPresentation({ role: "default", sheets, palette, tileColors: new Map([[1, "#333c57"], [2, "#29366f"]]) }));

    const pixelCell = (sheet: string) => new RegExp(`table:name="${sheet}"[\\s\\S]*?table:style-name="(cePixel_\\d+)"[^>]*office:value-type="string"><text:p>[kg]<`).exec(text)?.[1];
    const pixelStyles = ["item-art", "enemy-art-001", "tile-art"].map(pixelCell);
    expect(new Set(pixelStyles).size).toBe(3);
    const tileStyles = ["map-001", "map-002"].map(
      (sheet) => new RegExp(`table:name="${sheet}"[\\s\\S]*?table:style-name="(ceTile_\\d+)"[^>]*office:value-type="float"`).exec(text)?.[1],
    );
    expect(new Set(tileStyles).size).toBe(2);
    for (const style of [...pixelStyles, ...tileStyles]) {
      const definition = new RegExp(`<style:style style:name="${style}"[^>]*>(.*?)</style:style>`).exec(text)?.[1] ?? "";
      expect(definition.match(/<style:map /g)?.length).toBe(2);
    }
    expect(parseFods(text).sheets).toEqual(sheets.map((sheet) => ({ name: sheet.name, rows: sheet.rows })));
  });
});
