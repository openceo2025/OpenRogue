import type { ContentCatalog } from "./content";
import {
  assertSessionCompatibility,
  contentHash,
  parseGameReplay,
  parseGameSave,
  SessionIntegrityError,
  statesEqual,
} from "./gameSerialization";
import {
  ENGINE_VERSION,
  GAME_REPLAY_VERSION,
  GAME_SAVE_VERSION,
  MAX_SESSION_COMMANDS,
  MAX_SESSION_MESSAGES,
  type GameCommand,
  type GameCommandResult,
  type GameEvent,
  type GameReplay,
  type GameSave,
  type GameStat,
  type PendingGameEvent,
  type SerializableGameState,
} from "./gameProtocol";
import { createRandomState, drawRandomInt } from "./seededRandom";
import type {
  BoardDefinition,
  Direction,
  EntityInstance,
  GameMessage,
  GameSnapshot,
  ItemEffect,
  MapDefinition,
  Position,
  ScenarioDefinition,
  TileDefinition,
} from "./types";

const deltas: Record<Direction, Position> = {
  north: { x: 0, y: -1 },
  south: { x: 0, y: 1 },
  west: { x: -1, y: 0 },
  east: { x: 1, y: 0 },
};

const wanderDirections: Direction[] = ["north", "east", "south", "west"];

/** Randomly spawned enemies and items never appear closer than this many steps to the player start. */
const SPAWN_MIN_DISTANCE = 4;

export interface GameEngineOptions {
  seed?: number;
}

export interface GameReplayResult {
  engine: GameEngine;
  results: GameCommandResult[];
}

export class GameEngine {
  private readonly scenario: ScenarioDefinition;
  private readonly map: MapDefinition;
  private state: SerializableGameState;
  private commands: GameCommand[] = [];

  constructor(
    private readonly catalog: ContentCatalog,
    scenarioId: string,
    options: GameEngineOptions = {},
  ) {
    const scenario = catalog.scenarios.get(scenarioId);
    if (!scenario) throw new Error(`Unknown scenario ${scenarioId}`);
    this.scenario = scenario;
    const map = catalog.maps.get(scenario.mapId);
    if (!map) throw new Error(`Unknown map ${scenario.mapId}`);
    this.map = map;
    const problems = catalog.playabilityProblems(scenario.id);
    if (problems.length > 0) throw new Error(`Scenario ${scenario.id} cannot be played:\n- ${problems.join("\n- ")}`);
    this.state = this.createInitialState(options.seed);
  }

  static restore(catalog: ContentCatalog, input: string | unknown, source = "game save"): GameEngine {
    const save = parseGameSave(input, source);
    assertSessionCompatibility(save, catalog);
    const engine = new GameEngine(catalog, save.scenarioId, { seed: save.seed });
    for (const command of save.commands) engine.dispatch(command);
    if (!statesEqual(engine.serializableState(), save.state)) {
      throw new SessionIntegrityError(
        `${source} does not match the state produced by its seed and command history. The save may be corrupted or modified.`,
      );
    }
    return engine;
  }

  static replay(catalog: ContentCatalog, input: string | unknown, source = "game replay"): GameReplayResult {
    const replay = parseGameReplay(input, source);
    assertSessionCompatibility(replay, catalog);
    const engine = new GameEngine(catalog, replay.scenarioId, { seed: replay.seed });
    const results = replay.commands.map((command) => engine.dispatch(command));
    return { engine, results };
  }

  dispatch(command: GameCommand): GameCommandResult {
    assertGameCommand(command);
    if (this.commands.length >= MAX_SESSION_COMMANDS) {
      throw new Error(`A game session cannot contain more than ${MAX_SESSION_COMMANDS} commands.`);
    }
    const recordedCommand = cloneCommand(command);
    const events: GameEvent[] = [];
    if (this.state.status !== "playing") {
      this.emit(events, {
        type: "CommandIgnored",
        command: recordedCommand,
        reason: "scenario-ended",
      });
    } else if (recordedCommand.type === "MovePlayer") {
      this.executeMovePlayer(recordedCommand.direction, events);
    }
    this.commands.push(recordedCommand);
    return {
      command: cloneCommand(recordedCommand),
      events: events.map(cloneEvent),
      snapshot: this.snapshot(),
    };
  }

