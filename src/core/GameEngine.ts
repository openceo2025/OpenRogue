import type { ContentCatalog } from "./content";
import {
  chebyshevDistance,
  computeVisibility,
  DIRECTION_DELTAS,
  DIRECTIONS,
  findFirstStep,
  hasLineOfSight,
  isWithinRadius,
  positionsEqual,
} from "./geometry";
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
  INVENTORY_SIZE,
  MAX_SESSION_COMMANDS,
  MAX_SESSION_MESSAGES,
  SIGHT_RADIUS,
  type GameCommand,
  type GameCommandResult,
  type GameEvent,
  type GameReplay,
  type GameSave,
  type GameStat,
  type PendingGameEvent,
  type SerializableGameState,
} from "./gameProtocol";
import { generateRoomsMap } from "./mapGenerator";
import { createRandomState, drawRandomInt } from "./seededRandom";
import type {
  BoardDefinition,
  Direction,
  EntityDefinition,
  EntityInstance,
  FloorMap,
  GameMessage,
  GameSnapshot,
  InventoryItem,
  Position,
  ScenarioDefinition,
  TileDefinition,
} from "./types";

/** Random enemies and items never appear closer than this many steps to the player start. */
const SPAWN_MIN_DISTANCE = 5;
const TELEPORT_MIN_DISTANCE = 8;
const CRITICAL_PERCENT = 8;
const LOG_LENGTH = 8;

/** Experience needed to go from a level to the next one. */
export function experienceForLevel(level: number): number {
  return 8 + (level - 1) * 7;
}

export interface GameEngineOptions {
  seed?: number;
}

export interface GameReplayResult {
  engine: GameEngine;
  results: GameCommandResult[];
}

export class GameEngine {
  private readonly scenario: ScenarioDefinition;
  private readonly playerDefinition: EntityDefinition;
  private state: SerializableGameState;
  private commands: GameCommand[] = [];

