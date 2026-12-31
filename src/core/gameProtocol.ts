import type {
  Direction,
  EntityInstance,
  Equipment,
  EquipmentSlot,
  FloorMap,
  GameMessage,
  GameSnapshot,
  InventoryItem,
  ItemLocation,
  LooseItem,
  ItemEffectType,
  Position,
  Progress,
  Stats,
  StatusType,
} from "./types";

export const ENGINE_VERSION = "0.23.0";
export const GAME_SAVE_VERSION = 3;
export const GAME_REPLAY_VERSION = 3;
export const DEFAULT_GAME_SEED = 0x6d2b79f5;
export const MAX_SESSION_COMMANDS = 100000;
/** Messages kept in the state; the log shows only the newest ones. */
export const MAX_SESSION_MESSAGES = 200;
/** Bag slots when the player record leaves `bagSize` empty, and the most a player record may set. */
export const DEFAULT_BAG_SIZE = 20;
export const MAX_BAG_SIZE = 40;
export const MAX_STACK = 99;
export const MAX_STORAGE = 8;
export const NAME_LIMIT = 16;
/** Length-prefixed UTF-16, no control, bidi or unpaired surrogate characters. */
export function validNickname(name: unknown): name is string {
  return typeof name === "string" && name.length <= NAME_LIMIT && name === name.trim() &&
    !/[\p{Cc}\p{Cs}\u2028-\u202e\u2066-\u2069]/u.test(name);
}
export const THROW_RANGE = 10;
export const THROW_DAMAGE = 2;
/** Turns per point of fullness lost when the player record leaves `hungerTurns` empty. */
export const DEFAULT_HUNGER_TURNS = 10;
export const SIGHT_RADIUS = 8;

export type GameStatus = "playing" | "won" | "lost";
export type GameStat = keyof Stats;

/**
 * Player input. Moving and turning into a wall or an enemy only changes facing and never spends a
 * turn; attacking always swings in the facing direction and spends a turn, even when nothing is there.
 * An enemy that attacks the player turns the player toward it. Stepping onto the stairs only stops
 * there; Descend takes them.
 */
export const VISITS = ["talk", "buy", "credit", "pay", "sell", "appraise"] as const;
export type VisitAction = typeof VISITS[number];
/** Append new entries only: the position is part of the compact suspend format. */
export const HAND_COMMANDS = ["Lift","SetDown","BagHand","ThrowHand","HarvestTrap","BuyHand","ReturnHand","ReturnGoods","OpenDoor","FootMode"] as const;
type HandCommand = { [T in typeof HAND_COMMANDS[number]]: { type:T } }[typeof HAND_COMMANDS[number]];
export type GameCommand =
  | HandCommand
  | { type: "ChooseHero"; no: number }
  | { type: "Reply"; index: number; line: number; answer: number }
  | { type: "Visit"; index: number; action: VisitAction; slot: number }
  | { type: "OpenCache" }
  | { type: "Imitate" | "Revert" }
  | { type: "MovePlayer"; direction: Direction }
  | { type: "Turn"; direction: Direction }
  | { type: "Attack" }
  | { type: "Wait" }
  | { type: "Descend" }
  | { type: "NameItem"; source: LooseItem; index?: number; name: string }
  | { type: "UseItem"; slot: number }
  | { type: "SelectAmmo"; slot: number }
  | { type: "ImproveItem"; tool: LooseItem; target: ItemLocation }
  | { type: "FuseItems"; tool: LooseItem; target: ItemLocation; material: ItemLocation }
  | { type: "StoreItem"; container: LooseItem; source: ItemLocation }
  | { type: "IdentifyItem"; tool: LooseItem; target: ItemLocation }
  | { type: "UseStored"; container: LooseItem; index: number; target?: ItemLocation; material?: ItemLocation }
  | { type: "TakeItem"; container: LooseItem; index: number }
  | { type: "DropItem"; slot: number }
  | { type: "Unequip"; slot: EquipmentSlot; to?: number }
  | { type: "DropEquipment"; slot: EquipmentSlot }
  | { type: "MoveItem"; from: number; to: number }
  | { type: "SortBag" }
  | { type: "PickUp"; to?: number }
  | { type: "UseFloor" }
  | { type: "ExchangeFloor"; slot: number }
  | { type: "Throw"; slot: number }
  | { type: "ThrowFloor" };

interface DomainEventBase {
  id: number;
}

export interface ActorMovedEvent extends DomainEventBase {
  type: "ActorMoved";
  actorId: string;
  from: Position;
  to: Position;
  facing: Direction;
}

export interface ActorTurnedEvent extends DomainEventBase {
  type: "ActorTurned";
  actorId: string;
  facing: Direction;
}

export interface MovementBlockedEvent extends DomainEventBase {
  type: "MovementBlocked";
  actorId: string;
  at: Position;
  reason: "tile" | "entity";
  blockerId?: string;
}

