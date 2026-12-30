import { type World } from "./expedition";
import { MAX_STACK, type GameEvent } from "./gameProtocol";
import { capacity, compareItems, groupAmmo, isGear } from "./inventory";
import { needsFuel } from "./discovery";
import type { InventoryItem, ItemProperties } from "./types";

export function changesItem(bag: InventoryItem, item: InventoryItem) {
  return bag.storage === "change" && !!bag.fuel && item.group !== "key" && !capacity(item);
}

/** Apply the power to the new arrival only. The count belongs to the actual floor or bag instance.
 * Empty or incompatible powers still store the item normally, without using any charges. */
export function storePower(w: World, bag: InventoryItem, owner: ItemProperties, item: InventoryItem, events: GameEvent[]) {
  const contents = owner.contents!;
  const power = owner.storage;
  if (!power || power === "keep" || (needsFuel(power) && !owner.fuel)) return;
  const stats = w.player.stats!;
  const { state } = w;
  const say = (text: string) => w.say(text, events, "loot", bag, bag.sound);
  switch (power) {
    case "identify":
      w.identify(item, events);
      return;
    case "sort":
      groupAmmo({ inventory: contents });
      contents.sort(compareItems);
      return;
    case "change": {
      if (!changesItem(bag, item)) return;
      const options = w.catalog.pack.entities.filter(
        (d) => d.item && d.id !== item.definitionId && d.item.group !== "key" && d.item.effect?.type !== "store",
      );
      if (!options.length) return;
      const next = w.item(options[w.random(options.length, "change:" + bag.definitionId, events)].id);
      contents[contents.length - 1] = next;
      say(item.name + "が「" + next.name + "」に変わった！");
      break;
    }
    case "heal": {
      const amount = Math.min(stats.maxHp - stats.hp, 30);
      if (amount <= 0) return;
      w.heal(w.player, amount, "storage", events);
      say("HPが" + amount + "回復した。");
      break;
    }
    case "arrows": {
      if (item.category !== "ammo" || (item.count ?? 1) >= MAX_STACK) return;
      item.count = Math.min(MAX_STACK, (item.count ?? 1) + 5);
      say(item.name + "が" + item.count + "本になった。");
      break;
    }
    case "forge":
    case "master":
      if (!isGear(item)) return;
      item.plus += power === "master" ? 2 : 1;
      say(item.name + "が＋" + item.plus + "になった。");
      break;
    case "recharge":
      if (!item.charges || item.charges >= 99) return;
      item.charges = Math.min(99, item.charges + 2);
      say(item.name + "を充填した。残り" + item.charges + "回。");
      break;
    case "copy": {
      if (
        contents.length >= capacity(bag) ||
        item.group === "key" ||
        item.charges ||
        !["food", "herb", "scroll"].includes(item.category)
      )
        return;
      const twin = { ...item, id: w.item(item.definitionId).id };
      if (item.effect) twin.effect = { ...item.effect };
      contents.push(twin);
      say(item.name + "がもう1つできた。");
      break;
    }
    case "meal": {
      const before = state.fullness;
      if (before === undefined || before >= (state.fullnessMax ?? w.hero.fullness ?? 0)) return;
      w.feed(20, events);
      say("満腹度が" + (state.fullness! - before) + "回復した。");
      break;
    }
  }
  owner.fuel = (owner.fuel ?? 1) - 1;
}
