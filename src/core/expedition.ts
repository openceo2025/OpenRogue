import { isExit } from "./terrain";
import { layMarket, buyDisplay, counter, settle, inside, nextToDoor } from "./market";
import { iconPrice, promotionLevel, type Journey, type JourneyView, type Stall, type Trait } from "./adventure";
import type { ContentCatalog } from "./content";
import {
  DEFAULT_BAG_SIZE,
  type GameCommand,
  type GameEvent,
  type PendingGameEvent,
  type SerializableGameState,
} from "./gameProtocol";
import { chebyshevDistance, positionsEqual, reachableCells } from "./geometry";
import { addToBag, indexOfSlot, removeFromBag } from "./inventory";
import type {
  EntityDefinition,
  EntityInstance,
  FloorDefinition,
  InventoryItem,
  MessageTone,
  Position,
  StatusType,
} from "./types";

/**
 * All effects go through the same turn, event and random stream as ordinary commands.
 * No object supplied by the workbook is executable. A world lives for one synchronous operation.
 */
export interface World {
  catalog: ContentCatalog;
  classic: boolean;
  beforeMarket?: boolean;
  beforeRooms?: boolean;
  beforeFolio?: boolean;
  beforeCrossroads?: boolean;
  fly: (from: Position, to: Position) => boolean;
  land: (actor: EntityInstance, events: GameEvent[]) => void;
  fall: () => boolean;
  resident: (at: Position) => boolean;
  identify: (item: InventoryItem, events?: GameEvent[]) => boolean;
  state: SerializableGameState;
  area: FloorDefinition;
  goal: string;
  player: EntityInstance;
  hero: EntityDefinition;
  spawn: (id: string, position: Position) => EntityInstance;
  place: (item:InventoryItem, position:Position, events:GameEvent[])=>void;
  refreshTerrain: ()=>void;
  item: (id: string) => InventoryItem;
  reachable: (p: Position) => boolean;
  open: (at: Position, distance: number) => Position[];
  blocker: (at: Position) => EntityInstance | undefined;
  step: (from: Position, to: Position) => boolean;
  sees: (from: Position, to: Position) => boolean;
  random: (range: number, reason: string, events: GameEvent[]) => number;
  emit: (events: GameEvent[], event: PendingGameEvent) => void;
  say: (
    text: string,
    events: GameEvent[],
    tone?: MessageTone,
    speaker?: { name: string; artKey: string },
    sound?: number,
  ) => void;
  damage: (source: EntityInstance, target: EntityInstance, amount: number, reason: string, events: GameEvent[], element?: import("./discovery").Element) => void;
  heal: (target: EntityInstance, amount: number, reason: string, events: GameEvent[]) => void;
  status: (actor: EntityInstance, status: StatusType, duration: number, reason: string, events: GameEvent[]) => void;
  feed: (change: number, events: GameEvent[]) => void;
  grow: (events:GameEvent[])=>void;
  meat: (target:EntityInstance, events:GameEvent[])=>void;
  dig: (target:Position, events:GameEvent[])=>boolean;
}

export function idOf(kind: "player" | "item" | "enemy" | "music" | "trap" | "sound", no: number): string {
  return kind + "-" + String(no).padStart(3, "0");
}

export function resolveName(catalog: ContentCatalog, definition: EntityDefinition, source = definition.item?.sourceNo) {
  if (!source) return definition.name;
  const monster = catalog.entities.get(idOf("enemy", source));
  // A monster's own display name is always literal, even if it contains $ or braces.
  return definition.name.replaceAll("{enemy}", () => monster?.name ?? "魔物").slice(0, 120);
}

export function trait(hero: EntityDefinition, name: Trait): number {
  return hero.person?.trait === name ? (hero.person.bonus ?? 1) : 0;
}

export function journey(state: SerializableGameState): Journey {
  return (state.journey ??= { gold: 0, people: [], traps: [] });
}

export function isExpedition(area: FloorDefinition) {
  return !!(
    area.shop || area.vault ||
    area.zone ||
    area.depth ||
    area.story ||
    area.ending ||
    area.peace ||
    area.boss ||
    area.court ||
    area.music ||
    area.traps ||
    area.scale ||
    area.key ||
    area.npc ||
    area.npc2 ||
    area.npc3 ||
    area.npc4
  );
}

