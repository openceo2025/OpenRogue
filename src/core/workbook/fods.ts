/**
 * Reads and writes flat OpenDocument spreadsheets (.fods).
 *
 * Only sheet names and cell values are interpreted. Styles, protection, validation, and comments are
 * ignored, and formula cells contribute their cached values. The reader never expands custom XML
 * entities and rejects document type declarations, so a hostile file cannot trigger entity expansion.
 */

export type CellValue = string | number | boolean;

export interface Sheet {
  name: string;
  /** Cell values addressed as rows[row][column]; empty cells are undefined. */
  rows: Array<Array<CellValue | undefined>>;
}

export interface Workbook {
  sheets: Sheet[];
}

export const WORKBOOK_LIMITS = {
  // Calc expands the 255-slot standard workbook to about 30 million characters on save.
  maxCharacters: 32_000_000,
  maxSheets: 2_000,
  maxRows: 2_000,
  maxColumns: 1_024,
} as const;

export class WorkbookParseError extends Error {
  constructor(
    readonly source: string,
    readonly detail: string,
  ) {
    super(`${source} could not be read as a flat OpenDocument spreadsheet (.fods). ${detail}`);
    this.name = "WorkbookParseError";
  }
}

const SPREADSHEET_MIMETYPE = "application/vnd.oasis.opendocument.spreadsheet";

type XmlToken =
  | { kind: "open"; name: string; attributes: Record<string, string>; selfClosing: boolean }
  | { kind: "close"; name: string }
  | { kind: "text"; value: string };

interface PendingRow {
  cells: Array<CellValue | undefined>;
  repeat: number;
  column: number;
  hasValue: boolean;
}

interface PendingCell {
  repeat: number;
  type?: string;
  value?: string;
  booleanValue?: string;
  text: string;
  paragraphs: number;
}

