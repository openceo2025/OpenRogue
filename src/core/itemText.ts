import type { ItemCategory, ItemProperties } from "./types";

/** Minimum steps a teleport moves the player; the engine and item descriptions share it. */
export const TELEPORT_MIN_DISTANCE = 8;

type DescribedItem = ItemProperties & { name: string; plus?: number };

/** The name shown for an item, with its upgrade level: "Bronze Sword +2". */
export function itemDisplayName(item: { name: string; plus?: number }): string {
  return item.plus ? `${item.name} +${item.plus}` : item.name;
}

export function itemCategoryLabel(category: ItemCategory): string {
  return category === "weapon" ? "Weapon" : category === "armor" ? "Armor" : "Consumable";
}

/** A few words for a bag slot, such as "HP +12" or "ATK +3". */
export function itemSummary(item: DescribedItem): string {
  const plus = item.plus ?? 0;
  if (item.category === "weapon") {
    return `ATK +${(item.attack ?? 0) + plus}${item.critical ? ` · CRIT +${item.critical}%` : ""}`;
  }
  if (item.category === "armor") return `DEF +${(item.defense ?? 0) + plus}`;
  const amount = item.effect?.amount ?? 0;
  switch (item.effect?.type) {
    case "heal":
      return `HP +${amount}`;
    case "attackUp":
      return `ATK +${amount} for good`;
    case "defenseUp":
      return `DEF +${amount} for good`;
    case "maxHpUp":
      return `Max HP +${amount}`;
    case "weaponUp":
      return `Weapon +${amount}`;
    case "armorUp":
      return `Armor +${amount}`;
    case "teleport":
      return "Warp away";
    case "blast":
      return `${amount} dmg to all in sight`;
    case "reveal":
      return "Reveal floor";
    default:
      return "";
  }
}

/** Plain sentences explaining exactly what an item does. */
export function describeItem(item: DescribedItem): string[] {
  const plus = item.plus ?? 0;
  if (item.category === "weapon") {
    const lines = [`While equipped, adds ${(item.attack ?? 0) + plus} to your attack.`];
    if (item.critical) lines.push(`Critical hits happen ${item.critical}% more often.`);
    lines.push("Whetstones and similar items raise its bonus while it is equipped.");
    return lines;
  }
  if (item.category === "armor") {
    return [
      `While equipped, adds ${(item.defense ?? 0) + plus} to your defense.`,
      "Iron shards and similar items raise its bonus while it is equipped.",
    ];
  }
  const amount = item.effect?.amount ?? 0;
  switch (item.effect?.type) {
    case "heal":
      return [`Restores up to ${amount} HP. It cannot raise HP above your max HP.`];
    case "attackUp":
      return [`Permanently raises your attack by ${amount}.`];
    case "defenseUp":
      return [`Permanently raises your defense by ${amount}.`];
    case "maxHpUp":
      return [`Raises your max HP by ${amount} and restores that much HP.`];
    case "weaponUp":
      return [`Adds ${amount} to the attack bonus of the weapon you have equipped.`, "It cannot be used without a weapon."];
    case "armorUp":
      return [`Adds ${amount} to the defense bonus of the armor you have equipped.`, "It cannot be used without armor."];
    case "teleport":
      return [`Warps you to a random empty spot at least ${TELEPORT_MIN_DISTANCE} steps away. Good for escaping a bad fight.`];
    case "blast":
      return [`Deals ${amount} damage to every enemy you can see, ignoring their defense.`];
    case "reveal":
      return ["Reveals the layout of the whole floor, including the stairs, on your map."];
    default:
      return [];
  }
}
