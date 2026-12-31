import { residentTarget } from "./retaliation";
import { spell } from "./magic";
import { techniques, wearing } from "./armory";
import { blockValue, type Clause, type Trigger } from "./adventure";
import { idOf, journey, type World } from "./expedition";
import type { GameEvent } from "./gameProtocol";
import { chebyshevDistance, DIRECTION_DELTAS, positionsEqual } from "./geometry";
import { isStatus } from "./status";
import { traceFlight } from "./throwing";
import type { EntityInstance, InventoryItem, Position } from "./types";

export function teleport(w: World, actor: EntityInstance, to: Position, events: GameEvent[]) {
  const from = { ...actor.position };
  actor.position = { x: to.x, y: to.y };
  delete actor.target;
  w.emit(events, { type: "Teleported", actorId: actor.id, from, to: { ...actor.position } });
}

export function warp(w: World, actor: EntityInstance, events: GameEvent[]) {
  const cells = w.open(actor.position, 4);
  if (!cells.length) return;
  teleport(w, actor, cells[w.random(cells.length, "warp", events)], events);
}

export function displace(
  w: World,
  actor: EntityInstance,
  from: Position,
  amount: number,
  events: GameEvent[],
  pull = false,
) {
  if (actor===w.player && wearing(w.state,"anchor")) {
    w.say("不動の印で踏みとどまった。",events,"loot");
    return;
  }
  const sign = pull ? -1 : 1;
  const dx = Math.sign(actor.position.x - from.x) * sign;
  const dy = Math.sign(actor.position.y - from.y) * sign;
  let p = actor.position, landing = p;
  for (let i = 0; i < Math.min(amount, 10); i++) {
    const at = { x: p.x + dx, y: p.y + dy };
    if (!w.fly(p, at) || w.blocker(at) || w.resident(at)) break;
    p = at;
    if (w.step(at,at)) landing = at;
  }
  if (landing !== actor.position) {
    teleport(w, actor, landing, events);
    w.land(actor, events);
  }
}

function front(w: World): Position {
  const delta = DIRECTION_DELTAS[w.player.facing];
  return { x: w.player.position.x + delta.x, y: w.player.position.y + delta.y };
}

export function lineTarget(w: World, includeResidents = false) {
  return traceFlight(w.player.position, w.player.facing, w.fly,
    includeResidents ? p => w.blocker(p) ?? residentTarget(w,p) : w.blocker).target;
}

function targets(w: World, clause: Clause, other?: EntityInstance): EntityInstance[] {
  const { player, state } = w;
  const at = front(w);
  const living = (e: EntityInstance | undefined) =>
    e?.kind === "enemy" && state.entities.includes(e) && e.stats?.hp ? [e] : [];
  const direct = (target?: EntityInstance) => {
    if (target && !state.entities.includes(target)) {
      return clause.verb === "damage" || clause.verb === "siphon" ? [target] : [];
    }
    return living(target);
  };
  switch (clause.target) {
    case "self":
      return [player];
    case "attacker":
      return living(other);
    case "front":
      if (clause.trigger === "throw" || clause.trigger === "hit") return living(other);
      return w.step(player.position, at) ? direct(w.blocker(at) ?? residentTarget(w,at)) : [];
    case "line":
      return direct(lineTarget(w,true));
    case "nearby":
      return state.entities.filter(
        (e) =>
          e.kind === "enemy" && chebyshevDistance(e.position, player.position) <= 1 && w.step(player.position, e.position),
      );
    case "room":
      return state.entities.filter((e) => e.kind === "enemy" && w.sees(player.position, e.position));
    default:
      return [];
  }
}

export function revealTraps(w: World, r: number) {
  let found = 0;
  for (const t of w.state.journey?.traps ?? []) {
    if (t.seen || chebyshevDistance(w.player.position, t) > r) continue;
    t.seen = true;
    found++;
  }
  return found;
}

export function searchFront(w: World, events: GameEvent[]) {
  const at = front(w);
  const trap = w.state.journey?.traps.find((t) => !t.seen && positionsEqual(t, at));
  if (!trap || !w.step(w.player.position, at)) return;
  trap.seen = true;
  const def = w.catalog.pack.traps?.find((r) => r.id === idOf("trap", trap.no));
  w.say((def?.name ?? "罠") + "を発見！", events, "danger");
}

export function armTrap(w: World, at: Position, no: number, friendly: boolean): boolean {
  if (w.area.peace || w.state.map.cells[at.y]?.[at.x] === w.goal || !w.step(at, at)) return false;
  const j = journey(w.state);
  if (j.traps.length >= 64 || j.traps.some((t) => positionsEqual(t, at))) return false;
  j.traps.push({ x: at.x, y: at.y, no, seen: friendly, ally: friendly });
  return true;
}

export function restoreForm(w: World, events: GameEvent[]) {
  const j = w.state.journey;
  if (!j?.form) return;
  delete j.form;
  delete j.formUntil;
  w.player.name = w.hero.name;
  w.player.artKey = w.hero.artKey;
  w.say(w.player.name + "の姿に戻った。", events, "level");
}

export function expireForms(w: World, events: GameEvent[]) {
  const j = w.state.journey;
  if (!j) return;
  if (j.formUntil && j.formUntil < w.state.turn) restoreForm(w, events);
  if (j.silenceUntil && j.silenceUntil < w.state.turn) delete j.silenceUntil;
  if (j.lure && j.lure.until < w.state.turn) delete j.lure;
  if (j.sanctuary && j.sanctuary.until<w.state.turn) delete j.sanctuary;
  if (j.senseUntil && j.senseUntil<w.state.turn) delete j.senseUntil;
  if (j.foodUntil && j.foodUntil<w.state.turn) delete j.foodUntil;
  if (j.magicUntil && j.magicUntil<w.state.turn) delete j.magicUntil;
  if (j.blindUntil && j.blindUntil<w.state.turn) {
    delete j.blindUntil;
    w.say("視界が元に戻った。",events,"loot");
  }
}

