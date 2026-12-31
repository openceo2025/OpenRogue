import { PATTERNS, SEALS } from "../armory";
import { BAGS, ELEMENTS, VFX } from "../discovery";
import { GROUPS, HAZARDS, ROLES, TRAITS, ABILITIES, keysOf } from "../adventure";
import { escapeXml, type CellValue, type FodsWriteOptions, type Sheet } from "./fods";
import {
  ART_KINDS,
  artSheetName,
  ENEMY_AI,
  FLOORS_SHEET,
  GAME_SHEET,
  INFO_SHEET,
  isNoteSheetName,
  ITEM_CATEGORIES,
  ITEM_EFFECTS,
  LIST_SHEETS,
  MAP_GENERATORS,
  PALETTE_SHEET,
  PORTRAITS_SHEET, DIALOGUES_SHEET,
} from "./records";

export interface PresentationOptions {
  /** The default workbook also keeps sheets from being added, deleted, or renamed. */
  role: "default" | "override";
  /** Every sheet that will be written, in order; drawing and layout sheets each get their own color styles. */
  sheets: Sheet[];
  /** Palette colors by key, so pixel cells show their color in a spreadsheet application. */
  palette: Map<string, string>;
  /** Colors of tile numbers, so map layout cells show their tile. */
  tileColors?: Map<number, string>;
}

type SheetType = "note" | "info" | "fields" | "list" | "floors" | "palette" | "grid" | "art";

interface SheetLayout {
  type: SheetType;
  header?: number;
  labels: Map<number, string>;
  fieldRows: Set<number>;
  markerRows: Set<number>;
  pixelRows: Set<number>;
  gridRows: Set<number>;
}

/** Enough columns that column defaults cover every cell a person may fill in. */
const COLUMN_COUNT = 1024;
const LIST_WIDTHS: Record<string, string> = { script: "17cm", features: "8cm", tofloor: "3cm", no: "1.2cm", name: "3.8cm", objective: "9cm", description: "9cm", note: "7cm" };
const LISTED_VALUES: Record<string, Record<string, readonly string[]>> = {
  [LIST_SHEETS.enemy]: { element: keysOf(ELEMENTS), weak: keysOf(ELEMENTS), resist: keysOf(ELEMENTS), ai: ENEMY_AI, ability: keysOf(ABILITIES), lineage: ["line","single","unique"] },
  [LIST_SHEETS.player]: { role: keysOf(ROLES), sex: ["male","female"], trait: keysOf(TRAITS) },
  [LIST_SHEETS.trap]: { hazard: keysOf(HAZARDS) },
  [LIST_SHEETS.sound]: { wave: ["sine","triangle","square","sawtooth"] },
  [LIST_SHEETS.map]: { generator: MAP_GENERATORS },
  [LIST_SHEETS.item]: { purify: ["true", "false"], pattern: keysOf(PATTERNS), seal: keysOf(SEALS), imprint: keysOf(SEALS), storage: keysOf(BAGS), visual: keysOf(VFX), element: keysOf(ELEMENTS), category: ITEM_CATEGORIES, effect: ITEM_EFFECTS, group: keysOf(GROUPS) },
};

/**
 * How a workbook looks and what it guards in a spreadsheet application: header rows and field
 * names are locked, every other cell can be edited, rows and columns cannot be inserted or deleted,
 * pixel and map cells show their colors, choice columns offer lists, and list sheets keep their
 * header row in view. The game reads none of this; it only makes accidents less likely.
 *
 * LibreOffice turns the color rules of a cell style into conditional formatting only on the first
 * sheet that uses the style, so every drawing and layout sheet gets color styles of its own.
 */
