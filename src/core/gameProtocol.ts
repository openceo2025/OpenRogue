import type { Direction, EntityInstance, GameMessage, GameSnapshot, ItemEffectType, Position, Stats } from "./types";

export const ENGINE_VERSION = "0.2.0";
export const GAME_SAVE_VERSION = 1;
export const GAME_REPLAY_VERSION = 1;
export const DEFAULT_GAME_SEED = 0x6d2b79f5;
export const MAX_SESSION_COMMANDS = 100000;
export const MAX_SESSION_MESSAGES = 100000;

export type GameStatus = "playing" | "won" | "lost";
export type GameStat = keyof Stats;

export type GameCommand = {
  type: "MovePlayer";
  direction: Direction;
};

interface DomainEventBase {
  id: number;
}

export interface ActorMovedEvent extends DomainEventBase {
  type: "ActorMoved";
  actorId: string;
  from: Position;
  to: Position;
}

export interface MovementBlockedEvent extends DomainEventBase {
  type: "MovementBlocked";
  actorId: string;
  at: Position;
  reason: "tile" | "entity";
  blockerId?: string;
}

export interface DamageDealtEvent extends DomainEventBase {
  type: "DamageDealt";
  attackerId: string;
  defenderId: string;
  amount: number;
  remainingHp: number;
}

export interface ActorDefeatedEvent extends DomainEventBase {
  type: "ActorDefeated";
  actorId: string;
  defeatedByActorId: string;
}

export interface ItemUsedEvent extends DomainEventBase {
  type: "ItemUsed";
  actorId: string;
  itemId: string;
  effect: ItemEffectType;
}

export interface StatChangedEvent extends DomainEventBase {
  type: "StatChanged";
  actorId: string;
  stat: GameStat;
  previousValue: number;
  value: number;
  reason: string;
}

export interface EntityRemovedEvent extends DomainEventBase {
  type: "EntityRemoved";
  entityId: string;
  reason: "defeated" | "consumed";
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
  reason: "scenario-ended";
}

export type GameEvent =
  | ActorMovedEvent
  | MovementBlockedEvent
  | DamageDealtEvent
  | ActorDefeatedEvent
  | ItemUsedEvent
  | StatChangedEvent
  | EntityRemovedEvent
  | RandomDrawnEvent
  | MessageAddedEvent
  | TurnAdvancedEvent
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
  entities: EntityInstance[];
  messages: GameMessage[];
  nextMessageId: number;
  nextEventId: number;
  turn: number;
  status: GameStatus;
  random: RandomState;
}

export interface GameCommandResult {
  command: GameCommand;
  events: GameEvent[];
  snapshot: GameSnapshot;
}

interface SessionMetadata {
  engineVersion: string;
  contentPackId: string;
  contentPackSchemaVersion: 1;
  contentHash: string;
  scenarioId: string;
  seed: number;
  commands: GameCommand[];
}

export interface GameSave extends SessionMetadata {
  format: "open-rogue-save";
  saveVersion: 1;
  state: SerializableGameState;
}

export interface GameReplay extends SessionMetadata {
  format: "open-rogue-replay";
  replayVersion: 1;
}