export function parseFods(text: string, source = "workbook", maxExpandedCells = Infinity): Workbook {
  if (text.length > WORKBOOK_LIMITS.maxCharacters) {
    throw new WorkbookParseError(source, `The file is larger than ${WORKBOOK_LIMITS.maxCharacters} characters.`);
  }
  const sheets: Sheet[] = [];
  let expandedCells = 0;
  let sawDocument = false;
  let sawSpreadsheet = false;
  let spreadsheetDepth = 0;
  let embeddedDepth = 0;
  let tableDepth = 0;
  let sheet: Sheet | undefined;
  let nextRow = 0;
  let row: PendingRow | undefined;
  let cell: PendingCell | undefined;
  let annotationDepth = 0;
  let paragraphDepth = 0;

  const finishCell = () => {
    if (cell && row && sheet) {
      const value = cellValue(cell);
      if (value !== undefined) {
        if (row.column + cell.repeat > WORKBOOK_LIMITS.maxColumns) {
          throw new WorkbookParseError(
            source,
            `Sheet "${sheet.name}" has values beyond column ${WORKBOOK_LIMITS.maxColumns} in row ${nextRow + 1}.`,
          );
        }
        for (let offset = 0; offset < cell.repeat; offset += 1) row.cells[row.column + offset] = value;
        row.hasValue = true;
      }
      row.column += cell.repeat;
    }
    cell = undefined;
    annotationDepth = 0;
    paragraphDepth = 0;
  };

  const finishRow = () => {
    if (row && sheet) {
      if (row.hasValue) {
        if (nextRow + row.repeat > WORKBOOK_LIMITS.maxRows) {
          throw new WorkbookParseError(source, `Sheet "${sheet.name}" has values beyond row ${WORKBOOK_LIMITS.maxRows}.`);
        }
        expandedCells += row.cells.length * row.repeat;
        if (expandedCells > maxExpandedCells) {
          throw new WorkbookParseError(source, `The workbook exceeds ${maxExpandedCells} expanded cells.`);
        }
        while (sheet.rows.length < nextRow) sheet.rows.push([]);
        const cells = Array.from(row.cells, (value) => value);
        for (let offset = 0; offset < row.repeat; offset += 1) sheet.rows.push(offset === 0 ? cells : [...cells]);
      }
      nextRow += row.repeat;
    }
    row = undefined;
  };

  const finishSheet = () => {
    if (sheet) sheets.push(sheet);
    sheet = undefined;
    row = undefined;
    cell = undefined;
  };

  for (const token of tokenize(text, source)) {
    if (token.kind === "text") {
      if (cell && paragraphDepth > 0 && annotationDepth === 0) cell.text += token.value.replace(/[ \t\r\n]+/g, " ");
      continue;
    }

    const { name } = token;
    if (name === "draw:object" || name === "draw:object-ole") {
      if (token.kind === "open" && !token.selfClosing) embeddedDepth += 1;
      if (token.kind === "close" && embeddedDepth > 0) embeddedDepth -= 1;
      continue;
    }
    if (embeddedDepth > 0) continue;

    if (token.kind === "close") {
      if (name === "office:spreadsheet") spreadsheetDepth = Math.max(0, spreadsheetDepth - 1);
      else if (name === "table:table" && tableDepth > 0) {
        tableDepth -= 1;
        if (tableDepth === 0) finishSheet();
      } else if (name === "table:table-row" && tableDepth === 1) finishRow();
      else if ((name === "table:table-cell" || name === "table:covered-table-cell") && cell) finishCell();
      else if (name === "office:annotation" && annotationDepth > 0) annotationDepth -= 1;
      else if ((name === "text:p" || name === "text:h") && paragraphDepth > 0) paragraphDepth -= 1;
      continue;
    }

    const { attributes, selfClosing } = token;
    if (name === "office:document") {
      sawDocument = true;
      const mimetype = attributes["office:mimetype"];
      if (mimetype !== undefined && mimetype !== SPREADSHEET_MIMETYPE) {
        throw new WorkbookParseError(source, `The document is ${mimetype}, not a spreadsheet.`);
      }
    } else if (name === "office:spreadsheet") {
      sawSpreadsheet = true;
      if (!selfClosing) spreadsheetDepth += 1;
    } else if (spreadsheetDepth === 0) {
      continue;
    } else if (name === "table:table") {
      tableDepth += 1;
      if (tableDepth === 1) {
        if (sheets.length >= WORKBOOK_LIMITS.maxSheets) {
          throw new WorkbookParseError(source, `The workbook has more than ${WORKBOOK_LIMITS.maxSheets} sheets.`);
        }
        sheet = { name: attributes["table:name"] ?? `Sheet${sheets.length + 1}`, rows: [] };
        nextRow = 0;
      }
      if (selfClosing) {
        tableDepth -= 1;
        if (tableDepth === 0) finishSheet();
      }
    } else if (name === "table:table-row" && tableDepth === 1 && sheet) {
      row = { cells: [], repeat: repeatCount(attributes["table:number-rows-repeated"]), column: 0, hasValue: false };
      if (selfClosing) finishRow();
    } else if ((name === "table:table-cell" || name === "table:covered-table-cell") && tableDepth === 1 && row) {
      cell = {
        repeat: repeatCount(attributes["table:number-columns-repeated"]),
        type: attributes["office:value-type"],
        value: attributes["office:value"],
        booleanValue: attributes["office:boolean-value"],
        text: "",
        paragraphs: 0,
      };
      if (selfClosing) finishCell();
    } else if (cell) {
      if (name === "office:annotation") {
        if (!selfClosing) annotationDepth += 1;
      } else if (name === "text:p" || name === "text:h") {
        if (annotationDepth === 0) {
          if (cell.paragraphs > 0) cell.text += "\n";
          cell.paragraphs += 1;
        }
        if (!selfClosing) paragraphDepth += 1;
      } else if (annotationDepth === 0 && paragraphDepth > 0) {
        if (name === "text:s") cell.text += " ".repeat(Math.min(repeatCount(attributes["text:c"]), 1000));
        else if (name === "text:tab") cell.text += "\t";
        else if (name === "text:line-break") cell.text += "\n";
      }
    }
  }

  if (!sawDocument) {
    throw new WorkbookParseError(
      source,
      "It has no <office:document> root element. Save it from a spreadsheet application as Flat XML ODF Spreadsheet (.fods).",
    );
  }
  if (!sawSpreadsheet) throw new WorkbookParseError(source, "The document does not contain a spreadsheet.");
  return { sheets };
}