export function workbookPresentation(options: PresentationOptions): FodsWriteOptions {
  const keys = [...options.palette.keys()];
  const tiles = [...(options.tileColors ?? new Map<number, string>())];
  const layouts = new Map(options.sheets.map((sheet) => [sheet, readLayout(sheet)]));
  const layoutOf = (sheet: Sheet) => {
    let layout = layouts.get(sheet);
    if (!layout) {
      layout = readLayout(sheet);
      layouts.set(sheet, layout);
    }
    return layout;
  };
  const colorStyleNames = new Map<Sheet, string>();
  options.sheets.forEach((sheet, index) => {
    const type = layoutOf(sheet).type;
    if (type === "art") colorStyleNames.set(sheet, `cePixel_${index}`);
    if (type === "grid") colorStyleNames.set(sheet, `ceTile_${index}`);
  });
  const colorStyleOf = (sheet: Sheet) => colorStyleNames.get(sheet) ?? (layoutOf(sheet).type === "grid" ? "ceTile" : "cePixel");
  const pixelMaps = keys.map((key, index) => `<style:map style:condition="${escapeXml(`cell-content()="${key}"`)}" style:apply-style-name="Pixel_${index}"/>`).join("");
  const tileMaps = tiles.map(([number]) => `<style:map style:condition="cell-content()=${number}" style:apply-style-name="Tile_${number}"/>`).join("");
  const colorStyle = (name: string, maps: string) =>
    `<style:style style:name="${name}" style:family="table-cell"><style:table-cell-properties style:cell-protect="none"/><style:paragraph-properties fo:text-align="center"/>${maps}</style:style>`;

  const swatchOf = new Map<string, number>(keys.map((key, index) => [(options.palette.get(key) as string).toLowerCase(), index]));
  const validations: string[] = [];
  const validationNames = new Map<string, string>();
  for (const [sheetName, columns] of Object.entries(LISTED_VALUES)) {
    for (const [column, values] of Object.entries(columns)) {
      const name = `list_${sheetName}_${column}`;
      validationNames.set(`${sheetName}.${column}`, name);
      const condition = `of:cell-content-is-in-list(${values.map((value) => `"${value}"`).join(";")})`;
      validations.push(
        `<table:content-validation table:name="${name}" table:condition="${escapeXml(condition)}" table:allow-empty-cell="true" table:display-list="unsorted" table:base-cell-address="${sheetName}.A1">` +
          `<table:error-message table:message-type="stop" table:display="true"><text:p>${escapeXml(`Choose ${values.join(", ")}.`)}</text:p></table:error-message></table:content-validation>`,
      );
    }
  }

  return {
    namedStyles: [
      `<style:style style:name="Header" style:family="table-cell"><style:table-cell-properties fo:background-color="#2b3040" style:cell-protect="protected"/><style:text-properties fo:color="#ffffff" fo:font-weight="bold"/></style:style>`,
      `<style:style style:name="Marker" style:family="table-cell"><style:table-cell-properties fo:background-color="#dfe4ee" style:cell-protect="none"/><style:text-properties fo:font-weight="bold"/></style:style>`,
      ...keys.map((key, index) => {
        const color = options.palette.get(key) as string;
        return `<style:style style:name="Pixel_${index}" style:family="table-cell"><style:table-cell-properties fo:background-color="${color}"/><style:text-properties fo:color="${color}"/></style:style>`;
      }),
      ...tiles.map(
        ([number, color]) =>
          `<style:style style:name="Tile_${number}" style:family="table-cell"><style:table-cell-properties fo:background-color="${color}"/><style:text-properties fo:color="${contrast(color)}"/></style:style>`,
      ),
    ],
    automaticStyles: [
      `<style:style style:name="ceHeader" style:family="table-cell" style:parent-style-name="Header"/>`,
      `<style:style style:name="ceMarker" style:family="table-cell" style:parent-style-name="Marker"/>`,
      `<style:style style:name="ceOpen" style:family="table-cell"><style:table-cell-properties style:cell-protect="none"/></style:style>`,
      colorStyle("cePixel", pixelMaps),
      colorStyle("ceTile", tileMaps),
      ...[...colorStyleNames.values()].map((name) => colorStyle(name, name.startsWith("ceTile") ? tileMaps : pixelMaps)),
      ...keys.map((key, index) => {
        const color = options.palette.get(key) as string;
        return `<style:style style:name="ceSwatch_${index}" style:family="table-cell"><style:table-cell-properties fo:background-color="${color}" style:cell-protect="none"/><style:text-properties fo:color="${contrast(color)}"/></style:style>`;
      }),
    ],
    contentValidations: validations,
    structureProtected: options.role === "default",
    protectedSheet: (sheet) => layoutOf(sheet).type !== "note",
    columnCount: (sheet) => (layoutOf(sheet).type === "note" ? undefined : COLUMN_COUNT),
    columnWidths: (sheet) => {
      const layout = layoutOf(sheet);
      switch (layout.type) {
        case "note":
          return ["26cm"];
        case "list":
        case "floors": {
          const fallback = layout.type === "floors" ? "1.9cm" : "2.4cm";
          const count = Math.max(0, ...layout.labels.keys()) + 1;
          return [...Array.from({ length: count }, (_, column) => LIST_WIDTHS[layout.labels.get(column) ?? ""] ?? fallback), fallback];
        }
        case "palette":
          return ["1.6cm", "2.6cm", "5cm"];
        case "grid":
          return ["2.2cm", "0.75cm"];
        case "art":
          return ["2.4cm", "2cm", "0.5cm"];
        default:
          return ["3.4cm", "6.5cm", "10cm"];
      }
    },
    columnCellStyles: (sheet) => {
      const layout = layoutOf(sheet);
      if (layout.type === "note" || layout.type === "info") return undefined;
      if (layout.type === "grid") return ["ceOpen", colorStyleOf(sheet)];
      if (layout.type === "art") return ["ceOpen", "ceOpen", colorStyleOf(sheet)];
      return ["ceOpen"];
    },
    cellStyle: (sheet, row, column) => {
      const layout = layoutOf(sheet);
      switch (layout.type) {
        case "note":
          return undefined;
        case "info":
        case "fields":
          return column === 0 ? "ceHeader" : layout.type === "info" ? undefined : "ceOpen";
        case "list":
        case "floors":
          return row === layout.header ? "ceHeader" : "ceOpen";
        case "palette": {
          if (row === layout.header) return "ceHeader";
          const swatch = column === 1 ? swatchOf.get(String(sheet.rows[row]?.[1] ?? "").trim().toLowerCase()) : undefined;
          return swatch === undefined ? "ceOpen" : `ceSwatch_${swatch}`;
        }
        case "grid":
          if (layout.gridRows.has(row) && column >= 1) return colorStyleOf(sheet);
          return layout.markerRows.has(row) || (layout.fieldRows.has(row) && column === 0) ? "ceMarker" : "ceOpen";
        case "art":
          if (layout.pixelRows.has(row) && column >= 2) return colorStyleOf(sheet);
          return layout.markerRows.has(row) || (layout.fieldRows.has(row) && column === 0) ? "ceMarker" : "ceOpen";
      }
    },
    cellValidation: (sheet, row, column) => {
      const layout = layoutOf(sheet);
      if (layout.type !== "list" || layout.header === undefined || row <= layout.header) return undefined;
      return validationNames.get(`${sheet.name.trim().toLowerCase()}.${layout.labels.get(column)}`);
    },
    settings: frozenPanes(options.sheets),
  };
}

