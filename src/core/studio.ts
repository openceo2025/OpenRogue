import { EFFECT_RULES } from "./itemRules";
import { readScore, scoreURL, type Score } from "./score";
import { ContentCatalog, loadGameContent, type LoadedGameContent } from "./content";
import type { AssetSource, EntityDefinition, EntityKind, FixedMapDefinition, FloorDefinition, PixelArt, SpawnEntry } from "./types";
import { destinationText, featureText } from "./terrain";
import { readDialogue, speakers } from "./dialogue";
import type { TileDefinition } from "./types";
import { addColumn, paletteColors, setDialogue, setDrawing, setRow, setFloor, tileColorsFromArt, writeWorkbook, type CellUpdates, type Drawing } from "./workbook/edit";
import { parseFods, writeFods, type Workbook } from "./workbook/fods";
import { validPicture } from "./portraits";
import { PORTRAITS_SHEET, ART_KINDS, FLOOR_OPTIONAL_COLUMNS, GAME_ID, LIST_COLUMNS, LIST_SHEETS, MAX_RECORD_NUMBER, WORKBOOK_FORMAT, WORKBOOK_FORMAT_VERSION, artId, parseWorkbook, recordId } from "./workbook/records";
import { defaultDrawingRule, defaultPaletteFor, formatWorkbookIssue, type WorkbookSource } from "./workbook/resolve";

/** Local, data-only projects. Normal play never reads this storage key. */
export const STUDIO_MAX_BYTES = 2_000_000;
// Calc's styles expanded a 255-floor export from 1.63 to 2.27 MB. Bound input
// before parsing and keep the same compact data limit after discarding styles.
export const STUDIO_FILE_BYTES = 3_000_000;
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
  /** Undefined retains the existing row. Null removes just this illustration override. */
  picture?: string | null;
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
  const text = incoming ?? sources.override?.text;
  const book = text === undefined ? {
    sheets: [{ name: "workbook", rows: [["format", WORKBOOK_FORMAT], ["version", WORKBOOK_FORMAT_VERSION]] }],
  } : readStudioBook(text, true);
  return checkedProject(sources, book);
}

function readStudioBook(text: string, importing=false): Workbook {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > STUDIO_FILE_BYTES || (bytes > STUDIO_MAX_BYTES && !importing))
    throw new StudioIssue("工房の .fods はファイル全体で3MB、書式を除いた内容で2MBまでです。");
  let book: Workbook;
  try {
    book = parseFods(text, ORIGIN, MAX_CELLS);
  } catch (error) {
    throw new StudioIssue("上書き用 .fods を読み込めません。書式を除いて2MB以内にし、LibreOfficeの「フラットXML ODF表計算ドキュメント」で保存してください。", [String(error)]);
  }
  // An imported project may change spreadsheet data, never the start screen or audio paths.
  if (book.sheets.some((sheet) => sheet.name.trim().toLowerCase() === GAME_ID)) {
    throw new StudioIssue("工房には game シートのない上書き用 .fods を読み込んでください。元データや音声設定は変更しません。");
  }
  return book;
}

