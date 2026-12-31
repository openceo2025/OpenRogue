import { floorLinks } from "./floorTravel";
import { crossingBlock, linkOf, travelTo } from "./terrain";
import { affinity, elementalDamage, holyWater } from "./discovery";
import { bears, weaponReach } from "./armory";
import { incapacitated, isStatus } from "./status";
import { EFFECT_RULES } from "./itemRules";
import type { ContentCatalog } from "./content";
import { GameEngine } from "./GameEngine";
import { capacity, carriedItem, slotOfIndex, stackIndex, upgradedPlus, underfoot } from "./inventory";
import { visibleFlight } from "./throwing";
import { chebyshevDistance, clearStep, DIRECTION_DELTAS, DIRECTIONS, directionToward, findFirstStep } from "./geometry";
import { MAX_SESSION_COMMANDS, type GameCommand } from "./gameProtocol";
import type { Direction, EntityInstance, GameSnapshot, InventoryItem, Position, ScenarioDefinition } from "./types";

/**
 * A simple bot that plays a scenario, for balance checks and tests. It heals when hurt, eats when hungry,
 * equips better gear, faces and attacks adjacent enemies, swings at the air to let approaching enemies step
 * in, rests out of sight unless short of food (on the stairs too, before going down), picks up what it sees, and
 * otherwise heads for known stairs or the nearest unexplored area.
 */

/** Air swings at an enemy that stays where it is before the bot stops waiting for it to come closer. */
const MAX_AIR_SWINGS = 2;
/** Copies of an item other than food the bot carries before it leaves more behind. */
const MAX_COPIES = 2;

/** Commands in a row that did not advance the turn before the bot waits instead. */
const STALL_LIMIT = 12;
/** The fewest commands a run may take before it is called unfinished. */
export const DEFAULT_MAX_STEPS = 8000;
/** Commands allowed per floor, for scenarios long enough that the fewest is too few. */
const STEPS_PER_FLOOR = 1000;

/** The command limit for a scenario of this many floors. */
export function defaultMaxSteps(floors: number): number {
  return Math.min(MAX_SESSION_COMMANDS, Math.max(DEFAULT_MAX_STEPS, floors * STEPS_PER_FLOOR));
}

export interface FloorArrival {
  floor: number;
  turn: number;
  level: number;
  maxHp: number;
  /** Attack and defense with equipment. */
  attack: number;
  defense: number;
}

export interface BotRun {
  seed: number;
  status: GameSnapshot["status"];
  floor: number;
  level: number;
  turns: number;
  kills: number;
  attack: number;
  defense: number;
  /** Commands the bot sent, including ones that did not spend a turn. */
  commands: number;
  /** The turn, level, max HP, attack, and defense on arriving at each floor, the first included. */
  arrivals: FloorArrival[];
  /** What defeated the player when the run was lost: an enemy's name, "hunger", or "unknown". */
  defeatedBy?: string;
}