function sheetType(name: string): SheetType {
  const lower = name.trim().toLowerCase();
  if (isNoteSheetName(lower)) return "note";
  if (lower === INFO_SHEET) return "info";
  if (lower === GAME_SHEET) return "fields";
  if (lower === FLOORS_SHEET) return "floors";
  if (lower === PALETTE_SHEET) return "palette";
  if (lower === DIALOGUES_SHEET || lower === PORTRAITS_SHEET || Object.values(LIST_SHEETS).includes(lower)) return "list";
  if (/^map[-_ ]?\d+$/.test(lower)) return "grid";
  if (ART_KINDS.some((kind) => lower === artSheetName(kind) || new RegExp(`^${kind}-art[-_ ]?\\d+$`).test(lower))) return "art";
  return "note";
}

function readLayout(sheet: Sheet): SheetLayout {
  const layout: SheetLayout = {
    type: sheetType(sheet.name),
    labels: new Map(),
    fieldRows: new Set(),
    markerRows: new Set(),
    pixelRows: new Set(),
    gridRows: new Set(),
  };
  const firstText = (row: number) => {
    const value = sheet.rows[row]?.[0];
    return typeof value === "string" ? value.trim() : undefined;
  };
  const blank = (row: number) => (sheet.rows[row] ?? []).every((value: CellValue | undefined) => value === undefined || value === "");
  if (layout.type === "list" || layout.type === "floors" || layout.type === "palette") {
    for (let row = 0; row < sheet.rows.length; row += 1) {
      if (blank(row) || firstText(row)?.startsWith("#")) continue;
      layout.header = row;
      (sheet.rows[row] ?? []).forEach((value, column) => {
        if (value !== undefined) layout.labels.set(column, String(value).trim());
      });
      break;
    }
    return layout;
  }
  let section: string | undefined;
  let sectionHasContent = false;
  for (let row = 0; row < sheet.rows.length; row += 1) {
    const text = firstText(row);
    if (text?.startsWith("#")) continue;
    if (text && /^\[[^\]]+\]$/.test(text)) {
      layout.markerRows.add(row);
      section = text.slice(1, -1).trim().toLowerCase();
      sectionHasContent = false;
      continue;
    }
    if (section === undefined) {
      if (!blank(row)) layout.fieldRows.add(row);
      continue;
    }
    if (layout.type === "art") {
      layout.pixelRows.add(row);
    } else if (section === "grid" && !blank(row)) {
      layout.gridRows.add(row);
    } else if (section === "placements" && !blank(row) && !sectionHasContent) {
      // The first row of [placements] names its columns.
      layout.markerRows.add(row);
    }
    if (!blank(row)) sectionHasContent = true;
  }
  return layout;
}

