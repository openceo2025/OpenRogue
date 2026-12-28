import { EFFECT_RULES } from "./itemRules";
import { scoreURL, type Score } from "./score";
import { ContentCatalog, loadGameContent, type LoadedGameContent } from "./content";
import type { AssetSource, EntityDefinition, EntityKind, FixedMapDefinition, FloorDefinition, PixelArt, SpawnEntry } from "./types";
import { addColumn, paletteColors, setDrawing, setRow, setFloor, tileColorsFromArt, writeWorkbook, type CellUpdates, type Drawing } from "./workbook/edit";
import { parseFods, writeFods, type Workbook } from "./workbook/fods";
import { ART_KINDS, FLOOR_OPTIONAL_COLUMNS, GAME_ID, LIST_COLUMNS, LIST_SHEETS, MAX_RECORD_NUMBER, WORKBOOK_FORMAT, WORKBOOK_FORMAT_VERSION, artId, parseWorkbook, recordId } from "./workbook/records";
import { formatWorkbookIssue, type WorkbookSource } from "./workbook/resolve";

/** Local, data-only projects. Normal play never reads this storage key. */
export const STUDIO_MAX_BYTES = 2_000_000;
const MAX_CELLS = 300_000;
const ORIGIN = "工房の上書き.fods";

export interface StudioSources {
  defaults: WorkbookSource;
  override?: WorkbookSource;
  /** Supplies local embedded audio in the standalone build. Never supplied by a project. */
  mapAudio?: (url: string) => string;
}

export interface Project {
  sources: StudioSources;
  /** Parsed editable cells; immutable between successful commits. */
  book: Workbook;
  /** Canonical, compact FODS used for storage and round trips. */
  text: string;
  content: LoadedGameContent;
  palette: Map<string, string>;
  occupied: Record<EntityKind, Set<number>>;
}

export interface RecordEdit {
  kind: EntityKind;
  number: number;
  cells: CellUpdates;
  /** Omit for a stats-only edit. Copy a donor's resolved drawing before painting. */
  drawing?: Drawing;
}

export class StudioIssue extends Error {
  constructor(message: string, readonly details: string[] = []) {
    super(message);
  }
}

export function loadWithAudio(sources: StudioSources): LoadedGameContent {
  const content = loadGameContent(sources.defaults, sources.override);
  const map = sources.mapAudio;
  if (map) for (const asset of Object.values(content.catalog.pack.audio)) toLocalAudio(asset, map);
  return content;
}

function toLocalAudio(asset: AssetSource, map: (url: string) => string): void {
  asset.url = map(asset.url);
  if (asset.fallbackUrl) asset.fallbackUrl = map(asset.fallbackUrl);
}

export function startProject(sources: StudioSources, incoming?: string): Project {
  const base = parseFods(sources.defaults.text, sources.defaults.source);
  const text = incoming ?? sources.override?.text;
  const book = text === undefined ? {
    sheets: [{ name: "workbook", rows: [["format", WORKBOOK_FORMAT], ["version", WORKBOOK_FORMAT_VERSION]] }],
  } : readStudioBook(text);
  return checkedProject(sources, base, book);
}

function readStudioBook(text: string): Workbook {
  if (new TextEncoder().encode(text).length > STUDIO_MAX_BYTES) throw new StudioIssue("工房で読める .fods は2MBまでです。");
  let book: Workbook;
  try {
    book = parseFods(text, ORIGIN, MAX_CELLS);
  } catch (error) {
    throw new StudioIssue("上書き用 .fods を読み込めません。LibreOfficeの「フラットXML ODF表計算ドキュメント」で保存してください。", [String(error)]);
  }
  // An imported project may change spreadsheet data, never the start screen or audio paths.
  if (book.sheets.some((sheet) => sheet.name.trim().toLowerCase() === GAME_ID)) {
    throw new StudioIssue("工房には game シートのない上書き用 .fods を読み込んでください。元データや音声設定は変更しません。");
  }
  return book;
}

