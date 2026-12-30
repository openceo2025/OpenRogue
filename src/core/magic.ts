import type { Clause } from "./adventure";
import { engrave, quarry, wearing } from "./armory";
import type { EntityInstance, InventoryItem } from "./types";
import type { World } from "./expedition";
import { idOf, journey } from "./expedition";
import { chebyshevDistance, DIRECTION_DELTAS } from "./geometry";
import type { GameCommand, GameEvent } from "./gameProtocol";

export function bound(w: World, c: GameCommand) {
  const eq = w.state.equipment;
  if (!eq.armor?.cursed && !eq.weapon?.cursed) return false;
  if (c.type === "DropEquipment" || c.type === "Unequip") return !!eq[c.slot]?.cursed;
  if (c.type === "StoreItem" && (c.source === "weapon" || c.source === "armor")) return !!eq[c.source]?.cursed;
  if ((c.type === "UseStored" || c.type === "FuseItems") && (c.material === "weapon" || c.material === "armor"))
    return !!eq[c.material]?.cursed;
  return false;
}

export function sameFamily(w: World, prey: number | undefined, enemy: EntityInstance) {
  if (!prey) return false;
  const id = idOf("enemy", prey);
  const family = w.catalog.entities.get(id)?.monster?.family;
  return id === enemy.definitionId || (!!family && family === w.catalog.entities.get(enemy.definitionId)?.monster?.family);
}