/** View settings that keep the header row, and the no and name columns of list sheets, in view while scrolling. */
function frozenPanes(sheets: Sheet[]): string {
  const entry = (name: string, columns: number) =>
    `<config:config-item-map-entry config:name="${escapeXml(name)}">` +
    `<config:config-item config:name="HorizontalSplitMode" config:type="short">${columns > 0 ? 2 : 0}</config:config-item>` +
    `<config:config-item config:name="VerticalSplitMode" config:type="short">2</config:config-item>` +
    `<config:config-item config:name="HorizontalSplitPosition" config:type="int">${columns}</config:config-item>` +
    `<config:config-item config:name="VerticalSplitPosition" config:type="int">1</config:config-item>` +
    `<config:config-item config:name="ActiveSplitRange" config:type="short">${columns > 0 ? 3 : 2}</config:config-item>` +
    `<config:config-item config:name="PositionLeft" config:type="int">0</config:config-item>` +
    `<config:config-item config:name="PositionRight" config:type="int">${columns}</config:config-item>` +
    `<config:config-item config:name="PositionTop" config:type="int">0</config:config-item>` +
    `<config:config-item config:name="PositionBottom" config:type="int">1</config:config-item>` +
    `</config:config-item-map-entry>`;
  const frozen = new Set([...Object.values(LIST_SHEETS), FLOORS_SHEET, PALETTE_SHEET, PORTRAITS_SHEET, DIALOGUES_SHEET]);
  const tables = sheets
    .filter((sheet) => frozen.has(sheet.name.trim().toLowerCase()))
    .map((sheet) => entry(sheet.name, [PALETTE_SHEET, PORTRAITS_SHEET, DIALOGUES_SHEET].includes(sheet.name.trim().toLowerCase()) ? 0 : 2))
    .join("");
  const active = sheets.find((sheet) => sheet.name.trim().toLowerCase() === "readme")?.name ?? sheets[0]?.name ?? "";
  return (
    `<config:config-item-set config:name="ooo:view-settings"><config:config-item-map-indexed config:name="Views"><config:config-item-map-entry>` +
    `<config:config-item config:name="ViewId" config:type="string">view1</config:config-item>` +
    `<config:config-item-map-named config:name="Tables">${tables}</config:config-item-map-named>` +
    `<config:config-item config:name="ActiveTable" config:type="string">${escapeXml(active)}</config:config-item>` +
    `</config:config-item-map-entry></config:config-item-map-indexed></config:config-item-set>`
  );
}

function contrast(color: string): string {
  const [red, green, blue] = [1, 3, 5].map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16));
  return 0.299 * red + 0.587 * green + 0.114 * blue > 140 ? "#1a1c2c" : "#ffffff";
}