  movePlayer(direction: Direction): GameCommandResult {
    return this.dispatch({ type: "MovePlayer", direction });
  }

  snapshot(): GameSnapshot {
    const entities = this.state.entities.map(cloneEntity);
    const player = entities.find((entity) => entity.kind === "player");
    if (!player) throw new Error("Player is missing.");
    const messages = this.state.messages.slice(-6).map(cloneMessage);
    return {
      scenarioName: this.scenario.name,
      objective: this.scenario.objective,
      map: cloneMap(this.map),
      tiles: [...this.catalog.tiles.values()].map((tile) => ({ ...tile })),
      entities,
      player,
      messages,
      latestMessage: cloneMessage(this.state.messages[this.state.messages.length - 1]),
      turn: this.state.turn,
      status: this.state.status,
    };
  }

  serializableState(): SerializableGameState {
    return cloneState(this.state);
  }

  commandHistory(): GameCommand[] {
    return this.commands.map(cloneCommand);
  }

  toSave(): GameSave {
    return {
      format: "open-rogue-save",
      saveVersion: GAME_SAVE_VERSION,
      ...this.sessionMetadata(),
      state: this.serializableState(),
    };
  }

  serialize(): string {
    return JSON.stringify(this.toSave(), null, 2);
  }

  toReplay(): GameReplay {
    return {
      format: "open-rogue-replay",
      replayVersion: GAME_REPLAY_VERSION,
      ...this.sessionMetadata(),
    };
  }

  serializeReplay(): string {
    return JSON.stringify(this.toReplay(), null, 2);
  }

  private sessionMetadata(): Omit<GameReplay, "format" | "replayVersion"> {
    return {
      engineVersion: ENGINE_VERSION,
      contentPackId: this.catalog.pack.id,
      contentPackSchemaVersion: this.catalog.pack.formatVersion,
      contentHash: contentHash(this.catalog.pack),
      scenarioId: this.scenario.id,
      seed: this.state.random.seed,
      commands: this.commandHistory(),
    };
  }

  private createInitialState(seed?: number): SerializableGameState {
    const playerDefinition = this.catalog.entities.get(this.scenario.playerDefinitionId);
    if (!playerDefinition?.stats || playerDefinition.kind !== "player") {
      throw new Error(`Scenario ${this.scenario.id} must reference a player with stats.`);
    }
    const entities = [this.instantiate(playerDefinition.id, this.map.playerStart, 0)];
    for (const placement of this.map.placements) {
      entities.push(this.instantiate(placement.definitionId, { x: placement.x, y: placement.y }, entities.length));
    }
    let random = createRandomState(seed);
    for (const spawn of this.scenario.spawns) {
      const board = this.catalog.boards.get(spawn.boardId);
      if (!board) throw new Error(`Unknown board ${spawn.boardId}`);
      for (let count = 0; count < spawn.count; count += 1) {
        const positions = this.spawnPositions(entities);
        if (positions.length === 0) break;
        const entryDraw = drawRandomInt(random, totalWeight(board));
        const positionDraw = drawRandomInt(entryDraw.state, positions.length);
        random = positionDraw.state;
        entities.push(
          this.instantiate(pickBoardEntry(board, entryDraw.value), positions[positionDraw.value], entities.length),
        );
      }
    }
    return {
      entities,
      messages: [
        {
          id: 1,
          text: `${this.scenario.name}: ${this.scenario.objective}`,
          speakerName: "Open Rogue",
          portraitKey: this.catalog.pack.systemPortraitKey,
          soundKey: "se.message",
        },
      ],
      nextMessageId: 2,
      nextEventId: 1,
      turn: 1,
      status: "playing",
      random,
    };
  }