/** Equipment is installed once; a player selection is only accepted before the first command. */
function kit(w: World, definition: EntityDefinition) {
  const { state } = w;
  const gift = definition.person?.gift;
  if (gift && state.inventory.length < (definition.bagSize ?? DEFAULT_BAG_SIZE)) {
    const item = w.item(idOf("item", gift));
    addToBag(state, item);
    w.identify(item);
  }
}

export function chooseHero(w: World, no: number, events: GameEvent[]): boolean {
  const { state, area, player } = w;
  const def = w.catalog.entities.get(idOf("player", no));
  if (!area.court || state.floor !== 1 || !def?.stats || def.person?.role !== "hero" || def.person.rank !== 1) return false;
  const j = journey(state);
  j.hero = no;
  player.definitionId = def.id;
  player.name = def.name;
  player.artKey = def.artKey;
  player.stats = { ...def.stats };
  player.facing = "north";
  delete state.fullnessMax;
  if (def.fullness === undefined) delete state.fullness;
  else state.fullness = def.fullness;
  state.equipment = {};
  if (def.weaponId) state.equipment.weapon = w.item(def.weaponId);
  if (def.armorId) state.equipment.armor = w.item(def.armorId);
  state.inventory = [];
  delete state.bagSlots;
  kit(w, def);
  w.say(def.name + "として旅立つ。", events, "level", def);
  return true;
}

/** A malformed or circular promotion chain must not change a bag into an invalid size or loop. */
export function promote(w: World, events: GameEvent[]) {
  const { state, player, hero } = w;
  const person = hero.person;
  const level = state.progress.level;
  if (!person?.next || person.role !== "hero" || level < (promotionLevel(person) ?? Infinity)) return;
  const next = w.catalog.entities.get(idOf("player", person.next));
  if (next?.person?.role !== "hero" || next.person.rank !== person.rank + 1 || !next.stats || !hero.stats || !player.stats)
    return;
  const cap = next.bagSize ?? DEFAULT_BAG_SIZE;
  if (state.inventory.length > cap || state.bagSlots?.some((n) => n >= cap)) return;
  const j = journey(state);
  const gain = Math.max(0, next.stats.maxHp - hero.stats.maxHp);
  player.stats.maxHp += gain;
  player.stats.hp += gain;
  player.stats.attack += Math.max(0, next.stats.attack - hero.stats.attack);
  player.stats.defense += Math.max(0, next.stats.defense - hero.stats.defense);
  if (next.fullness !== undefined) {
    if (state.fullnessMax) state.fullnessMax = Math.max(state.fullnessMax, next.fullness);
    state.fullness = Math.min(state.fullnessMax ?? next.fullness, state.fullness ?? next.fullness);
  } else {
    delete state.fullness;
    delete state.fullnessMax;
  }
  j.hero = person.next;
  player.definitionId = next.id;
  if (!j.form) {
    player.artKey = next.artKey;
    player.name = next.name;
  }
  w.say(hero.name + "は「" + next.name + "」に昇格した！", events, "level", next);
}

/** A stationary resident may not cut the only path to an exit or another resident.
 * Requiring a short detour between all adjacent passages is conservative on narrow custom maps. */
export function safeSeat(w: World, at: Position) {
  if (w.classic || !(w.area.peace || w.area.court)) return true;
  const open = (p: Position) => chebyshevDistance(at,p) <= 1 && !positionsEqual(at,p) &&
    !w.resident(p) && w.step(p,p);
  const around = [{x:at.x,y:at.y-1},{x:at.x+1,y:at.y},{x:at.x,y:at.y+1},{x:at.x-1,y:at.y}].filter(open);
  if (!around.length) return false;
  const joined = reachableCells(around[0],open);
  return around.every(p=>joined.has(p.x+","+p.y)) && (w.state.journey?.people ?? []).every(p=>
    chebyshevDistance(p,at) > 1 || positionsEqual(p,at) ||
    around.some(q=>chebyshevDistance(q,p)===1 && w.step(q,p)));
}

