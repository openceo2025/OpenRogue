import type { ItemCategory, ItemProperties } from "./types";

/** Minimum steps a teleport moves the player; the engine and item descriptions share it. */
export const TELEPORT_MIN_DISTANCE = 8;

type DescribedItem = ItemProperties & { name: string; plus?: number };

/** The name shown for an item, with its upgrade level: "青銅の剣+2". */
export function itemDisplayName(item: { name: string; plus?: number }): string {
  return item.plus ? `${item.name}+${item.plus}` : item.name;
}

export function itemCategoryLabel(category: ItemCategory): string {
  return category === "weapon" ? "武器" : category === "armor" ? "防具" : "道具";
}

/** A few words for a bag slot, such as "HP+12" or "攻撃+3". */
export function itemSummary(item: DescribedItem): string {
  const plus = item.plus ?? 0;
  if (item.category === "weapon") {
    return `攻撃+${(item.attack ?? 0) + plus}${item.critical ? ` · 会心+${item.critical}%` : ""}`;
  }
  if (item.category === "armor") return `防御+${(item.defense ?? 0) + plus}`;
  const amount = item.effect?.amount ?? 0;
  switch (item.effect?.type) {
    case "heal":
      return `HP+${amount}`;
    case "attackUp":
      return `攻撃力+${amount}（永続）`;
    case "defenseUp":
      return `防御力+${amount}（永続）`;
    case "maxHpUp":
      return `最大HP+${amount}`;
    case "weaponUp":
      return `武器+${amount}`;
    case "armorUp":
      return `防具+${amount}`;
    case "teleport":
      return "遠くへワープ";
    case "blast":
      return `見える敵に${amount}ダメージ`;
    case "reveal":
      return "フロアの地図";
    case "food":
      return `満腹度+${amount}`;
    default:
      return "";
  }
}

/** Plain sentences explaining exactly what an item does. */
export function describeItem(item: DescribedItem): string[] {
  const plus = item.plus ?? 0;
  if (item.category === "weapon") {
    const lines = [`装備すると攻撃力が${(item.attack ?? 0) + plus}上がる。`];
    if (item.critical) lines.push(`会心の一撃が${item.critical}%出やすくなる。`);
    lines.push("装備中に砥石などを使うと、さらに強くなる。");
    return lines;
  }
  if (item.category === "armor") {
    return [`装備すると防御力が${(item.defense ?? 0) + plus}上がる。`, "装備中に鉄のかけらなどを使うと、さらに強くなる。"];
  }
  const amount = item.effect?.amount ?? 0;
  switch (item.effect?.type) {
    case "heal":
      return [`HPを最大${amount}回復する。最大HPを超えては回復しない。`];
    case "attackUp":
      return [`攻撃力がずっと${amount}上がる。`];
    case "defenseUp":
      return [`防御力がずっと${amount}上がる。`];
    case "maxHpUp":
      return [`最大HPが${amount}上がり、同じだけHPも回復する。`];
    case "weaponUp":
      return [`装備中の武器の強さを+${amount}する。`, "武器を装備していないと使えない。"];
    case "armorUp":
      return [`装備中の防具の強さを+${amount}する。`, "防具を装備していないと使えない。"];
    case "teleport":
      return [`${TELEPORT_MIN_DISTANCE}歩以上離れた、どこかの空いている場所へワープする。危ない戦いから逃げるのに便利。`];
    case "blast":
      return [`見えているすべての敵に、防御力を無視して${amount}のダメージを与える。`];
    case "reveal":
      return ["階段を含め、フロア全体の地図が明らかになる。"];
    case "food":
      return [`満腹度を最大${amount}回復する。満腹度の最大値を超えては回復しない。`, "満腹度が0になると、毎ターンHPが減り、自然に回復しなくなる。"];
    default:
      return [];
  }
}