function checkedProject(sources: StudioSources, base: Workbook, book: Workbook): Project {
  const text = writeFods(book);
  // Check the *serialized* workbook, which is what subsequent browsers and the normal game will read.
  readStudioBook(text);
  const active = loadWithAudio({
    ...sources,
    override: { text, source: ORIGIN, baseUrl: sources.defaults.baseUrl },
  });
  const report = active.report;
  const problems = [...report.fallbacks.flatMap((record) => record.issues), ...report.warnings].map(formatWorkbookIssue);
  if (problems.length) throw new StudioIssue("ワークブックの変更を適用できません。下の項目を直してください。", problems.slice(0, 12));
  const occupied = { player: new Set<number>(), enemy: new Set<number>(), item: new Set<number>() };
  const pack = active.catalog.pack;
  const use = (id: string | undefined) => {
    if (!id) return;
    const kind = id.split("-")[0];
    if (kind === "player" || kind === "enemy" || kind === "item") occupied[kind].add(numberOf(id));
  };
  for (const unit of parseWorkbook(book).units) {
    const owner = unit.owner;
    if (owner && isEditable(owner.kind)) occupied[owner.kind].add(owner.number);
  }
  // Don't treat unused pinned IDs as available just because their art is blank.
  for (const scenario of pack.scenarios) {
    use(scenario.playerDefinitionId);
    for (const floor of scenario.floors) {
      for (const e of [...floor.enemySpawns, ...floor.itemSpawns]) use(e.definitionId);
    }
  }
  for (const map of pack.maps) if (map.kind === "fixed") for (const entity of map.placements) use(entity.definitionId);
  for (const entity of pack.entities) {
    use(entity.weaponId);
    use(entity.armorId);
    use(entity.drop?.itemId);
    if (pack.art[entity.artKey]) use(entity.id);
    // Built-in reserved names have exact standard forms. Custom-named rows are never overwritten by cloning.
    if (!reservedName(entity)) use(entity.id);
  }
  return { sources, book, text, content: active, palette: new Map([...paletteColors(base), ...paletteColors(book)]), occupied };
}

function isEditable(kind: string): kind is EntityKind {
  return ART_KINDS.includes(kind as typeof ART_KINDS[number]) && kind !== "tile";
}

export function numberOf(id: string): number {
  return Number(id.split("-")[1]);
}

function reservedName(entity: EntityDefinition): boolean {
  return entity.name === (entity.kind === "player" ? "冒険者" : (entity.kind === "enemy" ? "敵" : "道具") + numberOf(entity.id));
}

export function nextFree(project: Project, kind: EntityKind): number | undefined {
  for (let n = 1; n <= MAX_RECORD_NUMBER; n++) {
    if (!project.occupied[kind].has(n) && project.content.catalog.entities.has(recordId(kind, n))) return n;
  }
  return undefined;
}

export function entityCells(entity: EntityDefinition): CellUpdates {
  const { stats, growth, drop, item } = entity;
  const cells: CellUpdates = { name: entity.name };
  if (entity.kind !== "item" && stats) Object.assign(cells, { maxHp: stats.maxHp, attack: stats.attack, defense: stats.defense });
  if (entity.kind === "player" && growth) Object.assign(cells, {
    hpPerLevel: growth.hp, attackPerLevel: growth.attack, defensePerLevel: growth.defense,
    regen: entity.regen, bagSize: entity.bagSize, fullness: entity.fullness, hungerTurns: entity.hungerTurns,
    weapon: entity.weaponId ? numberOf(entity.weaponId) : undefined,
    armor: entity.armorId ? numberOf(entity.armorId) : undefined,
  });
  if (entity.kind === "enemy") Object.assign(cells, {
    ai: entity.ai, speed: entity.speed, accuracy: entity.accuracy, evasion: entity.evasion, exp: entity.exp,
    drop: drop ? numberOf(drop.itemId) : undefined, dropChance: drop?.chance,
  });
  if (item) Object.assign(cells, {
    description: item.description, category: item.category,
    effect: item.effect?.type, amount: item.effect && effectAmount(item.effect.type) ? item.effect.amount : undefined,
    attack: item.attack, defense: item.defense, critical: item.critical, count: item.count,
  });
  return cells;
}

export function effectAmount(effect: string | undefined): boolean {
  return !!effect && Object.hasOwn(EFFECT_RULES, effect) && EFFECT_RULES[effect as keyof typeof EFFECT_RULES].maxAmount > 0;
}

/** Create an independent art copy from the resolved color and frame data, even for recolored borrower rows. */
export function editableDrawing(art: PixelArt | undefined, palette: ReadonlyMap<string, string>): Drawing {
  if (!art) return { size: 16, frames: [Array.from({ length: 16 }, () => Array(16).fill(undefined))] };
  const keyByColor = new Map<string, string>();
  for (const [key, hex] of palette) if (!keyByColor.has(hex.toLowerCase())) keyByColor.set(hex.toLowerCase(), key);
  const keys = art.palette.map((hex) => keyByColor.get(hex.toLowerCase()));
  return {
    size: art.size, frameRate: art.frameRate, ...(art.directions && { directions: art.directions }),
    frames: art.frames.map((frame) => frame.map((row) => row.map((i) => i === 0 ? undefined : keys[i - 1]))),
  };
}

