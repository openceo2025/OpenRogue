import { wearing } from "./armory";
import { ABILITIES, type Monster } from "./adventure";
import { armTrap, displace, lineTarget, teleport, warp } from "./effects";
import { idOf, journey, trait, type World } from "./expedition";
import type { GameEvent } from "./gameProtocol";
import { chebyshevDistance, DIRECTION_DELTAS, DIRECTIONS, directionToward, positionsEqual } from "./geometry";
import { removeFromBag } from "./inventory";
import { isStatus } from "./status";
import type { EntityDefinition, EntityInstance, Position, Stats } from "./types";

/** Opt-in depth curve. Original courses have no scale column and keep every historical stat. */
export function encounterStats(def: EntityDefinition, scale?: number): Stats | undefined {
  if (!def.stats) return;
  const base = { ...def.stats };
  if (def.kind !== "enemy" || !scale || !def.monster) return base;
  // Older high-tier families were tuned for the separate, equipment-rich 99-floor run.
  const boss = def.monster.type === "unique";
  const depth = Math.sqrt(scale);
  base.maxHp = base.hp = Math.floor(Math.min(base.maxHp, boss ? 300 : 85) + depth * (boss ? 9 : 1.8));
  base.attack = Math.round(
    Math.min(base.attack, 6 + def.monster.rank * 4) + depth * 2.45 + (boss ? Math.floor(6 + scale / 12) : 0),
  );
  if (!boss && scale <= 3) base.attack = Math.min(base.attack, 5 + scale);
  base.defense = Math.floor(Math.min(16, base.defense) + depth * (boss ? 1.4 : 0.78));
  return base;
}

function rust(w: World, events: GameEvent[]) {
  if (wearing(w.state,"ward")) return w.say("防錆の印が装備を守った。",events,"loot");
  const { equipment } = w.state;
  const item = [equipment.armor, equipment.weapon].find((item) => item?.plus);
  if (item) {
    item.plus--;
    w.say(item.name + "の強化値が1下がった。", events, "danger");
  } else w.say("錆びる装備はなかった。", events);
}

function summon(w: World, origin: Position, events: GameEvent[], same?: EntityInstance) {
  const { area, state } = w;
  if (
    area.peace ||
    !area.enemySpawns.length ||
    state.entities.filter((e) => e.kind === "enemy").length >= (area.spawnCap ?? area.enemies + 3)
  )
    return;
  const cells = w.open(origin, 1).filter((p) => chebyshevDistance(origin, p) <= 3);
  if (!cells.length) return;
  const at = cells[w.random(cells.length, "summon:at", events)];
  const id = same?.definitionId ?? area.enemySpawns[w.random(area.enemySpawns.length, "summon:kind", events)].definitionId;
  if (state.journey?.banished?.includes(Number(id.slice(-3)))) return;
  const monster = w.spawn(id, at);
  if (same?.stats && monster.stats) {
    if (same.stats.hp < 4) return;
    monster.stats.hp = Math.floor(same.stats.hp / 2);
    same.stats.hp -= monster.stats.hp;
    monster.exp = 0;
  }
  state.entities.push(monster);
  w.emit(events, { type: "EntitySpawned", entityId: monster.id, definitionId: id, at });
}