/** Special actions share the same bounded sentences and deterministic event stream as ordinary spells. */
export function spell(w: World, item: InventoryItem, actor: EntityInstance, c: Clause, n: number, events: GameEvent[]) {
  const { state, player, area, catalog } = w;
  const j = journey(state);
  const say = (s: string) => w.say(s, events, "loot", item, item.sound);
  const { weapon, armor } = state.equipment;
  const d = DIRECTION_DELTAS[player.facing];
  const front = { x: player.position.x + d.x, y: player.position.y + d.y };
  const protectedActor = (a: EntityInstance) =>
    a.kind !== "enemy" || a.id === j.bossId || a.id === j.stolen?.thief || !a.definitionId.startsWith("enemy-");
  const choices = () =>
    area.enemySpawns.map((e) => e.definitionId).filter((id) => !j.banished?.includes(Number(id.slice(-3))));
  const alive = () => state.entities.some((e) => e === actor);
  switch (c.verb) {
    case "dread":
      actor.fearUntil = state.turn + n - 1;
      return say(actor.name + "が逃げ出した！");
    case "dismiss":
      actor.sealedUntil = state.turn + n - 1;
      return say(actor.name + "の特技を" + n + "ターン封じた。");
    case "siphon": {
      const hp = actor.stats?.hp ?? 0;
      w.damage(player, actor, n, item.name, events, item.element);
      const stolen = Math.max(0, hp - (actor.stats?.hp ?? 0));
      if (stolen) w.heal(player, stolen, item.definitionId, events);
      return say("HPを" + stolen + "吸い取った。");
    }
    case "butcher":
      if (alive()) w.meat(actor, events);
      return;
    case "morph": {
      if (!alive() || protectedActor(actor)) return say("この相手の姿は変えられない。");
      const kinds = choices().filter((id) => id !== actor.definitionId);
      if (!kinds.length) return say("変身できる魔物がいない。");
      const monster = w.spawn(kinds[w.random(kinds.length, "morph", events)], actor.position);
      state.entities[state.entities.indexOf(actor)] = monster;
      w.emit(events, { type: "EntityRemoved", entityId: actor.id, reason: "defeated" });
      w.emit(events, {
        type: "EntitySpawned",
        entityId: monster.id,
        definitionId: monster.definitionId,
        at: { ...monster.position },
      });
      return say(actor.name + "が" + monster.name + "に変わった！");
    }
    case "banish": {
      if (!alive() || protectedActor(actor)) return;
      const no = Number(actor.definitionId.slice(-3));
      const family = catalog.entities.get(actor.definitionId)?.monster?.family;
      const affected = catalog.pack.entities.filter(
        (e) => e.kind === "enemy" && (e.id === actor.definitionId || (family && e.monster?.family === family)),
      );
      j.banished = [...new Set([...(j.banished ?? []), no, ...affected.map((e) => Number(e.id.slice(-3)))])];
      state.entities = state.entities.filter((e) => {
        if (!sameFamily(w, no, e) || protectedActor(e)) return true;
        w.emit(events, { type: "EntityRemoved", entityId: e.id, reason: "defeated" });
        return false;
      });
      return say(actor.name + "をこの階から追放した。");
    }
    case "slayer": {
      const target = w.step(player.position, front) && w.blocker(front);
      if (!weapon || !target || !target.definitionId.startsWith("enemy-"))
        return say("武器を装備し、魔物と向かい合う必要がある。");
      const no = Number(target.definitionId.slice(-3));
      if (w.beforeFolio) weapon.prey = no;
      else if (!quarry(weapon).some(prey => sameFamily(w,prey,target))) {
        if (!weapon.prey) weapon.prey = no;
        else (weapon.morePrey ??= []).push(no);
      }
      return say(
        weapon.name +
          "に" +
          (catalog.entities.get(target.definitionId)?.monster?.family || target.name) +
          "への特効が宿った。",
      );
    }
    case "findFood":
      j.foodUntil = state.turn + n;
      if (c.trigger !== "use") return;
      return say("地図に食料を示した。" + state.entities.filter((e) => e.item?.category === "food").length + "か所。");
    case "sense":
      j.senseUntil = state.turn + n;
      if (c.trigger !== "use") return;
      return say("地図に魔物の位置が浮かび上がった。");
    case "findMagic":
      j.magicUntil = state.turn + n;
      if (c.trigger === "use") say("巻物・杖・装身具・宝物の気配が紫に光る。");
      return;
    case "grow":
      w.grow(events);
      return;
    case "weaken":
      if (wearing(state, "sustain")) return say("抗毒の印が力を守った。");
      j.strengthLoss = Math.max(n, j.strengthLoss ?? 0);
      return say("毒が回り、力が" + j.strengthLoss + "下がっている。解毒か宿で治る。");
    case "blind":
      if (wearing(state, "clarity")) return say("明鏡の印が目を守った。");
      j.blindUntil = state.turn + n;
      return say("目の前が暗くなった。" + n + "ターンの間、迷宮で遠くを見通せない。");
    case "summon": {
      const kinds = choices();
      const cells = w.open(player.position, 1).filter((p) => chebyshevDistance(player.position, p) <= 3);
      if (
        !cells.length ||
        area.peace ||
        area.court ||
        !kinds.length ||
        state.entities.filter((e) => e.kind === "enemy").length >= (area.spawnCap ?? area.enemies + 3)
      )
        return say("遠くから鳴き声が聞こえた。");
      const at = cells[w.random(cells.length, "spell:at", events)];
      const enemy = w.spawn(kinds[w.random(kinds.length, "spell:kind", events)], at);
      state.entities.push(enemy);
      w.emit(events, { type: "EntitySpawned", entityId: enemy.id, definitionId: enemy.definitionId, at });
      return say(enemy.name + "が現れた！");
    }
    case "alarm":
      delete j.silenceUntil;
      for (const e of state.entities)
        if (e.kind === "enemy") {
          if (e.statuses?.sleep) {
            delete e.statuses.sleep;
            if (!Object.keys(e.statuses).length) delete e.statuses;
            w.emit(events, { type: "StatusEnded", actorId: e.id, status: "sleep", reason: "expired" });
          }
          e.target = { ...player.position };
        }
      return say("甲高い音が響き、魔物が集まり始めた！");
    case "sober":
      for (const eq of [weapon, armor, ...state.inventory]) if (eq) delete eq.cursed;
      return say("装備の呪いが解けた。");
    case "curse": {
      const eq = weapon ?? armor;
      if (!eq) return say("呪いは空を切った。");
      eq.cursed = true;
      return say(eq.name + "が呪われて外れなくなった！");
    }
    case "confuseTouch":
      j.hexNext = n;
      return say("手が輝き始めた。次に攻撃を当てると混乱させる。");
    case "proof":
      if (!armor) return say("盾を装備していない。");
      engrave(armor, "ward", w.beforeFolio);
      return say(armor.name + "に防錆の印を刻んだ。");
    case "recharge": {
      let count = 0;
      for (const wand of state.inventory)
        if (wand.charges && wand.charges < 99) {
          wand.charges = Math.min(99, wand.charges + n);
          count++;
        }
      return say(count + "本の杖に魔力が戻った。");
    }
    case "enchant":
    case "fortify": {
      const slot = c.verb === "enchant" ? "weapon" : "armor";
      const eq = state.equipment[slot];
      if (!eq) return say("対象の装備がない。");
      eq.plus += n;
      w.emit(events, { type: "ItemUpgraded", itemId: eq.id, slot, plus: eq.plus });
      return say(eq.name + "が光り、＋" + n + "強くなった。");
    }
    case "dispel": {
      const old = j.traps.length;
      j.traps = j.traps.filter((t) => t.ally || chebyshevDistance(player.position, t) > n);
      return say(old - j.traps.length + "個の罠が消えた。");
    }
    case "light": {
      const { x, y } = player.position;
      state.explored = state.explored.map((row, iy) => {
        const dy = Math.abs(iy - y);
        if (dy > n) return row;
        const dx = Math.floor(Math.sqrt(n * n - dy * dy));
        const start = Math.max(0, x - dx),
          end = Math.min(row.length, x + dx + 1);
        return row.slice(0, start) + "1".repeat(end - start) + row.slice(end);
      });
      w.emit(events, { type: "MapRevealed", floor: state.floor });
      return say("灯りが周りの地形を照らした。");
    }
    case "amnesia":
      state.explored = state.explored.map((row) => "0".repeat(row.length));
      return say("これまで歩いた地図を忘れてしまった！");
    case "sanctuary":
      j.sanctuary = { ...player.position, until: state.turn + n - 1 };
      return say("足元に魔物を寄せつけない聖域が生まれた。");
    case "dig":
      if (!w.dig(front, events)) say("この先は掘れない。");
      return;
    case "blank":
      return say("何も書かれていない。");
  }
}
