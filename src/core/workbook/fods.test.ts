import { describe, expect, it } from "vitest";
import { parseFods, WORKBOOK_LIMITS, WorkbookParseError, writeFods, type Workbook } from "./fods";

const NAMESPACES = [
  'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"',
  'xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"',
  'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"',
  'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"',
].join(" ");

function spreadsheet(tables: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<office:document ${NAMESPACES} office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.spreadsheet">
<office:body><office:spreadsheet>${tables}</office:spreadsheet></office:body></office:document>`;
}

describe("flat OpenDocument spreadsheets", () => {
  it("reads typed values, repeated cells and rows, formulas, and multi-paragraph text", () => {
    const workbook = parseFods(
      spreadsheet(`
        <table:table table:name="enemy-001">
          <table:table-column table:number-columns-repeated="1024"/>
          <table:table-row>
            <table:table-cell office:value-type="string"><text:p>name</text:p></table:table-cell>
            <table:table-cell office:value-type="string"><text:p>Cave &amp; <text:s text:c="2"/>Bat</text:p><text:p>line&#x20;two</text:p></table:table-cell>
            <table:table-cell table:number-columns-repeated="1022"/>
          </table:table-row>
          <table:table-row table:number-rows-repeated="2"><table:table-cell table:number-columns-repeated="1024"/></table:table-row>
          <table:table-row table:number-rows-repeated="2">
            <table:table-cell table:formula="of:=3+4" office:value-type="float" office:value="7"><text:p>7</text:p></table:table-cell>
            <table:table-cell office:value-type="boolean" office:boolean-value="false" table:number-columns-repeated="2"><text:p>FALSE</text:p></table:table-cell>
          </table:table-row>
          <table:table-row>
            <table:table-cell office:value-type="string"><office:annotation><text:p>a comment</text:p></office:annotation><text:p>hp</text:p></table:table-cell>
            <table:covered-table-cell/>
            <table:table-cell office:value-type="string"><text:p>&custom;</text:p></table:table-cell>
          </table:table-row>
          <table:table-row table:number-rows-repeated="1048570"><table:table-cell table:number-columns-repeated="1024"/></table:table-row>
        </table:table>`),
    );

    expect(workbook.sheets).toEqual([
      {
        name: "enemy-001",
        rows: [["name", "Cave &   Bat\nline two"], [], [], [7, false, false], [7, false, false], ["hp", undefined, "&custom;"]],
      },
    ]);
  });

  it("ignores tables that belong to embedded charts", () => {
    const workbook = parseFods(
      spreadsheet(`
        <table:table table:name="map-001">
          <table:table-row>
            <table:table-cell office:value-type="float" office:value="2"><text:p>2</text:p></table:table-cell>
            <table:table-cell><draw:frame><draw:object><office:document office:mimetype="application/vnd.oasis.opendocument.chart"><office:body><office:chart>
              <table:table table:name="local-table"><table:table-row><table:table-cell office:value-type="float" office:value="99"><text:p>99</text:p></table:table-cell></table:table-row></table:table>
            </office:chart></office:body></office:document></draw:object></draw:frame></table:table-cell>
          </table:table-row>
        </table:table>`),
    );

    expect(workbook.sheets).toEqual([{ name: "map-001", rows: [[2]] }]);
  });

  it("rejects document type declarations and documents that are not spreadsheets", () => {
    expect(() =>
      parseFods('<?xml version="1.0"?><!DOCTYPE lol [<!ENTITY lol "lol">]><office:document/>', "entities.fods"),
    ).toThrow(WorkbookParseError);
    expect(() =>
      parseFods(
        `<office:document ${NAMESPACES} office:mimetype="application/vnd.oasis.opendocument.text"><office:body><office:text/></office:body></office:document>`,
      ),
    ).toThrow(/not a spreadsheet/);
    expect(() => parseFods("name,value\nhp,7", "values.csv")).toThrow(WorkbookParseError);
    expect(() => parseFods("<office:document", "cut.fods")).toThrow(WorkbookParseError);
  });

  it("limits sheets that expand into too many rows without allocating empty repeats", () => {
    const tooManyRows = spreadsheet(`
      <table:table table:name="big">
        <table:table-row table:number-rows-repeated="${WORKBOOK_LIMITS.maxRows + 1}">
          <table:table-cell office:value-type="float" office:value="1"><text:p>1</text:p></table:table-cell>
        </table:table-row>
      </table:table>`);
    expect(() => parseFods(tooManyRows, "big.fods")).toThrow(/beyond row/);

    const emptyRepeats = spreadsheet(`
      <table:table table:name="empty">
        <table:table-row table:number-rows-repeated="1048576"><table:table-cell table:number-columns-repeated="16384"/></table:table-row>
      </table:table>`);
    expect(parseFods(emptyRepeats).sheets).toEqual([{ name: "empty", rows: [] }]);
  });

  it("round-trips sheets through the writer", () => {
    const workbook: Workbook = {
      sheets: [
        {
          name: "enemy-001 & <friends>",
          rows: [
            ["name", "Cave  Bat & <Co> \"quoted\"", "  indented\nsecond\tline"],
            [],
            [],
            ["maxHp", 12, true, undefined, false],
            [undefined, undefined, "late", -3.5],
            ["k", "k", "k", "g", 1, 1, true, true],
          ],
        },
        { name: "empty", rows: [] },
      ],
    };

    expect(parseFods(writeFods(workbook))).toEqual(workbook);
  });
});
