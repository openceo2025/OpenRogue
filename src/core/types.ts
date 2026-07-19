export type EntityKind = "player" | "enemy" | "item";
export type Direction = "north" | "south" | "west" | "east";
export type TileId = string;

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

export interface EntityDefinition {
  id: string;
  name: string;
  kind: EntityKind;
  glyph: string;
  assetKey: string;
  portraitKey?: string;
  stats?: Stats;
  ai?: "chaser" | "wander";
  itemEffectId?: string;
  blocks?: boolean;
}

export interface EntityInstance {
  id: string;
  definitionId: string;
  kind: EntityKind;
  name: string;
  assetKey: string;
  portraitKey?: string;
  glyph: string;
  position: Position;
  stats?: Stats;
  ai?: "chaser" | "wander";
  itemEffectId?: string;
  blocks: boolean;
}

export interface TileDefinition {
  id: TileId;
  name: string;
  symbol: string;
  blocks: boolean;
  assetKey: string;
}

export interface MapDefinition {
  id: string;
  name: string;
  width: number;
  height: number;
  tiles: string[];
  playerStart: Position;
  placements: Array<{ definitionId: string; x: number; y: number }>;
}

export interface ScenarioDefinition {
  id: string;
  name: string;
  mapId: string;
  playerDefinitionId: string;
  objective: string;
  winCondition: {
    type: "reachTile";
    tileId: string;
  };
}

export interface AssetManifest {
  images: Record<string, string>;
  audio?: Record<string, string>;
}

export interface GameMessage {
  id: number;
  text: string;
  speakerName: string;
  portraitKey?: string;
  soundKey?: string;
}

export interface ContentPack {
  schemaVersion: 1;
  engineVersion: string;
  id: string;
  name: string;
  entryScenarioId: string;
  assets: AssetManifest;
  tiles: TileDefinition[];
  entities: EntityDefinition[];
  maps: MapDefinition[];
  scenarios: ScenarioDefinition[];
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