function apply(w: World, item: InventoryItem, actor: EntityInstance, clause: Clause, value: number, events: GameEvent[]) {
  const { state, player, catalog } = w;
  const { verb } = clause;
  const reason = "item:" + item.definitionId;
  const say = (text: string) => w.say(text, events, "loot", item, item.sound);
  if (isStatus(verb)) return w.status(actor, verb, Math.min(99, value), reason, events);
  switch (verb) {
    case "damage":
      w.damage(player, actor, value, item.name, events, item.element);
      break;
    case "heal": {
      const before = actor.stats?.hp ?? 0;
      w.heal(actor, value, reason, events);
      if (clause.trigger === "use") say(actor.name + "のHPが" + ((actor.stats?.hp ?? 0) - before) + "回復した。");
      break;
    }
    case "swap": {
      const pos = { ...actor.position };
      teleport(w, actor, player.position, events);
      teleport(w, player, pos, events);
      break;
    }
    case "pull":
    case "push":
      displace(w, actor, player.position, value, events, verb === "pull");
      break;
    case "warp":
      warp(w, actor, events);
      break;
    case "reveal":
      state.explored = state.explored.map((row) => "1".repeat(row.length));
      w.emit(events, { type: "MapRevealed", floor: state.floor });
      say("この階の地形が明らかになった。");
      break;
    case "detect": {
      const found = revealTraps(w, value);
      if (found || clause.trigger === "use") say(found ? "罠を" + found + "個発見した。" : "近くに隠れた罠はない。");
      break;
    }
    case "cleanse":
      if (!w.beforeCrossroads && actor.poisonUntil !== undefined) {
        delete actor.poisonUntil;
        say(actor.name + "の毒が消えた。");
      }
      if (actor===player && (state.journey?.strengthLoss || state.journey?.blindUntil)) {
        delete state.journey.strengthLoss;
        delete state.journey.blindUntil;
        say("力と視界が元に戻った。");
      }
      if (actor.statuses) {
        const haste = actor.statuses.haste;
        if (haste) actor.statuses = { haste };
        else delete actor.statuses;
        say(actor.name + "の悪い状態が消えた。");
      }
      break;
    case "eat":
      w.feed(value, events);
      break;
    case "silence":
      journey(state).silenceUntil = state.turn + value;
      break;
    case "shape": {
      const source = item.sourceNo && catalog.entities.get(idOf("enemy", item.sourceNo));
      if (!source) return;
      const turns = value;
      const j = journey(state);
      j.form = item.sourceNo;
      j.formUntil = state.turn + turns;
      player.name = source.name;
      player.artKey = source.artKey;
      say(source.name + "に変身した！ " + turns + "ターン、魔物の特技を使える。");
      break;
    }
    default:
      return spell(w,item,actor,clause,value,events);
  }
}

/** No jumps, callbacks, nested blocks, formulas or recursive triggers. At most four bounded clauses. */
export function invoke(
  w: World,
  item: InventoryItem,
  trigger: Trigger,
  events: GameEvent[],
  other?: EntityInstance,
  impact?: Position,
) {
  if (!item.program && !item.techniques?.length) return;
  const { state, hero, player } = w;
  let done = false;
  for (const clause of techniques(item)) {
    if (state.status !== "playing" || clause.trigger !== trigger) continue;
    if (clause.chance < 100 && w.random(100, "item:" + item.definitionId + ":" + trigger, events) >= clause.chance) continue;
    const value = blockValue(clause, item.group, hero.person);
    if (clause.target === "floor") {
      const pos = impact ?? player.position;
      if (clause.verb === "lure") {
        journey(state).lure = { x: pos.x, y: pos.y, until: state.turn + value };
        w.say("鈴が鳴り、敵の気を引いた。", events, "info", item, item.sound);
      } else if (item.trapNo && armTrap(w, pos, item.trapNo, true)) {
        w.say("敵を狙う罠を仕掛けた。", events, "loot", item, item.sound);
      } else w.say("ここには罠を置けない。", events);
      done = true;
      continue;
    }
    if (clause.target === "friend") {
      const at = front(w);
      const p = state.journey?.people.find((p) => positionsEqual(p, at));
      if (!p || !w.step(player.position, at)) continue;
      const npc = w.catalog.entities.get(idOf("player", p.no))!;
      const n = Math.min(npc.stats!.maxHp - p.hp, value);
      p.hp += n;
      w.say(npc.name + "のHPが" + n + "回復した。", events, "loot", item, item.sound);
      done = true;
      continue;
    }
    for (const actor of targets(w, clause, other)) {
      if (state.status !== "playing") break;
      done = true;
      apply(w, item, actor, clause, value, events);
    }
  }
  if (done && (trigger==="use" || trigger==="throw")) w.identify(item,events);
  if (trigger === "use" && !done) w.say(item.name + "は効果を発揮しなかった。", events, "info", item);
}

export function equippedTrigger(w: World, trigger: "hit" | "step" | "guard", events: GameEvent[], other?: EntityInstance) {
  const { equipment, journey: j, inventory } = w.state;
  const accessory = j?.accessory ? inventory.find((i) => i.id === j.accessory) : undefined;
  for (const item of [equipment.weapon, equipment.armor, accessory]) {
    if (item && (item.program?.includes(trigger + "/") || item.techniques?.some(block=>block.startsWith(trigger+"/")))) invoke(w, item, trigger, events, other);
  }
}
