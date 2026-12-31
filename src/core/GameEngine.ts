import { applyFeatures, pauseFloor, revisit, returnableFloors } from "./floorTravel";
import { blocksFlight, crossingBlock, isExit, isHazard, linkOf, travelTo, type Link } from "./terrain";
import { attackCells, bears, weaponPattern, weaponReach, engrave, forge, quarry, wearing, SEALS } from "./armory";
import { bound, sameFamily } from "./magic";
import { bill, detectHand, faceMarket, inside, lockedAway, priceTag, reserved } from "./market";
import { blockedAction, handleHand, leaveWithHand } from "./hand";
import { validNickname, HAND_COMMANDS } from "./gameProtocol";
import { factor } from "./elements";
import { residentTarget, retaliate } from "./retaliation";
import type { ContentCatalog } from "./content";
import {
  checkBill, chooseHero, enterArea, safeSeat, idOf, journey, openCache, promote, resolveName, trait,
  viewJourney, visit, type World,
} from "./expedition";
import { equippedTrigger, expireForms, invoke, restoreForm, searchFront, revealTraps } from "./effects";
import { encounterStats, enemyTalent, imitate, stepTrap } from "./encounters";
import { Discoveries, affinity, elementalDamage, ELEMENTS, holyWater, type Element } from "./discovery";
import { FIELD, KINGDOM, DISCOVERY, MARKET, ROOMS, PHASES, FOLIO, priorCatalog } from "./priorRules";
import { roomsName, roomsRatio } from "./prePhases";
import { previousAffinity, previousLabel, previousWater, revisedSpell } from "./preRooms";
import {
  chebyshevDistance,
  clearStep,
  computeVisibility,
  DIRECTION_DELTAS,
  DIRECTIONS,
  directionToward,
  findFirstStep,
  hasLineOfSight,
  isWithinRadius,
  positionsEqual,
  reachableCells,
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
  VISITS,
  DEFAULT_HUNGER_TURNS,
  DEFAULT_BAG_SIZE,
  ENGINE_VERSION,
  GAME_REPLAY_VERSION,
  GAME_SAVE_VERSION,
  MAX_BAG_SIZE,
  MAX_SESSION_COMMANDS,
  MAX_STORAGE,
  MAX_SESSION_MESSAGES,
  SIGHT_RADIUS,
  THROW_DAMAGE,
  type CommandIgnoredEvent,
  type GameCommand,
  type GameCommandResult,
  type GameEvent,
  type GameReplay,
  type GameSave,
  type GameStat,
  type PendingGameEvent,
  type PriorRules,
  type SerializableGameState,
} from "./gameProtocol";
import { criticalDamage, enemyHitChance, playerHitChance, strikeRange } from "./melee";
import { itemDisplayName, TELEPORT_MIN_DISTANCE } from "./itemText";
import { STATUS, STATUS_TYPES, actionCount, active, deadline, incapacitated, isStatus } from "./status";
import { storePower } from "./storage";
import { EFFECT_RULES } from "./itemRules";
import {
  addToBag, bagItem, capacity, carriedItem, compareItems, indexOfSlot, isGear, moveInBag, groupAmmo,
  quickShot, removeFromBag, slotOfIndex, stackIndex, upgradedPlus,
} from "./inventory";
import { landingCell, traceFlight } from "./throwing";
import { generateRoomsMap } from "./mapGenerator";
import { fixedShopRoom, generateShopFloor, guardCell, sidePosts } from "./shopRoom";
import type { Stall } from "./adventure";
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
  ItemLocation,
  LooseItem,
  Position,
  ScenarioDefinition,
  SpawnEntry,
  StatusType,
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
  prior?: PriorRules;
  checkpoint?: {
    /** How many of the commands had been applied when the state was taken. */
    commandCount: number;
    state: SerializableGameState;
  };
}

export class GameEngine {
  private readonly scenario: ScenarioDefinition;
  private readonly originalHero: EntityDefinition;

  private get playerDefinition(): EntityDefinition {
    const no = this.state?.journey?.hero;
    return no ? this.catalog.entities.get(idOf("player",no)) ?? this.originalHero : this.originalHero;
  }

  private discoveries!: Discoveries;
  private get fullnessLimit() { return this.state.fullnessMax ?? this.playerDefinition.fullness; }

  private identify(item: InventoryItem, events?: GameEvent[]): boolean {
    const reveal = this.discoveries.learn(this.state, item.definitionId);
    if (!reveal) return false;
    // Underfoot items and objects in flight may already be detached copies.
    item.name = reveal.to;
    item.artKey = reveal.artKey;
    if (events && !this.beforeFolio) this.emit(events, {type:"ItemIdentified", from:reveal.from, name:reveal.to, definitionId:item.definitionId});
    if (events) this.logMessage({ text: reveal.from + "は「" + reveal.to + (this.beforeFolio ? "」だった！" : "」だった。"),
      speakerName: reveal.to, artKey: reveal.artKey, tone: "loot" }, events);
    return true;
  }

  private resident(at: Position) {
    if (!this.classic) return this.state.journey?.people.find(p => positionsEqual(p, at));
  }

  private world(): World {
    const state = this.state;
    const player = this.player();
    return {
      state, player, catalog:this.catalog, hero:this.playerDefinition, classic:this.classic, beforeMarket:this.beforeMarket,
      beforeRooms:this.beforeRooms, beforeFolio:this.beforeFolio, beforeCrossroads:this.beforeCrossroads,
      fly:(a,b)=>this.canFly(a,b),
      land:(actor,e)=>{
        this.stepTerrain(actor,e);
        if (!this.beforeCrossroads && actor === player && this.onStairs()) this.reachStairs(actor,e);
      },
      fall:()=>this.fall(),
      resident:at=>!!this.resident(at), identify:(item,events)=>this.identify(item,events),
      area:this.scenario.floors[state.floor-1], goal:this.scenario.goalTileId,
      spawn:(id,p)=>this.instantiate(id,p), item:id=>this.createInventoryItem(id),
      place:(item,p,e)=>this.placeItem(item,p,e), refreshTerrain:()=>this.refreshTerrain(),
      reachable:p=>this.reachable(p),
      open:(at,d)=>this.openPositions(at,d), blocker:p=>this.blockingEntityAt(p),
      step:(a,b)=>this.canStep(a,b), sees:(a,b)=>this.canSee(a,b),
      random:(n,reason,e)=>this.randomInt(n,reason,e), emit:(e,v)=>this.emit(e,v),
      say:(text,e,tone="info",speaker=player,sound)=>this.logMessage({
        text, speakerName:speaker.name, artKey:speaker.artKey, tone, ...(sound && {soundKey:idOf("sound",sound)}),
      },e),
      damage:(a,b,n,c,e,element)=>this.dealDamage(a,b,n,false,c,e,undefined,element),
      heal:(actor,n,reason,e)=>{
        if (actor.stats) this.writeStat(actor,"hp",Math.min(actor.stats.maxHp,actor.stats.hp+n),reason,e);
      },
      status:(actor,s,n,reason,e)=>this.applyStatus(actor,s,n,reason,e),
      grow:e=>this.gainExperience(player,state.progress.expToNext-state.progress.exp,e),
      meat:(actor,e)=>this.makeMeat(actor,e), dig:(at,e)=>this.dig(at,e),
      feed:(amount,e)=>{
        if (state.fullness !== undefined) this.setFullness(Math.max(0,Math.min(this.fullnessLimit ?? 0,state.fullness+amount)),"effect",e);
      },
    };
  }
  private state: SerializableGameState;
  private loops?: Set<number>;
  /** Resolved before the current command ends, never an unrecorded extra command. */
  private crossing?: Link;
  private commands: GameCommand[] = [];
  private legacy = false;
  private prior?: PriorRules;
  // Sight depends only on the immutable terrain and player cell. Nothing here enters a save.
  private sightMap?: FloorMap;
  private readonly seenFrom = new Set<number>();
  private lastSight?: { cell: number; visible: boolean[][] };

  constructor(
    private readonly catalog: ContentCatalog,
    scenarioId: string,
    options: GameEngineOptions = {},
    private readonly classic = false,
    private readonly beforeMarket = classic,
    private readonly beforeRooms = beforeMarket,
    private readonly beforePhases = beforeRooms,
    private readonly beforeFolio = beforePhases,
    private readonly beforeCrossroads = beforeFolio,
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
    this.originalHero = playerDefinition;
    this.state = this.createInitialState(options.seed);
  }

  /** Reconstruct 0.22 with its own workbook first, including any still earlier
   * boundary. An imported state is evidence to compare, never a source of edits. */
  private static fromFolio(catalog: ContentCatalog, document: GameSave | GameReplay, results?: GameCommandResult[]) {
    const previous = priorCatalog(catalog, FOLIO);
    if (!previous || document.prior?.folioAt !== undefined) throw new SessionIntegrityError("Unknown 0.22 rules.");
    assertSessionCompatibility(document, previous, "0.22.0");
    const prior = document.prior
      ? {...document.prior, folioAt: document.prior.count, count: document.commands.length}
      : {hash: FOLIO, count: document.commands.length};
    return GameEngine.runHistory(catalog, {...document, prior}, results, "state" in document ? document.state : undefined);
  }

  static restore(catalog: ContentCatalog, input: string | unknown, source = "game save"): GameEngine {
    const save = parseGameSave(input, source, "0.22.0");
    if (save.engineVersion === "0.22.0") return GameEngine.fromFolio(catalog, save);
    assertSessionCompatibility(save, catalog);
    const engine = GameEngine.runHistory(catalog, save);
    if (!statesEqual(engine.serializableState(), save.state)) {
      throw new SessionIntegrityError(
        `${source} does not match the state produced by its seed and command history. The save may be corrupted or modified.`,
      );
    }
    return engine;
  }

  static replay(catalog: ContentCatalog, input: string | unknown, source = "game replay"): GameReplayResult {
    const replay = parseGameReplay(input, source);
    const results: GameCommandResult[] = [];
    if (replay.engineVersion === "0.22.0") return {engine: GameEngine.fromFolio(catalog, replay, results), results};
    assertSessionCompatibility(replay, catalog);
    const engine = GameEngine.runHistory(catalog, replay, results);
    return { engine, results };
  }