export function stepTrap(w: World, actor: EntityInstance, events: GameEvent[]) {
  const { player, state, catalog } = w;
  const j = state.journey;
  if (!j?.traps.length || state.status !== "playing") return;
  const playerHit = player === actor;
  const index = j.traps.findIndex((t) => positionsEqual(t, actor.position) && !!t.ally !== playerHit);
  if (index < 0) return;
  const t = j.traps[index];
  if (playerHit && (wearing(state,"flight") || wearing(state,"harvest"))) {
    t.seen = true;
    w.say(wearing(state,"harvest") ? "罠を発見。足元から回収できる。" : "罠を飛び越えた。",events,"info");
    return;
  }
  const trap = catalog.pack.traps?.find((r) => r.id === idOf("trap", t.no));
  if (!trap) return;
  if (playerHit && w.random(100, "trap", events) >= (w.area.hazard ?? 100)) {
    t.seen = true;
    w.say(trap.name + "を踏まずに済んだ。", events);
    return;
  }
  j.traps.splice(index, 1);
  const { amount, hazard } = trap;
  w.say(actor.name + "が" + trap.name + "を踏んだ！", events, playerHit ? "danger" : "combat", actor, trap.sound);
  if (isStatus(hazard)) {
    w.status(actor, hazard, amount, trap.id, events);
    return;
  }
  switch (hazard) {
    case "damage":
      w.damage(player, actor, amount, trap.name, events);
      break;
    case "pit":
      // Guardians and the last floor cannot be bypassed by a random pit.
      if (playerHit && w.fall()) break;
      w.damage(player, actor, amount, trap.name, events);
      if (actor.stats?.hp) w.status(actor, "slow", 2, trap.id, events);
      break;
    case "warp":
      warp(w, actor, events);
      break;
    case "alarm":
      for (const e of state.entities) if (e.kind === "enemy") e.target = { ...actor.position };
      if (!playerHit) j.lure = { ...actor.position, until: state.turn + amount };
      break;
    case "hunger":
      if (playerHit) w.feed(-amount, events);
      else w.damage(player, actor, amount, trap.name, events);
      break;
    case "rust":
      if (playerHit) rust(w, events);
      else if (actor.stats) actor.stats.defense = Math.max(0, actor.stats.defense - amount);
      break;
    case "gust": {
      const delta = DIRECTION_DELTAS[actor.facing];
      displace(w, actor, { x: actor.position.x + delta.x, y: actor.position.y + delta.y }, amount, events);
      break;
    }
    case "heal":
      w.heal(actor, amount, trap.id, events);
      break;
    case "summon":
      summon(w, actor.position, events);
      break;
    case "gold":
      if (playerHit) j.gold = Math.max(0, j.gold - amount);
      else j.gold += amount;
      break;
  }
}

/** Deliberate, one-action use of the monster's own talent while transformed. */
export function imitate(w: World, events: GameEvent[]): boolean {
  const { state, catalog, player } = w;
  const form = state.journey?.form;
  const def = form && catalog.entities.get(idOf("enemy", form));
  if (!def) return false;
  const talent = def.monster?.ability ?? "force";
  const power = def.monster?.power ?? 1;
  const damage = Math.min(65, Math.max(6, def.stats!.attack) + power * 3) + Math.floor(state.progress.level / 2);
  const target = lineTarget(w);
  const say = (text: string) => w.say(ABILITIES[talent] + "！ " + text, events, "combat", player);
  if (["heal", "regen", "bleed"].includes(talent)) {
    w.heal(player, power * 3 + 3, "form", events);
    say("体力が戻った。");
  } else if (["leap", "rush", "guard", "hide", "sense", "call", "split"].includes(talent)) {
    if (talent === "hide") journey(state).silenceUntil = state.turn + 8;
    if (talent === "sense") for (const t of state.journey!.traps) t.seen = true;
    if (talent === "call" || talent === "split") journey(state).lure = { ...player.position, until: state.turn + 6 };
    w.status(player, "haste", 2, "form", events);
    say("身軽になった。");
  } else if (talent === "blink") {
    warp(w, player, events);
    say("空間を渡った。");
  } else if (talent === "snare") {
    if (!armTrap(w, player.position, def.monster?.trap ?? 1, true)) return false;
    say("足元に罠を仕掛けた。");
  } else if (target) {
    if (isStatus(talent)) w.status(target, talent, 2 + power, "form", events);
    if (talent === "pull" || talent === "push") displace(w, target, player.position, power + 1, events, talent === "pull");
    if (talent === "rust" && target.stats) target.stats.defense = Math.max(0, target.stats.defense - power);
    if (talent === "rob" || talent === "steal") journey(state).gold += power;
    w.damage(player, target, damage, ABILITIES[talent], events, def.monster?.element);
  } else {
    w.say("正面の直線上に敵がいない。", events);
    return false;
  }
  return true;
}

function inLine(a: Position, b: Position) {
  return a.x === b.x || a.y === b.y || Math.abs(a.x - b.x) === Math.abs(a.y - b.y);
}