function checkedProject(sources: StudioSources, book: Workbook): Project {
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
      for (const n of speakers(floor)) use(recordId("player",n));
      for (const scene of Object.values(floor.dialogues ?? {})) for (const line of scene)
        for (const a of line.answers) if (a.gift?.kind === "item") use(recordId("item", a.gift.amount));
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
  return { sources, book, text, content: active, palette: new Map([...defaultPaletteFor(sources.defaults), ...paletteColors(book)]), occupied };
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

/** No shipped record is blank. Copies replace a named default row in the local layer only. */
export function copyTargets(project: Project, kind: EntityKind, exclude?:number): EntityDefinition[] {
  const ids = new Set(project.content.report.overrides);
  return project.content.catalog.pack.entities.filter(e=>e.kind===kind && numberOf(e.id)!==exclude &&
    !ids.has(e.id) && !ids.has(e.id+"-portrait") && !ids.has(e.id+"-art") && !ids.has(kind+"-art-"+e.id.slice(-3)));
}

export function nextFree(project: Project, kind: EntityKind, exclude?:number): number | undefined {
  const options = copyTargets(project,kind,exclude);
  // Prefer an unmodified independent borrower, avoiding shared artwork and starting gear.
  const row = options.find(e=>!project.occupied[kind].has(numberOf(e.id))) ??
    options.find(e=>kind==="enemy"?e.monster?.type==="single":kind==="item"?e.item?.group==="device":e.person?.role==="villager") ?? options.at(-1);
  return row && numberOf(row.id);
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
  if (entity.person) Object.assign(cells,{...entity.person,stock:entity.person.stock?.join(",")});
  if (entity.monster) {
    const {type,...rest} = entity.monster;
    Object.assign(cells,{...rest,lineage:type});
  }
  if (item) Object.assign(cells, {
    visual:item.visual, element:item.element, purify:item.purify, alias:item.alias, storage:item.storage, fuel:item.fuel, capacityGain:item.capacityGain,
    group:item.group, program:item.program, charges:item.charges, sourceNo:item.sourceNo, trapNo:item.trapNo,
    price:item.price, sound:item.sound, pattern:item.pattern, seal:item.seal, imprint:item.imprint,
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

function setPicture(book:Workbook, id:string, picture:string|null) {
  let sheet = book.sheets.find(s=>s.name.trim().toLowerCase()===PORTRAITS_SHEET);
  if (!sheet) {
    if (picture===null) return;
    sheet = {name:PORTRAITS_SHEET, rows:[["slot","image","note"]]};
    book.sheets.push(sheet);
  }
  const head = sheet.rows.findIndex(r=>r.some(v=>String(v).trim().toLowerCase()==="slot"));
  const header = (sheet.rows[head] ?? []).map(v=>String(v).trim().toLowerCase());
  const key = header.indexOf("slot"), image = header.indexOf("image");
  if (key<0 || image<0) throw new StudioIssue("portraits シートの slot と image の列を確認してください。");
  const found = sheet.rows.findIndex((r,i)=>i>head && String(r[key]).trim()===id);
  if (picture===null) {
    if (found>=0) sheet.rows.splice(found,1);
    return;
  }
  if (!validPicture(picture)) throw new StudioIssue("この詳細絵は保存できません。別の画像を選んでください。");
  const row = found<0 ? [] : sheet.rows[found];
  row[key]=id;
  row[image]=picture;
  if (found<0) sheet.rows.push(row);
}

export function commitRecord(project: Project, edit: RecordEdit): Project {
  const { kind, cells, number, drawing } = edit;
  const id = recordId(kind, number);
  if (!project.content.catalog.entities.has(id)) throw new StudioIssue("その番号はワークブックにありません。");
  const book = structuredClone(project.book);
  if (edit.picture!==undefined) {
    setPicture(book,id,edit.picture);
    // An illustration by itself must not freeze the inherited gameplay row or its pixel art.
    const original = entityCells(project.content.catalog.entities.get(id)!);
    if (!drawing && [...new Set([...Object.keys(cells), ...Object.keys(original)])].every(k=>cells[k]===original[k])) {
      return checkedProject(project.sources,book);
    }
  }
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
    const borrow = defaultDrawingRule(project.sources.defaults,id);
    if (borrow) Object.assign(updates, { art: borrow.number, colors: borrow.colors.map(([from, to]) => `${from}>${to}`).join(" ") });
  }
  for (const field of Object.keys(updates)) {
    if (!header.some((cell) => String(cell).trim().toLowerCase() === field.toLowerCase())) addColumn(book, name, field);
  }
  setRow(book, name, number, updates);
  if (drawing) setDrawing(book, kind, number, drawing);
  const next = checkedProject(project.sources, book);
  if (!next.content.report.overrides.includes(id) || (drawing && !next.content.report.overrides.includes(artId(kind, number)))) {
    throw new StudioIssue("変更をワークブックに反映できませんでした。");
  }
  return next;
}

export function commitDialogue(project: Project, scenario: string, floor: number, speaker: number, script: string): Project {
  const area = project.content.catalog.scenarios.get(scenario)?.floors[floor-1];
  if (!area || !speakers(area).includes(speaker)) throw new StudioIssue("その階にいる人物を選んでください。");
  if (script.trim() !== "-") readDialogue(script);
  const book = structuredClone(project.book);
  setDialogue(book, numberOf(scenario), floor, speaker, script.trim());
  return checkedProject(project.sources, book);
}
/** Keep numbered scores in the same override as actors and maps. An older
 * version-4 workbook can acquire this sheet on its first numbered edit. */
export function commitScore(project: Project, number: number, name: string, input: Score): Project {
  const id = recordId("music",number);
  if (!project.content.catalog.pack.music?.some(row => row.id === id)) throw new StudioIssue("その曲番号はありません。");
  if (!name.trim() || name.trim().length > 60) throw new StudioIssue("曲名を1〜60文字で入力してください。");
  const score = readScore(input);
  const notes = (voice: keyof Score["tracks"]) => score.tracks[voice].map(note => note ?? ".").join("");
  if (Object.values(score.tracks).every(track => track.every(note => note === null))) {
    throw new StudioIssue("音符を1つ以上置いてください。");
  }
  const book = structuredClone(project.book);
  const sheet = LIST_SHEETS.music;
  if (!book.sheets.some(row => row.name.trim().toLowerCase() === sheet)) {
    book.sheets.push({ name:sheet, rows:[[...LIST_COLUMNS.music, "note"]] });
  }
  setRow(book,sheet,number,{ name:name.trim(), tempo:score.bpm, pulse:notes("pulse"), bass:notes("bass"), drums:notes("drums") });
  const next = checkedProject(project.sources,book);
  if (!next.content.report.overrides.includes(id)) throw new StudioIssue("曲を保存できませんでした。music シートの列を確認してください。");
  return next;
}

export function commitTile(project: Project, number: number, drawing?: Drawing, rules?: Omit<TileDefinition,"id"|"artKey">): Project {
  const id=recordId("tile",number);
  const tile=project.content.catalog.tiles.get(id);
  if (!tile) throw new StudioIssue("タイルがありません。");
  const book=structuredClone(project.book);
  let sheet=book.sheets.find((s)=>s.name.trim().toLowerCase()==="tiles");
  if(!sheet){sheet={name:"tiles",rows:[[...LIST_COLUMNS.tile,"note"]]};book.sheets.push(sheet);}
  const header=sheet.rows.find(row=>row.some(cell=>String(cell).trim().toLowerCase()==="no"));
  const data = rules ?? tile;
  const updates: CellUpdates = { name: data.name, blocks: data.blocks, blocksThrow: data.blocksThrow, terrain: data.terrain,
    power: data.power, carry: data.carry, toFloor: data.toFloor && destinationText(data.toFloor) };
  if (drawing) Object.assign(updates,{art:undefined,colors:undefined});
  else if (!project.content.report.overrides.includes(id)) {
    const rule = defaultDrawingRule(project.sources.defaults,id);
    if (rule) Object.assign(updates,{art: rule.number, colors: rule.colors.map(([from,to]) => from + ">" + to).join(" ")});
  }
  for (const field of Object.keys(updates))
    if (!header?.some(cell => String(cell).trim().toLowerCase() === field.toLowerCase())) addColumn(book,"tiles",field);
  setRow(book,"tiles",number,updates);
  if (drawing) setDrawing(book,"tile",number,drawing);
  return checkedProject(project.sources, book);
}

export function commitEncounters(project: Project, scenarioId: string, first: number, last: number, changes: Pick<FloorDefinition,"enemySpawns"|"itemSpawns"|"enemies"|"items"> | Pick<FloorDefinition,"features">): Project {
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
    for (const field of FLOOR_OPTIONAL_COLUMNS) {
      if (field === "features") { cells.features = featureText(used.features) || undefined; continue; }
      const value = f[field];
      cells[field] = Array.isArray(value) ? value.join(",") : value;
    }
    setFloor(book, numberOf(scenarioId), index + 1, {
      cells, enemySpawns: pairs(used.enemySpawns), itemSpawns: pairs(used.itemSpawns),
    });
  });
  return checkedProject(project.sources, book);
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
    const playable = { ...scenario, playerDefinitionId: trial.player, name:trial.floor===undefined?scenario.name:`${scenario.name} · ${trial.floor}階から試遊`,
      ...(trial.floor && { previewFloor: trial.floor }) };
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
  const item = entities.get(trial.item)?.item;
  const friend = item?.program?.includes("/friend/") && entities.has("player-201");
  const chest = item?.group === "key" && entities.has("item-001");
  const guide = friend ? "左下の道具を拾い、迷子の方を向いて効果を確かめよう。" :
    chest ? "左下の鍵を拾って右の宝箱を開けよう。鍵なしで階段にも進めます。" :
    "上の敵と戦い、左下の道具を拾って試せます。出口の階段で終了します。";
  const entry = {
    id: "studio-trial", name: "工房の試遊室", objective: guide,
    playerDefinitionId: trial.player, goalTileId: goal.id, listed: false,
    floors: [{ mapId: room.id, enemies: 0, items: 0, enemySpawns: [], itemSpawns: [], zone:"工房の試遊室",
      ...(friend && { npc:201, peace:true }),
      ...(chest && { key:numberOf(trial.item), prize:1, peace:true }) }],
  };
  return {
    ...project.content,
    catalog: new ContentCatalog({ ...pack, entryScenarioId: entry.id, maps: [...pack.maps, room], scenarios: [...pack.scenarios, entry] }),
  };
}