export interface FodsWriteOptions {
  /** Raw <style:style> elements for office:styles, such as styles applied by conditional maps. */
  namedStyles?: string[];
  /** Raw <style:style> elements for office:automatic-styles. */
  automaticStyles?: string[];
  /** Column widths such as "3cm"; the last width applies to every remaining column. */
  columnWidths?: (sheet: Sheet) => string[] | undefined;
  /** Default cell styles of columns, used by empty cells; the last style applies to every remaining column. */
  columnCellStyles?: (sheet: Sheet) => Array<string | undefined> | undefined;
  /** How many columns to describe, so column defaults also cover cells beyond the written values. */
  columnCount?: (sheet: Sheet) => number | undefined;
  cellStyle?: (sheet: Sheet, row: number, column: number) => string | undefined;
  /** Raw <table:content-validation> elements, such as lists of allowed values. */
  contentValidations?: string[];
  cellValidation?: (sheet: Sheet, row: number, column: number) => string | undefined;
  /** Protected sheets only allow editing cells whose style unlocks them, and keep rows and columns from being inserted or deleted. */
  protectedSheet?: (sheet: Sheet) => boolean;
  /** Keeps sheets from being added, deleted, renamed, or moved. */
  structureProtected?: boolean;
  /** Raw contents of office:settings, such as frozen header rows. */
  settings?: string;
}

export function writeFods(workbook: Workbook, options: FodsWriteOptions = {}): string {
  const columnStyles = new Map<string, string>();
  const tables = workbook.sheets.map((sheet) => writeSheet(sheet, options, columnStyles));
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"' +
      ' xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"' +
      ' xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"' +
      ' xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"' +
      ' xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"' +
      ' xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0"' +
      ' xmlns:of="urn:oasis:names:tc:opendocument:xmlns:of:1.2"' +
      ` office:version="1.3" office:mimetype="${SPREADSHEET_MIMETYPE}">`,
    ...(options.settings ? [" <office:settings>", options.settings, " </office:settings>"] : []),
    " <office:styles>",
    ...(options.namedStyles ?? []).map((style) => `  ${style}`),
    " </office:styles>",
    " <office:automatic-styles>",
    ...[...columnStyles].map(
      ([width, name]) =>
        `  <style:style style:name="${name}" style:family="table-column"><style:table-column-properties style:column-width="${escapeXml(width)}"/></style:style>`,
    ),
    ...(options.automaticStyles ?? []).map((style) => `  ${style}`),
    " </office:automatic-styles>",
    " <office:body>",
    `  <office:spreadsheet${options.structureProtected ? ' table:structure-protected="true"' : ""}>`,
    ...(options.contentValidations && options.contentValidations.length > 0
      ? ["   <table:content-validations>", ...options.contentValidations.map((validation) => `    ${validation}`), "   </table:content-validations>"]
      : []),
    ...tables,
    "  </office:spreadsheet>",
    " </office:body>",
    "</office:document>",
    "",
  ];
  return lines.join("\n");
}