/** An ability replaces one enemy action. The probability and strength live on its row. */
export function enemyTalent(w: World, actor: EntityInstance, spec: Monster, events: GameEvent[]): boolean {
  const { player, state } = w;
  const { ability, power } = spec;
  if (!ability || !actor.stats || !player.stats || ["guard", "sense", "hide"].includes(ability)) return false;
  const delta = chebyshevDistance(actor.position, player.position);
  const close = delta === 1 && w.step(actor.position, player.position);
  if (!close && (state.journey?.silenceUntil || wearing(state,"quiet") || !w.sees(actor.position, player.position))) return false;
  if (
    !close &&
    !["shoot", "flame", "pull", "rush", "leap", "call", "heal", "regen", "split", "snare", "blink"].includes(ability)
  )
    return false;
  if (["shoot", "flame", "pull"].includes(ability) && (!inLine(actor.position, player.position) || delta > 6)) return false;
  if (!w.beforeCrossroads && (ability === "shoot" || ability === "flame" || ability === "pull")) {
    let from = actor.position;
    for (let i=0; i<delta; i++) {
      const to = {x:from.x + Math.sign(player.position.x - from.x), y:from.y + Math.sign(player.position.y - from.y)};
      if (!w.fly(from,to)) return false;
      from=to;
    }
  }
  if (w.random(100, "talent:" + actor.id, events) >= spec.chance) return false;
  actor.facing = directionToward(actor.position, player.position) ?? actor.facing;
  const say = () => w.say(actor.name + "の" + ABILITIES[ability] + "！", events, "danger", actor);
  const damage = (amount: number) => {
    const ranged=ability==="shoot" || ability==="flame";
    if (ability==="flame" && wearing(state,"shelter")) amount=Math.max(1,Math.floor(amount/4));
    const reflected=ranged && wearing(state,"reflect") ? Math.floor(amount/2) : 0;
    w.damage(actor, player, amount-reflected, ABILITIES[ability], events, spec.element);
    if (reflected && actor.stats?.hp && player.stats?.hp) w.damage(player,actor,reflected,"反射",events);
  };
  if (isStatus(ability)) {
    if (player.statuses?.[ability]) return false;
    w.status(player, ability, Math.min(3, power), actor.id, events);
    return true;
  }
  switch (ability) {
    case "shoot":
    case "flame":
    case "pierce":
    case "poison":
    case "force":
      damage(power * (ability === "flame" ? 3 : 2) + 1);
      break;
    case "bleed":
      damage(power * 2 + 1);
      w.heal(actor, power * 2, actor.id, events);
      break;
    case "rust":
      say();
      rust(w, events);
      break;
    case "rob":
      journey(state).gold = Math.max(0, journey(state).gold - 3 * power);
      say();
      break;
    case "steal": {
      const j = journey(state);
      const index = state.inventory.findIndex((i) => i.id !== j.accessory && !j.shop?.unpaid.includes(i.id) && i.group !== "key" && !i.contents?.length);
      if (index < 0 || j.stolen) return false;
      const item = state.inventory[index];
      j.stolen = { thief: actor.id, item };
      removeFromBag(state, index);
      w.say(actor.name + "が" + item.name + "を盗んだ！ 倒して取り返そう。", events, "danger", actor);
      break;
    }
    case "blink":
      warp(w, actor, events);
      say();
      break;
    case "call":
      summon(w, actor.position, events);
      say();
      break;
    case "split":
      if (actor.stats.hp < 4) return false;
      summon(w, actor.position, events, actor);
      say();
      break;
    case "heal":
    case "regen": {
      const target =
        ability === "regen"
          ? actor
          : state.entities.find(
              (e) =>
                e.kind === "enemy" &&
                e.stats &&
                e.stats.hp < e.stats.maxHp &&
                chebyshevDistance(e.position, actor.position) < 4,
            );
      if (!target?.stats || target.stats.hp >= target.stats.maxHp) return false;
      w.heal(target, power * 2, actor.id, events);
      say();
      break;
    }
    case "push":
    case "pull":
      say();
      displace(w, player, actor.position, power, events, ability === "pull");
      damage(power);
      break;
    case "curse":
      say();
      w.feed(-power * 2, events);
      break;
    case "snare":
      if (!spec.trap || !armTrap(w, actor.position, spec.trap, false)) return false;
      say();
      break;
    case "leap":
    case "rush": {
      if (close) return false;
      const spots = DIRECTIONS.map((d) => DIRECTION_DELTAS[d])
        .map((d) => ({ x: player.position.x + d.x, y: player.position.y + d.y }))
        .filter((p) => !w.blocker(p) && !w.resident(p) && w.step(player.position, p));
      if (!spots.length) return false;
      teleport(w, actor, spots[w.random(spots.length, "leap", events)], events);
      say();
      break;
    }
    default:
      return false;
  }
  return true;
}