  private spawnPositions(entities: EntityInstance[]): Position[] {
    const occupied = new Set(entities.map((entity) => positionKey(entity.position)));
    const start = this.map.playerStart;
    const positions: Position[] = [];
    for (let y = 0; y < this.map.height; y += 1) {
      for (let x = 0; x < this.map.width; x += 1) {
        const tile = this.tileAt({ x, y });
        if (!tile || tile.blocks || tile.id === this.scenario.goalTileId) continue;
        if (Math.abs(x - start.x) + Math.abs(y - start.y) < SPAWN_MIN_DISTANCE) continue;
        if (occupied.has(positionKey({ x, y }))) continue;
        positions.push({ x, y });
      }
    }
    return positions;
  }

  private instantiate(definitionId: string, position: Position, index: number): EntityInstance {
    const definition = this.catalog.entities.get(definitionId);
    if (!definition) throw new Error(`Unknown entity ${definitionId}`);
    return {
      id: `${definition.id}-${index}-${position.x}-${position.y}`,
      definitionId: definition.id,
      kind: definition.kind,
      name: definition.name,
      assetKey: definition.assetKey,
      portraitKey: definition.portraitKey,
      position: { ...position },
      stats: definition.stats && { ...definition.stats },
      ai: definition.ai,
      effect: definition.effect && { ...definition.effect },
      blocks: definition.blocks,
    };
  }

  private executeMovePlayer(direction: Direction, events: GameEvent[]): void {
    const player = this.player();
    const delta = deltas[direction];
    this.tryMove(player, { x: player.position.x + delta.x, y: player.position.y + delta.y }, events);
    this.resolveItems(events);
    this.checkWin(events);
    if (this.state.status === "playing") this.enemyTurns(events);
    if (this.state.status === "playing") {
      const previousTurn = this.state.turn;
      this.state.turn += 1;
      this.emit(events, { type: "TurnAdvanced", from: previousTurn, to: this.state.turn });
    }
  }

  private tryMove(entity: EntityInstance, target: Position, events: GameEvent[]): void {
    if (this.isBlockedTile(target)) {
      this.emit(events, { type: "MovementBlocked", actorId: entity.id, at: { ...target }, reason: "tile" });
      return;
    }
    const blocker = this.state.entities.find(
      (other) => other.id !== entity.id && other.blocks && positionsEqual(other.position, target),
    );
    if (blocker) {
      const involvesPlayer = entity.kind === "player" || blocker.kind === "player";
      if (involvesPlayer && entity.stats && blocker.stats) {
        this.attack(entity, blocker, events);
      } else {
        this.emit(events, {
          type: "MovementBlocked",
          actorId: entity.id,
          at: { ...target },
          reason: "entity",
          blockerId: blocker.id,
        });
      }
      return;
    }
    const from = { ...entity.position };
    entity.position = { ...target };
    this.emit(events, { type: "ActorMoved", actorId: entity.id, from, to: { ...target } });
  }

  private attack(attacker: EntityInstance, defender: EntityInstance, events: GameEvent[]): void {
    if (!attacker.stats || !defender.stats) return;
    const damage = Math.max(1, attacker.stats.attack - defender.stats.defense);
    defender.stats.hp = Math.max(0, defender.stats.hp - damage);
    this.emit(events, {
      type: "DamageDealt",
      attackerId: attacker.id,
      defenderId: defender.id,
      amount: damage,
      remainingHp: defender.stats.hp,
    });
    this.logMessage(
      {
        text: `${attacker.name} hits ${defender.name} for ${damage} damage.`,
        speakerName: attacker.name,
        portraitKey: attacker.portraitKey,
        soundKey: attacker.kind === "player" ? "se.attack" : "se.hit",
      },
      events,
    );
    if (defender.stats.hp > 0) return;

    this.emit(events, { type: "ActorDefeated", actorId: defender.id, defeatedByActorId: attacker.id });
    this.logMessage(
      {
        text: `${defender.name} falls.`,
        speakerName: defender.name,
        portraitKey: defender.portraitKey,
        soundKey: "se.defeat",
      },
      events,
    );
    if (defender.kind === "player") {
      this.state.status = "lost";
      this.emit(events, { type: "ScenarioCompleted", scenarioId: this.scenario.id, result: "lost" });
      this.logMessage(
        {
          text: "You collapsed in the dungeon. Press R to try the floor again.",
          speakerName: "Game Over",
          portraitKey: defender.portraitKey,
          soundKey: "se.gameover",
        },
        events,
      );
      return;
    }
    this.state.entities = this.state.entities.filter((entity) => entity.id !== defender.id);
    this.emit(events, { type: "EntityRemoved", entityId: defender.id, reason: "defeated" });
  }

