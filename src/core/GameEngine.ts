import type { ContentCatalog } from "./content";
import {
  chebyshevDistance,
  computeVisibility,
  DIRECTION_DELTAS,
  DIRECTIONS,
  directionToward,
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
  DEFAULT_HUNGER_TURNS,
  DEFAULT_BAG_SIZE,
  ENGINE_VERSION,
  GAME_REPLAY_VERSION,
  GAME_SAVE_VERSION,
  MAX_BAG_SIZE,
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
import { itemDisplayName, TELEPORT_MIN_DISTANCE } from "./itemText";
import { generateRoomsMap } from "./mapGenerator";
import { createRandomState, deriveSeed, drawRandomInt } from "./seededRandom";
import type {
  CombatPower,
  Direction,
  EnemyDrop,
  EntityDefinition,
  EntityInstance,
  Equipment,
  EquipmentSlot,
  FloorMap,
  GameMessage,
  GameSnapshot,
  InventoryItem,
  ItemProperties,
  Position,
  ScenarioDefinition,
  SpawnEntry,
  TileDefinition,
} from "./types";

/** Random enemies and items never appear closer than this many steps to the player start. */
const SPAWN_MIN_DISTANCE = 5;
const CRITICAL_PERCENT = 8;
const LOG_LENGTH = 30;
const DEFAULT_FACING: Direction = "south";
const EQUIPMENT_SLOTS: readonly EquipmentSlot[] = ["weapon", "armor"];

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

/**
 * A run suspended on this device: its seed and every command so far, and optionally the state it had when the
 * player entered the current floor, which spares replaying the floors before it.
 */
export interface SuspendedRun {
  scenarioId: string;
  seed: number;
  commands: GameCommand[];
  checkpoint?: {
    /** How many of the commands had been applied when the state was taken. */
    commandCount: number;
    state: SerializableGameState;
  };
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
    for (const command of save.commands) engine.execute(command);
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

  /**
   * Continues a run suspended on this device. With a checkpoint, it starts from the saved state and applies
   * only the commands given after it; without one, it replays every command from the seed. Unlike restore(),
   * it does not check the state against the command history, so use it only for data this game saved itself.
   */
  static resume(catalog: ContentCatalog, run: SuspendedRun): GameEngine {
    const engine = new GameEngine(catalog, run.scenarioId, { seed: run.seed });
    let applied = 0;
    if (run.checkpoint) {
      const { commandCount, state } = run.checkpoint;
      if (!Number.isInteger(commandCount) || commandCount < 0 || commandCount > run.commands.length) {
        throw new Error("The checkpoint does not match the command history.");
      }
      if (state.random.seed !== (run.seed >>> 0)) throw new Error("The checkpoint belongs to another seed.");
      engine.state = cloneState(state);
      engine.commands = run.commands.slice(0, commandCount).map(cloneCommand);
      applied = commandCount;
    }
    for (const command of run.commands.slice(applied)) engine.execute(command);
    return engine;
  }

  dispatch(command: GameCommand): GameCommandResult {
    const recordedCommand = cloneCommand(command);
    const events = this.execute(command);
    return {
      command: recordedCommand,
      events: events.map(cloneEvent),
      snapshot: this.snapshot(),
    };
  }

  /** Applies a command and records it, without building a snapshot; replays use it. */
  private execute(command: GameCommand): GameEvent[] {
    assertGameCommand(command);
    if (this.commands.length >= MAX_SESSION_COMMANDS) {
      throw new Error(`A game session cannot contain more than ${MAX_SESSION_COMMANDS} commands.`);
    }
    const recordedCommand = cloneCommand(command);
    const events: GameEvent[] = [];
    if (this.state.status !== "playing") {
      this.emit(events, { type: "CommandIgnored", command: recordedCommand, reason: "scenario-ended" });
    } else {
      switch (recordedCommand.type) {
        case "MovePlayer":
          this.executeMove(recordedCommand.direction, events);
          break;
        case "Turn":
          this.executeTurn(recordedCommand.direction, events);
          break;
        case "Attack":
          this.executeAttack(events);
          break;
        case "Wait":
          this.endPlayerTurn(events);
          break;
        case "Descend":
          this.executeDescend(events);
          break;
        case "UseItem":
          this.executeUseItem(recordedCommand.slot, events);
          break;
        case "DropItem":
          this.executeDropItem(recordedCommand.slot, events);
          break;
        case "Unequip":
          this.executeUnequip(recordedCommand.slot, events);
          break;
      }
    }
    this.commands.push(recordedCommand);
    return events;
  }

  movePlayer(direction: Direction): GameCommandResult {
    return this.dispatch({ type: "MovePlayer", direction });
  }

  turn(direction: Direction): GameCommandResult {
    return this.dispatch({ type: "Turn", direction });
  }

  attack(): GameCommandResult {
    return this.dispatch({ type: "Attack" });
  }

  wait(): GameCommandResult {
    return this.dispatch({ type: "Wait" });
  }

  descend(): GameCommandResult {
    return this.dispatch({ type: "Descend" });
  }

  useItem(slot: number): GameCommandResult {
    return this.dispatch({ type: "UseItem", slot });
  }

  dropItem(slot: number): GameCommandResult {
    return this.dispatch({ type: "DropItem", slot });
  }

  unequip(slot: EquipmentSlot): GameCommandResult {
    return this.dispatch({ type: "Unequip", slot });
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
      bagSize: this.bagSize(),
      ...(this.state.fullness !== undefined && this.playerDefinition.fullness !== undefined
        ? { fullness: { value: this.state.fullness, max: this.playerDefinition.fullness } }
        : {}),
      onStairs: this.onStairs(),
      equipment: cloneEquipment(this.state.equipment),
      combat: this.combatPower(),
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
      equipment: {},
      progress: { level: 1, exp: 0, expToNext: experienceForLevel(1), kills: 0 },
      messages: [],
      nextMessageId: 1,
      nextEventId: 1,
      nextEntitySerial: 1,
      turn: 1,
      ...(this.playerDefinition.fullness !== undefined ? { fullness: this.playerDefinition.fullness } : {}),
      floorStartTurn: 1,
      status: "playing",
      random: createRandomState(seed),
    };
    const player = this.instantiate(this.playerDefinition.id, { x: 0, y: 0 });
    if (this.playerDefinition.weaponId) this.state.equipment.weapon = this.createInventoryItem(this.playerDefinition.weaponId);
    if (this.playerDefinition.armorId) this.state.equipment.armor = this.createInventoryItem(this.playerDefinition.armorId);
    this.enterFloor(1, player);
    this.logMessage({
      text: `${this.scenario.name}：${this.scenario.objective}`,
      speakerName: "Open Rogue",
      soundKey: "se.message",
      tone: "info",
    });
    return this.state;
  }

  /**
   * Lays out a floor, places the player at its start, and spawns the floor's enemies and items. All of it comes
   * from a stream of random numbers made from the run's seed and the floor number alone, so everyone who plays a
   * seed gets the same floors whatever they did on the floors before.
   */
  private enterFloor(floorNumber: number, player: EntityInstance): void {
    const floor = this.scenario.floors[floorNumber - 1];
    let random = createRandomState(deriveSeed(this.state.random.seed, floorNumber));
    const roll = (range: number) => {
      const draw = drawRandomInt(random, range);
      random = draw.state;
      return draw.value;
    };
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
        : generateRoomsMap(definition, this.scenario.goalTileId, roll(0x7fffffff));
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
    this.spawnFrom(floor.enemySpawns, floor.enemies, roll);
    this.spawnFrom(floor.itemSpawns, floor.items, roll);
    this.updateExplored();
  }

  private spawnFrom(entries: SpawnEntry[], count: number, roll: (range: number) => number): void {
    if (entries.length === 0) return;
    for (let index = 0; index < count; index += 1) {
      const positions = this.openPositions(this.state.map.playerStart, SPAWN_MIN_DISTANCE);
      if (positions.length === 0) return;
      const definitionId = pickSpawn(entries, roll(totalWeight(entries)));
      const position = positions[roll(positions.length)];
      this.state.entities.push(this.instantiate(definitionId, position));
    }
  }

  private instantiate(definitionId: string, position: Position): EntityInstance {
    const definition = this.catalog.entities.get(definitionId);
    if (!definition) throw new Error(`Unknown entity ${definitionId}`);
    return {
      id: this.nextId(definition),
      definitionId: definition.id,
      kind: definition.kind,
      name: definition.name,
      artKey: definition.artKey,
      position: { x: position.x, y: position.y },
      facing: DEFAULT_FACING,
      stats: definition.stats && { ...definition.stats },
      ai: definition.ai,
      speed: definition.speed,
      exp: definition.exp,
      item: definition.item && cloneItemProperties(definition.item),
      plus: definition.kind === "item" ? 0 : undefined,
      blocks: definition.blocks,
    };
  }

  private createInventoryItem(definitionId: string): InventoryItem {
    const definition = this.catalog.entities.get(definitionId);
    if (!definition?.item) throw new Error(`Unknown item ${definitionId}`);
    return {
      id: this.nextId(definition),
      definitionId: definition.id,
      name: definition.name,
      artKey: definition.artKey,
      plus: 0,
      ...cloneItemProperties(definition.item),
    };
  }

  private nextId(definition: EntityDefinition): string {
    const serial = this.state.nextEntitySerial;
    this.state.nextEntitySerial += 1;
    return `${definition.id}#${serial}`;
  }

  private executeMove(direction: Direction, events: GameEvent[]): void {
    const player = this.player();
    const delta = DIRECTION_DELTAS[direction];
    const target = { x: player.position.x + delta.x, y: player.position.y + delta.y };
    const blocker = this.canStep(player.position, target) ? this.blockingEntityAt(target) : undefined;
    if (!this.canStep(player.position, target) || blocker) {
      // Bumping into a wall or an enemy only turns to face it; attacking is a separate command.
      this.face(player, direction, events);
      this.emit(events, {
        type: "MovementBlocked",
        actorId: player.id,
        at: target,
        reason: blocker ? "entity" : "tile",
        ...(blocker ? { blockerId: blocker.id } : {}),
      });
      return;
    }
    this.moveEntity(player, target, events);
    this.pickUpItem(player, events);
    if (this.onStairs()) this.reachStairs(player, events);
    this.endPlayerTurn(events);
  }

  private executeTurn(direction: Direction, events: GameEvent[]): void {
    const player = this.player();
    player.facing = direction;
    this.emit(events, { type: "ActorTurned", actorId: player.id, facing: direction });
  }

  /** Stepping onto the stairs only stops there, so they are never taken by accident. */
  private reachStairs(player: EntityInstance, events: GameEvent[]): void {
    this.emit(events, { type: "StairsReached", actorId: player.id, at: { ...player.position } });
    const last = this.state.floor >= this.scenario.floors.length;
    this.logMessage(
      {
        text: last ? "ここが出口だ。" : `${this.state.floor + 1}階へ下りる階段がある。`,
        speakerName: player.name,
        artKey: player.artKey,
        tone: "floor",
      },
      events,
    );
  }

  /** Takes the stairs the player stands on: down to the next floor, or out of the dungeon from the last one. */
  private executeDescend(events: GameEvent[]): void {
    if (!this.onStairs()) {
      this.emit(events, { type: "CommandIgnored", command: { type: "Descend" }, reason: "not-on-stairs" });
      return;
    }
    this.reachGoal(this.player(), events);
  }

  private onStairs(): boolean {
    return this.state.status === "playing" && this.tileAt(this.player().position)?.id === this.scenario.goalTileId;
  }

  private bagSize(): number {
    return this.playerDefinition.bagSize ?? DEFAULT_BAG_SIZE;
  }

  /** Swings at the cell the player faces. A swing always spends a turn, which lets the player wait for an approaching enemy. */
  private executeAttack(events: GameEvent[]): void {
    const player = this.player();
    const direction = player.facing;
    const delta = DIRECTION_DELTAS[direction];
    const at = { x: player.position.x + delta.x, y: player.position.y + delta.y };
    const defender = this.blockingEntityAt(at);
    if (!this.canStep(player.position, at)) {
      this.emit(events, { type: "AttackMade", attackerId: player.id, direction, at, outcome: "wall" });
    } else if (defender?.kind === "enemy") {
      const hit = this.rollHit(player, defender, events);
      this.emit(events, { type: "AttackMade", attackerId: player.id, direction, at, outcome: hit ? "hit" : "evaded", defenderId: defender.id });
      if (hit) this.strike(player, defender, events);
      else this.logMiss(player, defender, events);
    } else {
      this.emit(events, { type: "AttackMade", attackerId: player.id, direction, at, outcome: "miss" });
    }
    if (this.state.status === "playing") this.endPlayerTurn(events);
  }

  private executeUseItem(slot: number, events: GameEvent[]): void {
    const item = this.state.inventory[slot];
    if (!item) {
      this.emit(events, { type: "CommandIgnored", command: { type: "UseItem", slot }, reason: "no-item" });
      return;
    }
    if (item.category === "weapon" || item.category === "armor") {
      this.equip(slot, item.category, events);
      return;
    }
    const effect = item.effect;
    if (!effect) return;
    const needs = effect.type === "weaponUp" ? "weapon" : effect.type === "armorUp" ? "armor" : undefined;
    if (needs && !this.state.equipment[needs]) {
      this.emit(events, { type: "CommandIgnored", command: { type: "UseItem", slot }, reason: "nothing-equipped" });
      this.logMessage(
        { text: `${item.name}は装備中の${needs === "weapon" ? "武器" : "防具"}にしか使えない。先に${needs === "weapon" ? "武器" : "防具"}を装備しよう。`, speakerName: item.name, artKey: item.artKey, tone: "info" },
        events,
      );
      return;
    }
    this.state.inventory.splice(slot, 1);
    const player = this.player();
    this.emit(events, {
      type: "ItemUsed",
      actorId: player.id,
      itemId: item.id,
      definitionId: item.definitionId,
      effect: effect.type,
    });
    this.applyItemEffect(player, item, events);
    if (this.state.status === "playing") this.endPlayerTurn(events);
  }

  /** Equips a bag item; whatever was in that equipment slot takes its place in the bag. */
  private equip(slot: number, equipmentSlot: EquipmentSlot, events: GameEvent[]): void {
    const player = this.player();
    const item = this.state.inventory[slot];
    const previous = this.state.equipment[equipmentSlot];
    if (previous) this.state.inventory[slot] = previous;
    else this.state.inventory.splice(slot, 1);
    this.state.equipment[equipmentSlot] = item;
    this.emit(events, {
      type: "ItemEquipped",
      actorId: player.id,
      itemId: item.id,
      definitionId: item.definitionId,
      slot: equipmentSlot,
      ...(previous ? { replacedItemId: previous.id } : {}),
    });
    const swapped = previous ? `${itemDisplayName(previous)}はバッグに戻した。` : "";
    this.logMessage(
      { text: `${itemDisplayName(item)}を装備した。${swapped}`, speakerName: item.name, artKey: item.artKey, soundKey: "se.equip", tone: "loot" },
      events,
    );
    this.endPlayerTurn(events);
  }

  private executeUnequip(slot: EquipmentSlot, events: GameEvent[]): void {
    const player = this.player();
    const item = this.state.equipment[slot];
    if (!item) {
      this.emit(events, { type: "CommandIgnored", command: { type: "Unequip", slot }, reason: "nothing-equipped" });
      return;
    }
    if (this.state.inventory.length >= this.bagSize()) {
      this.emit(events, { type: "CommandIgnored", command: { type: "Unequip", slot }, reason: "bag-full" });
      this.logMessage({ text: `バッグがいっぱいで、${itemDisplayName(item)}を外せない。`, speakerName: player.name, artKey: player.artKey, tone: "info" }, events);
      return;
    }
    delete this.state.equipment[slot];
    this.state.inventory.push(item);
    this.emit(events, { type: "ItemUnequipped", actorId: player.id, itemId: item.id, slot });
    this.logMessage({ text: `${itemDisplayName(item)}を外した。`, speakerName: item.name, artKey: item.artKey, soundKey: "se.equip", tone: "info" }, events);
    this.endPlayerTurn(events);
  }

  private executeDropItem(slot: number, events: GameEvent[]): void {
    const item = this.state.inventory[slot];
    if (!item) {
      this.emit(events, { type: "CommandIgnored", command: { type: "DropItem", slot }, reason: "no-item" });
      return;
    }
    const player = this.player();
    if (this.itemAt(player.position)) {
      this.emit(events, { type: "CommandIgnored", command: { type: "DropItem", slot }, reason: "cannot-drop" });
      this.logMessage({ text: "ここにはもう物が落ちている。何もない場所で置こう。", speakerName: player.name, artKey: player.artKey, tone: "info" }, events);
      return;
    }
    this.state.inventory.splice(slot, 1);
    const { id, definitionId, name, artKey, plus, ...properties } = item;
    this.state.entities.push({
      id,
      definitionId,
      kind: "item",
      name,
      artKey,
      position: { ...player.position },
      facing: DEFAULT_FACING,
      item: cloneItemProperties(properties),
      plus,
      blocks: false,
    });
    this.emit(events, { type: "ItemDropped", itemId: id, definitionId, at: { ...player.position }, droppedById: player.id });
    this.logMessage({ text: `${itemDisplayName(item)}を足元に置いた。`, speakerName: player.name, artKey, tone: "info" }, events);
    this.endPlayerTurn(events);
  }

  private applyItemEffect(player: EntityInstance, item: InventoryItem, events: GameEvent[]): void {
    const stats = player.stats;
    if (!stats || !item.effect) return;
    const { type, amount } = item.effect;
    const reason = `item:${item.definitionId}`;
    const say = (text: string) =>
      this.logMessage({ text, speakerName: item.name, artKey: item.artKey, soundKey: "se.item", tone: "loot" }, events);
    switch (type) {
      case "heal": {
        const hp = Math.min(stats.maxHp, stats.hp + amount);
        const restored = hp - stats.hp;
        this.writeStat(player, "hp", hp, reason, events);
        say(restored > 0 ? `${item.name}でHPが${restored}回復した。` : `${item.name}を使ったが、HPはもう満タンだ。`);
        return;
      }
      case "maxHpUp": {
        const before = stats.maxHp;
        this.writeStat(player, "maxHp", stats.maxHp + amount, reason, events);
        this.writeStat(player, "hp", stats.hp + amount, reason, events);
        say(`${item.name}で最大HPが${amount}上がった（${before} → ${stats.maxHp}）。`);
        return;
      }
      case "attackUp":
      case "defenseUp": {
        const stat = type === "attackUp" ? "attack" : "defense";
        const before = stats[stat];
        this.writeStat(player, stat, stats[stat] + amount, reason, events);
        say(`${item.name}で${stat === "attack" ? "攻撃力" : "防御力"}が${amount}上がった（${before} → ${stats[stat]}）。`);
        return;
      }
      case "weaponUp":
      case "armorUp": {
        const slot: EquipmentSlot = type === "weaponUp" ? "weapon" : "armor";
        const equipped = this.state.equipment[slot];
        if (!equipped) return;
        equipped.plus += amount;
        this.emit(events, { type: "ItemUpgraded", itemId: equipped.id, slot, plus: equipped.plus });
        say(`${item.name}で${slot === "weapon" ? "武器" : "防具"}が強くなり、${itemDisplayName(equipped)}になった。`);
        return;
      }
      case "teleport": {
        const positions = this.openPositions(player.position, TELEPORT_MIN_DISTANCE);
        if (positions.length === 0) {
          say(`${item.name}を使ったが、何も起こらなかった。`);
          return;
        }
        const from = { ...player.position };
        const to = positions[this.randomInt(positions.length, "teleport", events)];
        player.position = { ...to };
        this.emit(events, { type: "Teleported", actorId: player.id, from, to: { ...to } });
        say(`${player.name}はフロアのどこかへワープした。`);
        return;
      }
      case "blast": {
        const targets = this.state.entities.filter(
          (entity) => entity.kind === "enemy" && this.canSee(player.position, entity.position),
        );
        if (targets.length === 0) {
          say("雷鳴がとどろいたが、見える範囲に敵はいない。");
          return;
        }
        say(`雷が敵${targets.length}体に落ちた！`);
        for (const target of targets) this.dealDamage(player, target, amount, false, item.name, events);
        return;
      }
      case "reveal":
        this.state.explored = this.state.explored.map((row) => "1".repeat(row.length));
        this.emit(events, { type: "MapRevealed", floor: this.state.floor });
        say(`${this.state.map.name}の地図が明らかになった。`);
        return;
      case "food": {
        const max = this.playerDefinition.fullness;
        const before = this.state.fullness;
        if (max === undefined || before === undefined) {
          say(`${item.name}を食べた。おいしい。`);
          return;
        }
        const value = Math.min(max, before + amount);
        this.setFullness(value, reason, events);
        say(value > before ? `${item.name}を食べた。満腹度が${value - before}回復した。` : `${item.name}を食べたが、もうおなかいっぱいだ。`);
        return;
      }
    }
  }

  private pickUpItem(player: EntityInstance, events: GameEvent[]): void {
    const item = this.itemAt(player.position);
    if (!item?.item) return;
    if (this.state.inventory.length >= this.bagSize()) {
      this.emit(events, { type: "InventoryFull", actorId: player.id, itemId: item.id });
      this.logMessage(
        { text: `バッグがいっぱいで、${itemDisplayName(item)}を拾えない。`, speakerName: player.name, artKey: player.artKey, tone: "info" },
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
      artKey: item.artKey,
      plus: item.plus ?? 0,
      ...cloneItemProperties(item.item),
    });
    this.emit(events, { type: "ItemPickedUp", actorId: player.id, itemId: item.id, definitionId: item.definitionId, slot });
    this.emit(events, { type: "EntityRemoved", entityId: item.id, reason: "picked-up" });
    this.logMessage(
      { text: `${itemDisplayName(item)}を拾った。`, speakerName: item.name, artKey: item.artKey, soundKey: "se.pickup", tone: "loot" },
      events,
    );
  }

  private reachGoal(player: EntityInstance, events: GameEvent[]): void {
    if (this.state.floor < this.scenario.floors.length) {
      const next = this.state.floor + 1;
      this.enterFloor(next, player);
      this.emit(events, { type: "FloorChanged", floor: next, mapId: this.state.map.mapId });
      this.logMessage(
        {
          text: `${next}階「${this.state.map.name}」へ下りた。`,
          speakerName: player.name,
          artKey: player.artKey,
          soundKey: "se.stairs",
          tone: "floor",
        },
        events,
      );
      this.advanceTurn(events);
      this.state.floorStartTurn = this.state.turn;
      return;
    }
    this.state.status = "won";
    this.emit(events, { type: "ScenarioCompleted", scenarioId: this.scenario.id, result: "won" });
    this.logMessage(
      {
        text: "出口にたどり着いた。探索成功だ！",
        speakerName: player.name,
        artKey: player.artKey,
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
    this.spawnOverTime(events);
    const starving = this.digest(events);
    if (this.state.status !== "playing") return;
    if (!starving) this.regenerate(events);
    this.advanceTurn(events);
  }

  /**
   * Lowers fullness by 1 every hungerTurns turns, and warns when it runs low. At 0 the player starves instead:
   * 1 HP is lost every turn and HP does not regenerate. Returns whether the player is starving.
   */
  private digest(events: GameEvent[]): boolean {
    const max = this.playerDefinition.fullness;
    const fullness = this.state.fullness;
    if (max === undefined || fullness === undefined) return false;
    const player = this.player();
    if (fullness === 0) {
      this.starve(player, events);
      return true;
    }
    if (this.state.turn % (this.playerDefinition.hungerTurns ?? DEFAULT_HUNGER_TURNS) !== 0) return false;
    const value = fullness - 1;
    this.setFullness(value, "hunger", events);
    const warning =
      value === 0
        ? "おなかがぺこぺこだ。何か食べないと、力が抜けていく…"
        : value === Math.ceil(max / 10)
          ? "早く何か食べないと…"
          : value === Math.ceil(max / 5)
            ? "おなかが減ってきた。"
            : undefined;
    if (warning) this.logMessage({ text: warning, speakerName: player.name, artKey: player.artKey, soundKey: "se.message", tone: "danger" }, events);
    return false;
  }

  private starve(player: EntityInstance, events: GameEvent[]): void {
    if (!player.stats) return;
    this.writeStat(player, "hp", Math.max(0, player.stats.hp - 1), "hunger", events);
    if (player.stats.hp > 0) return;
    this.state.status = "lost";
    this.emit(events, { type: "ActorDefeated", actorId: player.id });
    this.emit(events, { type: "ScenarioCompleted", scenarioId: this.scenario.id, result: "lost" });
    this.logMessage(
      { text: `${player.name}は${this.state.floor}階で飢えて倒れた…`, speakerName: "ゲームオーバー", artKey: player.artKey, soundKey: "se.gameover", tone: "danger" },
      events,
    );
  }

  private setFullness(value: number, reason: string, events: GameEvent[]): void {
    const previousValue = this.state.fullness;
    if (previousValue === undefined || previousValue === value) return;
    this.state.fullness = value;
    this.emit(events, { type: "FullnessChanged", previousValue, value, max: this.playerDefinition.fullness ?? value, reason });
  }

  /**
   * Every spawnTurns turns on a floor, one enemy drawn from the floor's list appears on an empty tile out of the
   * player's sight, unless spawnCap enemies are already there or no such tile is left. It acts from the next turn.
   */
  private spawnOverTime(events: GameEvent[]): void {
    const floor = this.scenario.floors[this.state.floor - 1];
    const interval = floor.spawnTurns;
    if (!interval || floor.enemySpawns.length === 0) return;
    // Turns spent on this floor, counting the one now ending.
    const elapsed = this.state.turn - this.state.floorStartTurn + 1;
    if (elapsed % interval !== 0) return;
    const enemies = this.state.entities.filter((entity) => entity.kind === "enemy").length;
    if (enemies >= (floor.spawnCap ?? floor.enemies)) return;
    const visible = this.visibility();
    const positions = this.openPositions(this.player().position, SPAWN_MIN_DISTANCE).filter((position) => !visible[position.y][position.x]);
    if (positions.length === 0) return;
    const definitionId = pickSpawn(floor.enemySpawns, this.randomInt(totalWeight(floor.enemySpawns), "spawn", events));
    const at = positions[this.randomInt(positions.length, "spawn:position", events)];
    const enemy = this.instantiate(definitionId, at);
    this.state.entities.push(enemy);
    this.emit(events, { type: "EntitySpawned", entityId: enemy.id, definitionId, at: { ...at } });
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

  private combatPower(): CombatPower {
    const player = this.player();
    return { attack: this.attackPower(player), defense: this.defensePower(player), critical: this.criticalChance(player) };
  }

  private attackPower(entity: EntityInstance): number {
    const weapon = entity.kind === "player" ? this.state.equipment.weapon : undefined;
    return (entity.stats?.attack ?? 0) + (weapon ? (weapon.attack ?? 0) + weapon.plus : 0);
  }

  private defensePower(entity: EntityInstance): number {
    const armor = entity.kind === "player" ? this.state.equipment.armor : undefined;
    return (entity.stats?.defense ?? 0) + (armor ? (armor.defense ?? 0) + armor.plus : 0);
  }

  private criticalChance(entity: EntityInstance): number {
    const weapon = entity.kind === "player" ? this.state.equipment.weapon : undefined;
    return CRITICAL_PERCENT + (weapon?.critical ?? 0);
  }

  /**
   * Chance in percent that an attack lands: an enemy's accuracy when it attacks, and 100 minus an enemy's evasion when
   * the player attacks it. Both come from the enemy's row, and an empty cell means every attack hits.
   */
  private hitChance(attacker: EntityInstance, defender: EntityInstance): number {
    if (attacker.kind === "enemy") return this.catalog.entities.get(attacker.definitionId)?.accuracy ?? 100;
    if (defender.kind === "enemy") return 100 - (this.catalog.entities.get(defender.definitionId)?.evasion ?? 0);
    return 100;
  }

  /** Decides whether an attack lands. A certain hit draws nothing, so runs against enemies without accuracy or evasion replay as before. */
  private rollHit(attacker: EntityInstance, defender: EntityInstance, events: GameEvent[]): boolean {
    const chance = this.hitChance(attacker, defender);
    if (chance >= 100) return true;
    return this.randomInt(100, "hit", events) < chance;
  }

  private logMiss(attacker: EntityInstance, defender: EntityInstance, events: GameEvent[]): void {
    this.logMessage(
      {
        text: `${attacker.name}の攻撃は外れた。`,
        speakerName: attacker.name,
        artKey: attacker.artKey,
        soundKey: "se.swing",
        tone: defender.kind === "player" ? "info" : "combat",
      },
      events,
    );
  }

  private strike(attacker: EntityInstance, defender: EntityInstance, events: GameEvent[]): void {
    if (!attacker.stats || !defender.stats) return;
    const base = Math.max(1, this.attackPower(attacker) - this.defensePower(defender));
    const spread = Math.floor(base / 4);
    let damage = spread > 0 ? base - spread + this.randomInt(spread * 2 + 1, "damage", events) : base;
    const critical = this.randomInt(100, "critical", events) < this.criticalChance(attacker);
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
        text: `${critical ? "会心の一撃！ " : ""}${sourceName}は${defender.name}に${amount}のダメージを与えた。`,
        speakerName: attacker.name,
        artKey: attacker.artKey,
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
          text: `${defender.name}は${this.state.floor}階で力尽きた…`,
          speakerName: "ゲームオーバー",
          artKey: defender.artKey,
          soundKey: "se.gameover",
          tone: "danger",
        },
        events,
      );
      return;
    }
    this.logMessage(
      {
        text: `${defender.name}をたおした！`,
        speakerName: defender.name,
        artKey: defender.artKey,
        soundKey: "se.defeat",
        tone: "combat",
      },
      events,
    );
    this.state.entities = this.state.entities.filter((entity) => entity.id !== defender.id);
    this.emit(events, { type: "EntityRemoved", entityId: defender.id, reason: "defeated" });
    const drop = this.catalog.entities.get(defender.definitionId)?.drop;
    if (drop) this.leaveDrop(defender, drop, events);
    if (attacker.kind === "player") {
      this.state.progress.kills += 1;
      this.gainExperience(attacker, defender.exp ?? 0, events);
    }
  }

  /** A defeated enemy may leave its drop item where it fell, unless an item or the goal is already there. */
  private leaveDrop(enemy: EntityInstance, drop: EnemyDrop, events: GameEvent[]): void {
    if (this.randomInt(100, `drop:${enemy.id}`, events) >= drop.chance) return;
    if (this.itemAt(enemy.position) || this.tileAt(enemy.position)?.id === this.scenario.goalTileId) return;
    const item = this.instantiate(drop.itemId, enemy.position);
    this.state.entities.push(item);
    this.emit(events, { type: "ItemDropped", itemId: item.id, definitionId: item.definitionId, at: { ...item.position }, droppedById: enemy.id });
    this.logMessage({ text: `${enemy.name}は${item.name}を落としていった。`, speakerName: item.name, artKey: item.artKey, tone: "loot" }, events);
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
          text: `${player.name}はレベル${progress.level}に上がった！`,
          speakerName: player.name,
          artKey: player.artKey,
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
      const direction = directionToward(enemy.position, player.position) ?? enemy.facing;
      enemy.facing = direction;
      const hit = this.rollHit(enemy, player, events);
      this.emit(events, {
        type: "AttackMade",
        attackerId: enemy.id,
        direction,
        at: { ...player.position },
        outcome: hit ? "hit" : "evaded",
        defenderId: player.id,
      });
      // The player turns toward whoever attacks, so the attack command strikes back at it.
      this.face(player, directionToward(player.position, enemy.position) ?? player.facing, events);
      if (hit) this.strike(enemy, player, events);
      else this.logMiss(enemy, player, events);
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
    entity.facing = directionToward(from, to) ?? entity.facing;
    entity.position = { ...to };
    this.emit(events, { type: "ActorMoved", actorId: entity.id, from, to: { ...to }, facing: entity.facing });
  }

  private face(entity: EntityInstance, direction: Direction, events: GameEvent[]): void {
    if (entity.facing === direction) return;
    entity.facing = direction;
    this.emit(events, { type: "ActorTurned", actorId: entity.id, facing: direction });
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

  private itemAt(position: Position): EntityInstance | undefined {
    return this.state.entities.find((entity) => entity.kind === "item" && positionsEqual(entity.position, position));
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
  const isDirection = (value: unknown) => typeof value === "string" && Object.hasOwn(DIRECTION_DELTAS, value);
  const isSlot = (value: unknown) => Number.isInteger(value) && (value as number) >= 0 && (value as number) < MAX_BAG_SIZE;
  switch (command?.type) {
    case "MovePlayer":
    case "Turn":
      if (isDirection(command.direction)) return;
      break;
    case "Attack":
    case "Wait":
    case "Descend":
      return;
    case "UseItem":
    case "DropItem":
      if (isSlot(command.slot)) return;
      break;
    case "Unequip":
      if (EQUIPMENT_SLOTS.includes(command.slot)) return;
      break;
  }
  throw new Error(
    `Unsupported game command. Expected MovePlayer or Turn with a direction, Attack, Wait, Descend, UseItem or DropItem with a slot from 0 to ${MAX_BAG_SIZE - 1}, or Unequip with weapon or armor.`,
  );
}

function totalWeight(entries: SpawnEntry[]): number {
  return entries.reduce((sum, entry) => sum + entry.weight, 0);
}

function pickSpawn(entries: SpawnEntry[], roll: number): string {
  let remaining = roll;
  for (const entry of entries) {
    if (remaining < entry.weight) return entry.definitionId;
    remaining -= entry.weight;
  }
  return entries[entries.length - 1].definitionId;
}

function cloneCommand(command: GameCommand): GameCommand {
  switch (command.type) {
    case "MovePlayer":
    case "Turn":
      return { type: command.type, direction: command.direction };
    case "UseItem":
    case "DropItem":
      return { type: command.type, slot: command.slot };
    case "Unequip":
      return { type: "Unequip", slot: command.slot };
    default:
      return { type: command.type };
  }
}

function cloneEvent(event: GameEvent): GameEvent {
  return JSON.parse(JSON.stringify(event)) as GameEvent;
}

function cloneItemProperties<T extends ItemProperties>(item: T): T {
  return { ...item, ...(item.effect ? { effect: { ...item.effect } } : {}) };
}

function cloneEntity(entity: EntityInstance): EntityInstance {
  return {
    ...entity,
    position: { ...entity.position },
    stats: entity.stats && { ...entity.stats },
    item: entity.item && cloneItemProperties(entity.item),
    target: entity.target && { ...entity.target },
  };
}

function cloneInventoryItem(item: InventoryItem): InventoryItem {
  return cloneItemProperties(item);
}

function cloneEquipment(equipment: Equipment): Equipment {
  return {
    ...(equipment.weapon ? { weapon: cloneInventoryItem(equipment.weapon) } : {}),
    ...(equipment.armor ? { armor: cloneInventoryItem(equipment.armor) } : {}),
  };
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
    equipment: cloneEquipment(state.equipment),
    progress: { ...state.progress },
    messages: state.messages.map(cloneMessage),
    nextMessageId: state.nextMessageId,
    nextEventId: state.nextEventId,
    nextEntitySerial: state.nextEntitySerial,
    turn: state.turn,
    ...(state.fullness !== undefined ? { fullness: state.fullness } : {}),
    floorStartTurn: state.floorStartTurn,
    status: state.status,
    random: { ...state.random },
  };
}