/** Plays one run of a scenario from a seed until it ends or `maxSteps` commands are sent. */
export function playRun(
  catalog: ContentCatalog,
  scenarioId: string,
  seed: number,
  maxSteps?: number,
  hero?: number,
): { engine: GameEngine; result: BotRun; clearedFloorDrops: number[] } {
  const scenario = catalog.scenarios.get(scenarioId);
  if (!scenario) throw new Error(`Scenario ${scenarioId} does not exist.`);
  const limit = Math.min(MAX_SESSION_COMMANDS, maxSteps ?? defaultMaxSteps(scenario.floors.length));
  const bot = new PlaytestBot(catalog, scenario.goalTileId, scenario);
  const engine = new GameEngine(catalog, scenarioId, { seed });
  if (hero !== undefined) {
    const {events} = engine.dispatch({type:"ChooseHero", no:hero});
    if (events.some(event=>event.type==="CommandIgnored")) {
      throw new Error("A chosen hero must have rank 1 and start on a court floor.");
    }
  }
  let snapshot = engine.snapshot();
  const arrival = (at: GameSnapshot): FloorArrival => ({
    floor: at.floor,
    turn: at.turn,
    level: at.progress.level,
    maxHp: at.player.stats?.maxHp ?? 0,
    attack: at.combat.attack,
    defense: at.combat.defense,
  });
  const arrivals: FloorArrival[] = [arrival(snapshot)];
  // Measure the reward for clearing a floor. Exclude empty rooms, starting loot,
  // additional spawns and items the player sets down.
  const clearedFloorDrops: number[] = [];
  const initialEnemies = () => new Set(snapshot.entities.filter(entity => entity.kind === "enemy").map(entity => entity.id));
  let original = initialEnemies();
  let defeated = 0;
  let drops = 0;
  let defeatedBy: string | undefined;
  let stalled = 0;
  let commands = hero === undefined ? 0 : 1;
  for (; commands < limit && snapshot.status === "playing"; commands += 1) {
    const turn = snapshot.turn;
    const before = snapshot;
    const { events, snapshot: after } = engine.dispatch(stalled >= STALL_LIMIT ? { type: "Wait" } : bot.choose(snapshot));
    snapshot = after;
    stalled = snapshot.turn === turn ? stalled + 1 : 0;
    if (original.size > 0) {
      for (const event of events) {
        if (event.type === "ActorDefeated" && original.has(event.actorId)) defeated++;
        if (event.type === "ItemDropped" && original.has(event.droppedById)) drops++;
      }
      if (defeated === original.size) {
        clearedFloorDrops.push(drops);
        original.clear();
      }
    }
    if (snapshot.floor !== before.floor) {
      arrivals.push(arrival(snapshot));
      original = initialEnemies();
      defeated = drops = 0;
    }
    const defeat = events.find((event) => event.type === "ActorDefeated" && event.actorId === snapshot.player.id);
    if (defeat?.type === "ActorDefeated") {
      const attackerId = defeat.defeatedByActorId;
      defeatedBy = attackerId
        ? (before.entities.find((entity) => entity.id === attackerId)?.name ?? attackerId)
        : snapshot.fullness?.value === 0
          ? "hunger"
          : "unknown";
    }
  }
  return {
    engine,
    clearedFloorDrops,
    result: {
      seed,
      status: snapshot.status,
      floor: snapshot.floor,
      level: snapshot.progress.level,
      turns: snapshot.turn,
      kills: snapshot.progress.kills,
      attack: snapshot.combat.attack,
      defense: snapshot.combat.defense,
      commands,
      arrivals,
      ...(defeatedBy === undefined ? {} : { defeatedBy }),
    },
  };
}

export class PlaytestBot {
  /** Where each enemy stood when the bot last swung at the air for it, and how many swings it has waited there. */
  private readonly airSwings = new Map<string, { floor: number; x: number; y: number; swings: number }>();
  /** The item the bot is walking to. */
  private itemTarget?: string;

  private readonly depth = new Map<number,number>([[0,0]]);
  constructor(
    private readonly catalog: ContentCatalog,
    private readonly goalTileId: string,
    scenario?: ScenarioDefinition,
  ) {
    if (!scenario) return;
    // A route can climb before it reaches the exit. Never pathfind to an
    // undiscovered tile, but rank visible passages by distance to the ending.
    const routes = floorLinks(catalog,scenario);
    for (const [to,depth] of this.depth)
      routes.forEach((edges,i) => {
        if (!this.depth.has(i+1) && edges.has(to)) this.depth.set(i+1,depth+1);
      });
  }

  private advances(from: number, to: number|undefined) {
    if (to === undefined || to === 0) return true;
    const before=this.depth.get(from), after=this.depth.get(to);
    if (before===undefined || after===undefined) return to>from;
    // Prefer normal stairs on a tie, without following a cycle back.
    return after<before || (after===before && to>from);
  }