export function enterArea(w: World, roll: (range: number) => number, room?: Stall) {
  const { area, state, catalog, hero, player } = w;
  if (!state.journey && !isExpedition(area) && !hero.person) return;
  const j = journey(state);
  j.traps = [];
  j.people = [];
  delete j.wanted;
  delete j.keeper;
  delete j.debt;
  delete j.opened;
  delete j.cache;
  delete j.bossId;
  delete j.lure;
  delete j.sanctuary;
  delete j.banished;
  delete j.stolen;
  if (w.beforeCrossroads ? state.floor === 1 : state.turn === 1 && !state.messages.length) {
    if (hero.person) {
      j.hero = Number(hero.id.slice(-3));
      if (hero.person.role === "hero") kit(w, hero);
    }
    if (area.court) player.facing = "north";
  }

  const pos = state.map.playerStart;
  if (area.boss && !area.peace) {
    // A required guardian is placed on the ordinary reachable exit, never in a sealed room.
    // If a tiny custom map has no vacant exit, the stairs remain usable.
    for (let y = 0; y < state.map.height && !j.bossId; y++) {
      const x = state.map.cells[y].findIndex((tile, x) => isExit(w.catalog.tiles.get(tile), w.goal) && w.reachable({ x, y }) && !w.blocker({ x, y }));
      if (x < 0) continue;
      const guardian = w.spawn(idOf("enemy", area.boss), { x, y });
      j.bossId = guardian.id;
      state.entities.push(guardian);
    }
  }
  if (!w.beforeMarket && (area.shop || area.vault)) {
    layMarket(w, room);
    // Vaults and historical maps can grow before the first visibility pass.
    state.explored=state.map.cells.map(row=>"0".repeat(row.length));
    w.refreshTerrain();
  }
  const spots = w.open(pos, 1);
  const take = (x: number, y: number, random = false, seat = false): Position | undefined => {
    if (!spots.length) return;
    const preferred = { x: pos.x + x, y: pos.y + y };
    if (!random) spots.sort((a, b) => chebyshevDistance(a, preferred) - chebyshevDistance(b, preferred));
    const index = random ? roll(spots.length) : seat ? spots.findIndex(p => safeSeat(w,p)) : 0;
    if (index >= 0) return spots.splice(index, 1)[0];
  };
  for (const [i, no] of [area.npc, area.npc2, area.npc3, area.npc4].entries()) {
    if (!no || j.people.length >= (w.beforeCrossroads ? 4 : 8) || (j.shop && (area.shop===no || area.assistant===no))) continue;
    const def = catalog.entities.get(idOf("player", no));
    const at = take([0, -2, 2, -3][i], [-1, -1, -1, 1][i], !area.peace && (w.classic || !area.court), true);
    if (!def?.stats || !at) continue;
    const hp = def.person?.role === "lost" ? Math.ceil(def.stats.hp / 2) : def.stats.hp;
    const stock = [...(def.person?.stock ?? [])];
    if (def.person?.special) stock.push(def.person.special);
    j.people.push({ ...at, no, hp, stock });
  }
  if (area.key && area.prize && !j.vault) j.cache = take(2, 1, !area.peace);
  if (!area.trap || area.peace) return;
  const candidates = spots.filter((p) => chebyshevDistance(p, pos) > 1);
  for (let k = 0; k < (area.traps ?? 0) && candidates.length; k++) {
    const p = candidates.splice(roll(candidates.length), 1)[0];
    j.traps.push({ ...p, no: area.trap, seen: false });
  }
}

export function viewJourney(w: World): JourneyView {
  const { state, hero, catalog, area } = w;
  const j = structuredClone(state.journey!);
  j.traps = j.traps.filter((t) => t.seen);
  delete j.stolen;
  const itemName = (no?: number) => {
    const def = no && catalog.entities.get(idOf("item", no));
    return def ? resolveName(catalog, def) : undefined;
  };
  const local = j.people.map((p) => {
    const def = catalog.entities.get(idOf("player", p.no))!;
    const line = area.dialogues?.[p.no]?.find(n => n.id === (p.line ?? 1));
    return {
      no: p.no,
      name: def.name,
      artKey: def.artKey,
      role: def.person?.role ?? "villager",
      speech: line?.text ?? def.person?.speech ?? "よい旅を。",
      ...(line && { line: line.id, answers: line.answers.map(a => a.label) }),
      offers: p.stock.map((no) => {
        const item = catalog.entities.get(idOf("item", no))!;
        const pass = !j.shop?.staff.includes(j.people.indexOf(p)) && no === def.person?.special && def.person.pass;
        return {
          no,
          name: resolveName(catalog, item),
          price: iconPrice(item.item!),
          artKey: item.artKey,
          ...(pass && { pass: itemName(pass), locked: !hasPass(state, pass) }),
        };
      }),
    };
  });
  const { enemySpawns, itemSpawns, dialogues, ...info } = area;
  return {
    ...j,
    area: info,
    local,
    rank: hero.person?.rank,
    profession: hero.person?.job,
    lockpick: hero.person?.lockpick,
    trait: hero.person?.trait,
    bonus: hero.person?.bonus,
    formName: j.form ? catalog.entities.get(idOf("enemy", j.form))?.name : undefined,
    cacheKey: itemName(area.key),
    cachePrize: itemName(area.prize),
    trapNames: j.traps.map((t) => catalog.pack.traps?.find((r) => r.id === idOf("trap", t.no))?.name ?? "罠"),
  };
}