/** A swing: "hit" reaches an enemy or the player, "miss" cuts empty air, and "wall" strikes a wall. */
export interface AttackMadeEvent extends DomainEventBase {
  type: "AttackMade";
  attackerId: string;
  direction: Direction;
  /** For a multi-cell swing the hit ray can face away from the wielder. */
  swingFacing?: Direction;
  at: Position;
  /** hit: it lands; evaded: it was aimed at someone and missed; miss: it struck empty air; wall: it struck a wall. */
  outcome: "hit" | "evaded" | "miss" | "wall";
  defenderId?: string;
}

export interface DamageDealtEvent extends DomainEventBase {
  type: "DamageDealt";
  source?: "throw";
  attackerId: string;
  defenderId: string;
  amount: number;
  remainingHp: number;
  critical: boolean;
}

export interface ActorDefeatedEvent extends DomainEventBase {
  type: "ActorDefeated";
  actorId: string;
  /** Who struck the last blow; hunger has no one. */
  defeatedByActorId?: string;
}

/** The player's fullness went down with time or up with food. */
export interface FullnessChangedEvent extends DomainEventBase {
  type: "FullnessChanged";
  previousValue: number;
  value: number;
  max: number;
  reason: string;
}

export interface ItemPickedUpEvent extends DomainEventBase {
  type: "ItemPickedUp";
  actorId: string;
  itemId: string;
  definitionId: string;
  slot: number;
}

export interface ItemThrownEvent extends DomainEventBase {
  type: "ItemThrown";
  artKey?: string;
  actorId: string;
  itemId: string;
  definitionId: string;
  direction: Direction;
  path: Position[];
  end: Position;
  outcome: "hit" | "evaded" | "wall" | "range";
  targetId?: string;
}

export interface BagArrangedEvent extends DomainEventBase {
  type: "BagArranged";
  operation: "move" | "sort";
}

export interface InventoryFullEvent extends DomainEventBase {
  type: "InventoryFull";
  actorId: string;
  itemId: string;
}

export interface ItemUsedEvent extends DomainEventBase {
  type: "ItemUsed";
  actorId: string;
  itemId: string;
  definitionId: string;
  effect: ItemEffectType;
  visual?: import("./discovery").Visual;
  at?: Position;
}

export interface ItemEquippedEvent extends DomainEventBase {
  type: "ItemEquipped";
  actorId: string;
  itemId: string;
  definitionId: string;
  slot: EquipmentSlot;
  /** The item that was equipped before, now back in the bag. */
  replacedItemId?: string;
}

export interface ItemUnequippedEvent extends DomainEventBase {
  type: "ItemUnequipped";
  actorId: string;
  itemId: string;
  slot: EquipmentSlot;
}

export interface ItemUpgradedEvent extends DomainEventBase {
  type: "ItemUpgraded";
  itemId: string;
  slot: EquipmentSlot;
  plus: number;
  materialId?: string;
}

export interface StorageChangedEvent extends DomainEventBase {
  type: "StorageChanged";
  containerId: string;
  itemId: string;
  operation: "store" | "take";
}

export interface AmmoSelectedEvent extends DomainEventBase {
  type: "AmmoSelected";
  itemId: string;
}

/** An item placed on the floor, dropped by the player or left behind by a defeated enemy. */
export interface ItemDroppedEvent extends DomainEventBase {
  type: "ItemDropped";
  itemId: string;
  definitionId: string;
  at: Position;
  droppedById: string;
}

export interface StatChangedEvent extends DomainEventBase {
  type: "StatChanged";
  actorId: string;
  stat: GameStat;
  previousValue: number;
  value: number;
  reason: string;
}

/** An enemy that appeared on the floor after the player entered it, out of the player's sight. */
export interface EntitySpawnedEvent extends DomainEventBase {
  type: "EntitySpawned";
  entityId: string;
  definitionId: string;
  at: Position;
}

export interface EntityRemovedEvent extends DomainEventBase {
  type: "EntityRemoved";
  entityId: string;
  reason: "defeated" | "picked-up" | "used" | "thrown";
}

export interface ExperienceGainedEvent extends DomainEventBase {
  type: "ExperienceGained";
  actorId: string;
  amount: number;
  exp: number;
  expToNext: number;
}

export interface LevelGainedEvent extends DomainEventBase {
  type: "LevelGained";
  actorId: string;
  level: number;
}

export interface TeleportedEvent extends DomainEventBase {
  type: "Teleported";
  actorId: string;
  from: Position;
  to: Position;
}

export interface MapRevealedEvent extends DomainEventBase {
  type: "MapRevealed";
  floor: number;
}

/** The player stepped onto the stairs and can take them with the Descend command. */
export interface StairsReachedEvent extends DomainEventBase {
  type: "StairsReached";
  actorId: string;
  at: Position;
}

export interface FloorChangedEvent extends DomainEventBase {
  type: "FloorChanged";
  floor: number;
  mapId: string;
}

export interface RandomDrawnEvent extends DomainEventBase {
  type: "RandomDrawn";
  purpose: string;
  range: number;
  value: number;
  draw: number;
}