  constructor(
    private readonly catalog: ContentCatalog,
    scenarioId: string,
    options: GameEngineOptions = {},
  ) {
    const scenario = catalog.scenarios.get(scenarioId);
    if (!scenario) throw new Error(`Unknown scenario ${scenarioId}`);
    const problems = catalog.playabilityProblems(scenario.id);
    if (problems.length > 0) throw new Error(`Scenario ${scenario.id} cannot be played:\n- ${problems.join("\n- ")}`);
    this.scenario = scenario;
    const playerDefinition = catalog.entities.get(scenario.playerDefinitionId);
    if (!playerDefinition?.stats || playerDefinition.kind !== "player") {
      throw new Error(`Scenario ${scenario.id} must reference a player with stats.`);
    }
    this.playerDefinition = playerDefinition;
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
      this.emit(events, { type: "CommandIgnored", command: recordedCommand, reason: "scenario-ended" });
    } else if (recordedCommand.type === "MovePlayer") {
      this.executeMove(recordedCommand.direction, events);
    } else if (recordedCommand.type === "Wait") {
      this.endPlayerTurn(events);
    } else {
      this.executeUseItem(recordedCommand.slot, events);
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

  wait(): GameCommandResult {
    return this.dispatch({ type: "Wait" });
  }

  useItem(slot: number): GameCommandResult {
    return this.dispatch({ type: "UseItem", slot });
  }

  snapshot(): GameSnapshot {
    const entities = this.state.entities.map(cloneEntity);
    const player = entities.find((entity) => entity.kind === "player");
    if (!player) throw new Error("Player is missing.");
    return {
      scenarioName: this.scenario.name,
      objective: this.scenario.objective,
      floor: this.state.floor,
      floorCount: this.scenario.floors.length,
      map: cloneFloorMap(this.state.map),
      visible: this.visibility().map((row) => row.map((cell) => (cell ? "1" : "0")).join("")),
      explored: [...this.state.explored],
      tiles: [...this.catalog.tiles.values()].map((tile) => ({ ...tile })),
      entities,
      player,
      inventory: this.state.inventory.map(cloneInventoryItem),
      progress: { ...this.state.progress },
      messages: this.state.messages.slice(-LOG_LENGTH).map(cloneMessage),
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
    this.state = {
      floor: 1,
      map: { mapId: "", name: "", width: 0, height: 0, cells: [], playerStart: { x: 0, y: 0 } },
      explored: [],
      entities: [],
      inventory: [],
      progress: { level: 1, exp: 0, expToNext: experienceForLevel(1), kills: 0 },
      messages: [],
      nextMessageId: 1,
      nextEventId: 1,
      nextEntitySerial: 1,
      turn: 1,
      status: "playing",
      random: createRandomState(seed),
    };
    const player = this.instantiate(this.playerDefinition.id, { x: 0, y: 0 });
    this.enterFloor(1, player);
    this.logMessage({
      text: `${this.scenario.name}: ${this.scenario.objective}`,
      speakerName: "Open Rogue",
      portraitKey: this.catalog.pack.systemPortraitKey,
      soundKey: "se.message",
      tone: "info",
    });
    return this.state;
  }

  /** Lays out a floor, places the player at its start, and spawns the floor's enemies and items. */
  private enterFloor(floorNumber: number, player: EntityInstance, events?: GameEvent[]): void {
    const floor = this.scenario.floors[floorNumber - 1];
    const definition = this.catalog.maps.get(floor.mapId);
    if (!definition) throw new Error(`Unknown map ${floor.mapId}`);
    const map: FloorMap =
      definition.kind === "fixed"
        ? {
            mapId: definition.id,
            name: definition.name,
            width: definition.width,
            height: definition.height,
            cells: definition.cells.map((row) => [...row]),
            playerStart: { ...definition.playerStart },
          }
        : generateRoomsMap(
            definition,
            this.scenario.goalTileId,
            this.randomInt(0x7fffffff, `floor:${floorNumber}:layout`, events),
          );
    this.state.floor = floorNumber;
    this.state.map = map;
    this.state.explored = Array.from({ length: map.height }, () => "0".repeat(map.width));
    player.position = { ...map.playerStart };
    this.state.entities = [player];
    if (definition.kind === "fixed") {
      for (const placement of definition.placements) {
        this.state.entities.push(this.instantiate(placement.definitionId, placement));
      }
    }
    this.spawnFromBoard(floor.enemyBoardId, floor.enemies, `floor:${floorNumber}:enemies`, events);
    this.spawnFromBoard(floor.itemBoardId, floor.items, `floor:${floorNumber}:items`, events);
    this.updateExplored();
  }

  private spawnFromBoard(boardId: string, count: number, purpose: string, events?: GameEvent[]): void {
    const board = this.catalog.boards.get(boardId);
    if (!board) throw new Error(`Unknown board ${boardId}`);
    for (let index = 0; index < count; index += 1) {
      const positions = this.openPositions(this.state.map.playerStart, SPAWN_MIN_DISTANCE);
      if (positions.length === 0) return;
      const definitionId = pickBoardEntry(board, this.randomInt(totalWeight(board), `${purpose}:entry`, events));
      const position = positions[this.randomInt(positions.length, `${purpose}:position`, events)];
      this.state.entities.push(this.instantiate(definitionId, position));
    }
  }

  private instantiate(definitionId: string, position: Position): EntityInstance {
    const definition = this.catalog.entities.get(definitionId);
    if (!definition) throw new Error(`Unknown entity ${definitionId}`);
    const serial = this.state.nextEntitySerial;
    this.state.nextEntitySerial += 1;
    return {
      id: `${definition.id}#${serial}`,
      definitionId: definition.id,
      kind: definition.kind,
      name: definition.name,
      assetKey: definition.assetKey,
      portraitKey: definition.portraitKey,
      position: { x: position.x, y: position.y },
      stats: definition.stats && { ...definition.stats },
      ai: definition.ai,
      speed: definition.speed,
      exp: definition.exp,
      effect: definition.effect && { ...definition.effect },
      blocks: definition.blocks,
    };
  }

  private executeMove(direction: Direction, events: GameEvent[]): void {
    const player = this.player();
    const delta = DIRECTION_DELTAS[direction];
    const target = { x: player.position.x + delta.x, y: player.position.y + delta.y };
    if (!this.canStep(player.position, target)) {
      this.emit(events, { type: "MovementBlocked", actorId: player.id, at: target, reason: "tile" });
      return;
    }
    const blocker = this.blockingEntityAt(target);
    if (blocker) {
      if (blocker.kind === "enemy") {
        this.attack(player, blocker, events);
        if (this.state.status === "playing") this.endPlayerTurn(events);
      } else {
        this.emit(events, { type: "MovementBlocked", actorId: player.id, at: target, reason: "entity", blockerId: blocker.id });
      }
      return;
    }
    this.moveEntity(player, target, events);
    this.pickUpItem(player, events);
    if (this.tileAt(player.position)?.id === this.scenario.goalTileId) {
      this.reachGoal(player, events);
      return;
    }
    this.endPlayerTurn(events);
  }

  private executeUseItem(slot: number, events: GameEvent[]): void {
    const item = this.state.inventory[slot];
    if (!item) {
      this.emit(events, { type: "CommandIgnored", command: { type: "UseItem", slot }, reason: "no-item" });
      return;
    }
    this.state.inventory.splice(slot, 1);
    const player = this.player();
    this.emit(events, {
      type: "ItemUsed",
      actorId: player.id,
      itemId: item.id,
      definitionId: item.definitionId,
      effect: item.effect.type,
    });
    this.applyItemEffect(player, item, events);
    if (this.state.status === "playing") this.endPlayerTurn(events);
  }

  private applyItemEffect(player: EntityInstance, item: InventoryItem, events: GameEvent[]): void {
    const stats = player.stats;
    if (!stats) return;
    const { type, amount } = item.effect;
    const reason = `item:${item.definitionId}`;
    const say = (text: string) =>
      this.logMessage({ text, speakerName: item.name, portraitKey: item.portraitKey, soundKey: "se.item", tone: "loot" }, events);
    switch (type) {
      case "heal": {
        const hp = Math.min(stats.maxHp, stats.hp + amount);
        const restored = hp - stats.hp;
        this.writeStat(player, "hp", hp, reason, events);
        say(restored > 0 ? `${item.name} restores ${restored} HP.` : `${item.name} has no effect at full HP.`);
        return;
      }
      case "maxHpUp":
        this.writeStat(player, "maxHp", stats.maxHp + amount, reason, events);
        this.writeStat(player, "hp", stats.hp + amount, reason, events);
        say(`${item.name} raises max HP by ${amount}.`);
        return;
      case "attackUp":
      case "defenseUp": {
        const stat = type === "attackUp" ? "attack" : "defense";
        this.writeStat(player, stat, stats[stat] + amount, reason, events);
        say(`${item.name} raises ${stat} by ${amount}.`);
        return;
      }
      case "teleport": {
        const positions = this.openPositions(player.position, TELEPORT_MIN_DISTANCE);
        if (positions.length === 0) {
          say(`${item.name} fizzles.`);
          return;
        }
        const from = { ...player.position };
        const to = positions[this.randomInt(positions.length, "teleport", events)];
        player.position = { ...to };
        this.emit(events, { type: "Teleported", actorId: player.id, from, to: { ...to } });
        say(`${player.name} vanishes and reappears elsewhere.`);
        return;
      }
      case "blast": {
        const targets = this.state.entities.filter(
          (entity) => entity.kind === "enemy" && this.canSee(player.position, entity.position),
        );
        if (targets.length === 0) {
          say("Thunder rumbles, but no enemy is in sight.");
          return;
        }
        say(`Thunder strikes ${targets.length} ${targets.length === 1 ? "enemy" : "enemies"}!`);
        for (const target of targets) this.dealDamage(player, target, amount, false, item.name, events);
        return;
      }
      case "reveal":
        this.state.explored = this.state.explored.map((row) => "1".repeat(row.length));
        this.emit(events, { type: "MapRevealed", floor: this.state.floor });
        say(`The layout of ${this.state.map.name} is revealed.`);
        return;
    }
  }

  private pickUpItem(player: EntityInstance, events: GameEvent[]): void {
    const item = this.state.entities.find(
      (entity) => entity.kind === "item" && positionsEqual(entity.position, player.position),
    );
    if (!item?.effect) return;
    if (this.state.inventory.length >= INVENTORY_SIZE) {
      this.emit(events, { type: "InventoryFull", actorId: player.id, itemId: item.id });
      this.logMessage(
        { text: `Your bag is full, so ${item.name} stays on the floor.`, speakerName: player.name, portraitKey: player.portraitKey, tone: "info" },
        events,
      );
      return;
    }
    this.state.entities = this.state.entities.filter((entity) => entity.id !== item.id);
    const slot = this.state.inventory.length;
    this.state.inventory.push({
      id: item.id,
      definitionId: item.definitionId,
      name: item.name,
      assetKey: item.assetKey,
      portraitKey: item.portraitKey,
      effect: { ...item.effect },
    });
    this.emit(events, { type: "ItemPickedUp", actorId: player.id, itemId: item.id, definitionId: item.definitionId, slot });
    this.emit(events, { type: "EntityRemoved", entityId: item.id, reason: "picked-up" });
    this.logMessage(
      { text: `Picked up ${item.name}.`, speakerName: item.name, portraitKey: item.portraitKey, soundKey: "se.pickup", tone: "loot" },
      events,
    );
  }

  private reachGoal(player: EntityInstance, events: GameEvent[]): void {
    if (this.state.floor < this.scenario.floors.length) {
      const next = this.state.floor + 1;
      this.enterFloor(next, player, events);
      this.emit(events, { type: "FloorChanged", floor: next, mapId: this.state.map.mapId });
      this.logMessage(
        {
          text: `You descend to floor ${next}: ${this.state.map.name}.`,
          speakerName: player.name,
          portraitKey: player.portraitKey,
          soundKey: "se.stairs",
          tone: "floor",
        },
        events,
      );
      this.advanceTurn(events);
      return;
    }
    this.state.status = "won";
    this.emit(events, { type: "ScenarioCompleted", scenarioId: this.scenario.id, result: "won" });
    this.logMessage(
      {
        text: "You found the way out. The delve is complete!",
        speakerName: player.name,
        portraitKey: player.portraitKey,
        soundKey: "se.clear",
        tone: "victory",
      },
      events,
    );
  }

  private endPlayerTurn(events: GameEvent[]): void {
    this.updateExplored();
    this.enemyTurns(events);
    if (this.state.status !== "playing") return;
    this.regenerate(events);
    this.advanceTurn(events);
  }

  private advanceTurn(events: GameEvent[]): void {
    const previousTurn = this.state.turn;
    this.state.turn += 1;
    this.emit(events, { type: "TurnAdvanced", from: previousTurn, to: this.state.turn });
  }

  private regenerate(events: GameEvent[]): void {
    const interval = this.playerDefinition.regen ?? 0;
    const player = this.player();
    if (interval <= 0 || !player.stats || player.stats.hp >= player.stats.maxHp || this.state.turn % interval !== 0) return;
    this.writeStat(player, "hp", player.stats.hp + 1, "regen", events);
  }

  private attack(attacker: EntityInstance, defender: EntityInstance, events: GameEvent[]): void {
    if (!attacker.stats || !defender.stats) return;
    const base = Math.max(1, attacker.stats.attack - defender.stats.defense);
    const spread = Math.floor(base / 4);
    let damage = spread > 0 ? base - spread + this.randomInt(spread * 2 + 1, "damage", events) : base;
    const critical = this.randomInt(100, "critical", events) < CRITICAL_PERCENT;
    if (critical) damage = Math.ceil(damage * 1.5);
    this.dealDamage(attacker, defender, Math.max(1, damage), critical, attacker.name, events);
  }

  private dealDamage(
    attacker: EntityInstance,
    defender: EntityInstance,
    amount: number,
    critical: boolean,
    sourceName: string,
    events: GameEvent[],
  ): void {
    if (!defender.stats) return;
    defender.stats.hp = Math.max(0, defender.stats.hp - amount);
    this.emit(events, {
      type: "DamageDealt",
      attackerId: attacker.id,
      defenderId: defender.id,
      amount,
      remainingHp: defender.stats.hp,
      critical,
    });
    this.logMessage(
      {
        text: `${critical ? "Critical! " : ""}${sourceName} hits ${defender.name} for ${amount} damage.`,
        speakerName: attacker.name,
        portraitKey: attacker.portraitKey,
        soundKey: attacker.kind === "player" ? "se.attack" : "se.hit",
        tone: defender.kind === "player" ? "danger" : "combat",
      },
      events,
    );
    if (defender.stats.hp > 0) return;

    this.emit(events, { type: "ActorDefeated", actorId: defender.id, defeatedByActorId: attacker.id });
    if (defender.kind === "player") {
      this.state.status = "lost";
      this.emit(events, { type: "ScenarioCompleted", scenarioId: this.scenario.id, result: "lost" });
      this.logMessage(
        {
          text: `${defender.name} has fallen on floor ${this.state.floor}. Press R to delve again.`,
          speakerName: "Game Over",
          portraitKey: defender.portraitKey,
          soundKey: "se.gameover",
          tone: "danger",
        },
        events,
      );
      return;
    }
    this.logMessage(
      {
        text: `${defender.name} is defeated.`,
        speakerName: defender.name,
        portraitKey: defender.portraitKey,
        soundKey: "se.defeat",
        tone: "combat",
      },
      events,
    );
    this.state.entities = this.state.entities.filter((entity) => entity.id !== defender.id);
    this.emit(events, { type: "EntityRemoved", entityId: defender.id, reason: "defeated" });
    if (attacker.kind === "player") {
      this.state.progress.kills += 1;
      this.gainExperience(attacker, defender.exp ?? 0, events);
    }
  }

  private gainExperience(player: EntityInstance, amount: number, events: GameEvent[]): void {
    if (amount <= 0 || !player.stats) return;
    const progress = this.state.progress;
    progress.exp += amount;
    this.emit(events, {
      type: "ExperienceGained",
      actorId: player.id,
      amount,
      exp: progress.exp,
      expToNext: progress.expToNext,
    });
    const growth = this.playerDefinition.growth ?? { hp: 0, attack: 0, defense: 0 };
    while (progress.exp >= progress.expToNext) {
      progress.exp -= progress.expToNext;
      progress.level += 1;
      progress.expToNext = experienceForLevel(progress.level);
      const reason = `level:${progress.level}`;
      this.writeStat(player, "maxHp", player.stats.maxHp + growth.hp, reason, events);
      this.writeStat(player, "hp", Math.min(player.stats.maxHp, player.stats.hp + growth.hp), reason, events);
      this.writeStat(player, "attack", player.stats.attack + growth.attack, reason, events);
      this.writeStat(player, "defense", player.stats.defense + growth.defense, reason, events);
      this.emit(events, { type: "LevelGained", actorId: player.id, level: progress.level });
      this.logMessage(
        {
          text: `${player.name} reached level ${progress.level}!`,
          speakerName: player.name,
          portraitKey: player.portraitKey,
          soundKey: "se.levelup",
          tone: "level",
        },
        events,
      );
    }
  }

  private enemyTurns(events: GameEvent[]): void {
    const enemyIds = this.state.entities.filter((entity) => entity.kind === "enemy").map((entity) => entity.id);
    for (const enemyId of enemyIds) {
      const actions = this.state.entities.find((entity) => entity.id === enemyId)?.speed ?? 1;
      for (let action = 0; action < actions; action += 1) {
        const enemy = this.state.entities.find((entity) => entity.id === enemyId);
        if (!enemy) break;
        this.enemyAct(enemy, events);
        if (this.state.status !== "playing") return;
      }
    }
  }

  private enemyAct(enemy: EntityInstance, events: GameEvent[]): void {
    const player = this.player();
    if (chebyshevDistance(enemy.position, player.position) === 1 && this.canStep(enemy.position, player.position)) {
      this.attack(enemy, player, events);
      return;
    }
    if (this.canSee(enemy.position, player.position)) enemy.target = { ...player.position };
    if (enemy.ai === "wander") {
      this.randomStep(enemy, events);
      return;
    }
    if (enemy.target) {
      const step = findFirstStep(
        enemy.position,
        enemy.target,
        (from, to) => this.canStep(from, to),
        (position) => !this.blockingEntityAt(position),
      );
      if (step && !this.blockingEntityAt(step)) this.moveEntity(enemy, step, events);
      if (!step || positionsEqual(enemy.position, enemy.target)) enemy.target = undefined;
      return;
    }
    if (enemy.ai === "chaser" && this.randomInt(3, `enemy:${enemy.id}:idle`, events) === 0) this.randomStep(enemy, events);
  }

  private randomStep(entity: EntityInstance, events: GameEvent[]): void {
    const delta = DIRECTION_DELTAS[DIRECTIONS[this.randomInt(DIRECTIONS.length, `enemy:${entity.id}:wander`, events)]];
    const target = { x: entity.position.x + delta.x, y: entity.position.y + delta.y };
    if (this.canStep(entity.position, target) && !this.blockingEntityAt(target)) this.moveEntity(entity, target, events);
  }

  private moveEntity(entity: EntityInstance, to: Position, events: GameEvent[]): void {
    const from = { ...entity.position };
    entity.position = { ...to };
    this.emit(events, { type: "ActorMoved", actorId: entity.id, from, to: { ...to } });
  }

  private writeStat(entity: EntityInstance, stat: GameStat, value: number, reason: string, events: GameEvent[]): void {
    if (!entity.stats) return;
    if (!Number.isInteger(value) || value < 0) throw new Error(`Stat ${stat} must be a non-negative integer.`);
    const previousValue = entity.stats[stat];
    if (previousValue === value) return;
    entity.stats[stat] = value;
    this.emit(events, { type: "StatChanged", actorId: entity.id, stat, previousValue, value, reason });
  }

  /** Whether an entity can step between two cells; diagonal steps cannot cut past wall corners. */
  private canStep(from: Position, to: Position): boolean {
    if (this.isBlockedTile(to)) return false;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    if (dx !== 0 && dy !== 0) {
      return !this.isBlockedTile({ x: from.x + dx, y: from.y }) && !this.isBlockedTile({ x: from.x, y: from.y + dy });
    }
    return true;
  }

  private canSee(from: Position, to: Position): boolean {
    return isWithinRadius(from, to, SIGHT_RADIUS) && hasLineOfSight(from, to, (position) => this.isBlockedTile(position));
  }

  private visibility(): boolean[][] {
    const { map } = this.state;
    return computeVisibility(map.width, map.height, this.player().position, SIGHT_RADIUS, (position) =>
      this.isBlockedTile(position),
    );
  }

  private updateExplored(): void {
    const visible = this.visibility();
    this.state.explored = this.state.explored.map((row, y) =>
      visible[y].includes(true) ? Array.from(row, (cell, x) => (visible[y][x] ? "1" : cell)).join("") : row,
    );
  }

  /** Walkable, empty cells that are not goal tiles and are at least minDistance steps from a position. */
  private openPositions(awayFrom: Position, minDistance: number): Position[] {
    const occupied = new Set(this.state.entities.map((entity) => `${entity.position.x},${entity.position.y}`));
    const positions: Position[] = [];
    const { map } = this.state;
    for (let y = 0; y < map.height; y += 1) {
      for (let x = 0; x < map.width; x += 1) {
        const tile = this.tileAt({ x, y });
        if (!tile || tile.blocks || tile.id === this.scenario.goalTileId) continue;
        if (Math.abs(x - awayFrom.x) + Math.abs(y - awayFrom.y) < minDistance) continue;
        if (occupied.has(`${x},${y}`)) continue;
        positions.push({ x, y });
      }
    }
    return positions;
  }

  private blockingEntityAt(position: Position): EntityInstance | undefined {
    return this.state.entities.find((entity) => entity.blocks && positionsEqual(entity.position, position));
  }

  /** Returns the tile at a position, or undefined outside the map. */
  private tileAt(position: Position): TileDefinition | undefined {
    const { map } = this.state;
    if (position.x < 0 || position.y < 0 || position.x >= map.width || position.y >= map.height) return undefined;
    const tileId = map.cells[position.y][position.x];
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

  private randomInt(range: number, purpose: string, events?: GameEvent[]): number {
    const draw = drawRandomInt(this.state.random, range);
    this.state.random = draw.state;
    if (events) this.emit(events, { type: "RandomDrawn", purpose, range, value: draw.value, draw: draw.state.draws });
    return draw.value;
  }

  private logMessage(message: Omit<GameMessage, "id">, events?: GameEvent[]): void {
    const entry: GameMessage = { id: this.state.nextMessageId, ...message };
    this.state.messages.push(entry);
    if (this.state.messages.length > MAX_SESSION_MESSAGES) this.state.messages.shift();
    this.state.nextMessageId += 1;
    if (events) this.emit(events, { type: "MessageAdded", message: cloneMessage(entry) });
  }

  private emit(events: GameEvent[], event: PendingGameEvent): void {
    events.push({ id: this.state.nextEventId, ...event } as GameEvent);
    this.state.nextEventId += 1;
  }
}

function assertGameCommand(command: GameCommand): void {
  if (command?.type === "MovePlayer" && Object.hasOwn(DIRECTION_DELTAS, command.direction)) return;
  if (command?.type === "Wait") return;
  if (command?.type === "UseItem" && Number.isInteger(command.slot) && command.slot >= 0 && command.slot < INVENTORY_SIZE) {
    return;
  }
  throw new Error(
    `Unsupported game command. Expected MovePlayer with a direction, Wait, or UseItem with a slot from 0 to ${INVENTORY_SIZE - 1}.`,
  );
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

function cloneCommand(command: GameCommand): GameCommand {
  if (command.type === "MovePlayer") return { type: "MovePlayer", direction: command.direction };
  if (command.type === "UseItem") return { type: "UseItem", slot: command.slot };
  return { type: "Wait" };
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
    target: entity.target && { ...entity.target },
  };
}

function cloneInventoryItem(item: InventoryItem): InventoryItem {
  return { ...item, effect: { ...item.effect } };
}

function cloneMessage(message: GameMessage): GameMessage {
  return { ...message };
}

function cloneFloorMap(map: FloorMap): FloorMap {
  return { ...map, cells: map.cells.map((row) => [...row]), playerStart: { ...map.playerStart } };
}

function cloneState(state: SerializableGameState): SerializableGameState {
  return {
    floor: state.floor,
    map: cloneFloorMap(state.map),
    explored: [...state.explored],
    entities: state.entities.map(cloneEntity),
    inventory: state.inventory.map(cloneInventoryItem),
    progress: { ...state.progress },
    messages: state.messages.map(cloneMessage),
    nextMessageId: state.nextMessageId,
    nextEventId: state.nextEventId,
    nextEntitySerial: state.nextEntitySerial,
    turn: state.turn,
    status: state.status,
    random: { ...state.random },
  };
}