  choose(snapshot: GameSnapshot): GameCommand {
    const player = snapshot.player;
    if (snapshot.journey?.form) return { type: "Revert" };
    const town = snapshot.journey?.area.peace || snapshot.journey?.area.court;
    const stats = player.stats;
    if (!stats) return { type: "Wait" };
    const blocked = (position: Position) => {
      const tileId = snapshot.map.cells[position.y]?.[position.x];
      return !tileId || this.catalog.tiles.get(tileId)?.blocks !== false;
    };
    const canStep = (from: Position, to: Position) => clearStep(from, to, (cell) => !blocked(cell));
    const enter = (from: Position, to: Position) => canStep(from,to) &&
      !snapshot.journey?.people.some(p=>(town || p.facing) && p.x===to.x && p.y===to.y);
    // Only what stands next to the player blocks a path: farther enemies move, may be out of sight, and are fought on the way.
    const occupied = (position: Position) =>
      chebyshevDistance(position, player.position) === 1 &&
      snapshot.entities.some(
        (entity) => entity.blocks && entity.kind !== "player" && entity.position.x === position.x && entity.position.y === position.y,
      );
    const slotOf = (test: (item: InventoryItem) => boolean): number => slotOfIndex(snapshot, snapshot.inventory.findIndex(test));
    const stored = snapshot.inventory.flatMap(item => item.contents ?? []);
    const copies = (definitionId: string) => snapshot.inventory.filter(item => item.definitionId === definitionId).length
      + stored.filter(item => item.definitionId === definitionId).length;
    const storeSpare = (): GameCommand | undefined => {
      const container = slotOf(item => capacity(item) > (item.contents?.length ?? 0));
      if (container < 0) return;
      const source = slotOf(item => !capacity(item) && item.effect?.type !== "food" && item.effect?.type !== "heal"
        && (copies(item.definitionId) > 1 || item.category === "herb" || item.category === "scroll"));
      if (source >= 0) return { type: "StoreItem", container, source };
    };
    const use = (types: string[]): GameCommand | undefined => {
      const suitable = (item: InventoryItem) => !!item.effect && types.includes(item.effect.type);
      const slot = slotOf(suitable);
      if (slot >= 0) return { type: "UseItem", slot };
      if (!stored.some(suitable)) return;
      const index = snapshot.inventory.findIndex(item => item.contents?.some(suitable));
      return { type: "UseStored", container: slotOfIndex(snapshot, index), index: snapshot.inventory[index].contents!.findIndex(suitable) };
    };
    const bonus = (item: InventoryItem | undefined, stat: "attack" | "defense") => (item ? (item[stat] ?? 0) + item.plus : -1);
    const visibleEnemies = snapshot.entities.filter(
      (entity) => entity.kind === "enemy" && snapshot.visible[entity.position.y][entity.position.x] === "1",
    );
    // A peaceful resident stops the shot. Never aim at them to reach a monster behind them.
    const enemyInLine = (dir: Direction) => {
      const target = visibleFlight(snapshot, dir).target;
      return target?.kind === "enemy" ? target : undefined;
    };
    const clearFront = (enemy: EntityInstance) => {
      if (!snapshot.journey?.people.length) return true;
      const dir = directionToward(player.position, enemy.position);
      if (!dir) return false;
      const delta = DIRECTION_DELTAS[dir];
      return !snapshot.journey.people.some(p => p.x === player.position.x + delta.x && p.y === player.position.y + delta.y);
    };
    const adjacent = visibleEnemies.filter(
      (enemy) => chebyshevDistance(enemy.position, player.position) === 1 && canStep(player.position, enemy.position),
    );
    const health = stats.hp / stats.maxHp;
    const fullness = snapshot.fullness;
    const starving = fullness?.value === 0;
    // Resting costs food, so with little left and none in the bag, rest only when badly hurt.
    const hungry = fullness !== undefined && fullness.value <= fullness.max * 0.3 && slotOf((item) => item.effect?.type === "food") === -1;
    const restUnder = hungry ? 0.3 : 0.55;

    const trip = snapshot.journey;
    if (trip) {
      const i = trip.people.findIndex((person,i)=>!person.helped &&
        ["king","healer","lost"].includes(trip.local[i].role) && chebyshevDistance(player.position,person)<=1 &&
        canStep(player.position,person) && (trip.local[i].role!=="lost" || snapshot.inventory.length<snapshot.bagSize));
      if (i>=0 && !visibleEnemies.length) return {type:"Visit",index:i,action:"talk",slot:0};
      const speaker = trip.people.findIndex((p,k) => p.helped && trip.local[k].answers?.length &&
        chebyshevDistance(player.position,p)<=1 && canStep(player.position,p));
      if (speaker >= 0 && snapshot.inventory.length < snapshot.bagSize && !visibleEnemies.length)
        return {type:"Reply", index:speaker, line:trip.local[speaker].line!, answer:0};
      const canUnlock = trip.lockpick || snapshot.inventory.some(item=>item.definitionId==="item-"+String(trip.area.key).padStart(3,"0"));
      if (canUnlock && trip.cache && !trip.opened && chebyshevDistance(player.position,trip.cache)<=1 && canStep(player.position,trip.cache)
        && (!trip.lockpick || snapshot.inventory.length<snapshot.bagSize)) return {type:"OpenCache"};
      const hungryHere = fullness && fullness.value < fullness.max*.6;
      if (hungryHere && !trip.shop?.goods.some(g=>g.x===player.position.x && g.y===player.position.y) &&
          underfoot(snapshot)?.effect?.type==="food") return {type:"UseFloor"};
      if (hungryHere && !visibleEnemies.length) {
        const meat = slotOf(item=>!!item.program?.includes("/eat/"));
        if (meat>=0) return {type:"UseItem",slot:meat};
      }
      // Leave room for food rather than hoarding optional keys and devices indefinitely.
      if (!visibleEnemies.length && snapshot.inventory.length>=snapshot.bagSize-1 && !underfoot(snapshot) && !snapshot.onStairs) {
        // Keep the first appraisal bag: wanted() would otherwise fetch it again after every drop.
        const spare = slotOf(item=>item.group==="key" || item.group==="device" ||
          (item.group==="accessory" && !!trip.accessory && item.id!==trip.accessory) ||
          (item.group==="storage" && !item.contents?.length &&
            (item.storage!=="identify" || copies(item.definitionId)>1)));
        if (spare>=0) return {type:"DropItem",slot:spare};
      }
      if (!trip.accessory) {
        const accessory = slotOf(item=>item.group==="accessory");
        if (accessory>=0) return {type:"UseItem",slot:accessory};
      }
    }

    // Take the stairs at once, unless it is quiet enough to rest before the next floor.
    if (snapshot.onStairs && !trip?.bossId && !snapshot.stairBlock &&
        this.advances(snapshot.floor,snapshot.stairTarget)) {
      if (health >= restUnder || visibleEnemies.length > 0 || starving) return { type: "Descend" };
      return { type: "Wait" };
    }

    if (fullness && (starving || (fullness.value <= fullness.max / 5 && adjacent.length === 0))) {
      const food = use(["food"]);
      if (food) return food;
    }
    if (health < 0.4) {
      const heal = use(["heal"]);
      if (heal) return heal;
      if (health < 0.25 && adjacent.length > 0) {
        const escape = use(["teleport"]);
        if (escape) return escape;
      }
    }
    // Swapping gear is free. Compare both types against the same visible threat,
    // and keep the equipped item on ties so a free turn cannot cause a loop.
    const threat = adjacent[0] ?? visibleEnemies.find(e=>chebyshevDistance(e.position,player.position)<=2);
    const monster = threat && this.catalog.entities.get(threat.definitionId)?.monster;
    for (const kind of ["weapon","armor"] as const) {
      const current = snapshot.equipment[kind];
      if (current?.cursed) continue;
      const stat = kind==="weapon" ? "attack" : "defense";
      const score = (gear?:InventoryItem) => {
        const value = bonus(gear,stat);
        if (!gear || !threat?.stats || !monster) return value;
        const power = snapshot.combat[stat] - Math.max(0,bonus(current,stat)) + value;
        if (kind==="armor") {
          const hurt = Math.max(1,threat.stats.attack-power-(bears(gear,"guard")?2:0));
          return -elementalDamage(hurt,affinity(monster.element,undefined,gear.element));
        }
        const attack = Math.max(1,power-threat.stats.defense) * (monster.undead && bears(gear,"undead") ? 2 : 1);
        return elementalDamage(attack,affinity(gear.element,monster));
      };
      const best = current ? score(current) : -Infinity;
      const slot = slotOf(item=>item.category===kind && !item.cursed && score(item)>best);
      if (slot>=0) return {type:"UseItem",slot};
    }
    if (!visibleEnemies.length) {
      const toolIndex = snapshot.inventory.findIndex(item => item.effect?.type === "fuse");
      if (toolIndex >= 0) {
        const seal = snapshot.inventory[toolIndex];
        for (const target of ["armor", "weapon"] as const) {
          const base = snapshot.equipment[target];
          if (!base) continue;
          const material = slotOf(item => upgradedPlus(seal, base, item) !== undefined);
          if (material >= 0) return { type: "FuseItems", tool: slotOfIndex(snapshot, toolIndex), target, material };
        }
      }
    }
    const boost = use([
      "attackUp",
      "defenseUp",
      "maxHpUp",
      ...(snapshot.equipment.weapon ? ["weaponUp"] : []),
      ...(snapshot.equipment.armor ? ["armorUp"] : []),
    ]);
    if (boost) return boost;
    if (visibleEnemies.length >= 2 || (adjacent.length > 0 && health < 0.5)) {
      const blast = use(["blast"]);
      if (blast) return blast;
    }
    if (visibleEnemies.length >= 2) {
      const scroll = slotOf(item => item.category === "scroll" && !!item.effect && isStatus(item.effect.type)
        && !!EFFECT_RULES[item.effect.type].harmful);
      if (scroll !== -1) return { type: "UseItem", slot: scroll };
    }
    if (health < 0.5 && visibleEnemies.length) {
      if (adjacent.length && !player.statuses?.haste) {
        const haste = use(["haste"]);
        if (haste) return haste;
      }
      const herb = slotOf(item => item.category === "herb" && !!item.effect && !!EFFECT_RULES[item.effect.type].harmful);
      if (herb !== -1) {
        const direction = [player.facing, ...DIRECTIONS].find(dir => {
          const target = enemyInLine(dir);
          return target && !incapacitated(target, snapshot.turn);
        });
        if (direction) return direction === player.facing ? { type: "Throw", slot: herb } : { type: "Turn", direction };
      }
    }
    if (visibleEnemies.length) {
      const water = slotOf(holyWater);
      if (water >= 0) {
        const direction = [player.facing,...DIRECTIONS].find(dir=>{
          const target=enemyInLine(dir);
          return target && this.catalog.entities.get(target.definitionId)?.monster?.undead;
        });
        if (direction) return direction===player.facing ? {type:"Throw",slot:water} : {type:"Turn",direction};
      }
      const wand = slotOf(item=>item.group==="staff" && !!item.program?.includes("use/line/damage/"));
      if (wand>=0 && (health < .6 || !adjacent.length)) {
        const direction = [player.facing,...DIRECTIONS].find(enemyInLine);
        if (direction) return direction===player.facing ? {type:"UseItem",slot:wand} : {type:"Turn",direction};
      }
    }
    if (adjacent.length > 0) {
      const target = adjacent.reduce((weakest, enemy) => ((enemy.stats?.hp ?? 0) < (weakest.stats?.hp ?? 0) ? enemy : weakest));
      return faceAndAttack(player, target);
    }
    if (visibleEnemies.length && weaponReach(snapshot.equipment.weapon).includes("spear")) {
      const lined=visibleEnemies.find(enemy=>{
        const {x,y}=enemy.position;
        const mid={x:(x+player.position.x)/2,y:(y+player.position.y)/2};
        return chebyshevDistance(enemy.position,player.position)===2 && Number.isInteger(mid.x) && Number.isInteger(mid.y)
          && clearFront(enemy) && canStep(player.position,mid) && canStep(mid,enemy.position);
      });
      if (lined) return faceAndAttack(player,lined);
    }
    const ammo = slotOf((item) => item.category === "ammo");
    if (ammo !== -1 && visibleEnemies.length) {
      const direction = [player.facing, ...DIRECTIONS].find(enemyInLine);
      if (direction) return direction === player.facing ? { type: "Throw", slot: ammo } : { type: "Turn", direction };
    }
    // An enemy that cannot see the player, such as one behind a corner, never steps in, so stop waiting for it.
    const approaching = visibleEnemies.find(
      (enemy) =>
        enemy.ai !== "wander" && !incapacitated(enemy, snapshot.turn) && chebyshevDistance(enemy.position, player.position) === 2 && clearFront(enemy) && !this.holdsStill(snapshot.floor, enemy),
    );
    if (approaching && health >= 0.5) {
      const command = faceAndAttack(player, approaching);
      if (command.type === "Attack") this.noteAirSwing(snapshot.floor, approaching);
      return command;
    }
    if (health < restUnder && visibleEnemies.length === 0 && !starving) return { type: "Wait" };
    // Discoveries use only the same hints as the bag. Never look up a hidden item by its row.
    if (!visibleEnemies.length && !starving) {
      const unknown = slotOf(item=>!!item.unknown);
      if (unknown>=0) {
        const tool = slotOf(item=>item.effect?.type==="identify");
        if (tool>=0) return {type:"IdentifyItem",tool,target:unknown};
        const pouch = slotOf(item=>item.storage==="identify" && capacity(item)>(item.contents?.length??0));
        if (pouch>=0) return {type:"StoreItem",container:pouch,source:unknown};
        // Try a potion or scroll somewhere quiet, away from an encounter.
        const experiment = slotOf(item=>!!item.unknown && (item.category==="scroll" || item.category==="herb"));
        if (experiment>=0 && health>=.65) return {type:"UseItem",slot:experiment};
      }
    }
    const reveal = use(["reveal"]);
    if (reveal) return reveal;

    // Pick up what is in sight: better gear, food, and other items while fewer than MAX_COPIES of them are carried.
    // When the bag is full, make room by dropping worse gear or an extra copy, which the bot then leaves alone.
    const fitsStack = (entity: EntityInstance) => entity.item?.category === "ammo" && stackIndex(snapshot, carriedItem(entity)) >= 0;
    const wanted = (entity: EntityInstance) => {
      if (trip?.shop?.goods.some(g=>g.id===entity.id)) return false;
      const item = entity.item;
      if (fitsStack(entity)) return true;
      if (trip && item) {
        if (item.group==="storage") return item.storage==="identify" && !copies(entity.definitionId);
        if (item.group==="key" || item.group==="device") return false;
        if (item.group==="accessory") return !trip.accessory;
        if (item.group==="staff" || item.effect?.type==="invoke" && !item.program?.includes("/eat/")) return false;
      }
      if (item?.effect?.type === "store") return copies(entity.definitionId) === 0;
      if (item?.category === "weapon") return (item.attack ?? 0) + (entity.plus ?? 0) > bonus(snapshot.equipment.weapon, "attack");
      if (item?.category === "armor") return (item.defense ?? 0) + (entity.plus ?? 0) > bonus(snapshot.equipment.armor, "defense");
      return item?.effect?.type === "food" || copies(entity.definitionId) < MAX_COPIES;
    };
    const items = snapshot.entities
      .filter((entity) => entity.kind === "item" && snapshot.visible[entity.position.y][entity.position.x] === "1" && wanted(entity))
      .sort((a, b) => chebyshevDistance(a.position, player.position) - chebyshevDistance(b.position, player.position));
    const somethingUnderfoot = snapshot.entities.some(
      (entity) => entity.kind === "item" && entity.position.x === player.position.x && entity.position.y === player.position.y,
    );
    const canStack = items.some(fitsStack);
    if (items.length > 0 && !canStack && snapshot.inventory.length >= snapshot.bagSize && visibleEnemies.length === 0 && !somethingUnderfoot) {
      const stow = storeSpare();
      if (stow) return stow;
      const spare = slotOf(
        (item) =>
          (item.category === "weapon" && bonus(item, "attack") <= bonus(snapshot.equipment.weapon, "attack")) ||
          (item.category === "armor" && bonus(item, "defense") <= bonus(snapshot.equipment.armor, "defense")) ||
          (!item.contents?.length && item.effect?.type !== "food" && copies(item.definitionId) > MAX_COPIES),
      );
      if (spare !== -1) return { type: "DropItem", slot: spare };
    }
    if (snapshot.inventory.length < snapshot.bagSize || canStack) {
      // Keep going for the item chosen before, even out of sight, so two items in turn do not pull the bot back and forth.
      const chosen = snapshot.entities.find((entity) => entity.id === this.itemTarget && entity.kind === "item" && wanted(entity));
      for (const item of chosen ? [chosen, ...items] : items) {
        if (snapshot.inventory.length >= snapshot.bagSize && !fitsStack(item)) continue;
        const step = findFirstStep(player.position, item.position, enter, (position) => !occupied(position), 2000);
        if (step) {
          this.itemTarget = item.id;
          return move(player.position, step);
        }
      }
    }
    this.itemTarget = undefined;

    // Standing on the sealed exit draws the guardian back, even from beyond sight.
    if (trip?.bossId && snapshot.onStairs) return { type: "Wait" };
    const stairs = this.findExploredGoal(snapshot);
    if (stairs) {
      const step = findFirstStep(player.position, stairs, enter, (position) => !occupied(position), 20000);
      if (step) return move(player.position, step);
    }
    const frontier = stepTowardUnexplored(snapshot, enter, occupied);
    return frontier ? move(player.position, frontier) : { type: "Wait" };
  }

