import type { JourneyFloor, JourneyView, Person, Monster, Programmable, TrapDefinition, MusicDefinition, SoundDefinition } from "./adventure";

export type EntityKind = "player" | "enemy" | "item";
export type Direction = "north" | "south" | "west" | "east" | "northwest" | "northeast" | "southwest" | "southeast";
export type EnemyAi = "chaser" | "wander" | "guard";
export type ItemCategory = "consumable" | "herb" | "scroll" | "food" | "ammo" | "weapon" | "armor";
export type EquipmentSlot = "weapon" | "armor";
/** Physical slot, worn equipment, or the item at the player's feet. */
export type ItemLocation = number | EquipmentSlot | "floor";
export type LooseItem = number | "floor";
export type StatusType = "sleep" | "confuse" | "slow" | "haste" | "paralyze";
export type ItemEffectType =
  | StatusType
  | "invoke"
  | "heal"
  | "attackUp"
  | "defenseUp"
  | "maxHpUp"
  | "weaponUp"
  | "armorUp"
  | "fuse"
  | "store"
  | "identify"
  | "teleport"
  | "blast"
  | "reveal"
  | "food";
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

/** Pixel art drawn in a record sheet, one or more frames of the same size. */
export interface PixelArt {
  /** Eight equal strips in ART_FACINGS order. Absent for a single animation. */
  directions?: 8;
  /** Width and height of every frame, in pixels. */
  size: number;
  /** Frames shown per second. Art with a single frame does not animate. */
  frameRate: number;
  /** Colors as #rrggbb. */
  palette: string[];
  /** Pixels addressed as frames[frame][y][x]: 0 is transparent, n is palette[n - 1]. */
  frames: number[][][];
}

export interface ItemEffect {
  type: ItemEffectType;
  /** Effect strength; 0 for effects that do not use one, such as teleport. */
  amount: number;
}

/** What an item is and does, shared by item definitions, items on the floor, and items in the bag. */
export interface ItemProperties extends Programmable {
  /** Only present in the masked player view. */
  unknown?: true;
  category: ItemCategory;
  /** Flavor text shown when the item is inspected. */
  description?: string;
  /** Consumables: what using the item does. */
  effect?: ItemEffect;
  /** Only a storage item can hold contents. A storage item never fits inside another. */
  contents?: InventoryItem[];
  /** Weapons: attack bonus. Ammunition: damage on a hit. */
  attack?: number;
  /** Ammunition per pickup or remaining in the stack. */
  count?: number;
  /** Weapons: extra chance of a critical hit, in percent. */
  critical?: number;
  /** Armor: defense added while equipped. */
  defense?: number;
}

/** Stats a player gains each level. */
export interface Growth {
  hp: number;
  attack: number;
  defense: number;
}

export interface EnemyDrop {
  itemId: string;
  /** Chance in percent that the item is left behind when the enemy is defeated. */
  chance: number;
}

export interface EntityDefinition {
  person?: Person;
  monster?: Monster;
  id: string;
  kind: EntityKind;
  name: string;
  /** Key of the record's pixel art in the content pack. */
  artKey: string;
  stats?: Stats;
  /** Enemies: behavior, actions per turn, experience awarded when defeated, and an item they may leave. */
  ai?: EnemyAi;
  speed?: number;
  exp?: number;
  drop?: EnemyDrop;
  /** Enemies: chance in percent that their attacks hit the player, and that the player's attacks miss them. Left out, every attack hits. */
  accuracy?: number;
  evasion?: number;
  /** Players: stats gained per level, turns per regenerated HP (0 for none), bag slots, and starting equipment. */
  growth?: Growth;
  regen?: number;
  bagSize?: number;
  /** Players: the most fullness, which a run starts with, and turns per point of fullness lost. No fullness means no hunger. */
  fullness?: number;
  hungerTurns?: number;
  weaponId?: string;
  armorId?: string;
  /** Items: what the item is and does. */
  item?: ItemProperties;
  blocks: boolean;
}

export interface EntityInstance {
  id: string;
  definitionId: string;
  kind: EntityKind;
  name: string;
  artKey: string;
  position: Position;
  /** The direction the actor last moved, turned, or attacked in. */
  facing: Direction;
  stats?: Stats;
  ai?: EnemyAi;
  speed?: number;
  exp?: number;
  item?: ItemProperties;
  /** Items: upgrades added by items such as whetstones. */
  plus?: number;
  blocks: boolean;
  /** Enemies: where they last saw the player. */
  target?: Position;
  /** Inclusive last affected turn; omitted when no effects remain. */
  statuses?: Partial<Record<StatusType, number>>;
  poisonUntil?: number;
  fearUntil?: number;
  sealedUntil?: number;
}