export function near(w: World, position: Position) {
  return chebyshevDistance(w.player.position, position) <= 1 && w.step(w.player.position, position);
}

function hasPass(state: SerializableGameState, no: number) {
  return state.inventory.some((item) => item.definitionId === idOf("item", no));
}

export const APPRAISAL_PRICE = 30;

export function salePrice(item: InventoryItem): number {
  const base = Math.max(1, Math.floor(iconPrice(item) / 2) + item.plus * 4);
  return base + (item.contents ?? []).reduce((sum,child) => sum + salePrice(child),0);
}

export function escapeChance(keeperRank: number, stealth: number) {
  return Math.min(90, Math.max(2, 16 - keeperRank * 4 + stealth));
}

/** The bill belongs to the current counter, not a slot that could be sorted or thrown away. */
export function visit(w: World, cmd: Extract<GameCommand, { type: "Visit" | "Reply" }>, events: GameEvent[]): boolean {
  const { state, catalog, hero } = w;
  const j = state.journey;
  const p = j?.people[cmd.index];
  const market=j?.shop?.staff[0]===cmd.index ? j.shop : undefined;
  if (!j || !p || !(near(w,p) || (market && counter(market,w.player.position)))) return false;
  const def = catalog.entities.get(idOf("player", p.no))!;
  const person = def.person;
  const role = person?.role;
  const say = (text: string, tone: MessageTone = "info") => w.say(text, events, tone, def);
  const space = state.inventory.length < (hero.bagSize ?? DEFAULT_BAG_SIZE);
  const scene = w.area.dialogues?.[p.no];
  const line = scene?.find(n => n.id === (p.line ?? 1));
  // A script is keyed by floor and speaker slot. Two keepers sharing a slot
  // also share the current line, even if a different one answers next time.
  const showLine = (id: number) => {
    for (const person of j.people) if (person.no === p.no) person.line = id;
  };
  if (cmd.type === "Reply") {
    // Never trust a label or a reward from the UI. Stale taps cannot advance the same line twice.
    if (!line || cmd.line !== p.line || cmd.line !== line.id) return false;
    const answer = line.answers[cmd.answer];
    const next = scene?.find(n => n.id === answer?.next);
    if (!answer || !next) return false;
    const gift = answer.gift;
    if (gift?.kind === "item" && !space) {
      say("バッグがいっぱいだ。空きを作ってから、もう一度話そう。");
      return true;
    }
    showLine(next.id);
    say(next.text);
    if (gift) {
      const {amount} = gift;
      switch (gift.kind) {
        case "item": {
          const item = w.item(idOf("item", amount));
          addToBag(state, item);
          w.identify(item);
          say(item.name + "を受け取った。", "loot");
          break;
        }
        case "gold":
          j.gold += amount;
          say("金貨" + amount + "枚を受け取った。", "loot");
          break;
        case "heal": {
          const hp = w.player.stats!.hp;
          w.heal(w.player, amount, "dialogue", events);
          const gain = w.player.stats!.hp - hp;
          say(gain ? "体力が" + gain + "回復した。" : "体力はもう満タンだ。", "loot");
          break;
        }
        case "feed": {
          const before = state.fullness ?? 0;
          w.feed(amount, events);
          const gain = (state.fullness ?? 0) - before;
          say(gain ? "満腹度が" + gain + "回復した。" : "お腹はもういっぱいだ。", "loot");
          break;
        }
      }
    }
    return true;
  }
  if (cmd.action === "talk") {
    if (line) showLine(line.id);
    say(line?.text ?? person?.speech ?? "よい旅を。");
    if (p.helped) return true;
    if (person?.gift && !space) {
      say("荷物がいっぱいだね。空きを作ってからまた来ておくれ。");
      return true;
    }
    if (role === "king" && !j.oath) {
      j.oath = true;
      const grant = person?.gold ?? 180;
      j.gold += grant;
      if (grant) say("旅支度に金貨" + grant + "枚を授けよう。階段から出発するのだ！", "loot");
    }
    if (role === "healer") {
      w.heal(w.player, w.player.stats!.maxHp, "inn", events);
      w.feed(state.fullnessMax ?? hero.fullness ?? 0, events);
      delete w.player.statuses;
      delete w.player.poisonUntil;
      delete j.strengthLoss;
      delete j.blindUntil;
      say("体力と満腹度が全回復した。", "loot");
    }
    if (role === "lost") {
      j.rescued = (j.rescued ?? 0) + 1;
      const reward = person?.gold ?? 35;
      j.gold += reward;
      say("帰り道を教えた。" + (reward ? "お礼に金貨" + reward + "枚をもらった。" : ""), "loot");
    }
    if (person?.gift) {
      const gift = w.item(idOf("item", person.gift));
      addToBag(state, gift);
      w.identify(gift);
      say(gift.name + "を受け取った。", "loot");
    }
    p.helped = true;
    return true;
  }
  if (role !== "merchant" && role !== "peddler") return false;
  if (cmd.action === "pay") {
    if (!j.debt || j.keeper !== cmd.index) return false;
    if (j.gold < j.debt) {
      say("手持ちが足りないよ。", "danger");
      return false;
    }
    say("金貨" + j.debt + "枚、確かに受け取ったよ。", "loot");
    j.gold -= j.debt;
    if (market) settle(w);
    delete j.debt;
    delete j.keeper;
    return true;
  }
  if (cmd.action === "appraise") {
    const item = state.inventory[indexOfSlot(state,cmd.slot)];
    if (!item || j.debt || j.gold < APPRAISAL_PRICE || !w.identify(item,events)) return false;
    j.gold -= APPRAISAL_PRICE;
    return true;
  }
  if (cmd.action === "sell") {
    const i = indexOfSlot(state, cmd.slot);
    const item = state.inventory[i];
    if (!item || j.debt || (w.classic && (item.contents?.length || item.id === j.accessory))) return false;
    if (j.accessory === item.id) delete j.accessory;
    const price = salePrice(item);
    j.gold += price;
    removeFromBag(state, i);
    say(item.name + "を金貨" + price + "枚で売った。", "loot");
    return true;
  }
  const no = p.stock[cmd.slot];
  if (!no || (j.debt && j.keeper !== cmd.index)) return false;
  if (!market && person?.special === no && person.pass && !hasPass(state, person.pass)) {
    say("この品には" + catalog.entities.get(idOf("item", person.pass))!.name + "が必要だ。");
    return false;
  }
  const offer = catalog.entities.get(idOf("item", no))!;
  const price = iconPrice(offer.item!);
  if (!space) {
    say("バッグの空きを作ってくれ。", "danger");
    return false;
  }
  if (market) return buyDisplay(w,no,cmd.action==="credit",events);
  if (cmd.action === "credit") {
    j.debt = (j.debt ?? 0) + price;
    j.keeper = cmd.index;
    say("未払いは金貨" + j.debt + "枚だ。店から3マス離れる前に精算しな。", "danger");
  } else {
    if (j.gold < price) {
      say("金貨が足りないよ。", "danger");
      return false;
    }
    j.gold -= price;
    say(resolveName(catalog, offer) + "を買った。", "loot");
  }
  p.stock.splice(cmd.slot, 1);
  const bought = w.item(offer.id);
  addToBag(state, bought);
  w.identify(bought);
  return true;
}