export function commitRecord(project: Project, edit: RecordEdit): Project {
  const { kind, cells, number, drawing } = edit;
  const id = recordId(kind, number);
  if (!project.content.catalog.entities.has(id)) throw new StudioIssue("その番号はワークブックにありません。");
  const book = structuredClone(project.book);
  const name = LIST_SHEETS[kind];
  let sheet = book.sheets.find((entry) => entry.name.trim().toLowerCase() === name);
  if (!sheet) {
    sheet = { name, rows: [[...LIST_COLUMNS[kind], "note"]] };
    book.sheets.push(sheet);
  }
  const header = sheet.rows.find((row) => row.some((cell) => String(cell).trim().toLowerCase() === "no"));
  if (!header) throw new StudioIssue(`${name} シートに no 列がありません。`);
  const fields = LIST_COLUMNS[kind].filter((field) => !["no", "art", "colors"].includes(field));
  const updates: CellUpdates = Object.fromEntries(fields.map((field) => [field, cells[field]]));
  if (drawing) Object.assign(updates, { art: undefined, colors: undefined });
  // Stats-only rows inherit the default row's artwork rule if that rule is not yet in the override.
  else if (!project.content.report.overrides.includes(id)) {
    const unit = parseWorkbook(parseFods(project.sources.defaults.text)).units.find((entry) => entry.id === id);
    if (unit?.borrow) Object.assign(updates, { art: unit.borrow.number, colors: unit.borrow.colors.map(([from, to]) => `${from}>${to}`).join(" ") });
  }
  for (const field of Object.keys(updates)) {
    if (!header.some((cell) => String(cell).trim().toLowerCase() === field.toLowerCase())) addColumn(book, name, field);
  }
  setRow(book, name, number, updates);
  if (drawing) setDrawing(book, kind, number, drawing);
  const next = checkedProject(project.sources, parseFods(project.sources.defaults.text), book);
  if (!next.content.report.overrides.includes(id) || (drawing && !next.content.report.overrides.includes(artId(kind, number)))) {
    throw new StudioIssue("変更をワークブックに反映できませんでした。");
  }
  return next;
}

/** Art-only tile edits never change walkability or the dungeon rules. */
export function commitTile(project: Project, number: number, drawing: Drawing): Project {
  const id=recordId("tile",number);
  const tile=project.content.catalog.tiles.get(id);
  if (!tile) throw new StudioIssue("タイルがありません。");
  const book=structuredClone(project.book);
  let sheet=book.sheets.find((s)=>s.name.trim().toLowerCase()==="tiles");
  if(!sheet){sheet={name:"tiles",rows:[[...LIST_COLUMNS.tile,"note"]]};book.sheets.push(sheet);}
  const header=sheet.rows.find(row=>row.some(cell=>String(cell).trim().toLowerCase()==="no"));
  for(const field of ["art","colors"])if(!header?.some(cell=>String(cell).trim().toLowerCase()===field)) addColumn(book,"tiles",field);
  setRow(book,"tiles",number,{name:tile.name,blocks:tile.blocks,art:undefined,colors:undefined});
  setDrawing(book,"tile",number,drawing);
  return checkedProject(project.sources,parseFods(project.sources.defaults.text),book);
}

export function commitEncounters(project: Project, scenarioId: string, first: number, last: number, changes: Pick<FloorDefinition,"enemySpawns"|"itemSpawns"|"enemies"|"items">): Project {
  const { catalog }=project.content;
  const scenario=catalog.scenarios.get(scenarioId);
  if(!scenario || !Number.isInteger(first) || !Number.isInteger(last) || first<1 || last<first || last>scenario.floors.length)throw new StudioIssue("階の範囲が正しくありません。");
  const book=structuredClone(project.book);
  let sheet=book.sheets.find(s=>s.name.trim().toLowerCase()==="floors");
  if(!sheet){sheet={name:"floors",rows:[["scenario","floor","map","enemies","items",...FLOOR_OPTIONAL_COLUMNS]]};book.sheets.push(sheet);}
  const header=sheet.rows.find(row=>row.some(cell=>String(cell).trim().toLowerCase()==="scenario"));
  for (const field of FLOOR_OPTIONAL_COLUMNS) {
    if (!header?.some(cell => String(cell).trim().toLowerCase() === field.toLowerCase())) addColumn(book, "floors", field);
  }
  const pairs=(entries: SpawnEntry[])=>entries.map(e=>({no:numberOf(e.definitionId),weight:e.weight}));
  // A scenario's floor list is one override unit. Write all the rows, changing only the chosen range.
  scenario.floors.forEach((f,index)=>{
    const used=index+1>=first&&index+1<=last?{...f,...changes}:f;
    const cells: CellUpdates = { map: numberOf(f.mapId), enemies: used.enemies, items: used.items };
    for (const field of FLOOR_OPTIONAL_COLUMNS) cells[field] = f[field];
    setFloor(book, numberOf(scenarioId), index + 1, {
      cells, enemySpawns: pairs(used.enemySpawns), itemSpawns: pairs(used.itemSpawns),
    });
  });
  return checkedProject(project.sources,parseFods(project.sources.defaults.text),book);
}