function writeSheet(sheet: Sheet, options: FodsWriteOptions, columnStyles: Map<string, string>): string {
  const protectedSheet = options.protectedSheet?.(sheet) ? ' table:protected="true"' : "";
  const lines = [`   <table:table table:name="${escapeXml(sheet.name)}"${protectedSheet}>`];
  const columnCount = Math.max(
    1,
    options.columnCount?.(sheet) ?? 0,
    sheet.rows.reduce((count, cells) => Math.max(count, cells.length), 0),
  );
  const widths = options.columnWidths?.(sheet);
  const cellStyles = options.columnCellStyles?.(sheet);
  const pick = <T>(list: T[] | undefined, column: number): T | undefined => (list && list.length > 0 ? list[Math.min(column, list.length - 1)] : undefined);
  for (let column = 0; column < columnCount; ) {
    const width = pick(widths, column);
    const cellStyle = pick(cellStyles, column);
    let repeat = 1;
    while (column + repeat < columnCount && pick(widths, column + repeat) === width && pick(cellStyles, column + repeat) === cellStyle) repeat += 1;
    let styleName: string | undefined;
    if (width) {
      styleName = columnStyles.get(width);
      if (!styleName) {
        styleName = `co${columnStyles.size + 1}`;
        columnStyles.set(width, styleName);
      }
    }
    const styleAttribute = styleName ? ` table:style-name="${styleName}"` : "";
    const defaultAttribute = cellStyle ? ` table:default-cell-style-name="${escapeXml(cellStyle)}"` : "";
    lines.push(`    <table:table-column${styleAttribute}${defaultAttribute}${repeatAttribute("columns", repeat)}/>`);
    column += repeat;
  }

  if (sheet.rows.length === 0) lines.push("    <table:table-row><table:table-cell/></table:table-row>");
  for (let rowIndex = 0; rowIndex < sheet.rows.length; ) {
    const cells = sheet.rows[rowIndex] ?? [];
    if (cells.every(isEmptyValue)) {
      let repeat = 1;
      while (rowIndex + repeat < sheet.rows.length && (sheet.rows[rowIndex + repeat] ?? []).every(isEmptyValue)) repeat += 1;
      lines.push(`    <table:table-row${repeatAttribute("rows", repeat)}><table:table-cell/></table:table-row>`);
      rowIndex += repeat;
      continue;
    }
    lines.push("    <table:table-row>");
    for (let column = 0; column < cells.length; ) {
      const value = cells[column];
      if (isEmptyValue(value)) {
        let repeat = 1;
        while (column + repeat < cells.length && isEmptyValue(cells[column + repeat])) repeat += 1;
        lines.push(`     <table:table-cell${repeatAttribute("columns", repeat)}/>`);
        column += repeat;
        continue;
      }
      const style = options.cellStyle?.(sheet, rowIndex, column);
      const validation = options.cellValidation?.(sheet, rowIndex, column);
      let repeat = 1;
      while (
        column + repeat < cells.length &&
        cells[column + repeat] === value &&
        options.cellStyle?.(sheet, rowIndex, column + repeat) === style &&
        options.cellValidation?.(sheet, rowIndex, column + repeat) === validation
      ) {
        repeat += 1;
      }
      lines.push(`     ${writeCell(value as CellValue, style, validation, repeat)}`);
      column += repeat;
    }
    lines.push("    </table:table-row>");
    rowIndex += 1;
  }
  lines.push("   </table:table>");
  return lines.join("\n");
}

function writeCell(value: CellValue, styleName: string | undefined, validation: string | undefined, repeat: number): string {
  const attributes =
    `${styleName ? ` table:style-name="${escapeXml(styleName)}"` : ""}` +
    `${validation ? ` table:content-validation-name="${escapeXml(validation)}"` : ""}` +
    repeatAttribute("columns", repeat);
  if (typeof value === "number") {
    return `<table:table-cell${attributes} office:value-type="float" office:value="${value}"><text:p>${value}</text:p></table:table-cell>`;
  }
  if (typeof value === "boolean") {
    return `<table:table-cell${attributes} office:value-type="boolean" office:boolean-value="${value}"><text:p>${value ? "TRUE" : "FALSE"}</text:p></table:table-cell>`;
  }
  const paragraphs = value
    .split("\n")
    .map((line) => `<text:p>${writeText(line)}</text:p>`)
    .join("");
  return `<table:table-cell${attributes} office:value-type="string">${paragraphs}</table:table-cell>`;
}