  private holdsStill(floor: number, enemy: EntityInstance): boolean {
    const seen = this.airSwings.get(enemy.id);
    return seen !== undefined && seen.floor === floor && seen.x === enemy.position.x && seen.y === enemy.position.y && seen.swings >= MAX_AIR_SWINGS;
  }

  private noteAirSwing(floor: number, enemy: EntityInstance): void {
    const seen = this.airSwings.get(enemy.id);
    const same = seen !== undefined && seen.floor === floor && seen.x === enemy.position.x && seen.y === enemy.position.y;
    this.airSwings.set(enemy.id, { floor, x: enemy.position.x, y: enemy.position.y, swings: same ? seen.swings + 1 : 1 });
  }

  private findExploredGoal(snapshot: GameSnapshot): Position | undefined {
    let other: Position | undefined;
    for (let y = 0; y < snapshot.map.height; y += 1) {
      for (let x = 0; x < snapshot.map.width; x += 1) {
        if (snapshot.explored[y][x] !== "1") continue;
        const id = snapshot.map.cells[y][x];
        const link = linkOf(this.catalog.tiles.get(id),this.goalTileId);
        if (!link) continue;
        const to = travelTo(link.to,snapshot.floor,snapshot.floorCount);
        if (!this.advances(snapshot.floor,to) || crossingBlock(link,!!snapshot.journey?.hand,snapshot.inventory.length)) continue;
        if (id === this.goalTileId) return {x,y};
        if (!other || link.kind === "stairs") other = {x,y};
      }
    }
    return other;
  }
}

