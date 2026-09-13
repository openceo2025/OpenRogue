export type EntityKind = "player" | "enemy" | "item";
export type Direction = "north" | "south" | "west" | "east";
export type EnemyAi = "chaser" | "wander";
export type ItemEffectType = "heal" | "attackUp" | "defenseUp" | "maxHpUp";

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
  amount: number;
}

export interface EntityDefinition {
  id: string;
  kind: EntityKind;
  name: string;
  assetKey: string;
  portraitKey?: string;
  stats?: Stats;
  ai?: EnemyAi;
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
  effect?: ItemEffect;
  blocks: boolean;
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

export interface MapDefinition {
  id: string;
  name: string;
  width: number;
  height: number;
  /** Tile definition IDs addressed as cells[y][x]. */
  cells: string[][];
  playerStart: Position;
  placements: Placement[];
}

export interface BoardEntry {
  definitionId: string;
  weight: number;
}

/** A weighted table that scenarios draw random enemies or items from. */
export interface BoardDefinition {
  id: string;
  name: string;
  entries: BoardEntry[];
}

export interface ScenarioSpawn {
  boardId: string;
  count: number;
}

export interface ScenarioDefinition {
  id: string;
  name: string;
  mapId: string;
  playerDefinitionId: string;
  objective: string;
  goalTileId: string;
  spawns: ScenarioSpawn[];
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
  formatVersion: 1;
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

export interface GameMessage {
  id: number;
  text: string;
  speakerName: string;
  portraitKey?: string;
  soundKey?: string;
}

export interface GameSnapshot {
  scenarioName: string;
  objective: string;
  map: MapDefinition;
  tiles: TileDefinition[];
  entities: EntityInstance[];
  player: EntityInstance;
  messages: GameMessage[];
  latestMessage: GameMessage;
  turn: number;
  status: "playing" | "won" | "lost";
}