function writeText(text: string): string {
  return escapeXml(text)
    .replace(/\t/g, "<text:tab/>")
    .replace(/ {2,}/g, (spaces) => ` <text:s text:c="${spaces.length - 1}"/>`)
    .replace(/^ /, "<text:s/>");
}

function repeatAttribute(kind: "rows" | "columns", repeat: number): string {
  return repeat > 1 ? ` table:number-${kind}-repeated="${repeat}"` : "";
}

function isEmptyValue(value: CellValue | undefined): boolean {
  return value === undefined || value === "";
}

function cellValue(cell: PendingCell): CellValue | undefined {
  if (cell.type === "float" || cell.type === "percentage" || cell.type === "currency") {
    const number = Number(cell.value);
    if (cell.value !== undefined && Number.isFinite(number)) return number;
  } else if (cell.type === "boolean") {
    if (cell.booleanValue === "true") return true;
    if (cell.booleanValue === "false") return false;
  }
  return cell.text.length > 0 ? cell.text : undefined;
}

function repeatCount(value: string | undefined): number {
  const count = Number(value);
  return Number.isInteger(count) && count >= 1 ? count : 1;
}

function* tokenize(text: string, source: string): Generator<XmlToken> {
  let index = 0;
  while (index < text.length) {
    const start = text.indexOf("<", index);
    if (start === -1) {
      yield { kind: "text", value: decodeEntities(text.slice(index)) };
      return;
    }
    if (start > index) yield { kind: "text", value: decodeEntities(text.slice(index, start)) };

    if (text.startsWith("<?", start)) {
      index = requireIndex(text, "?>", start, source) + 2;
      continue;
    }
    if (text.startsWith("<!--", start)) {
      index = requireIndex(text, "-->", start, source) + 3;
      continue;
    }
    if (text.startsWith("<![CDATA[", start)) {
      const end = requireIndex(text, "]]>", start, source);
      yield { kind: "text", value: text.slice(start + 9, end) };
      index = end + 3;
      continue;
    }
    if (text.startsWith("<!", start)) {
      throw new WorkbookParseError(source, "Document type declarations are not supported.");
    }

    const end = findTagEnd(text, start, source);
    const body = text.slice(start + 1, end);
    index = end + 1;
    if (body.startsWith("/")) {
      yield { kind: "close", name: body.slice(1).trim() };
      continue;
    }
    const selfClosing = body.endsWith("/");
    const content = selfClosing ? body.slice(0, -1) : body;
    const nameMatch = /^[^\s/>]+/.exec(content);
    if (!nameMatch) throw new WorkbookParseError(source, `The XML has a malformed tag at character ${start}.`);
    yield {
      kind: "open",
      name: nameMatch[0],
      attributes: parseAttributes(content.slice(nameMatch[0].length)),
      selfClosing,
    };
  }
}

function findTagEnd(text: string, start: number, source: string): number {
  let quote: string | undefined;
  for (let index = start + 1; index < text.length; index += 1) {
    const character = text[index];
    if (quote) {
      if (character === quote) quote = undefined;
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === ">") {
      return index;
    }
  }
  throw new WorkbookParseError(source, "The XML ends inside a tag.");
}

function requireIndex(text: string, token: string, from: number, source: string): number {
  const index = text.indexOf(token, from);
  if (index === -1) throw new WorkbookParseError(source, "The XML ends unexpectedly.");
  return index;
}

const ATTRIBUTE_PATTERN = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function parseAttributes(text: string): Record<string, string> {
  const attributes = Object.create(null) as Record<string, string>;
  for (const match of text.matchAll(ATTRIBUTE_PATTERN)) {
    attributes[match[1]] = decodeEntities(match[2] ?? match[3] ?? "");
  }
  return attributes;
}

const NAMED_ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

function decodeEntities(value: string): string {
  if (!value.includes("&")) return value;
  return value.replace(/&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith("#")) {
      const code = entity[1] === "x" || entity[1] === "X" ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[entity] ?? match;
  });
}

export function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot", "'": "apos" }[character]};`);
}