/** Trigger once, including on teleportation or a direct attempt to leave the floor. */
export function checkBill(w: World, events: GameEvent[], leaving = false): boolean {
  const { state, hero, player, catalog } = w;
  const j = state.journey;
  if (!j?.debt || j.keeper === undefined) return false;
  const p = j.people[j.keeper];
  const market = j.shop?.staff[0] === j.keeper ? j.shop : undefined;
  if (!p || (!leaving && (market ? inside(market,player.position) : chebyshevDistance(p, player.position) < 3))) return false;
  const def = catalog.entities.get(idOf("player", p.no))!;
  const rank = def.person?.rank ?? 1;
  const chance = escapeChance(rank, trait(hero, "stealth"));
  j.thefts = (j.thefts ?? 0) + 1;
  const index = j.keeper;
  delete j.debt;
  delete j.keeper;
  if (!market && w.random(100, "shop:escape", events) < chance) {
    w.say("気づかれずに店を離れた。", events, "loot", player);
    return false;
  }
  const location = w.blocker(p) ? w.open(p, 1).sort((a, b) => chebyshevDistance(a, p) - chebyshevDistance(b, p))[0] : p;
  if (!location) return false;
  if (market) {
    for(const i of market.staff.slice(1).sort((a,b)=>b-a)) j.people.splice(i,1);
    delete j.shop;
  } else if (j.shop) {
    j.shop.staff=j.shop.staff.map(i=>i>index?i-1:i);
  }
  j.people.splice(index, 1);
  j.wanted = true;
  const guard = w.spawn(def.id, location);
  guard.kind = "enemy";
  guard.ai = "chaser";
  guard.target = { ...player.position };
  guard.speed = 2;
  guard.exp = 0;
  guard.name = "激怒した" + def.name;
  // The shopkeeper's four rows control base power. A high-level thief cannot outgrow the pursuit.
  if (guard.stats) {
    guard.stats.attack += Math.floor(state.progress.level * 1.25);
    guard.stats.defense += Math.floor(state.progress.level / 2);
  }
  state.entities.push(guard);
  w.emit(events, { type: "EntitySpawned", entityId: guard.id, definitionId: guard.definitionId, at: { ...guard.position } });
  w.say("「泥棒だ！」" + def.name + "が猛烈な勢いで追ってきた！", events, "danger", def);
  return true;
}