export interface MessageAddedEvent extends DomainEventBase {
  type: "MessageAdded";
  message: GameMessage;
}

export interface TurnAdvancedEvent extends DomainEventBase {
  type: "TurnAdvanced";
  from: number;
  to: number;
}

export interface ScenarioCompletedEvent extends DomainEventBase {
  type: "ScenarioCompleted";
  scenarioId: string;
  result: "won" | "lost";
}

export interface CommandIgnoredEvent extends DomainEventBase {
  type: "CommandIgnored";
  command: GameCommand;
  reason: "scenario-ended" | "no-item" | "bag-full" | "cannot-drop" | "cannot-use" | "occupied" | "nothing-equipped" | "not-on-stairs";
}

export type GameEvent =
  | ActorMovedEvent
  | ActorTurnedEvent
  | MovementBlockedEvent
  | AttackMadeEvent
  | DamageDealtEvent
  | ActorDefeatedEvent
  | FullnessChangedEvent
  | ItemPickedUpEvent
  | ItemThrownEvent
  | BagArrangedEvent
  | InventoryFullEvent
  | (DomainEventBase & { type:"ItemIdentified"; from:string; name:string; definitionId:string })
  | ItemUsedEvent
  | ItemEquippedEvent
  | ItemUnequippedEvent
  | ItemUpgradedEvent
  | StorageChangedEvent
  | AmmoSelectedEvent
  | ItemDroppedEvent
  | StatChangedEvent
  | EntitySpawnedEvent
  | EntityRemovedEvent
  | ExperienceGainedEvent
  | LevelGainedEvent
  | TeleportedEvent
  | MapRevealedEvent
  | StairsReachedEvent
  | FloorChangedEvent
  | RandomDrawnEvent
  | MessageAddedEvent
  | TurnAdvancedEvent
  | (DomainEventBase & { type: "StatusApplied"; actorId: string; status: StatusType; until: number; reason: string })
  | (DomainEventBase & { type: "StatusEnded"; actorId: string; status: StatusType; reason: "damage" | "expired" })
  | (DomainEventBase & { type: "TurnPassed"; actorId: string; turn: number; reason: "sleep" | "paralyze" | "slow" })
  | ScenarioCompletedEvent
  | CommandIgnoredEvent;

type WithoutEventId<T> = T extends GameEvent ? Omit<T, "id"> : never;
export type PendingGameEvent = WithoutEventId<GameEvent>;

export interface RandomState {
  seed: number;
  state: number;
  draws: number;
}

export interface SerializableGameState {
  visits?: Record<number, import("./floorTravel").RestingFloor>;
  journey?: import("./adventure").Journey;
  floor: number;
  map: FloorMap;
  explored: string[];
  entities: EntityInstance[];
  inventory: InventoryItem[];
  bagSlots?: number[];
  ammoId?: string;
  equipment: Equipment;
  progress: Progress;
  messages: GameMessage[];
  nextMessageId: number;
  nextEventId: number;
  nextEntitySerial: number;
  turn: number;
  actionsLeft: number;
  /** The player's fullness, when the player record has fullness. */
  fullness?: number;
  fullnessMax?: number;
  identified?: string[];
  nicknames?: Record<string, string>;
  /** The first turn the player spent on the current floor; natural spawns count from it. */
  floorStartTurn: number;
  status: GameStatus;
  random: RandomState;
}

export interface GameCommandResult {
  /** Also true on the first of two hasted actions. */
  spentAction: boolean;
  command: GameCommand;
  events: GameEvent[];
  snapshot: GameSnapshot;
}

/** Replay exactly this many old commands before switching to the current workbook and rules. */
export interface PriorRules {
  /** An earlier game was continued on 0.16 before this suspend. */
  fieldAt?: number;
  /** A pre-0.17 prefix was already extended under kingdom rules. */
  kingdomAt?: number;
  /** Number of commands before the switch to 0.18.0 in a previously upgraded run. */
  discoveryAt?: number;
  /** Number of commands before first loading a previously upgraded run in 0.19.0. */
  marketAt?: number;
  /** Number of commands before switching to the original 0.20.0 affinity table. */
  roomsAt?: number;
  /** First command played under the five-phase (0.21) rules in an upgraded run. */
  phasesAt?: number;
  /** First command using 0.22.0 rules before the 0.23.0 map change. */
  folioAt?: number;
  hash: string;
  count: number;
}

interface SessionMetadata {
  prior?: PriorRules;
  engineVersion: string;
  contentPackId: string;
  contentPackSchemaVersion: number;
  contentHash: string;
  scenarioId: string;
  seed: number;
  commands: GameCommand[];
}

export interface GameSave extends SessionMetadata {
  format: "open-rogue-save";
  saveVersion: 3;
  state: SerializableGameState;
}

export interface GameReplay extends SessionMetadata {
  format: "open-rogue-replay";
  replayVersion: 3;
}
