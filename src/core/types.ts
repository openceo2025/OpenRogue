export type EntityKind = "player" | "enemy" | "item";
export type Direction = "north" | "south" | "west" | "east" | "northwest" | "northeast" | "southwest" | "southeast";
export type EnemyAi = "chaser" | "wander" | "guard";
export type ItemEffectType = "heal" | "attackUp" | "defenseUp" | "maxHpUp" | "teleport" | "blast" | "reveal";
export type MessageTone = "info" | "combat" | "danger" | "loot" | "level" | "floor" | "victory";

export interface Position {
  x: number;
  y: number;
}

export interface Stats {
  hp: number;
  maxHp: number;
  attack: number;
  defense: number;
}

export interface ItemEffect {
  type: ItemEffectType;
  /** Effect strength; 0 for effects that do not use one, such as teleport. */
  amount: number;
}

/** Stats a player gains each level. */
export interface Growth {
  hp: number;
  attack: number;
  defense: number;
}

export interface EntityDefinition {
  id: string;
  kind: EntityKind;
  name: string;
  assetKey: string;
  portraitKey?: string;
  stats?: Stats;
  /** Enemies: behavior, actions per turn, and experience awarded when defeated. */
  ai?: EnemyAi;
  speed?: number;
  exp?: number;
  /** Players: stats gained per level, and turns per regenerated HP (0 for none). */
  growth?: Growth;
  regen?: number;
  /** Items: what using the item does. */
  effect?: ItemEffect;
  blocks: boolean;
}

export interface EntityInstance {
  id: string;
  definitionId: string;
  kind: EntityKind;
  name: string;
  assetKey: string;
  portraitKey?: string;
  position: Position;
  stats?: Stats;
  ai?: EnemyAi;
  speed?: number;
  exp?: number;
  effect?: ItemEffect;
  blocks: boolean;
  /** Enemies: where they last saw the player. */
  target?: Position;
}

export interface TileDefinition {
  id: string;
  name: string;
  blocks: boolean;
  assetKey: string;
}

export interface Placement {
  definitionId: string;
  x: number;
  y: number;
}

/** A hand-drawn map. */
export interface FixedMapDefinition {
  kind: "fixed";
  id: string;
  name: string;
  width: number;
  height: number;
  /** Tile definition IDs addressed as cells[y][x]. */
  cells: string[][];
  playerStart: Position;
  placements: Placement[];
}

/** A map generated as rooms and corridors each time a floor is entered. */
export interface RoomsMapDefinition {
  kind: "rooms";
  id: string;
  name: string;
  width: number;
  height: number;
  rooms: number;
  floorTileId: string;
  wallTileId: string;
}

export type MapDefinition = FixedMapDefinition | RoomsMapDefinition;

export interface BoardEntry {
  definitionId: string;
  weight: number;
}

/** A weighted table that floors draw random enemies or items from. */
export interface BoardDefinition {
  id: string;
  name: string;
  entries: BoardEntry[];
}

export interface FloorDefinition {
  mapId: string;
  enemyBoardId: string;
  enemies: number;
  itemBoardId: string;
  items: number;
}

export interface ScenarioDefinition {
  id: string;
  name: string;
  objective: string;
  playerDefinitionId: string;
  /** Reaching this tile descends to the next floor, or clears the scenario on the last floor. */
  goalTileId: string;
  floors: FloorDefinition[];
}

export interface AssetSource {
  url: string;
  /** The default workbook's file for the same asset, used when an override file cannot be loaded. */
  fallbackUrl?: string;
}

export interface AssetManifest {
  images: Record<string, AssetSource>;
  audio: Record<string, AssetSource>;
}

/** Game content resolved from the default and override workbooks. */
export interface ContentPack {
  id: string;
  formatVersion: number;
  title: string;
  entryScenarioId: string;
  systemPortraitKey: string;
  bgmKey?: string;
  assets: AssetManifest;
  tiles: TileDefinition[];
  entities: EntityDefinition[];
  boards: BoardDefinition[];
  maps: MapDefinition[];
  scenarios: ScenarioDefinition[];
}

/** The laid-out map of the floor the player is on. */
export interface FloorMap {
  mapId: string;
  name: string;
  width: number;
  height: number;
  cells: string[][];
  playerStart: Position;
}

export interface InventoryItem {
  id: string;
  definitionId: string;
  name: string;
  assetKey: string;
  portraitKey?: string;
  effect: ItemEffect;
}

export interface Progress {
  level: number;
  exp: number;
  expToNext: number;
  kills: number;
}

export interface GameMessage {
  id: number;
  text: string;
  speakerName: string;
  portraitKey?: string;
  soundKey?: string;
  tone?: MessageTone;
}

export interface GameSnapshot {
  scenarioName: string;
  objective: string;
  floor: number;
  floorCount: number;
  map: FloorMap;
  /** Rows of "1" for cells the player can see now and "0" otherwise. */
  visible: string[];
  /** Rows of "1" for cells the player has seen on this floor and "0" otherwise. */
  explored: string[];
  tiles: TileDefinition[];
  entities: EntityInstance[];
  player: EntityInstance;
  inventory: InventoryItem[];
  progress: Progress;
  messages: GameMessage[];
  latestMessage: GameMessage;
  turn: number;
  status: "playing" | "won" | "lost";
}