import type { TileRules } from "./terrain";
export interface TileDefinition extends TileRules {
  id: string;
  name: string;
  blocks: boolean;
  artKey: string;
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

export interface MapRoom extends Position {
  width: number;
  height: number;
}

export type MapDefinition = FixedMapDefinition | RoomsMapDefinition;

/** One entry of a floor's random spawn list: an enemy or item and how often it is drawn. */
export interface SpawnEntry {
  definitionId: string;
  weight: number;
}

export interface FloorDefinition extends JourneyFloor {
  features?: import("./terrain").Feature[];
  dialogues?: Record<number, import("./dialogue").Dialogue>;
  mapId: string;
  /** How many random enemies the floor places, drawn from enemySpawns by weight. */
  enemies: number;
  enemySpawns: SpawnEntry[];
  /** How many random items the floor places, drawn from itemSpawns by weight. */
  items: number;
  itemSpawns: SpawnEntry[];
  /** Every this many turns on the floor, one more enemy from enemySpawns appears out of the player's sight. */
  spawnTurns?: number;
  /** Enemies stop appearing while this many are on the floor. Set whenever spawnTurns is. */
  spawnCap?: number;
  /** Optional per-floor chance for enemies that have a drop item. */
  dropRate?: number;
}

export interface ScenarioDefinition {
  /** Internal workshop launch point, never parsed from a workbook or used to resume a normal run. */
  previewFloor?: number;
  id: string;
  name: string;
  objective: string;
  playerDefinitionId: string;
  /** Reaching this tile descends to the next floor, or clears the scenario on the last floor. */
  goalTileId: string;
  /** Offered on the title screen, along with the start scenario. */
  listed: boolean;
  unidentified?: boolean;
  floors: FloorDefinition[];
}

export interface AssetSource {
  url: string;
  /** The default workbook's file for the same asset, used when an override file cannot be loaded. */
  fallbackUrl?: string;
}

/** Game content resolved from the default and override workbooks. */
export interface ContentPack {
  traps?: TrapDefinition[];
  music?: MusicDefinition[];
  sounds?: SoundDefinition[];
  id: string;
  formatVersion: number;
  title: string;
  entryScenarioId: string;
  bgmKey?: string;
  /** Sound files by sound key, such as se.hit. */
  audio: Record<string, AssetSource>;
  /** Pixel art by art key. Records drawn without art have no entry and use placeholder art. */
  art: Record<string, PixelArt>;
  portraits?: Record<string, import("./portraits").Portrait>;
  tiles: TileDefinition[];
  entities: EntityDefinition[];
  maps: MapDefinition[];
  scenarios: ScenarioDefinition[];
}

/** The laid-out map of the floor the player is on. */
export interface FloorMap {
  /** The actual rooms carved by the generator. Fixed maps leave this empty. */
  rooms: MapRoom[];
  mapId: string;
  name: string;
  width: number;
  height: number;
  cells: string[][];
  playerStart: Position;
}

export interface InventoryItem extends ItemProperties {
  id: string;
  definitionId: string;
  name: string;
  artKey: string;
  /** Upgrades added by items such as whetstones. */
  plus: number;
}

export interface Equipment {
  weapon?: InventoryItem;
  armor?: InventoryItem;
}

/** The player's attack, defense, and critical-hit chance with equipment applied. */
export interface CombatPower {
  attack: number;
  defense: number;
  critical: number;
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
  /** Art of the speaker, when the speaker is a record with art. */
  artKey?: string;
  soundKey?: string;
  tone?: MessageTone;
}

export interface GameSnapshot {
  journey?: JourneyView;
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
  /** Physical slots by inventory index, only after manual arrangement. */
  bagSlots?: number[];
  ammoId?: string;
  /** How many items the bag holds. */
  bagSize: number;
  /** The player's fullness and its most, when the player record has fullness. */
  fullness?: { value: number; max: number };
  /** Whether the player stands on the stairs and can take them with the Descend command. */
  onStairs: boolean;
  /** Zero means the scenario exit. */
  stairTarget?: number;
  stairBlock?: string;
  equipment: Equipment;
  combat: CombatPower;
  progress: Progress;
  messages: GameMessage[];
  latestMessage: GameMessage;
  turn: number;
  actionsLeft: number;
  status: "playing" | "won" | "lost";
}