/** Keys open optional caches only. Opening one can never affect navigation, portals or guardian state. */
export function openCache(w: World, events: GameEvent[], item?: InventoryItem, underfoot?: EntityInstance, replace?: (item?:InventoryItem)=>void) {
  const { area, state, hero } = w;
  const j = state.journey;
  const vault=j?.vault;
  const door=vault && !vault.opened && nextToDoor(vault,w.player.position);
  if (!j || !area.key || !area.prize || j.opened || (!door && (!j.cache || !near(w,j.cache)))) {
    w.say("対応する宝箱の隣で使おう。鍵がなくても先へ進める。", events);
    return false;
  }
  const key = idOf("item", area.key);
  // Old physical keys can share a number with a new treasure. Accept those
  // keys, never the new gem or a different key deliberately added by a creator.
  const fits = (id:string, group?:string) => id === key || (!w.beforeMarket &&
    area.key===241 && group==="key" && w.catalog.entities.get(id)?.item?.group!=="key");
  const slot = state.inventory.findIndex((i) => fits(i.definitionId,i.group) && (!item || i.id === item.id));
  const floorKey = underfoot && fits(underfoot.definitionId,underfoot.item?.group) ? underfoot : undefined;
  const storedKey = replace && item && fits(item.definitionId,item.group);
  const thief=!w.beforeMarket && hero.person?.lockpick;
  if (!thief && slot < 0 && !floorKey && !storedKey) {
    w.say(w.catalog.entities.get(key)!.name + (door ? "が必要だ。扉を開けずに先へ進める。":"が必要だ。この宝箱は開けずに進める。"), events);
    return false;
  }
  const full = state.inventory.length >= (hero.bagSize ?? DEFAULT_BAG_SIZE);
  if (!door && full && (thief || floorKey || (storedKey && w.catalog.entities.get(idOf("item",area.prize))?.item?.effect?.type==="store"))) {
    w.say("バッグの空きを作ろう。", events);
    return false;
  }
  if (!thief && floorKey) {
    state.entities = state.entities.filter((e) => e !== floorKey);
    w.emit(events, { type: "EntityRemoved", entityId: floorKey.id, reason: "used" });
  } else if (!thief && !storedKey) removeFromBag(state, slot);
  j.opened = true;
  const prize = w.item(idOf("item", area.prize));
  if (door && vault) {
    vault.opened=true;
    w.refreshTerrain();
    if (storedKey && !thief) replace!();
    const at={x:vault.x+Math.floor(vault.width/2),y:vault.y+Math.floor(vault.height/2)};
    w.place(prize,at,events);
    w.say((thief?"解錠の技で":"鍵を使って")+"宝物庫の扉を開いた！",events,"loot");
    return true;
  }
  if (storedKey && !thief) replace!(full ? prize : undefined);
  if (thief || !storedKey || !full) addToBag(state, prize);
  w.identify(prize);
  w.say("宝箱から" + prize.name + "を手に入れた！", events, "loot", prize);
  return true;
}