  /**
   * Continues a run suspended on this device. With a checkpoint, it starts from the saved state and applies
   * only the commands given after it; without one, it replays every command from the seed. Unlike restore(),
   * it does not check the state against the command history, so use it only for data this game saved itself.
   */
  static resume(catalog: ContentCatalog, run: SuspendedRun): GameEngine {
    if (run.prior) return GameEngine.runHistory(catalog, run);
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

  private static runHistory(catalog: ContentCatalog, run: SuspendedRun, results?: GameCommandResult[], previousState?: SerializableGameState): GameEngine {
    const replay = GameEngine.history(catalog, run, false, results, previousState);
    let step = replay.next();
    while (!step.done) step = replay.next();
    return step.value;
  }

  /** Replay untrusted browser saves from the seed. Let the UI yield between batches on long runs. */
  static rebuild(catalog: ContentCatalog, run: Omit<SuspendedRun, "checkpoint">): Generator<number, GameEngine> {
    return GameEngine.history(catalog, run, true);
  }

  private static *history(
    catalog: ContentCatalog, run: SuspendedRun, activeOnly: boolean, results?: GameCommandResult[], previousState?: SerializableGameState,
  ): Generator<number, GameEngine> {
    const { prior, commands, scenarioId, seed } = run;
    const original = prior ? priorCatalog(catalog, prior.hash) : catalog;
    if (!original || (prior && (!Number.isInteger(prior.count) || prior.count < 0 || prior.count > commands.length))) {
      throw new SessionIntegrityError("Unknown earlier rules or invalid command boundary.");
    }
    const field = prior?.fieldAt;
    const bridge = prior?.kingdomAt;
    const discovery = prior?.discoveryAt;
    const market = prior?.marketAt;
    const rooms = prior?.roomsAt;
    const phases = prior?.phasesAt;
    const folio = prior?.folioAt;
    if (folio !== undefined && (!Number.isInteger(folio) || folio < 0 || folio > prior!.count || prior!.hash === FOLIO)) {
      throw new SessionIntegrityError("Invalid 0.22 command boundary.");
    }
    const preFolio = folio ?? prior?.count;
    const prePhases = phases ?? preFolio;
    const preRooms = rooms ?? prePhases;
    if (phases !== undefined && (!Number.isInteger(phases) || phases < 0 || phases > preFolio! || [PHASES, FOLIO].includes(prior!.hash))) {
      throw new SessionIntegrityError("Invalid five-phase command boundary.");
    }
    const preMarket = market ?? preRooms;
    if (rooms !== undefined && (!Number.isInteger(rooms) || rooms < 0 || rooms > prePhases! || [ROOMS, PHASES, FOLIO].includes(prior!.hash))) {
      throw new SessionIntegrityError("Invalid rooms command boundary.");
    }
    const preDiscovery = discovery ?? preMarket;
    if (market !== undefined && (!Number.isInteger(market) || market < 0 || market > preRooms! || [MARKET, ROOMS, PHASES, FOLIO].includes(prior!.hash))) {
      throw new SessionIntegrityError("Invalid market command boundary.");
    }
    if (discovery !== undefined && (!Number.isInteger(discovery) || discovery < 0 || discovery > preMarket! || [DISCOVERY, MARKET, ROOMS, PHASES, FOLIO].includes(prior!.hash))) {
      throw new SessionIntegrityError("Invalid discovery command boundary.");
    }
    if (field !== undefined && (!Number.isInteger(field) || field < 0 || field > (bridge ?? preDiscovery!)
        || [FIELD, KINGDOM, DISCOVERY, MARKET, ROOMS, PHASES, FOLIO].includes(prior!.hash))) {
      throw new SessionIntegrityError("Invalid field command boundary.");
    }
    if (bridge !== undefined && (!Number.isInteger(bridge) || bridge < 0 || bridge > preDiscovery! || [KINGDOM, DISCOVERY, MARKET, ROOMS, PHASES, FOLIO].includes(prior!.hash))) {
      throw new SessionIntegrityError("Invalid kingdom command boundary.");
    }
    const beforeDiscovery = !!prior && ![DISCOVERY, MARKET, ROOMS, PHASES, FOLIO].includes(prior.hash);
    let engine = new GameEngine(original, scenarioId, { seed }, beforeDiscovery, !!prior && ![MARKET, ROOMS, PHASES, FOLIO].includes(prior.hash), !!prior && ![ROOMS, PHASES, FOLIO].includes(prior.hash), !!prior && ![PHASES,FOLIO].includes(prior.hash), !!prior && prior.hash !== FOLIO, !!prior);
    engine.legacy = !!prior && ![FIELD, KINGDOM, DISCOVERY, MARKET, ROOMS, PHASES, FOLIO].includes(prior.hash);
    for (let i = 0; i <= commands.length; i++) {
      if (prior && (i === field || i === bridge)) {
        const historical = priorCatalog(catalog, i === bridge ? KINGDOM : FIELD);
        if (!historical) throw new SessionIntegrityError("Unknown intermediate content.");
        const next = new GameEngine(historical, scenarioId, { seed }, true);
        next.state = engine.state;
        next.commands = engine.commands;
        next.prior = { hash: prior.hash, count: i };
        engine = next;
      }
      if (prior && i === preDiscovery && beforeDiscovery) {
        const previous = priorCatalog(catalog, DISCOVERY);
        if (!previous && discovery !== undefined) throw new SessionIntegrityError("Unknown discovery rules.");
        const next = new GameEngine(previous ?? catalog, scenarioId, { seed }, false, true);
        next.state = engine.state;
        next.commands = engine.commands;
        next.prior = { ...prior, count: i };
        if (prior.hash === KINGDOM || bridge !== undefined) next.updateKingdomState();
        engine = next;
      }
      if (prior && i === market) {
        const previous = priorCatalog(catalog, MARKET);
        if (!previous) throw new SessionIntegrityError("Unknown market rules.");
        const next = new GameEngine(previous, scenarioId, { seed }, false, false, true);
        next.state = engine.state;
        next.commands = engine.commands;
        next.prior = { ...prior, count: i };
        engine = next;
      }
      if (prior && i === rooms) {
        const previous = priorCatalog(catalog, ROOMS);
        if (!previous) throw new SessionIntegrityError("Unknown rooms rules.");
        const next = new GameEngine(previous, scenarioId, { seed }, false, false, false, true);
        next.state = engine.state;
        next.commands = engine.commands;
        next.prior = { ...prior, count: i };
        if (market !== undefined || discovery !== undefined || bridge !== undefined ||
            [KINGDOM, DISCOVERY, MARKET].includes(prior.hash)) next.updateAffinities();
        engine = next;
      }
      if (prior && i === prePhases && ![PHASES, FOLIO].includes(prior.hash)) {
        // Drawings never change the gameplay fingerprint. Keep 0.21's shop and bag rules
        // until its last recorded command, including a prefix upgraded through 0.20.
        // A run jumping straight to this release has no 0.21 commands.
        const previous = phases === undefined && folio === undefined ? catalog : priorCatalog(catalog, PHASES);
        if (!previous) throw new SessionIntegrityError("Unknown five-phase rules.");
        const next = new GameEngine(previous, scenarioId, { seed }, false, false, false, false, true);
        next.state = engine.state;
        next.commands = engine.commands;
        next.prior = { ...prior, count: i };
        // Keep the untyped physical equipment of pre-kingdom saves intact.
        if (rooms !== undefined) next.updateAffinities(true);
        else if (market !== undefined || discovery !== undefined || bridge !== undefined ||
            [KINGDOM, DISCOVERY, MARKET, ROOMS].includes(prior.hash)) next.updateAffinities(prior.hash === ROOMS);
        engine = next;
      }
      if (prior && i === folio) {
        const previous = priorCatalog(catalog,FOLIO);
        if (!previous) throw new SessionIntegrityError("Unknown 0.22 rules.");
        const next = new GameEngine(previous, scenarioId, {seed}, false, false, false, false, false, true);
        next.state = engine.state;
        next.commands = engine.commands;
        next.prior = {...prior, count:i};
        next.updateImprintText();
        engine = next;
      }
      if (prior && i === prior.count) {
        if (previousState && !statesEqual(engine.state, previousState)) {
          throw new SessionIntegrityError("The 0.22 save does not match its seed and command history.");
        }
        const next = new GameEngine(catalog, scenarioId, { seed });
        next.state = engine.state;
        next.commands = engine.commands;
        next.prior = { ...prior };
        next.updateImprintText();
        next.upgradeMap();
        engine = next;
      }
      if (i === commands.length) break;
      const c = commands[i];
      if ((prior && ![KINGDOM, DISCOVERY, MARKET, ROOMS, PHASES, FOLIO].includes(prior.hash) && i < (bridge ?? preDiscovery!) &&
          ["ChooseHero","Visit","OpenCache","Imitate","Revert"].includes(c.type)) ||
          (engine.beforeCrossroads && (c.type === "Reply" || (c.type==="Visit" && c.index>=4))) ||
          (engine.beforeFolio && c.type === "NameItem") ||
          (engine.beforeMarket && HAND_COMMANDS.some(k=>k===c.type)) ||
          (engine.classic && (c.type === "UseStored" || c.type === "IdentifyItem" || (c.type === "Visit" && c.action === "appraise")))) {
        throw new SessionIntegrityError("New command before the earlier rules boundary.");
      }
      if (engine.legacy && ["SelectAmmo", "ImproveItem", "FuseItems", "StoreItem", "TakeItem"].includes(commands[i].type)) {
        throw new SessionIntegrityError("New command before the earlier rules boundary.");
      }
      if (activeOnly && engine.state.status !== "playing") throw new Error("Commands after game over.");
      if (results) results.push(engine.dispatch(commands[i]));
      else engine.execute(commands[i]);
      if ((i + 1) % 64 === 0) yield i + 1;
    }
    return engine;
  }

  /** Do not turn an already occupied historical floor into a room full of pits. */
  private upgradeMap() {
    const { map } = this.state;
    const def = this.catalog.maps.get(map.mapId);
    if (def?.kind === "rooms") {
      for (const row of map.cells) for (let x = 0; x < row.length; x++) {
        const n = Number(row[x].slice(-3));
        if (n >= 246 && this.catalog.tiles.get(row[x])?.terrain) row[x] = n%2 ? def.wallTileId : def.floorTileId;
      }
    }
    // Never reroll a historical floor. Add only unoccupied features on fixed
    // layouts, and keep pre-0.22 annexes and pending hand transactions intact.
    if (this.prior?.hash !== FOLIO && this.prior?.folioAt === undefined) return;
    const j = this.state.journey;
    const free = (p: Position) => !this.state.entities.some(e => positionsEqual(e.position,p)) &&
      !this.resident(p) && !reserved(j,p) && !j?.traps.some(t => positionsEqual(t,p));
    if (def?.kind === "fixed") {
      for (const {tileId, at} of this.scenario.floors[this.state.floor-1].features ?? []) {
        if (at && free(at) && map.cells[at.y]?.[at.x] === def.cells[at.y][at.x]) map.cells[at.y][at.x] = tileId;
      }
    }
    const shop = j?.shop;
    if (!j || !shop || shop.doors || shop.staff.length !== 1 || priceTag(j,j.hand)) return;
    const modern = {...shop, doors:[shop.door]};
    const keeper = j.people[shop.staff[0]];
    const vacant = (p: Position) => positionsEqual(keeper,p) || free(p);
    const post = sidePosts(modern,shop.door).find(vacant);
    const guard = guardCell(modern,shop.door);
    if (!post || (j.debt && !vacant(guard))) return;
    shop.doors = modern.doors;
    shop.posts[0] = post;
    Object.assign(keeper,j.debt ? guard : post);
  }

  /** Keep the player's old charges and remaining space. Only update wording
   * on already-issued tools, whose effects now accumulate. */
  private updateImprintText() {
    const adapt = (held: InventoryItem | EntityInstance) => {
      const item = "position" in held ? held.item : held;
      if (item?.imprint && item.description?.startsWith("対象にドラッグ。強化し、追加印を付け替える。")) {
        item.description = this.catalog.entities.get(held.definitionId)?.item?.description;
      }
      item?.contents?.forEach(adapt);
    };
    this.state.entities.forEach(adapt);
    this.state.inventory.forEach(adapt);
    if (this.state.journey?.hand) adapt(this.state.journey.hand);
    if (this.state.journey?.stolen) adapt(this.state.journey.stolen.item);
  }

  /** Convert the physical copies once, at the historical boundary. Leave the
   * live room, unpaid tags, equipment upgrades, aliases, and RNG untouched. */
  private updateAffinities(renameOnly = false) {
    const state = this.state;
    const adapt = (held: InventoryItem | EntityInstance) => {
      const data = "position" in held ? held.item : held;
      if (!data) return;
      const current = this.catalog.entities.get(held.definitionId)?.item;
      if (current && data.group !== "key" && (!renameOnly || data.element)) {
        if (held.definitionId === "item-246") held.name = this.catalog.entities.get(held.definitionId)!.name;
        if (current.element) data.element = current.element;
        else delete data.element;
        if (current.purify) data.purify = true;
        if (revisedSpell(held.definitionId) || held.definitionId === "item-243" || held.definitionId === "item-246") {
          if (current.program) data.program = current.program;
          if (current.description) data.description = current.description;
        }
      }
      data.contents?.forEach(adapt);
    };
    state.entities.forEach(adapt);
    state.inventory.forEach(adapt);
    Object.values(state.equipment).forEach(adapt);
    if (state.journey?.hand) adapt(state.journey.hand);
    if (state.journey?.stolen) adapt(state.journey.stolen.item);
    // In 0.19 a random warp could land behind a locked door. Return that
    // player to the nearest free tile outside, without unlocking the reward.
    const j = state.journey;
    if (j?.vault && lockedAway(j, this.player().position)) {
      const door = j.vault.door;
      const landing = this.openPositions(door, 1).sort((a,b) =>
        chebyshevDistance(a,door) - chebyshevDistance(b,door))[0];
      if (landing) this.player().position = landing;
      else j.vault.opened = true;
      this.world().refreshTerrain();
      this.updateExplored();
    }
  }

  /** Preserve previously known items (including the old light scroll and plain bags).
   * Do not reroll a floor, a keeper's stock, a hidden trap or the next random number. */
  private updateKingdomState() {
    const state = this.state;
    if (state.fullness !== undefined) state.fullness = Math.min(state.fullness,this.fullnessLimit ?? 255);
    const adapt = (held: InventoryItem | EntityInstance) => {
      const data = "position" in held ? held.item : held;
      if (!data) return;
      const latest = this.catalog.entities.get(held.definitionId)?.item;
      if (latest) {
        if (latest.element) data.element = latest.element;
        if (latest.visual) data.visual = held.definitionId === "item-122" ? "atlas" : latest.visual;
        if (latest.capacityGain) data.capacityGain = latest.capacityGain;
        this.discoveries.learn(state,held.definitionId);
      }
      data.contents?.forEach(adapt);
    };
    state.entities.forEach(adapt);
    state.inventory.forEach(adapt);
    Object.values(state.equipment).forEach(adapt);
    if (state.journey?.stolen) adapt(state.journey.stolen.item);
    const w = this.world();
    for (const p of state.journey?.people ?? []) {
      if (!this.blockingEntityAt(p) && safeSeat(w,p)) continue;
      const to = this.openPositions(p,1).sort((a,b)=>chebyshevDistance(a,p)-chebyshevDistance(b,p))
        .find(cell=>safeSeat(w,cell));
      if (to) Object.assign(p,to);
    }
  }

  priorRules(): PriorRules | undefined {
    return this.prior && { ...this.prior };
  }

  dispatch(command: GameCommand): GameCommandResult {
    const recordedCommand = cloneCommand(command);
    const { turn, actionsLeft, status } = this.state;
    const events = this.execute(command);
    return {
      spentAction: this.state.turn !== turn || this.state.actionsLeft !== actionsLeft || this.state.status !== status,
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
    // Older saves have no ammoId. Preserve the bundle marked E on resume even if the
    // player's very first command reorders the bag. Leave the historical state intact until then.
    if (this.prior?.count === this.commands.length && !this.state.ammoId) {
      const equipped = quickShot(this.state);
      if (equipped) this.state.ammoId = equipped.item.id;
    }
    const forbidden = !this.beforeMarket && this.state.journey && blockedAction(this.world(),recordedCommand);
    if (this.state.status !== "playing") {
      this.emit(events, { type: "CommandIgnored", command: recordedCommand, reason: "scenario-ended" });
    } else if (forbidden) {
      this.ignore(recordedCommand,"cannot-use",events);
      this.world().say(forbidden,events);
    } else if ((this.state.equipment.weapon?.cursed || this.state.equipment.armor?.cursed) && bound(this.world(),recordedCommand)) {
      this.ignore(recordedCommand,"cannot-use",events);
      this.world().say("呪われた装備だ。お祓いをしてから外そう。",events,"danger");
    } else if (!this.classic && this.state.journey?.form && (
        ["UseItem","UseFloor","UseStored","OpenCache","OpenDoor","ThrowHand","HarvestTrap","Throw","ThrowFloor","SelectAmmo",
          "ImproveItem","IdentifyItem","FuseItems","Unequip"].includes(recordedCommand.type) ||
        (recordedCommand.type === "StoreItem" && !["keep","sort"].includes(this.locatedItem(recordedCommand.container)?.storage ?? "keep"))
    )) {
      this.ignore(recordedCommand,"cannot-use",events);
      this.world().say("変身中は道具を使えない。「変身解除」で元の姿に戻ろう。",events);
    } else {
      switch (recordedCommand.type) {
        case "ChooseHero":
          if (this.commands.length || !chooseHero(this.world(),recordedCommand.no,events)) this.ignore(recordedCommand,"cannot-use",events);
          break;
        case "Reply":
        case "Visit":
          if (!visit(this.world(),recordedCommand,events)) this.ignore(recordedCommand,"cannot-use",events);
          break;
        case "Imitate":
          if (imitate(this.world(),events)) this.spendAction(events);
          else this.ignore(recordedCommand,"cannot-use",events);
          break;
        case "Revert":
          if (this.state.journey?.form) restoreForm(this.world(),events);
          else this.ignore(recordedCommand,"cannot-use",events);
          break;
        case "Lift":
        case "SetDown":
        case "BagHand":
        case "HarvestTrap":
        case "BuyHand":
        case "ReturnHand":
        case "ReturnGoods":
        case "FootMode": {
          const result=handleHand(this.world(),recordedCommand,this.itemAt(this.player().position),events);
          if (!result) this.ignore(recordedCommand,"cannot-use",events);
          else if (result==="action") this.spendAction(events);
          break;
        }
        case "OpenDoor":
        case "OpenCache":
          if ((recordedCommand.type==="OpenCache" || this.state.journey?.vault) && openCache(this.world(),events)) this.spendAction(events);
          else this.ignore(recordedCommand,"cannot-use",events);
          break;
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
          this.spendAction(events);
          break;
        case "Descend":
          this.executeDescend(events);
          break;
        case "UseStored":
          if (recordedCommand.target !== undefined) this.improveItem(recordedCommand, events);
          else this.executeUseItem(recordedCommand,events);
          break;
        case "UseItem":
        case "UseFloor":
          this.executeUseItem(recordedCommand, events);
          break;
        case "NameItem": {
          const owner = this.locatedItem(recordedCommand.source);
          const item = recordedCommand.index === undefined ? owner : owner?.contents?.[recordedCommand.index];
          if (!owner || !item || priceTag(this.state.journey,owner) ||
              !this.discoveries.nameItem(this.state,item.definitionId,recordedCommand.name)) {
            this.ignore(recordedCommand,"cannot-use",events);
          }
          break;
        }
        case "SelectAmmo": {
          const item = bagItem(this.state, recordedCommand.slot);
          if (item?.category !== "ammo") this.ignore(recordedCommand, "cannot-use", events);
          else {
            this.state.ammoId = item.id;
            this.emit(events, { type: "AmmoSelected", itemId: item.id });
          }
          break;
        }
        case "ImproveItem":
        case "IdentifyItem":
        case "FuseItems":
          this.improveItem(recordedCommand, events);
          break;
        case "StoreItem":
        case "TakeItem":
          this.changeStorage(recordedCommand, events);
          break;
        case "DropItem":
        case "DropEquipment":
          this.executeDropItem(recordedCommand, events);
          break;
        case "Unequip":
          this.executeUnequip(recordedCommand, events);
          break;
        case "PickUp":
          this.executePickup(recordedCommand, events);
          break;
        case "ExchangeFloor":
          this.exchangeFloor(recordedCommand, events);
          break;
        case "SortBag":
          if (!this.classic) groupAmmo(this.state);
          this.state.inventory.sort(compareItems);
          delete this.state.bagSlots;
          this.emit(events, { type: "BagArranged", operation: "sort" });
          break;
        case "MoveItem":
          if (recordedCommand.to >= this.bagSize() || !moveInBag(this.state, recordedCommand.from, recordedCommand.to, !this.classic)) {
            this.ignore(recordedCommand, "no-item", events);
          } else this.emit(events, { type: "BagArranged", operation: "move" });
          break;
        case "Throw":
        case "ThrowFloor":
        case "ThrowHand":
          this.executeThrow(recordedCommand, events);
          break;
      }
    }
    // Pin the default as soon as a bundle enters the bag. Sorting cannot change what "shoot" does.
    if (!this.legacy) {
      const selected = quickShot(this.state)?.item.id;
      if (!selected) delete this.state.ammoId;
      else if (selected !== this.state.ammoId) {
        this.state.ammoId = selected;
        this.emit(events, { type: "AmmoSelected", itemId: selected });
      }
    }
    const j = this.state.journey;
    if (j?.accessory && !this.state.inventory.some(i=>i.id===j.accessory)) delete j.accessory;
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
    const inventory = this.state.inventory.map(cloneInventoryItem);
    const detail=this.state.journey && viewJourney(this.world());
    const map=cloneFloorMap(this.state.map);
    if (detail?.vault && !detail.vault.opened) {
      const p=detail.vault.door;
      const wall=[...this.catalog.tiles.values()].find(t=>t.blocks);
      if(wall) map.cells[p.y][p.x]=wall.id;
    }
    if (this.scenario.unidentified) {
      if (detail?.hand && !priceTag(detail,detail.hand)) this.discoveries.mask(this.state,detail.hand);
      for (const item of inventory) if(!priceTag(detail,item)) this.discoveries.mask(this.state, item);
      for (const entity of entities) if (entity.item && !priceTag(detail,entity)) this.discoveries.mask(this.state, entity);
    }
    const player = entities.find((entity) => entity.kind === "player");
    if (!player) throw new Error("Player is missing.");
    return {
      ...(detail && {journey:detail}),
      scenarioName: this.scenario.name,
      objective: this.scenario.objective,
      floor: this.state.floor,
      floorCount: this.scenario.floors.length,
      map,
      visible: this.visibility().map((row) => row.map((cell) => (cell ? "1" : "0")).join("")),
      explored: [...this.state.explored],
      tiles: [...this.catalog.tiles.values()].map((tile) => ({ ...tile })),
      entities,
      player,
      inventory,
      ...(this.state.ammoId && { ammoId: this.state.ammoId }),
      ...(this.state.bagSlots && { bagSlots: [...this.state.bagSlots] }),
      bagSize: this.bagSize(),
      ...(this.state.fullness !== undefined && this.fullnessLimit !== undefined
        ? { fullness: { value: this.state.fullness, max: this.fullnessLimit } }
        : {}),
      onStairs: this.onStairs(),
      ...(this.onStairs() && !this.beforeCrossroads && this.stairInfo()),
      equipment: cloneEquipment(this.state.equipment),
      combat: this.combatPower(),
      progress: { ...this.state.progress },
      messages: this.state.messages.slice(-LOG_LENGTH).map(cloneMessage),
      latestMessage: cloneMessage(this.state.messages[this.state.messages.length - 1]),
      turn: this.state.turn,
      actionsLeft: this.state.actionsLeft,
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
      ...(this.prior && { prior: this.priorRules() }),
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
      map: { mapId: "", name: "", width: 0, height: 0, cells: [], rooms: [], playerStart: { x: 0, y: 0 } },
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
      actionsLeft: 1,
      ...(this.playerDefinition.fullness !== undefined ? { fullness: this.playerDefinition.fullness } : {}),
      floorStartTurn: 1,
      status: "playing",
      random: createRandomState(seed),
    };
    this.discoveries = new Discoveries(this.catalog, this.state.random.seed, this.scenario.unidentified);
    const player = this.instantiate(this.playerDefinition.id, { x: 0, y: 0 });
    if (this.playerDefinition.weaponId) this.state.equipment.weapon = this.createInventoryItem(this.playerDefinition.weaponId);
    if (this.playerDefinition.armorId) this.state.equipment.armor = this.createInventoryItem(this.playerDefinition.armorId);
    this.enterFloor(this.scenario.previewFloor ?? 1, player);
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
    if (revisit(this.state, floorNumber, player)) {
      this.refreshTerrain();
      this.updateExplored();
      return;
    }
    const floor = this.scenario.floors[floorNumber - 1];
    let random = createRandomState(deriveSeed(this.state.random.seed, floorNumber));
    const roll = (range: number) => {
      const draw = drawRandomInt(random, range);
      random = draw.state;
      return draw.value;
    };
    const definition = this.catalog.maps.get(floor.mapId);
    if (!definition) throw new Error(`Unknown map ${floor.mapId}`);
    const withShop = floor.shop && !this.beforeRooms && definition.kind === "rooms"
      ? generateShopFloor(definition, this.scenario.goalTileId, roll(0x7fffffff), this.beforeCrossroads) : undefined;
    let room = withShop?.room;
    const map: FloorMap =
      definition.kind === "fixed"
        ? {
            mapId: definition.id,
            name: definition.name,
            width: definition.width,
            height: definition.height,
            cells: definition.cells.map((row) => [...row]),
            rooms: [],
            playerStart: { ...definition.playerStart },
          }
        : withShop?.map ?? generateRoomsMap(definition, this.scenario.goalTileId, roll(0x7fffffff));
    applyFeatures(map, floor, this.catalog, this.scenario.goalTileId, roll, room);
    this.state.floor = floorNumber;
    this.state.map = map;
    this.state.explored = Array.from({ length: map.height }, () => "0".repeat(map.width));
    player.position = { ...map.playerStart };
    this.state.entities = [player];
    if (this.state.journey) {
      this.state.journey.people = [];
      delete this.state.journey.shop;
      delete this.state.journey.vault;
    }
    if (definition.kind === "fixed") {
      for (const placement of definition.placements) {
        if (floor.peace && this.catalog.entities.get(placement.definitionId)?.kind === "enemy") continue;
        this.state.entities.push(this.instantiate(placement.definitionId, placement));
      }
      if (floor.shop && !this.beforeRooms) {
        const open = (x: number, y: number) => this.catalog.tiles.get(map.cells[y]?.[x])?.blocks === false;
        const free = (x: number, y: number) => open(x,y) && !isExit(this.tileAt({x,y}),this.scenario.goalTileId) && !isHazard(this.tileAt({x,y})?.terrain) &&
          !this.state.entities.some(e => positionsEqual(e.position, {x,y}));
        room = fixedShopRoom(map, open, free, p => this.reachable(p), this.beforeCrossroads);
      }
    }
    if (!floor.peace) this.spawnFrom(floor.enemySpawns, floor.enemies, roll, room);
    this.spawnFrom(floor.itemSpawns, floor.items, roll, room);
    enterArea(this.world(), roll, room);
    this.updateExplored();
  }

  private spawnFrom(entries: SpawnEntry[], count: number, roll: (range: number) => number, room?: Stall): void {
    if (entries.length === 0) return;
    for (let index = 0; index < count; index += 1) {
      const positions = this.openPositions(this.state.map.playerStart, SPAWN_MIN_DISTANCE, room);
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
      name: resolveName(this.catalog,definition),
      artKey: definition.artKey,
      ...this.discoveries.appearance(this.state, definition.id),
      position: { x: position.x, y: position.y },
      facing: DEFAULT_FACING,
      stats: encounterStats(definition,this.scenario.floors[this.state.floor-1].scale),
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
      name: resolveName(this.catalog,definition),
      artKey: definition.artKey,
      ...this.discoveries.appearance(this.state, definition.id),
      plus: 0,
      ...cloneItemProperties(definition.item),
    };
  }

  private nextId(definition: EntityDefinition): string {
    const serial = this.state.nextEntitySerial;
    this.state.nextEntitySerial += 1;
    return `${definition.id}#${serial}`;
  }

  private confusedDirection(actor: EntityInstance, events: GameEvent[]): Direction {
    return DIRECTIONS[this.randomInt(DIRECTIONS.length, `confuse:${actor.id}`, events)];
  }

  private executeMove(direction: Direction, events: GameEvent[]): void {
    const player = this.player();
    const confused = active(player, "confuse", this.state.turn);
    if (confused) direction = this.confusedDirection(player, events);
    const delta = DIRECTION_DELTAS[direction];
    const target = { x: player.position.x + delta.x, y: player.position.y + delta.y };
    const person = this.resident(target);
    const area = this.scenario.floors[this.state.floor - 1];
    const blocker = this.canStep(player.position, target) ? this.blockingEntityAt(target) ??
      (person && (area.peace || area.court || person.facing) ? { id: idOf("player", person.no) } : undefined) : undefined;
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
      if (confused) this.spendAction(events);
      return;
    }
    if (person) Object.assign(person, player.position);
    this.moveEntity(player, target, events);
    this.stepTerrain(player,events);
    if (this.state.status !== "playing") return;
    if (!this.crossing && this.state.journey?.traps.length) stepTrap(this.world(),player,events);
    if (this.state.status !== "playing") return;
    if (this.crossing) { this.spendAction(events); return; }
    equippedTrigger(this.world(),"step",events);
    if (wearing(this.state,"seek") && revealTraps(this.world(),2)) this.world().say("近くの罠を見つけた。",events,"danger");
    if (this.state.status !== "playing") return;
    const j=this.state.journey;
    const goods=priceTag(j,this.itemAt(player.position));
    if (goods) this.world().say("商品　" +this.itemAt(player.position)!.name+"　"+goods.price+"G。「持つ」か「拾う」で手に取る。",events);
    else if (!j?.keepFloor && !j?.hand && !j?.shop?.unpaid.length) this.pickUpItem(player, events);
    if (this.onStairs()) this.reachStairs(player, events);
    this.spendAction(events);
  }

  private executeTurn(direction: Direction, events: GameEvent[]): void {
    const player = this.player();
    player.facing = direction;
    this.emit(events, { type: "ActorTurned", actorId: player.id, facing: direction });
  }

  private stairInfo() {
    const link = linkOf(this.tileAt(this.player().position), this.scenario.goalTileId)!;
    const stairTarget = travelTo(link.to, this.state.floor, this.scenario.floors.length);
    const stairBlock = crossingBlock(link, !!this.state.journey?.hand, this.state.inventory.length);
    return {stairTarget, ...(stairBlock && {stairBlock})};
  }

  private fall(): boolean {
    if (this.beforeCrossroads || this.state.floor === this.scenario.floors.length || this.state.journey?.bossId) return false;
    this.crossing = {kind:"pit", to:"+1", carry:"allow"};
    return true;
  }

  private stepTerrain(actor: EntityInstance, events: GameEvent[]) {
    const tile = this.tileAt(actor.position);
    if (!tile?.terrain || this.beforeCrossroads || !actor.stats?.hp) return;
    const player = actor === this.player();
    const flight = player && wearing(this.state, "flight");
    const link = linkOf(tile, this.scenario.goalTileId);
    if (link && player && link.kind !== "stairs") {
      const block = crossingBlock(link, !!this.state.journey?.hand, this.state.inventory.length);
      if (this.state.journey?.bossId) this.world().say("封印を守る主を倒そう。", events, "danger");
      else if (block) this.world().say(block, events);
      else this.crossing = link;
      return;
    }
    if (flight) return;
    if (tile.terrain === "poison") {
      actor.poisonUntil = Math.max(actor.poisonUntil ?? 0, this.state.turn + (tile.power ?? 3) - 1);
      this.world().say(actor.name + "が毒沼を踏んだ。", events, player ? "danger" : "combat", actor);
    } else if (tile.terrain === "spikes" || tile.terrain === "magma") {
      this.dealDamage(this.player(), actor, tile.power ?? (tile.terrain === "spikes" ? 4 : 10), false, tile.name, events);
    }
  }

  /** A fall or a warp can also follow knockback during an enemy action. */
  private takeCrossing(events: GameEvent[]): boolean {
    const link = this.crossing;
    if (!link) return false;
    this.crossing = undefined;
    const target = travelTo(link.to, this.state.floor, this.scenario.floors.length);
    if (target === undefined || this.state.status !== "playing") return false;
    if (this.state.journey?.shop) leaveWithHand(this.world(), events);
    if (this.state.journey?.debt) checkBill(this.world(), events, true);
    this.world().say(link.kind === "pit" ? "足元が崩れた！" : "転移陣が光った！", events, "floor");
    this.reachGoal(this.player(), events, target);
    return true;
  }

  /** Stepping onto the stairs only stops there, so they are never taken by accident. */
  private reachStairs(player: EntityInstance, events: GameEvent[]): void {
    this.emit(events, { type: "StairsReached", actorId: player.id, at: { ...player.position } });
    const {stairTarget: next, stairBlock} = this.stairInfo();
    const text = !next ? "ここが出口だ。" : next < this.state.floor ? next + "階へ上る階段がある。" : next + "階へ下りる階段がある。";
    this.logMessage(
      {
        text: this.state.journey?.bossId ? "封印が輝いた。ここにいると、この階の主がやって来る！" : (!this.beforeCrossroads && stairBlock) || text,
        speakerName: player.name,
        artKey: player.artKey,
        tone: "floor",
      },
      events,
    );
  }

  /** The stair under the player chooses the destination. A carried item can forbid travel. */
  private executeDescend(events: GameEvent[]): void {
    if (!this.onStairs()) {
      this.emit(events, { type: "CommandIgnored", command: { type: "Descend" }, reason: "not-on-stairs" });
      return;
    }
    if (this.state.journey?.bossId && this.state.entities.some(e=>e.id===this.state.journey!.bossId)) {
      this.world().say("この階の主を倒してから進もう。",events,"danger");
      this.ignore({type:"Descend"},"cannot-use",events);
      return;
    }
    const {stairTarget, stairBlock} = this.stairInfo();
    if (!this.beforeCrossroads && (stairBlock || stairTarget === undefined)) {
      this.ignore({type:"Descend"}, "cannot-use", events);
      this.world().say(stairBlock ?? "この階段は閉じている。", events);
      return;
    }
    if (this.state.journey?.debt && checkBill(this.world(),events,true)) {
      this.spendAction(events);
      return;
    }
    this.reachGoal(this.player(), events, stairTarget!);
  }

  private onStairs(): boolean {
    return this.state.status === "playing" && linkOf(this.tileAt(this.player().position), this.scenario.goalTileId)?.kind === "stairs";
  }

  private bagSize(): number {
    return this.playerDefinition.bagSize ?? DEFAULT_BAG_SIZE;
  }

  /** A swing costs one action regardless of the number of targets, including zero. */
  private executeAttack(events: GameEvent[]): void {
    const player = this.player();
    if (active(player, "confuse", this.state.turn)) this.face(player, this.confusedDirection(player, events), events);
    const direction = player.facing;
    const delta = DIRECTION_DELTAS[direction];
    const at = { x: player.position.x + delta.x, y: player.position.y + delta.y };
    const weapon = this.state.journey?.form ? undefined : this.state.equipment.weapon;
    const pattern = this.beforeFolio ? weaponPattern(weapon) : weaponReach(weapon);
    if (this.state.journey?.traps.length) searchFront(this.world(),events);
    const cells = attackCells(player.position, direction, pattern, (a,b)=>this.canStep(a,b));
    // Lock the occupants before effects move them. A push on the tip of a spear must not hit twice.
    const victims = cells.map(cell=>({ ...cell, defender:this.blockingEntityAt(cell.at) ??
        (positionsEqual(at,cell.at) && this.resident(cell.at) ? residentTarget(this.world(), cell.at) : undefined) }))
      .filter(v=>v.defender?.kind==="enemy");
    if (!victims.length) {
      const wall = !this.canStep(player.position,at);
      this.emit(events, { type: "AttackMade", attackerId: player.id, direction, at, outcome:wall?"wall":"miss" });
      if (wall && bears(weapon,"excavate")) this.dig(at,events);
    }
    const swing = (typeof pattern === "string" ? pattern === "point" : pattern[0] === "point") ? {} : { swingFacing:direction };
    for (const {at, direction, defender} of victims) {
      if (this.state.status!=="playing" || !defender?.stats?.hp) continue;
      const hit = bears(weapon,"true") || this.rollHit(player, defender, events);
      this.emit(events, { type: "AttackMade", attackerId: player.id, direction, at, ...swing, outcome: hit ? "hit" : "evaded", defenderId: defender.id });
      if (hit) this.strike(player, defender, events);
      else this.logMiss(player, defender, events);
    }
    if (this.state.status === "playing") this.spendAction(events);
  }

  private dig(at:Position, events:GameEvent[]) {
    const { map }=this.state;
    const vault=this.state.journey?.vault;
    if (vault && !vault.opened && at.x>=vault.x-1 && at.x<=vault.x+vault.width && at.y>=vault.y-1 && at.y<=vault.y+vault.height) return false;
    if (!this.tileAt(at)?.blocks || at.x<=0 || at.y<=0 || at.x>=map.width-1 || at.y>=map.height-1 ||
        this.scenario.floors[this.state.floor-1].peace || this.scenario.floors[this.state.floor-1].court) return false;
    const tile=this.catalog.maps.get(map.mapId);
    const floor=tile?.kind==="rooms" ? tile.floorTileId : this.catalog.pack.tiles.find(t=>!t.blocks && t.id!==this.scenario.goalTileId)?.id;
    if (!floor) return false;
    this.setTerrain(at,floor);
    this.world().say("壁を掘って道を開いた。",events,"loot");
    return true;
  }

  private setTerrain(at:Position, tile:string) {
    this.state.map.cells[at.y][at.x]=tile;
    this.refreshTerrain();
  }

  private refreshTerrain() {
    this.entrance=undefined;
    this.lastSight=undefined;
    this.sightMap=undefined;
    this.seenFrom.clear();
  }

  private ignore(command: GameCommand, reason: CommandIgnoredEvent["reason"], events: GameEvent[]): void {
    this.emit(events, { type: "CommandIgnored", command, reason });
  }

  private removeFloorItem(item: EntityInstance, reason: "picked-up" | "used" | "thrown", events: GameEvent[]): void {
    this.state.entities = this.state.entities.filter((entity) => entity !== item);
    this.emit(events, { type: "EntityRemoved", entityId: item.id, reason });
  }

  private placeItem(item: InventoryItem, position: Position, events: GameEvent[]): void {
    const { id, definitionId, name, artKey, plus, ...properties } = item;
    this.state.entities.push({
      id, definitionId, kind: "item", name, artKey, position: { ...position }, facing: DEFAULT_FACING,
      item: cloneItemProperties(properties), plus, blocks: false,
    });
    this.emit(events, { type: "ItemDropped", itemId: id, definitionId, at: { ...position }, droppedById: this.player().id });
  }

  /** The weave opens once. A whole stack occupies one pocket. A partial use
   * (a charge, one arrow, an equipment swap) leaves that pocket occupied. */
  private unravel(location: LooseItem, container: InventoryItem, owner: ItemProperties, events: GameEvent[], announce = true) {
    if (this.beforeFolio || !owner.effect || owner.effect.type !== "store") return;
    if (owner.effect.amount > 1) {
      owner.effect = { ...owner.effect, amount: owner.effect.amount - 1 };
      return;
    }
    this.removeLocated(location, container, events);
    if (announce) this.world().say(container.name + "は最後の一枠を使い切り、ほどけた。", events, "info", container);
  }

  /** Reference the owning object, even when the container is underfoot and the bag is full. */
  private stored(command: Extract<GameCommand,{type:"UseStored"}>, events: GameEvent[]) {
    const container = this.locatedItem(command.container);
    const owner = command.container === "floor" ? this.itemAt(this.player().position)?.item : container;
    const item = owner?.contents?.[command.index];
    if (!container || !capacity(container) || !owner || !item || capacity(item)) return;
    return {item, freesSlot: !this.beforeFolio && command.container !== "floor" && capacity(container) === 1,
      replace:(next?: InventoryItem)=>{
      const contents = owner.contents!;
      if (next) contents[command.index] = next;
      else {
        contents.splice(command.index,1);
        if (!contents.length) delete owner.contents;
        this.unravel(command.container,container,owner,events);
      }
    }};
  }

  private used(item:InventoryItem,events:GameEvent[],at?:Position) {
    const effect = item.effect!;
    const visual = item.visual ?? (item.category==="scroll" ? "nova" : undefined);
    this.emit(events, {type:"ItemUsed",actorId:this.player().id,itemId:item.id,definitionId:item.definitionId,
      effect:effect.type,...(visual && !this.classic && {visual}),...(at && {at:{...at}})});
  }

  private executeUseItem(command: Extract<GameCommand, { type: "UseItem" | "UseFloor" | "UseStored" }>, events: GameEvent[]): void {
    const player = this.player();
    const floor = command.type === "UseFloor" ? this.itemAt(player.position) : undefined;
    const index = command.type === "UseItem" ? indexOfSlot(this.state, command.slot) : -1;
    const stored = command.type==="UseStored" ? this.stored(command,events) : undefined;
    const item = stored?.item ?? (floor ? carriedItem(floor) : this.state.inventory[index]);
    if (!item) return this.ignore(command, "no-item", events);
    if (command.type === "UseStored" && item.category === "ammo") return this.executeThrow(command,events);
    if (item.category === "weapon" || item.category === "armor") {
      const slot = item.category;
      const previous = this.state.equipment[slot];
      if (previous?.cursed) {
        this.world().say("呪いで装備が外れない。",events,"danger");
        return this.ignore(command,"cannot-use",events);
      }
      if (stored) stored.replace(previous);
      else if (floor) {
        this.removeFloorItem(floor, "used", events);
        if (previous) this.placeItem(previous, player.position, events);
      } else if (previous) this.state.inventory[index] = previous;
      else removeFromBag(this.state, index);
      this.state.equipment[slot] = item;
      this.emit(events, {
        type: "ItemEquipped", actorId: player.id, itemId: item.id, definitionId: item.definitionId, slot,
        ...(previous && { replacedItemId: previous.id }),
      });
      const swapped = previous ? `${itemDisplayName(previous)}は${floor ? "足元に置いた" : stored ? "入れ物に戻した" : "バッグに戻した"}。` : "";
      this.logMessage(
        { text: `${itemDisplayName(item)}を装備した。${swapped}`, speakerName: item.name, artKey: item.artKey, soundKey: "se.equip", tone: "loot" },
        events,
      );
      if (!this.legacy) return;
    } else {
      if (item.group === "accessory") {
        const j = journey(this.state);
        if (floor || stored) {
          if (this.state.inventory.length >= this.bagSize() && !stored?.freesSlot) return this.ignore(command,"bag-full",events);
          if (floor) this.removeFloorItem(floor,"picked-up",events);
          else stored!.replace();
          addToBag(this.state,item);
        }
        this.identify(item,events);
        if (j.accessory === item.id) delete j.accessory;
        else j.accessory = item.id;
        this.world().say(item.name+(j.accessory ? "を身につけた。" : "を外した。"),events,"loot",item,item.sound);
        return;
      }
      if (item.program?.startsWith("use/self/unlock/")) {
        if (openCache(this.world(),events,item,floor,stored?.replace)) this.spendAction(events);
        else this.ignore(command,"cannot-use",events);
        return;
      }
      const effect = item.effect;
      if (!effect || effect.type === "fuse" || effect.type === "identify" || effect.type === "store") return this.ignore(command, "cannot-use", events);
      const needs = EFFECT_RULES[effect.type].needsEquipment;
      if (needs && !this.state.equipment[needs]) {
        this.ignore(command, "nothing-equipped", events);
        this.logMessage(
          { text: `${item.name}は装備中の${needs === "weapon" ? "武器" : "防具"}にしか使えない。先に${needs === "weapon" ? "武器" : "防具"}を装備しよう。`, speakerName: item.name, artKey: item.artKey, tone: "info" },
          events,
        );
        return;
      }
      if (item.charges && item.charges > 1) {
        item.charges--;
        if (floor?.item) floor.item.charges = item.charges;
      } else if (stored) stored.replace();
      else if (floor) this.removeFloorItem(floor, "used", events);
      else removeFromBag(this.state, index);
      if (!this.beforeFolio || effect.type!=="invoke") this.identify(item,events);
      this.used(item,events);
      this.applyItemEffect(player, item, events);
    }
    if (this.state.status === "playing") this.spendAction(events);
  }

  private locatedItem(location: ItemLocation): InventoryItem | undefined {
    if (typeof location === "number") return bagItem(this.state, location);
    if (location !== "floor") return this.state.equipment[location];
    const floor = this.itemAt(this.player().position);
    return floor && carriedItem(floor);
  }

  /** Resolve every participant before removing one: a dense bag can shift after the first removal. */
  private removeLocated(location: ItemLocation, item: InventoryItem, events: GameEvent[]): void {
    if (typeof location === "number") removeFromBag(this.state, this.state.inventory.indexOf(item));
    else if (location === "floor") this.removeFloorItem(this.itemAt(this.player().position)!, "used", events);
    else {
      delete this.state.equipment[location];
      this.emit(events, { type: "ItemUnequipped", actorId: this.player().id, itemId: item.id, slot: location });
    }
  }

  private improveItem(command: Extract<GameCommand, { type: "ImproveItem" | "IdentifyItem" | "FuseItems" | "UseStored" }>, events: GameEvent[]): void {
    const stored = command.type === "UseStored" ? this.stored(command,events) : undefined;
    const tool = command.type === "UseStored" ? stored?.item : this.locatedItem(command.tool);
    const target = command.target !== undefined && this.locatedItem(command.target);
    const materialAt = "material" in command ? command.material : undefined;
    const material = materialAt !== undefined ? this.locatedItem(materialAt) : undefined;
    if (!tool?.effect || !target || tool.id === target.id || (materialAt !== undefined && !material)) {
      return this.ignore(command,"cannot-use",events);
    }
    const consume = () => {
      if (command.type==="UseStored") stored!.replace();
      else this.removeLocated(command.tool,tool,events);
      this.used(tool,events);
    };
    if (tool.effect.type==="identify") {
      if ((command.type!=="IdentifyItem" && command.type!=="UseStored") || material || !this.identify(target,events)) {
        return this.ignore(command,"cannot-use",events);
      }
      consume();
      this.spendAction(events);
      return;
    }
    if (command.type==="IdentifyItem" || !isGear(target)) return this.ignore(command, "cannot-use", events);
    const plus = upgradedPlus(tool, target, material);
    if (plus === undefined) return this.ignore(command, "cannot-use", events);
    consume();
    if (materialAt!==undefined && material) this.removeLocated(materialAt, material, events);
    if (material && !this.beforeFolio) Object.assign(target, forge(target,material,plus));
    target.plus = plus;
    const imprint=tool.imprint ?? (this.beforeFolio && material && !target.etched ? material.etched ?? material.seal : undefined);
    if (imprint) {
      engrave(target,imprint,this.beforeFolio);
      this.world().say(target.name+"に「"+SEALS[imprint]+"」を刻んだ。",events,"loot",target);
    }
    if (command.target === "floor") {
      const placed=this.itemAt(this.player().position)!;
      placed.plus=plus;
      if (placed.item && !this.beforeFolio) {
        const { id, definitionId, name, artKey, plus, ...properties } = target;
        placed.item = cloneItemProperties(properties);
      } else if (imprint && placed.item) placed.item.etched=imprint;
    }
    this.emit(events, { type: "ItemUpgraded", itemId: target.id, slot: target.category, plus, ...(material && { materialId: material.id }) });
    const effect = material ? `${itemDisplayName(material)}を合成し` : `${tool.name}で強化し`;
    this.logMessage({ text: `${effect}、${itemDisplayName(target)}になった。`, speakerName: target.name, artKey: target.artKey, soundKey: "se.item", tone: "loot" }, events);
    this.spendAction(events);
  }

  private changeStorage(command: Extract<GameCommand, { type: "StoreItem" | "TakeItem" }>, events: GameEvent[]): void {
    const container = this.locatedItem(command.container);
    const limit = capacity(container);
    if (!container || !limit) return this.ignore(command, "cannot-use", events);
    const contents = container.contents ?? [];
    const owner = command.container === "floor" ? this.itemAt(this.player().position)!.item! : container;
    const store = command.type === "StoreItem";
    const item = store ? this.locatedItem(command.source) : contents[command.index];
    if (!item || capacity(item)) return this.ignore(command, "cannot-use", events);
    if (store) {
      if (contents.length >= limit) return this.ignore(command, "bag-full", events);
      this.removeLocated(command.source, item, events);
      contents.push(item);
      owner.contents = contents;
      storePower(this.world(),container,owner,item,events);
    } else {
      const stack = stackIndex(this.state, item);
      const bundle = this.state.inventory[stack];
      const freesSlot = !this.beforeFolio && command.container !== "floor" && limit === 1;
      if (stack < 0 && this.state.inventory.length >= this.bagSize() && !freesSlot) return this.ignore(command, "bag-full", events);
      contents.splice(command.index, 1);
      if (!contents.length) delete owner.contents;
      this.unravel(command.container,container,owner,events,false);
      if (stack < 0) addToBag(this.state, item);
      else bundle.count = (bundle.count ?? 1) + (item.count ?? 1);
    }
    this.emit(events, { type: "StorageChanged", operation: store ? "store" : "take", containerId: container.id, itemId: item.id });
    const action = store ? "にしまった" : "から出した";
    const remaining = store || this.beforeFolio ? limit : limit - 1;
    this.logMessage({
      text: remaining ? `${itemDisplayName(item)}を${container.name}${action}（${contents.length}/${remaining}）。`
        : `${itemDisplayName(item)}を取り出し、${container.name}はほどけた。`,
      speakerName: container.name, artKey: container.artKey, soundKey: "se.pickup", tone: "loot",
    }, events);
  }

  private executeUnequip(command: Extract<GameCommand, { type: "Unequip" }>, events: GameEvent[]): void {
    const player = this.player();
    const { slot, to } = command;
    const item = this.state.equipment[slot];
    if (!item) return this.ignore(command, "nothing-equipped", events);
    if (to !== undefined && (to >= this.bagSize() || bagItem(this.state, to))) return this.ignore(command, "occupied", events);
    if (this.state.inventory.length >= this.bagSize()) {
      this.ignore(command, "bag-full", events);
      this.logMessage({ text: `バッグがいっぱいで、${itemDisplayName(item)}を外せない。`, speakerName: player.name, artKey: player.artKey, tone: "info" }, events);
      return;
    }
    delete this.state.equipment[slot];
    addToBag(this.state, item, to);
    this.emit(events, { type: "ItemUnequipped", actorId: player.id, itemId: item.id, slot });
    this.logMessage({ text: `${itemDisplayName(item)}を外した。`, speakerName: item.name, artKey: item.artKey, soundKey: "se.equip", tone: "info" }, events);
    if (this.legacy) this.spendAction(events);
  }

  private executeDropItem(command: Extract<GameCommand, { type: "DropItem" | "DropEquipment" }>, events: GameEvent[]): void {
    const item = command.type === "DropItem" ? bagItem(this.state, command.slot) : this.state.equipment[command.slot];
    if (!item) return this.ignore(command, "no-item", events);
    const player = this.player();
    if (this.itemAt(player.position) || reserved(this.state.journey,player.position)) {
      this.ignore(command, "cannot-drop", events);
      this.logMessage({ text: "ここにはもう物が落ちている。何もない場所で置こう。", speakerName: player.name, artKey: player.artKey, tone: "info" }, events);
      return;
    }
    if (command.type === "DropEquipment") {
      delete this.state.equipment[command.slot];
      this.emit(events, { type: "ItemUnequipped", actorId: player.id, itemId: item.id, slot: command.slot });
    } else removeFromBag(this.state, indexOfSlot(this.state, command.slot));
    this.placeItem(item, player.position, events);
    this.logMessage({ text: `${itemDisplayName(item)}を足元に置いた。`, speakerName: player.name, artKey: item.artKey, tone: "info" }, events);
    this.spendAction(events);
  }

  private exchangeFloor(command: Extract<GameCommand, { type: "ExchangeFloor" }>, events: GameEvent[]): void {
    const player = this.player();
    const floor = this.itemAt(player.position);
    const index = indexOfSlot(this.state, command.slot);
    const held = this.state.inventory[index];
    if (!held || !floor) return this.ignore(command, "no-item", events);
    this.state.inventory[index] = carriedItem(floor);
    this.emit(events, { type: "ItemPickedUp", actorId: player.id, itemId: floor.id, definitionId: floor.definitionId, slot: command.slot });
    this.removeFloorItem(floor, "picked-up", events);
    this.placeItem(held, player.position, events);
    this.logMessage({ text: `${itemDisplayName(held)}と足元の${itemDisplayName(floor)}を交換した。`, speakerName: player.name, artKey: floor.artKey, soundKey: "se.pickup", tone: "loot" }, events);
    if (this.legacy) this.spendAction(events);
  }

  private executePickup(command: Extract<GameCommand, { type: "PickUp" }>, events: GameEvent[]): void {
    const player = this.player();
    if (!this.itemAt(player.position)) return this.ignore(command, "no-item", events);
    if (command.to !== undefined && (command.to >= this.bagSize() || bagItem(this.state, command.to))) return this.ignore(command, "occupied", events);
    if (this.pickUpItem(player, events, command.to)) this.spendAction(events);
    else this.ignore(command, "bag-full", events);
  }

  private pickUpItem(player: EntityInstance, events: GameEvent[], to?: number): boolean {
    const item = this.itemAt(player.position);
    if (!item?.item) return false;
    const held = carriedItem(item);
    const tag=priceTag(this.state.journey,held);
    const stack = to === undefined && !tag ? stackIndex(this.state, held) : -1;
    if (stack < 0 && this.state.inventory.length >= this.bagSize()) {
      this.emit(events, { type: "InventoryFull", actorId: player.id, itemId: item.id });
      this.logMessage(
        { text: `バッグがいっぱいで、${itemDisplayName(item)}を拾えない。`, speakerName: player.name, artKey: player.artKey, tone: "info" },
        events,
      );
      return false;
    }
    const slot = stack < 0 ? addToBag(this.state, held, to) : slotOfIndex(this.state, stack);
    let combined = "";
    if (stack >= 0) {
      const bundle = this.state.inventory[stack];
      bundle.count = (bundle.count ?? 1) + (held.count ?? 1);
      combined = `（合わせて${bundle.count}）`;
    }
    this.emit(events, { type: "ItemPickedUp", actorId: player.id, itemId: item.id, definitionId: item.definitionId, slot });
    this.removeFloorItem(item, "picked-up", events);
    if (tag) bill(this.world(),held,events);
    this.logMessage(
      { text: `${itemDisplayName(item)}を拾った。${combined}`, speakerName: item.name, artKey: item.artKey, soundKey: "se.pickup", tone: "loot" },
      events,
    );
    return true;
  }

  /** A throw is one action, even on a miss. Only the last arrow uses the original stack id. */
  private executeThrow(command: Extract<GameCommand, { type: "Throw" | "ThrowFloor" | "UseStored" | "ThrowHand" }>, events: GameEvent[]): void {
    const player = this.player();
    const floor = command.type === "ThrowFloor" ? this.itemAt(player.position) : undefined;
    const index = command.type === "Throw" ? indexOfSlot(this.state, command.slot) : -1;
    const stored = command.type==="UseStored" ? this.stored(command,events) : undefined;
    const inHand=command.type==="ThrowHand";
    const j=this.state.journey;
    const item = inHand ? j?.hand : stored?.item ?? (floor ? carriedItem(floor) : this.state.inventory[index]);
    if (!item) return this.ignore(command, "no-item", events);
    if (item.contents?.length) return this.ignore(command, "cannot-use", events);
    const tag=inHand && priceTag(j,item);
    if (tag && j?.shop) {
      j.keeper=j.shop.staff[0]; j.debt=tag.price;
      checkBill(this.world(),events,true);
    }
    if (!this.legacy && !floor && !stored && !inHand && item.category === "ammo") this.state.ammoId = item.id;
    let projectile = item;
    const split = item.category === "ammo" && (item.count ?? 1) > 1;
    if (split) {
      projectile = { ...item, count: 1, id: this.nextId(this.catalog.entities.get(item.definitionId)!) };
      const remaining = (item.count ?? 1) - 1;
      if (floor?.item) floor.item.count = remaining;
      else item.count = remaining;
    } else if (stored) stored.replace();
    else if (inHand && j) delete j.hand;
    else if (!floor) removeFromBag(this.state, index);

    if (active(player, "confuse", this.state.turn)) this.face(player, this.confusedDirection(player, events), events);
    const direction = player.facing;
    const canStep = (from: Position, to: Position) => this.canStep(from, to);
    const flight = traceFlight(player.position, direction, (a,b)=>this.canFly(a,b), (at) => this.blockingEntityAt(at) ??
      (this.resident(at) ? residentTarget(this.world(), at) : undefined));
    const { path, end, target } = flight;
    const purify = target && (this.beforeRooms ? previousWater(projectile) : holyWater(projectile)) &&
      this.catalog.entities.get(target.definitionId)?.monster?.undead;
    const hit = target && (purify || this.rollHit(player, target, events));
    this.emit(events, {
      type: "ItemThrown", actorId: player.id, itemId: projectile.id, definitionId: projectile.definitionId,
      ...(this.discoveries.appearance(this.state,projectile.definitionId) && {artKey:projectile.artKey}),
      path, end, direction, outcome: target ? (hit ? "hit" : "evaded") : flight.outcome === "wall" ? "wall" : "range",
      ...(target && { targetId: target.id }),
    });
    if (floor && !split) this.removeFloorItem(floor, "thrown", events);
    this.logMessage({
      text: `${player.name}は${projectile.name}を${projectile.category === "ammo" ? "撃った" : "投げた"}。`,
      speakerName: player.name, artKey: projectile.artKey, soundKey: "se.swing", tone: "combat",
    }, events);
    if (target && hit) {
      if (projectile.category==="herb") this.identify(projectile,events);
      if (purify && target.stats) {
        this.world().say(projectile.name+"の聖なる光が"+target.name+"を浄化した！",events,"loot",projectile);
        this.used(projectile,events,target.position);
        this.dealDamage(player,target,target.stats.hp,false,projectile.name,events,"throw");
      } else if (!this.state.entities.includes(target) && projectile.category === "herb" &&
                 projectile.effect && EFFECT_RULES[projectile.effect.type].thrown === "effect" && projectile.effect.type !== "blast") {
        // A healing throw can aid a bystander. A status-only herb does not enlist them.
        const person = this.resident(target.position);
        if (person && projectile.effect.type === "heal") {
          const before = person.hp;
          person.hp = Math.min(target.stats!.maxHp, person.hp + projectile.effect.amount);
          this.world().say(target.name+"のHPが"+(person.hp-before)+"回復した。",events,"loot",projectile);
        } else this.world().say(target.name+"には効かなかった。",events);
      } else this.hitWithItem(player, target, projectile, events);
      if (target.stats?.hp && bears(projectile,"venom")) this.poison(target,events);
      invoke(this.world(),projectile,"throw",events,target,end);
    } else {
      if (target) this.logMessage({ text: `${target.name}には当たらなかった。`, speakerName: target.name, artKey: target.artKey, tone: "combat" }, events);
      if (!target && projectile.program?.includes("throw/floor/")) {
        invoke(this.world(),projectile,"throw",events,undefined,end);
        this.spendAction(events);
        return;
      }
      const ashore = this.isBlockedTile(end) ? [...path].reverse().find(at => !this.isBlockedTile(at)) ?? player.position : end;
      const landing = landingCell(ashore, canStep, (at) => !reserved(this.state.journey,at) && !this.resident(at) && !this.itemAt(at) && !isExit(this.tileAt(at), this.scenario.goalTileId));
      if (landing) this.placeItem(projectile, landing, events);
      else this.logMessage({ text: `${projectile.name}は見えなくなった。`, speakerName: player.name, artKey: projectile.artKey, tone: "info" }, events);
    }
    this.spendAction(events);
  }

  private hitWithItem(player: EntityInstance, target: EntityInstance, item: InventoryItem, events: GameEvent[]): void {
    const effect = item.category === "herb" && item.effect && EFFECT_RULES[item.effect.type].thrown === "effect" ? item.effect : undefined;
    if (!effect || effect.type === "blast") {
      const damage = item.category === "ammo" ? item.attack!+trait(this.playerDefinition,"bow")+(wearing(this.state,"thrower")?5:0) : effect?.amount ?? THROW_DAMAGE;
      this.dealDamage(player, target, damage, false, item.name, events, "throw", item.element);
      return;
    }
    const stats = target.stats;
    if (!stats) return;
    const say = (text: string) => this.logMessage({ text, speakerName: target.name, artKey: target.artKey, tone: "combat", soundKey: "se.item" }, events);
    const reason = `item:${item.definitionId}`;
    const amount = effect.amount;
    if (isStatus(effect.type)) {
      this.applyStatus(target, effect.type, amount, reason, events);
    } else if (effect.type === "teleport") {
      const positions = this.openPositions(target.position, TELEPORT_MIN_DISTANCE);
      if (!positions.length) return say(`${item.name}は効かなかった。`);
      const from = { ...target.position };
      const to = positions[this.randomInt(positions.length, "teleport", events)];
      target.position = { ...to };
      delete target.target;
      this.emit(events, { type: "Teleported", actorId: target.id, from, to });
      say(`${target.name}を遠くに飛ばした。`);
    } else if (effect.type === "heal") {
      const gained = Math.min(amount, stats.maxHp - stats.hp);
      this.writeStat(target, "hp", stats.hp + gained, reason, events);
      say(gained ? `${target.name}のHPが${gained}回復した。` : `${target.name}のHPは満タンだ。`);
    } else {
      const stat = effect.type === "attackUp" ? "attack" : effect.type === "defenseUp" ? "defense" : "maxHp";
      this.writeStat(target, stat, stats[stat] + amount, reason, events);
      if (stat === "maxHp") this.writeStat(target, "hp", stats.hp + amount, reason, events);
      say(`${target.name}の${stat === "attack" ? "攻撃力" : stat === "defense" ? "防御力" : "最大HP"}が${amount}上がった。`);
    }
  }

  private applyItemEffect(player: EntityInstance, item: InventoryItem, events: GameEvent[]): void {
    const stats = player.stats;
    if (!stats || !item.effect) return;
    const { type } = item.effect;
    if (type === "invoke") return invoke(this.world(),item,"use",events);
    const amount = item.effect.amount + (type==="heal" ? trait(this.playerDefinition,"prayer") :
      item.category==="scroll" ? trait(this.playerDefinition,"lore") : 0);
    const reason = `item:${item.definitionId}`;
    const say = (text: string) =>
      this.logMessage({ text, speakerName: item.name, artKey: item.artKey, soundKey: "se.item", tone: "loot" }, events);
    if (isStatus(type)) {
      if (item.category === "scroll" && EFFECT_RULES[type].harmful) {
        const targets = this.state.entities.filter(actor => actor.kind === "enemy" && this.canSee(player.position, actor.position));
        if (!targets.length) return say("見えている敵がいない。");
        for (const actor of targets) this.applyStatus(actor, type, amount, reason, events);
      } else this.applyStatus(player, type, amount, reason, events);
      return;
    }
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
        if (item.imprint) engrave(equipped,item.imprint,this.beforeFolio);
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
        for (const target of targets) this.dealDamage(player, target, amount, false, item.name, events, undefined, item.element);
        return;
      }
      case "reveal":
        this.state.explored = this.state.explored.map((row) => "1".repeat(row.length));
        this.emit(events, { type: "MapRevealed", floor: this.state.floor });
        say(`${this.state.map.name}の地図が明らかになった。`);
        return;
      case "food": {
        const max = this.fullnessLimit;
        const before = this.state.fullness;
        if (max === undefined || before === undefined) {
          say(`${item.name}を食べた。おいしい。`);
          return;
        }
        const limit = Math.min(255, max + (item.capacityGain ?? 0));
        if (limit > max) {
          this.state.fullnessMax = limit;
          say("最大満腹度が" + limit + "に上がった！");
        }
        const value = Math.min(limit, before + amount);
        this.setFullness(value, reason, events);
        say(value > before ? `${item.name}を食べた。満腹度が${value - before}回復した。` : `${item.name}を食べたが、もうおなかいっぱいだ。`);
        return;
      }
    }
  }

  private reachGoal(player: EntityInstance, events: GameEvent[], next: number): void {
    if (next) {
      const from = this.state.floor;
      const returning = !!this.state.visits?.[next];
      if (!this.beforeCrossroads && (this.loops ??= returnableFloors(this.catalog, this.scenario)).has(from)) pauseFloor(this.state, player);
      this.enterFloor(next, player);
      this.emit(events, { type: "FloorChanged", floor: next, mapId: this.state.map.mapId });
      this.logMessage(
        {
          text: (!returning && this.scenario.floors[next-1].story) ||
            next + "階「" + (this.scenario.floors[next-1].zone ?? this.state.map.name) + "」へ" +
            (returning ? "戻った。" : next < from ? "上った。" : "下りた。"),
          speakerName: player.name,
          artKey: player.artKey,
          soundKey: "se.stairs",
          tone: "floor",
        },
        events,
      );
      this.advanceTurn(events);
      this.state.floorStartTurn = this.state.turn;
      this.advanceUntilReady(events, true);
      return;
    }
    this.state.status = "won";
    this.emit(events, { type: "ScenarioCompleted", scenarioId: this.scenario.id, result: "won" });
    this.logMessage(
      {
        text: this.scenario.floors[this.state.floor-1].ending ?? "出口にたどり着いた。探索成功だ！",
        speakerName: player.name,
        artKey: player.artKey,
        soundKey: "se.clear",
        tone: "victory",
      },
      events,
    );
  }

  private applyStatus(
    actor: EntityInstance, status: StatusType, duration: number, reason: string, events: GameEvent[],
  ): void {
    if (actor.kind==="player" && (status==="confuse" || status==="sleep") && wearing(this.state,"clarity")) {
      this.world().say("明鏡の印が心を守った。",events);
      return;
    }
    const until = deadline(actor, status, duration, this.state.turn);
    const extended = actor.statuses?.[status] !== undefined;
    if (until !== undefined) {
      (actor.statuses ??= {})[status] = until;
      this.emit(events, { type: "StatusApplied", actorId: actor.id, status, until, reason });
    }
    const message = until === undefined ? "には効果がなかった。"
      : extended ? `の${EFFECT_RULES[status].label}が長引いた。` : STATUS[status].start;
    this.logMessage({
      text: actor.name + message, speakerName: actor.name, artKey: actor.artKey, soundKey: "se.item",
      tone: actor.kind === "player" && EFFECT_RULES[status].harmful ? "danger" : "info",
    }, events);
  }

  private endStatus(actor: EntityInstance, status: StatusType, reason: "expired" | "damage", events: GameEvent[]): void {
    if (!actor.statuses?.[status]) return;
    delete actor.statuses[status];
    if (!Object.keys(actor.statuses).length) delete actor.statuses;
    this.emit(events, { type: "StatusEnded", actorId: actor.id, status, reason });
    if (actor.kind === "player" || this.canSee(this.player().position, actor.position)) {
      this.logMessage({ text: actor.name + STATUS[status].end, speakerName: actor.name, artKey: actor.artKey, tone: "info" }, events);
    }
  }

  private spendAction(events: GameEvent[]): void {
    if (this.takeCrossing(events)) return;
    if (this.state.journey?.shop) leaveWithHand(this.world(),events);
    if (this.state.journey?.debt) checkBill(this.world(),events);
    this.updateExplored();
    this.state.actionsLeft -= 1;
    if (this.state.actionsLeft && !incapacitated(this.player(), this.state.turn)) return;
    this.state.actionsLeft = 0;
    this.advanceUntilReady(events);
  }

  /** Resolve forced passes atomically. Only the chosen command goes into the save and replay. */
  private advanceUntilReady(events: GameEvent[], justDescended = false): void {
    const player = this.player();
    while (this.state.status === "playing") {
      if (!justDescended) {
        for (const enemy of this.state.entities) {
          if (enemy.kind==="enemy" && enemy.poisonUntil) {
            if (enemy.poisonUntil>=this.state.turn) this.dealDamage(player,enemy,4,false,"毒",events);
            if (enemy.poisonUntil<=this.state.turn) delete enemy.poisonUntil;
          }
        }
        if (player.poisonUntil !== undefined) {
          if (player.poisonUntil >= this.state.turn) this.dealDamage(player, player, 2, false, "毒", events);
          if (player.poisonUntil <= this.state.turn) delete player.poisonUntil;
          if (this.state.status !== "playing") return;
        }
        this.enemyTurns(events);
        if (this.takeCrossing(events)) return;
        if (this.state.journey?.shop) {
          leaveWithHand(this.world(),events);
          if (this.state.journey.debt) checkBill(this.world(),events);
        }
        if (this.state.status !== "playing") return;
        this.spawnOverTime(events);
        const starving = this.digest(events);
        if (this.state.status !== "playing") return;
        if (!starving) this.regenerate(events);
        this.advanceTurn(events);
        if (this.state.journey?.shop) {
          faceMarket(this.world());
          detectHand(this.world(),events);
        }
      }
      justDescended = false;
      const { turn } = this.state;
      for (const actor of this.state.entities) {
        if (!actor.statuses) continue;
        for (const status of STATUS_TYPES) {
          const until = actor.statuses?.[status];
          if (until !== undefined && until < turn) this.endStatus(actor, status, "expired", events);
        }
      }
      this.state.actionsLeft = actionCount(player, turn);
      if (this.state.actionsLeft > 0) return;
      this.emit(events, { type: "TurnPassed", actorId: player.id, turn, reason: incapacitated(player, turn) ?? "slow" });
    }
  }

  /**
   * Lowers fullness by 1 every hungerTurns turns, and warns when it runs low. At 0 the player starves instead:
   * 1 HP is lost every turn and HP does not regenerate. Returns whether the player is starving.
   */
  private digest(events: GameEvent[]): boolean {
    if (this.scenario.floors[this.state.floor-1].peace) return false;
    const max = this.fullnessLimit;
    const fullness = this.state.fullness;
    if (max === undefined || fullness === undefined) return false;
    const player = this.player();
    if (fullness === 0) {
      this.starve(player, events);
      return true;
    }
    if (this.state.turn % ((this.playerDefinition.hungerTurns ?? DEFAULT_HUNGER_TURNS)*(wearing(this.state,"hunger")?2:1)) !== 0) return false;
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
    this.emit(events, { type: "FullnessChanged", previousValue, value, max: this.fullnessLimit ?? value, reason });
  }

  /**
   * Every spawnTurns turns on a floor, one enemy drawn from the floor's list appears on an empty tile out of the
   * player's sight, unless spawnCap enemies are already there or no such tile is left. It acts from the next turn.
   */
  private spawnOverTime(events: GameEvent[]): void {
    const floor = this.scenario.floors[this.state.floor - 1];
    const interval = floor.spawnTurns;
    if (floor.peace || !interval || floor.enemySpawns.length === 0) return;
    // Turns spent on this floor, counting the one now ending.
    const elapsed = this.state.turn - this.state.floorStartTurn + 1;
    if (elapsed % interval !== 0) return;
    const enemies = this.state.entities.filter((entity) => entity.kind === "enemy").length;
    if (enemies >= (floor.spawnCap ?? floor.enemies)) return;
    const visible = this.visibility();
    const positions = this.openPositions(this.player().position, SPAWN_MIN_DISTANCE).filter((position) => !visible[position.y][position.x]);
    if (positions.length === 0) return;
    const definitionId = pickSpawn(floor.enemySpawns, this.randomInt(totalWeight(floor.enemySpawns), "spawn", events));
    if (this.state.journey?.banished?.includes(Number(definitionId.slice(-3)))) return;
    const at = positions[this.randomInt(positions.length, "spawn:position", events)];
    const enemy = this.instantiate(definitionId, at);
    this.state.entities.push(enemy);
    this.emit(events, { type: "EntitySpawned", entityId: enemy.id, definitionId, at: { ...at } });
  }

  private advanceTurn(events: GameEvent[]): void {
    const previousTurn = this.state.turn;
    this.state.turn += 1;
    this.emit(events, { type: "TurnAdvanced", from: previousTurn, to: this.state.turn });
    if (this.state.journey) {
      const blind=this.state.journey.blindUntil;
      expireForms(this.world(),events);
      if (blind && !this.state.journey.blindUntil) this.updateExplored();
    }
  }

  private regenerate(events: GameEvent[]): void {
    const interval = this.playerDefinition.regen ?? 0;
    const player = this.player();
    if (interval <= 0 || !player.stats || player.stats.hp >= player.stats.maxHp || this.state.turn % interval !== 0) return;
    this.writeStat(player, "hp", Math.min(player.stats.maxHp,player.stats.hp + 1+trait(this.playerDefinition,"vigor")), "regen", events);
  }

  private combatPower(): CombatPower {
    const player = this.player();
    return { attack: this.attackPower(player), defense: this.defensePower(player), critical: this.criticalChance(player) };
  }

  private attackPower(entity: EntityInstance): number {
    const weapon = entity.kind === "player" ? this.state.equipment.weapon : undefined;
    const hero = this.playerDefinition;
    const bonus = entity.kind === "player" ? trait(hero,"force")+
      (entity.stats && entity.stats.hp*2<=entity.stats.maxHp ? trait(hero,"frenzy") : 0)+this.formBonus("attack") : 0;
    const base=(entity.stats?.attack ?? 0) + (weapon ? (weapon.attack ?? 0) + weapon.plus : 0)+bonus;
    if (entity.kind!=="player") return base;
    const force=wearing(this.state,"force") ? 3 : 0;
    return Math.max(0,base+force-(this.state.journey?.strengthLoss??0));
  }

  private formBonus(stat:"attack"|"defense"):number {
    const no = this.state.journey?.form;
    if (!no) return 0;
    const monster = this.catalog.entities.get(idOf("enemy",no));
    return Math.max(1,Math.min(15,Math.ceil((monster?.stats?.[stat] ?? 0)/3)));
  }

  private defensePower(entity: EntityInstance): number {
    const armor = entity.kind === "player" ? this.state.equipment.armor : undefined;
    const spec = this.state.journey && this.catalog.entities.get(entity.definitionId)?.monster;
    const bonus = entity.kind==="player" ? trait(this.playerDefinition,"guard")+this.formBonus("defense") :
      spec?.ability==="guard" && (entity.sealedUntil??0)<this.state.turn ? spec.power : 0;
    return (entity.stats?.defense ?? 0) + (armor ? (armor.defense ?? 0) + armor.plus : 0)+bonus;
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
    if (attacker.kind === "enemy") return Math.max(0,enemyHitChance(this.catalog.entities.get(attacker.definitionId))-
      (defender.kind==="player" ? trait(this.playerDefinition,"dance") : 0));
    if (defender.kind === "enemy") return Math.min(100,playerHitChance(this.catalog.entities.get(defender.definitionId))+
      (wearing(this.state,"aim") ? 15 : 0));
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
    const { min, max } = strikeRange(this.attackPower(attacker), this.defensePower(defender));
    let damage = min === max ? min : min + this.randomInt(max - min + 1, "damage", events);
    const critical = this.randomInt(100, "critical", events) < this.criticalChance(attacker);
    if (critical) damage = criticalDamage(damage);
    const element = attacker.kind === "player" ? this.playerForm()?.element ?? this.state.equipment.weapon?.element :
      this.catalog.entities.get(attacker.definitionId)?.monster?.element;
    const hero = attacker.kind==="player";
    const weapon = hero && !this.state.journey?.form ? this.state.equipment.weapon : undefined;
    const monster = this.catalog.entities.get(defender.definitionId)?.monster;
    if ((monster?.undead && bears(weapon,"undead")) || quarry(weapon).some(n=>sameFamily(this.world(),n,defender))) damage *= 2;
    if (defender.kind==="player" && wearing(this.state,"guard")) damage=Math.max(1, damage-2);
    const hp=defender.stats.hp;
    this.dealDamage(attacker, defender, Math.max(1, damage), critical, attacker.name, events,undefined,element,hero && bears(weapon,"butcher") ? "weapon" : undefined);
    if (this.state.status!=="playing") return;
    const loss=hp-defender.stats.hp;
    if (hero) {
      const w=this.world();
      if (bears(weapon,"drain") && loss) {
        const old=attacker.stats.hp;
        w.heal(attacker,Math.max(1,Math.floor(loss/4)),"drain",events);
        if (attacker.stats.hp>old) w.say("吸血でHPを"+(attacker.stats.hp-old)+"回復した。",events,"loot");
      }
      if (bears(weapon,"venom") && defender.stats.hp) this.poison(defender,events);
      if (bears(weapon,"quick") && this.randomInt(100,"quick",events)<15) this.applyStatus(attacker,"haste",2,"quick",events);
      if (this.state.journey?.hexNext) {
        if (defender.stats.hp) this.applyStatus(defender,"confuse",this.state.journey.hexNext,"hex",events);
        delete this.state.journey.hexNext;
      }
      equippedTrigger(w,"hit",events,defender);
    } else if (defender.kind==="player" && attacker.stats.hp && loss && wearing(this.state,"thorns")) {
      this.dealDamage(defender,attacker,Math.max(1,Math.floor(loss/3)),false,"棘の反撃",events);
    }
  }

  private poison(enemy:EntityInstance, events:GameEvent[]) {
    enemy.poisonUntil=this.state.turn+2;
    this.world().say(enemy.name+"に毒が回った！",events,"combat",enemy);
  }

  private makeMeat(target:EntityInstance, events:GameEvent[]) {
    if (!target.stats?.hp || target.id===this.state.journey?.bossId || !target.definitionId.startsWith("enemy-")) {
      this.world().say("この相手は肉にできない。",events);
      return;
    }
    this.dealDamage(this.player(),target,target.stats.hp,false,"肉化",events,undefined,undefined,"staff");
  }

  private playerForm() {
    const form = this.state.journey?.form;
    return form ? this.catalog.entities.get(idOf("enemy",form))?.monster : undefined;
  }

  private dealDamage(
    attacker: EntityInstance,
    defender: EntityInstance,
    amount: number,
    critical: boolean,
    sourceName: string,
    events: GameEvent[],
    source?: "throw",
    element?: Element,
    meat?: "weapon"|"staff",
  ): void {
    if (!defender.stats?.hp || this.state.status!=="playing") return;
    const playerHit = defender.kind==="player";
    const defenderType = playerHit ? this.playerForm() : this.catalog.entities.get(defender.definitionId)?.monster;
    const armor = playerHit ? this.state.equipment.armor?.element : undefined;
    const ratio = this.beforeRooms ? previousAffinity(element,defenderType,armor,this.beforeMarket) :
      this.beforePhases ? roomsRatio(element,defenderType?.element ?? armor) : affinity(element,defenderType,armor);
    if (element) {
      amount = elementalDamage(amount,ratio);
      const text=ratio>1?"・弱点":ratio<1?"・軽減":"";
      const label = this.beforeRooms ? previousLabel(element,ratio,this.beforeMarket) :
        (this.beforePhases ? roomsName(element) : ELEMENTS[element])+text+(ratio!==1 ? "×"+factor(ratio):"");
      sourceName += "【"+label+"】";
    }
    if (!playerHit && amount > 0 && attacker.kind === "player" && defender.definitionId.startsWith("player-")) {
      retaliate(this.world(), defender, events);
    }
    if (playerHit && defender.stats.hp === defender.stats.maxHp && defender.stats.hp>1 && amount>=defender.stats.hp && wearing(this.state,"sturdy")) {
      amount=defender.stats.hp-1;
      this.world().say("踏ん張りの印で一命を取り留めた。",events,"loot");
    }
    defender.stats.hp = Math.max(0, defender.stats.hp - amount);
    this.emit(events, {
      type: "DamageDealt",
      ...(source && { source }),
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
    if (amount > 0 && defender.statuses?.paralyze) this.endStatus(defender, "paralyze", "damage", events);
    if (defender.stats.hp > 0) {
      // Magical and ranged attacks can also activate a shield. Reflected damage is
      // dealt by the player, so it can never start another guard trigger.
      if (amount > 0 && defender.kind === "player" && attacker.kind === "enemy") {
        equippedTrigger(this.world(), "guard", events, attacker);
      }
      return;
    }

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
    const j = this.state.journey;
    if (j) {
      if (j.bossId === defender.id) {
        delete j.bossId;
        this.world().say("階段の封印が解けた！",events,"victory",defender);
      }
      if (j.stolen?.thief === defender.id) {
        const at = landingCell(defender.position,(a,b)=>this.canStep(a,b),p=>!reserved(j,p) && !this.itemAt(p) && !isExit(this.tileAt(p),this.scenario.goalTileId));
        if (at) this.placeItem(j.stolen.item,at,events);
        delete j.stolen;
      }
      if (attacker.kind==="player" && (this.beforeFolio || defender.definitionId.startsWith("enemy-"))) j.gold += Math.min(50,2+(defender.exp ?? 0));
    }
    const drop = this.catalog.entities.get(defender.definitionId)?.drop;
    const carcass = meat && defender.definitionId.startsWith("enemy-") && (meat==="staff" || this.randomInt(100,"carve",events)<35)
      ? this.catalog.pack.entities.find(d=>d.item?.program?.includes("/shape/") && d.item.sourceNo)?.id : undefined;
    if (carcass) this.leaveDrop(defender,{itemId:carcass,chance:100},events,true);
    else if (drop) this.leaveDrop(defender, drop, events);
    if (attacker.kind === "player") {
      this.state.progress.kills += 1;
      this.gainExperience(attacker, defender.exp ?? 0, events);
    }
  }

  /** If another item or the stairs are in the way, loot lands on the nearest free tile. */
  private leaveDrop(enemy: EntityInstance, drop: EnemyDrop, events: GameEvent[], guaranteed=false): void {
    const spec = this.state.journey && this.catalog.entities.get(enemy.definitionId)?.monster;
    const chance = Math.min(100,(this.scenario.floors[this.state.floor - 1].dropRate ?? drop.chance)+trait(this.playerDefinition,"luck")+(wearing(this.state,"lucky")?10:0));
    if (!guaranteed && this.randomInt(100, `drop:${enemy.id}`, events) >= chance) return;
    const vacant = (at: Position) => !reserved(this.state.journey,at) && !this.resident(at) && !this.itemAt(at) && !isExit(this.tileAt(at),this.scenario.goalTileId);
    if (this.legacy && !vacant(enemy.position)) return;
    const cell = landingCell(enemy.position, (from, to) => this.canStep(from, to), vacant);
    if (!cell) return;
    const meat = !guaranteed && spec?.flesh && this.randomInt(100,"flesh:"+enemy.id,events)<25 ? idOf("item",spec.flesh) : undefined;
    const item = this.instantiate(meat ?? drop.itemId, cell);
    if (item.item?.sourceNo) {
      item.item.sourceNo = Number(enemy.definitionId.slice(-3));
      item.name = resolveName(this.catalog,this.catalog.entities.get(item.definitionId)!,item.item.sourceNo);
    }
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
    while (progress.exp >= progress.expToNext) {
      const growth = this.playerDefinition.growth ?? { hp: 0, attack: 0, defense: 0 };
      progress.exp -= progress.expToNext;
      progress.level += 1;
      progress.expToNext = experienceForLevel(progress.level);
      const reason = `level:${progress.level}`;
      this.writeStat(player, "maxHp", player.stats.maxHp + growth.hp, reason, events);
      this.writeStat(player, "hp", Math.min(player.stats.maxHp, player.stats.hp + growth.hp), reason, events);
      this.writeStat(player, "attack", player.stats.attack + growth.attack, reason, events);
      this.writeStat(player, "defense", player.stats.defense + growth.defense, reason, events);
      promote(this.world(),events);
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
      const actor = this.state.entities.find(entity => entity.id === enemyId);
      if (!actor) continue;
      const actions = actionCount(actor, this.state.turn);
      for (let action = 0; action < actions; action += 1) {
        const enemy = this.state.entities.find((entity) => entity.id === enemyId);
        if (!enemy) break;
        const before = enemy.position;
        this.enemyAct(enemy, events);
        if (this.crossing) return;
        if (before !== enemy.position) this.stepTerrain(enemy, events);
        if (this.state.journey?.traps.length && before!==enemy.position && enemy.stats?.hp) stepTrap(this.world(),enemy,events);
        if (this.state.status !== "playing") return;
      }
    }
  }

  private enemyAttack(enemy: EntityInstance, target: EntityInstance, events: GameEvent[]): void {
    const ward=this.state.journey?.sanctuary;
    if (target.kind==="player" && ((ward && positionsEqual(target.position,ward)) || this.itemAt(target.position)?.item?.program?.includes("/sanctuary/"))) {
      this.world().say("聖域が攻撃を阻んだ。",events,"loot");
      return;
    }
    const direction = directionToward(enemy.position, target.position) ?? enemy.facing;
    enemy.facing = direction;
    const hit = this.rollHit(enemy, target, events);
    this.emit(events, {
      type: "AttackMade", attackerId: enemy.id, direction, at: { ...target.position },
      outcome: hit ? "hit" : "evaded", defenderId: target.id,
    });
    if (target.kind === "player") this.face(target, directionToward(target.position, enemy.position) ?? target.facing, events);
    if (hit) this.strike(enemy, target, events);
    else this.logMiss(enemy, target, events);
  }

  private invokeEnemy(enemy:EntityInstance,events:GameEvent[]):boolean {
    const spec = this.state.journey && this.catalog.entities.get(enemy.definitionId)?.monster;
    if ((enemy.sealedUntil??0)>=this.state.turn) return false;
    return spec?.ability ? enemyTalent(this.world(),enemy,spec,events) : false;
  }

  private enemyAct(enemy: EntityInstance, events: GameEvent[]): void {
    const player = this.player();
    if ((enemy.fearUntil??0)>=this.state.turn) {
      const distance=chebyshevDistance(player.position,enemy.position);
      const options=DIRECTIONS.map(d=>({x:enemy.position.x+DIRECTION_DELTAS[d].x,y:enemy.position.y+DIRECTION_DELTAS[d].y}))
        .filter(p=>this.canStep(enemy.position,p) && !this.blockingEntityAt(p) && !this.resident(p) && chebyshevDistance(player.position,p)>distance);
      if (options.length) this.moveEntity(enemy,options[this.randomInt(options.length,"dread",events)],events);
      return;
    }
    if (active(enemy, "confuse", this.state.turn)) {
      const delta = DIRECTION_DELTAS[this.confusedDirection(enemy, events)];
      const to = { x: enemy.position.x + delta.x, y: enemy.position.y + delta.y };
      if (!this.canStep(enemy.position, to)) return;
      const target = this.blockingEntityAt(to);
      if (target) this.enemyAttack(enemy, target, events);
      else this.moveEntity(enemy, to, events);
      return;
    }
    if (chebyshevDistance(enemy.position, player.position) === 1 && this.canStep(enemy.position, player.position)) {
      if (this.invokeEnemy(enemy,events)) return;
      this.enemyAttack(enemy, player, events);
      return;
    }
    const j = this.state.journey;
    const spec = j && this.catalog.entities.get(enemy.definitionId)?.monster;
    const dist = chebyshevDistance(player.position,enemy.position);
    // Ring the stair seal: even a wandering or teleporting guardian has a way back.
    const answering = enemy.id === j?.bossId && this.onStairs();
    if (answering) enemy.target = { ...player.position };
    else if (j?.lure && spec?.ability!=="sense" && chebyshevDistance(enemy.position,j.lure)<=12) {
      enemy.target = {x:j.lure.x,y:j.lure.y};
      if (positionsEqual(enemy.position,j.lure)) return;
    } else {
      if (this.invokeEnemy(enemy,events)) return;
      if (spec?.ability==="hide" && dist>3) return;
      if ((j?.wanted && enemy.definitionId.startsWith("player-")) ||
        (!j?.silenceUntil && !wearing(this.state,"quiet") && (this.canSee(enemy.position, player.position) || (spec?.ability==="sense" && dist<=12)))) {
        enemy.target = { ...player.position };
      }
    }
    if (!answering && enemy.ai === "wander") {
      this.randomStep(enemy, events);
      return;
    }
    if (enemy.target) {
      const step = findFirstStep(
        enemy.position,
        enemy.target,
        (from, to) => this.canStep(from, to),
        (position) => !this.blockingEntityAt(position) && (answering || !this.resident(position)),
        answering ? this.state.map.width * this.state.map.height : undefined,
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
    const resident = this.resident(to);
    if (resident) {
      // A guardian following the stair call may have to pass a stationary traveller.
      if (resident.facing || this.state.journey?.bossId !== entity.id) return;
      Object.assign(resident, from);
    }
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

  /** Projectiles and thrown actors share a collision mask, including diagonal corners. */
  private canFly(from: Position, to: Position): boolean {
    return clearStep(from, to, cell => !lockedAway(this.state.journey, cell) && !blocksFlight(this.tileAt(cell)));
  }

  private canStep(from: Position, to: Position): boolean {
    return clearStep(from, to, (cell) => !this.isBlockedTile(cell));
  }

  private canSee(from: Position, to: Position): boolean {
    if (this.state.journey?.blindUntil && positionsEqual(from,this.player().position) &&
        !this.scenario.floors[this.state.floor-1].peace && chebyshevDistance(from,to)>1) return false;
    return isWithinRadius(from, to, SIGHT_RADIUS) && hasLineOfSight(from, to, (position) => this.opaque(position));
  }

  /** New floors and restored checkpoints get fresh terrain objects, even if their map ids match. */
  private sightCell(): number {
    const { map } = this.state;
    if (map !== this.sightMap) {
      this.sightMap = map;
      this.lastSight = undefined;
      this.seenFrom.clear();
    }
    const { x, y } = this.player().position;
    return y * map.width + x + (this.state.journey?.blindUntil ? map.width*map.height : 0);
  }

  private visibility(): boolean[][] {
    const cell = this.sightCell();
    if (cell === this.lastSight?.cell) return this.lastSight.visible;
    const { map } = this.state;
    const visible = this.scenario.floors[this.state.floor-1].peace ?
      Array.from({length:map.height},()=>Array<boolean>(map.width).fill(true)) :
      computeVisibility(map.width, map.height, this.player().position, this.state.journey?.blindUntil?1:SIGHT_RADIUS, position =>
      this.opaque(position),
    );
    this.lastSight = { cell, visible };
    return visible;
  }

  private updateExplored(): void {
    // Replaying long runs revisits many cells. Exploring the same sight twice cannot add new tiles.
    const cell = this.sightCell();
    if (this.seenFrom.has(cell) && this.state.explored[this.player().position.y]?.[this.player().position.x]==="1") return;
    if (this.seenFrom.has(cell)) this.seenFrom.clear();
    this.seenFrom.add(cell);
    const visible = this.visibility();
    const { explored } = this.state;
    for (const [y, row] of visible.entries()) {
      if (!row.some((seen, x) => seen && explored[y][x] !== "1")) continue;
      explored[y] = Array.from(explored[y], (old, x) => row[x] ? "1" : old).join("");
    }
  }

  private entrance?: { map: FloorMap; cells: Set<string> };

  /** Fixed layouts may have decorative islands. A warp or a boss must never strand a run there. */
  private reachable(p: Position): boolean {
    const { map } = this.state;
    // Generated rooms are connected, but the sealed reward vault is not.
    if (map.rooms.length) return this.beforeRooms || !lockedAway(this.state.journey,p);
    if (map !== this.entrance?.map) {
      this.entrance = { map, cells: reachableCells(map.playerStart, cell => !this.isBlockedTile(cell)) };
    }
    return this.entrance.cells.has(`${p.x},${p.y}`);
  }

  /** Walkable, empty cells that are not goal tiles and are at least minDistance steps from a position. */
  private openPositions(awayFrom: Position, minDistance: number, room?: Stall): Position[] {
    const occupied = new Set(this.state.entities.map((entity) => `${entity.position.x},${entity.position.y}`));
    if (!this.classic) for (const p of this.state.journey?.people ?? []) occupied.add(`${p.x},${p.y}`);
    const positions: Position[] = [];
    const { map } = this.state;
    for (let y = 0; y < map.height; y += 1) {
      for (let x = 0; x < map.width; x += 1) {
        const tile = this.tileAt({ x, y });
        if (!tile || tile.blocks || isExit(tile, this.scenario.goalTileId) || isHazard(tile.terrain)) continue;
        if (Math.abs(x - awayFrom.x) + Math.abs(y - awayFrom.y) < minDistance) continue;
        const shop=room ?? this.state.journey?.shop;
        if (shop && (inside(shop,{x,y}) || (shop.doors ?? [shop.door]).some(d=>positionsEqual(d,{x,y})))) continue;
        if (occupied.has(`${x},${y}`) || !this.reachable({x,y})) continue;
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

  private opaque(position: Position): boolean {
    return lockedAway(this.state.journey, position) || blocksFlight(this.tileAt(position));
  }

  private isBlockedTile(position: Position): boolean {
    return lockedAway(this.state.journey,position) || (this.tileAt(position)?.blocks ?? true);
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
  const isLoose = (value: unknown) => isSlot(value) || value === "floor";
  const isLocation = (value: unknown) => isLoose(value) || value === "weapon" || value === "armor";
  switch (command?.type) {
    case "ChooseHero":
      if (Number.isInteger(command.no) && command.no >= 1 && command.no <= 255) return;
      break;
    case "NameItem":
      if (isLoose(command.source) && validNickname(command.name) &&
          (command.index === undefined || (isSlot(command.index) && command.index < MAX_STORAGE))) return;
      break;
    case "Reply":
      if (isSlot(command.index) && command.index < 8 && isSlot(command.line) && command.line >= 1 && command.line <= 32 &&
          isSlot(command.answer) && command.answer < 4) return;
      break;
    case "Visit":
      if (isSlot(command.index) && command.index < 8 && VISITS.includes(command.action) && isSlot(command.slot)) return;
      break;
    case "Lift":
    case "SetDown":
    case "BagHand":
    case "ThrowHand":
    case "HarvestTrap":
    case "BuyHand":
    case "ReturnHand":
    case "ReturnGoods":
    case "OpenDoor":
    case "FootMode":
    case "OpenCache":
    case "Imitate":
    case "Revert":
      return;
    case "UseStored":
      if(isLoose(command.container) && isSlot(command.index) && command.index<MAX_STORAGE &&
        (command.target===undefined||isLocation(command.target)) &&
        (command.material===undefined||(command.target!==undefined && isLocation(command.material)))) return;
      break;
    case "IdentifyItem":
    case "ImproveItem":
      if (isLoose(command.tool) && isLocation(command.target)) return;
      break;
    case "FuseItems":
      if (isLoose(command.tool) && isLocation(command.target) && isLocation(command.material)) return;
      break;
    case "StoreItem":
      if (isLoose(command.container) && isLocation(command.source)) return;
      break;
    case "TakeItem":
      if (isLoose(command.container) && isSlot(command.index) && command.index < MAX_STORAGE) return;
      break;
    case "MovePlayer":
    case "Turn":
      if (isDirection(command.direction)) return;
      break;
    case "Attack":
    case "Wait":
    case "Descend":
    case "SortBag":
    case "UseFloor":
    case "ThrowFloor":
      return;
    case "PickUp":
      if (command.to === undefined || isSlot(command.to)) return;
      break;
    case "MoveItem":
      if (isSlot(command.from) && isSlot(command.to)) return;
      break;
    case "UseItem":
    case "SelectAmmo":
    case "DropItem":
    case "Throw":
    case "ExchangeFloor":
      if (isSlot(command.slot)) return;
      break;
    case "Unequip":
      if (command.to !== undefined && !isSlot(command.to)) break;
      if (EQUIPMENT_SLOTS.includes(command.slot)) return;
      break;
    case "DropEquipment":
      if (EQUIPMENT_SLOTS.includes(command.slot)) return;
      break;
  }
  throw new Error(`Unsupported game command. Check its direction, equipment slot or bag slot (0 to ${MAX_BAG_SIZE - 1}).`);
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
    case "NameItem":
      return { type: command.type, source: command.source, name: command.name,
        ...(command.index !== undefined && { index: command.index }) };
    case "ChooseHero":
      return { type: command.type, no: command.no };
    case "Reply":
      return { type: command.type, index: command.index, line: command.line, answer: command.answer };
    case "Visit":
      return { type: command.type, index:command.index, action:command.action, slot:command.slot };
    case "MovePlayer":
    case "Turn":
      return { type: command.type, direction: command.direction };
    case "UseItem":
    case "SelectAmmo":
    case "DropItem":
    case "Throw":
    case "ExchangeFloor":
      return { type: command.type, slot: command.slot };
    case "DropEquipment":
      return { type: "DropEquipment", slot: command.slot };
    case "UseStored":
      return {type:command.type, container:command.container, index:command.index,
        ...(command.target!==undefined && {target:command.target}), ...(command.material!==undefined && {material:command.material})};
    case "IdentifyItem":
    case "ImproveItem":
      return { type: command.type, tool: command.tool, target: command.target };
    case "FuseItems":
      return { type: command.type, tool: command.tool, target: command.target, material: command.material };
    case "StoreItem":
      return { type: command.type, container: command.container, source: command.source };
    case "TakeItem":
      return { type: command.type, container: command.container, index: command.index };
    case "MoveItem":
      return { type: "MoveItem", from: command.from, to: command.to };
    case "PickUp":
      return { type: "PickUp", ...(command.to !== undefined && { to: command.to }) };
    case "Unequip":
      return { type: "Unequip", slot: command.slot, ...(command.to !== undefined && { to: command.to }) };
    default:
      return { type: command.type };
  }
}

function cloneEvent(event: GameEvent): GameEvent {
  return JSON.parse(JSON.stringify(event)) as GameEvent;
}

function cloneItemProperties<T extends ItemProperties>(item: T): T {
  return {
    ...item,
    ...(item.effect && { effect: { ...item.effect } }),
    ...(item.inlays && { inlays: [...item.inlays] }),
    ...(item.patterns && { patterns: [...item.patterns] }),
    ...(item.techniques && { techniques: [...item.techniques] }),
    ...(item.morePrey && { morePrey: [...item.morePrey] }),
    ...(item.contents && { contents: item.contents.map(cloneInventoryItem) }),
  };
}

function cloneEntity(entity: EntityInstance): EntityInstance {
  return {
    ...entity,
    position: { ...entity.position },
    stats: entity.stats && { ...entity.stats },
    item: entity.item && cloneItemProperties(entity.item),
    target: entity.target && { ...entity.target },
    ...(entity.statuses && { statuses: { ...entity.statuses } }),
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
  return { ...map, rooms: map.rooms.map(room => ({ ...room })), cells: map.cells.map((row) => [...row]), playerStart: { ...map.playerStart } };
}

function cloneState(state: SerializableGameState): SerializableGameState {
  return {
    floor: state.floor,
    ...(state.visits && { visits: structuredClone(state.visits) }),
    ...(state.journey && { journey: structuredClone(state.journey) }),
    map: cloneFloorMap(state.map),
    explored: [...state.explored],
    entities: state.entities.map(cloneEntity),
    inventory: state.inventory.map(cloneInventoryItem),
    ...(state.ammoId && { ammoId: state.ammoId }),
    ...(state.bagSlots && { bagSlots: [...state.bagSlots] }),
    equipment: cloneEquipment(state.equipment),
    progress: { ...state.progress },
    messages: state.messages.map(cloneMessage),
    nextMessageId: state.nextMessageId,
    nextEventId: state.nextEventId,
    nextEntitySerial: state.nextEntitySerial,
    turn: state.turn,
    actionsLeft: state.actionsLeft,
    ...(state.fullness !== undefined ? { fullness: state.fullness } : {}),
    ...(state.fullnessMax !== undefined && { fullnessMax: state.fullnessMax }),
    ...(state.identified && { identified: [...state.identified] }),
    ...(state.nicknames && { nicknames: { ...state.nicknames } }),
    floorStartTurn: state.floorStartTurn,
    status: state.status,
    random: { ...state.random },
  };
}