  private enemyTurns(events: GameEvent[]): void {
    const enemyIds = this.state.entities.filter((entity) => entity.kind === "enemy").map((entity) => entity.id);
    for (const enemyId of enemyIds) {
      const enemy = this.state.entities.find((entity) => entity.id === enemyId);
      if (!enemy) continue;
      const player = this.player();
      const step = this.nextEnemyStep(enemy, player, events);
      this.tryMove(enemy, step, events);
      if (this.state.status !== "playing") return;
    }
  }

  private nextEnemyStep(enemy: EntityInstance, player: EntityInstance, events: GameEvent[]): Position {
    if (enemy.ai === "wander") {
      const direction = wanderDirections[this.randomInt(wanderDirections.length, `enemy:${enemy.id}:wander`, events)];
      const delta = deltas[direction];
      return { x: enemy.position.x + delta.x, y: enemy.position.y + delta.y };
    }
    const dx = Math.sign(player.position.x - enemy.position.x);
    const dy = Math.sign(player.position.y - enemy.position.y);
    if (Math.abs(player.position.x - enemy.position.x) > Math.abs(player.position.y - enemy.position.y)) {
      return { x: enemy.position.x + dx, y: enemy.position.y };
    }
    return { x: enemy.position.x, y: enemy.position.y + dy };
  }

  private randomInt(range: number, purpose: string, events: GameEvent[]): number {
    const draw = drawRandomInt(this.state.random, range);
    this.state.random = draw.state;
    this.emit(events, {
      type: "RandomDrawn",
      purpose,
      range,
      value: draw.value,
      draw: draw.state.draws,
    });
    return draw.value;
  }

  private resolveItems(events: GameEvent[]): void {
    const player = this.player();
    const item = this.state.entities.find(
      (entity) => entity.kind === "item" && positionsEqual(entity.position, player.position),
    );
    if (!item?.effect) return;
    this.emit(events, { type: "ItemUsed", actorId: player.id, itemId: item.id, effect: item.effect.type });
    this.applyItemEffect(player, item, item.effect, events);
    this.state.entities = this.state.entities.filter((entity) => entity.id !== item.id);
    this.emit(events, { type: "EntityRemoved", entityId: item.id, reason: "consumed" });
  }

  private applyItemEffect(player: EntityInstance, item: EntityInstance, effect: ItemEffect, events: GameEvent[]): void {
    const stats = player.stats;
    if (!stats) return;
    const reason = `item:${item.definitionId}`;
    let text: string;
    if (effect.type === "heal") {
      const hp = Math.min(stats.maxHp, stats.hp + effect.amount);
      const restored = hp - stats.hp;
      this.writeStat(player, "hp", hp, reason, events);
      text = restored > 0 ? `${item.name} restores ${restored} HP.` : `${item.name} has no effect at full HP.`;
    } else if (effect.type === "maxHpUp") {
      this.writeStat(player, "maxHp", stats.maxHp + effect.amount, reason, events);
      this.writeStat(player, "hp", stats.hp + effect.amount, reason, events);
      text = `${item.name} raises max HP by ${effect.amount}.`;
    } else {
      const stat = effect.type === "attackUp" ? "attack" : "defense";
      this.writeStat(player, stat, stats[stat] + effect.amount, reason, events);
      text = `${item.name} raises ${stat} by ${effect.amount}.`;
    }
    this.logMessage({ text, speakerName: item.name, portraitKey: item.portraitKey, soundKey: "se.item" }, events);
  }

  private writeStat(entity: EntityInstance, stat: GameStat, value: number, reason: string, events: GameEvent[]): void {
    if (!entity.stats) return;
    if (!Number.isInteger(value) || value < 0) throw new Error(`Stat ${stat} must be a non-negative integer.`);
    const previousValue = entity.stats[stat];
    if (previousValue === value) return;
    entity.stats[stat] = value;
    this.emit(events, { type: "StatChanged", actorId: entity.id, stat, previousValue, value, reason });
  }