export function exportProject(project: Project): string {
  const styled = writeWorkbook(project.book, {
    role: "override",
    palette: project.palette,
    tileColors: tileColorsFromArt(project.content.catalog.pack),
  });
  // Keep even large exports re-importable; the style-free workbook has identical cell data.
  return new TextEncoder().encode(styled).length <= STUDIO_MAX_BYTES ? styled : project.text;
}

export interface Trial {
  player: string;
  enemy: string;
  item: string;
  seed: number;
  /** Without a scenario, play a compact practice room with the selected enemy and item. */
  scenario?: string;
  floor?: number;
  /** Composed audio is supplied separately from the worksheet, not accepted as an arbitrary URL. */
  score?: Score;
}

export function trialContent(project: Project, trial: Trial): LoadedGameContent {
  const { pack: original, entities, maps } = project.content.catalog;
  const pack = trial.score && Object.values(trial.score.tracks).some(track=>track.some(note=>note!==null))
    ? {...original,bgmKey:"bgm.studio",audio:{...original.audio,"bgm.studio":{url:scoreURL(trial.score)}}} : original;
  if (entities.get(trial.player)?.kind !== "player" || entities.get(trial.enemy)?.kind !== "enemy" || entities.get(trial.item)?.kind !== "item") {
    throw new StudioIssue("試遊する主人公・敵・道具を選んでください。");
  }
  if (!Number.isSafeInteger(trial.seed) || trial.seed < 0 || trial.seed > 0xffffffff) throw new StudioIssue("シードは0〜4294967295の整数にしてください。");
  const scenario = pack.scenarios.find((entry) => entry.id === trial.scenario);
  if (trial.scenario && !scenario) throw new StudioIssue("選択したダンジョンがありません。");
  if (scenario) {
    if(trial.floor!==undefined && (!Number.isInteger(trial.floor)||trial.floor<1||trial.floor>scenario.floors.length))throw new StudioIssue("試す階が正しくありません。");
    const playable = { ...scenario, playerDefinitionId: trial.player, name:trial.floor===undefined?scenario.name:`${scenario.name} · 元の${trial.floor}階の出現を確認`,
      floors:trial.floor===undefined?scenario.floors:[scenario.floors[trial.floor-1]] };
    const catalog = new ContentCatalog({ ...pack, entryScenarioId: scenario.id, scenarios: pack.scenarios.map((s) => s.id === scenario.id ? playable : s) });
    return { ...project.content, catalog };
  }
  // Reuse the shipped room's tiles, unless this project changed them.
  const tile = pack.tiles.find((entry) => entry.id === "tile-001" && !entry.blocks) ?? pack.tiles.find((entry) => !entry.blocks);
  const wall = pack.tiles.find((entry) => entry.id === "tile-002" && entry.blocks) ?? pack.tiles.find((entry) => entry.blocks);
  const goal = pack.tiles.find((entry) => entry.id === "tile-003" && !entry.blocks && entry.id !== tile?.id) ??
    pack.tiles.find((entry) => !entry.blocks && entry.id !== tile?.id);
  if (!tile || !goal) throw new StudioIssue("試遊室に使える床と出口のタイルがありません。");
  const layout = [
    "#############",
    "#...........#",
    "#......#....#",
    "#......#....#",
    "#.....E#...X#",
    "#.....P.....#",
    "#....I......#",
    "#...........#",
    "#############",
  ];
  const room: FixedMapDefinition = {
    kind: "fixed", id: "studio-map", name: "工房の試遊室",
    width: layout[0].length, height: layout.length,
    cells: layout.map((row) => [...row].map((c) => c === "#" ? (wall?.id ?? tile.id) : c === "X" ? goal.id : tile.id)),
    playerStart: { x: 6, y: 5 },
    placements: [{ definitionId: trial.enemy, x: 6, y: 4 }, { definitionId: trial.item, x: 5, y: 6 }],
  };
  if (maps.has(room.id)) throw new StudioIssue("試遊室用のマップIDが競合しました。");
  const entry = {
    id: "studio-trial", name: "工房の試遊室", objective: "上の敵と戦い、左下の道具を拾って試せます。出口の階段で終了します。",
    playerDefinitionId: trial.player, goalTileId: goal.id, listed: false,
    floors: [{ mapId: room.id, enemies: 0, items: 0, enemySpawns: [], itemSpawns: [] }],
  };
  return {
    ...project.content,
    catalog: new ContentCatalog({ ...pack, entryScenarioId: entry.id, maps: [...pack.maps, room], scenarios: [...pack.scenarios, entry] }),
  };
}