/** Turns toward an enemy for free when needed, otherwise swings in the facing direction. */
function faceAndAttack(player: EntityInstance, enemy: EntityInstance): GameCommand {
  const direction = directionToward(player.position, enemy.position);
  if (direction && direction !== player.facing) return { type: "Turn", direction };
  return { type: "Attack" };
}

function stepTowardUnexplored(
  snapshot: GameSnapshot,
  canStep: (from: Position, to: Position) => boolean,
  occupied: (position: Position) => boolean,
): Position | undefined {
  const start = snapshot.player.position;
  const key = (position: Position) => position.y * 1000 + position.x;
  const parents = new Map<number, Position>([[key(start), start]]);
  const queue = [start];
  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    const touchesUnexplored = DIRECTIONS.some((direction) => {
      const delta = DIRECTION_DELTAS[direction];
      return snapshot.explored[current.y + delta.y]?.[current.x + delta.x] === "0";
    });
    if (index > 0 && touchesUnexplored) {
      let step = current;
      for (let parent = parents.get(key(current)) as Position; key(parent) !== key(start); parent = parents.get(key(parent)) as Position) {
        step = parent;
      }
      return step;
    }
    for (const direction of DIRECTIONS) {
      const delta = DIRECTION_DELTAS[direction];
      const next = { x: current.x + delta.x, y: current.y + delta.y };
      if (parents.has(key(next)) || snapshot.explored[next.y]?.[next.x] !== "1" || !canStep(current, next) || occupied(next)) continue;
      parents.set(key(next), current);
      queue.push(next);
    }
  }
  return undefined;
}

function move(from: Position, to: Position): GameCommand {
  const direction = directionToward(from, to);
  return direction ? { type: "MovePlayer", direction } : { type: "Wait" };
}