  private checkWin(events: GameEvent[]): void {
    if (this.tileAt(this.player().position)?.id !== this.scenario.goalTileId) return;
    this.state.status = "won";
    this.emit(events, { type: "ScenarioCompleted", scenarioId: this.scenario.id, result: "won" });
    this.logMessage(
      {
        text: "You reached the exit.",
        speakerName: this.player().name,
        portraitKey: this.player().portraitKey,
        soundKey: "se.clear",
      },
      events,
    );
  }

  /** Returns the tile at a position, or undefined outside the map. */
  private tileAt(position: Position): TileDefinition | undefined {
    if (position.x < 0 || position.y < 0 || position.x >= this.map.width || position.y >= this.map.height) {
      return undefined;
    }
    const tileId = this.map.cells[position.y][position.x];
    const tile = this.catalog.tiles.get(tileId);
    if (!tile) throw new Error(`Missing tile definition ${tileId}.`);
    return tile;
  }

  private isBlockedTile(position: Position): boolean {
    return this.tileAt(position)?.blocks ?? true;
  }

  private player(): EntityInstance {
    const player = this.state.entities.find((entity) => entity.kind === "player");
    if (!player) throw new Error("Player is missing.");
    return player;
  }

  private logMessage(message: Omit<GameMessage, "id">, events: GameEvent[]): void {
    const entry: GameMessage = { id: this.state.nextMessageId, ...message };
    this.state.messages.push(entry);
    if (this.state.messages.length > MAX_SESSION_MESSAGES) this.state.messages.shift();
    this.state.nextMessageId += 1;
    this.emit(events, { type: "MessageAdded", message: cloneMessage(entry) });
  }

  private emit(events: GameEvent[], event: PendingGameEvent): void {
    events.push({ id: this.state.nextEventId, ...event } as GameEvent);
    this.state.nextEventId += 1;
  }
}

function assertGameCommand(command: GameCommand): void {
  const directions: Direction[] = ["north", "south", "west", "east"];
  if (!command || command.type !== "MovePlayer" || !directions.includes(command.direction)) {
    throw new Error("Unsupported game command. Expected MovePlayer with north, south, west, or east.");
  }
}

function totalWeight(board: BoardDefinition): number {
  return board.entries.reduce((sum, entry) => sum + entry.weight, 0);
}

function pickBoardEntry(board: BoardDefinition, roll: number): string {
  let remaining = roll;
  for (const entry of board.entries) {
    if (remaining < entry.weight) return entry.definitionId;
    remaining -= entry.weight;
  }
  return board.entries[board.entries.length - 1].definitionId;
}

function positionsEqual(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y;
}

function positionKey(position: Position): string {
  return `${position.x},${position.y}`;
}

function cloneCommand(command: GameCommand): GameCommand {
  return { type: command.type, direction: command.direction };
}

function cloneEvent(event: GameEvent): GameEvent {
  return JSON.parse(JSON.stringify(event)) as GameEvent;
}

function cloneEntity(entity: EntityInstance): EntityInstance {
  return {
    ...entity,
    position: { ...entity.position },
    stats: entity.stats && { ...entity.stats },
    effect: entity.effect && { ...entity.effect },
  };
}

function cloneMessage(message: GameMessage): GameMessage {
  return { ...message };
}

function cloneMap(map: MapDefinition): MapDefinition {
  return {
    ...map,
    cells: map.cells.map((row) => [...row]),
    playerStart: { ...map.playerStart },
    placements: map.placements.map((placement) => ({ ...placement })),
  };
}

function cloneState(state: SerializableGameState): SerializableGameState {
  return {
    entities: state.entities.map(cloneEntity),
    messages: state.messages.map(cloneMessage),
    nextMessageId: state.nextMessageId,
    nextEventId: state.nextEventId,
    turn: state.turn,
    status: state.status,
    random: { ...state.random },
  };
}
