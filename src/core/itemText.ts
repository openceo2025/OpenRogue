import { PATTERNS, SEALS, SEAL_TEXT, weaponReach, seals, techniques } from "./armory";
import { describeClause, GROUPS, readProgram, VERBS, type AbilityBonus } from "./adventure";
import { BAGS, BAG_DETAILS, holyWater, affinity, elementalDamage } from "./discovery";
import type { Monster } from "./adventure";
import { isStatus, STATUS } from "./status";
import type { ItemCategory, ItemProperties } from "./types";
import { EFFECT_RULES, ITEM_KINDS } from "./itemRules";
import { THROW_DAMAGE, THROW_RANGE } from "./gameProtocol";

/** Minimum steps a teleport moves the player; the engine and item descriptions share it. */
export const TELEPORT_MIN_DISTANCE = 8;

type DescribedItem = ItemProperties & { name: string; plus?: number };

/** The name shown for an item, with its upgrade level: "青銅の剣+2". */
export function itemDisplayName(item: { name: string; plus?: number; count?: number; charges?:number; item?: ItemProperties }): string {
  const count = item.count ?? item.item?.count;
  const charges = item.charges ?? item.item?.charges;
  if (charges !== undefined) return item.name+"［"+charges+"］";
  if (count !== undefined) return `${item.name}×${count}`;
  return item.plus ? `${item.name}+${item.plus}` : item.name;
}

export function itemCategoryLabel(category: ItemCategory): string {
  return ITEM_KINDS[category].label;
}

/** Describe the consequence before the player commits a throw, especially for healing herbs. */
export function throwSummary(item: ItemProperties, who?: AbilityBonus, target?: Pick<Monster,"weak"|"resist"|"undead"|"element">): string {
  if (item.unknown) return "未識別・効果不明";
  if (holyWater(item)) return target ? (target.undead ? "一撃で浄化" : "敵のHPを回復") : "アンデッドを一撃で浄化。ほかの敵はHP回復";
  const damage = (raw: number) => elementalDamage(raw, affinity(item.element, target));
  if (item.category === "ammo") return `1本で${damage((item.attack ?? 0) + (who?.trait === "bow" ? who.bonus ?? 1 : 0))}ダメージ`;
  if (item.category === "herb" && item.effect && EFFECT_RULES[item.effect.type].thrown === "effect") {
    const { type, amount } = item.effect;
    if (isStatus(type)) return `敵に${EFFECT_RULES[type].label}・${amount}ターン`;
    if (type === "blast") return `${damage(amount)}ダメージ`;
    if (type === "heal") return `敵のHPを${amount}回復`;
    if (type === "teleport") return "敵をワープさせる";
    return "敵を強くする";
  }
  return `${damage(THROW_DAMAGE)}ダメージ`;
}

/** A few words for a bag slot, such as "HP+12" or "攻撃+3". */
export function itemSummary(item: DescribedItem, who?:AbilityBonus): string {
  const plus = item.plus ?? 0;
  if (item.unknown) return "未識別 ・ "+(item.group ? GROUPS[item.group] : itemCategoryLabel(item.category));
  if (item.group==="key") return "宝箱・扉 · 進行には不要";
  if (item.imprint) return "刻印 · "+SEALS[item.imprint]+" ＋"+(item.effect?.amount ?? 1);
  const traits=[...seals(item).map(k => SEALS[k]),item.cursed && "呪い"].filter(Boolean).join("・");
  if (item.group==="accessory" && traits) return "装着 · "+traits;
  if (item.effect?.type==="invoke" && item.program) {
    const block=readProgram(item.program)[0];
    if (item.program.includes("/shape/")) return "食事・変身";
    if (item.group==="accessory") return "装身具 · 装着中に発動";
    return (item.group?GROUPS[item.group]+" · ":"")+VERBS[block.verb];
  }
  if (item.category === "ammo") return throwSummary(item,who);
  if (item.category === "weapon") {
    const effect=item.program && VERBS[readProgram(item.program)[0].verb];
    return ["攻撃+"+((item.attack??0)+plus),weaponReach(item).filter(k=>k!=="point").map(k=>PATTERNS[k]).join("・"),traits || effect,
      item.critical ? "会心+"+item.critical+"%" : undefined].filter(Boolean).join(" · ");
  }
  if (item.category === "armor") return ["防御+"+((item.defense ?? 0)+plus),traits || (item.program && VERBS[readProgram(item.program)[0].verb])].filter(Boolean).join(" · ");
  const bonus = who?.trait==="prayer" && item.effect?.type==="heal" || who?.trait==="lore" && item.category==="scroll"
    ? who.bonus??1 : 0;
  const amount = (item.effect?.amount ?? 0)+bonus;
  if (item.effect && isStatus(item.effect.type)) {
    const rule = EFFECT_RULES[item.effect.type];
    const who = rule.harmful && item.category === "scroll" ? "視界の敵" : "自分";
    return `${who}に${rule.label}・${amount}ターン`;
  }
  switch (item.effect?.type) {
    case "heal":
      return `HP+${amount}`;
    case "attackUp":
      return `攻撃力+${amount}（永続）`;
    case "defenseUp":
      return `防御力+${amount}（永続）`;
    case "maxHpUp":
      return `最大HP+${amount}`;
    case "identify": return "未識別品を1つ鑑定";
    case "store":
      return (item.storage ? BAGS[item.storage] : "収納")+" "+(item.contents?.length??0)+"/"+amount+
        (item.fuel===undefined ? "" : " ・ 残"+Math.min(item.fuel,amount)+"回");
    case "fuse":
      return `合成 · 強さ+${amount}`;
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

/** One entry for side-by-side reading. Keep the numerical effects, leave the
 * generic handling instructions and the full affinity table to the detail view. */
export function effectLines(item: DescribedItem): string[] {
  const lines:string[] = [];
  if (item.category==="weapon" || item.category==="armor" || item.category==="ammo") {
    lines.push(itemSummary({ ...item, program:undefined }));
  } else if (item.imprint) lines.push(itemSummary(item));
  else if (item.effect?.type==="store") {
    lines.push(itemSummary(item), BAG_DETAILS[item.storage ?? "keep"]);
  } else if (holyWater(item)) lines.push("飲むと回復。投げるとアンデッドを一撃で浄化。");
  else if (item.effect?.type!=="invoke") lines.push(describeBase(item)[0] ?? itemSummary(item));
  for (const k of seals(item)) lines.push(SEAL_TEXT[k]);
  if (item.imprint) lines.push(SEAL_TEXT[item.imprint]);
  if (item.capacityGain) lines.push(`最大満腹度＋${item.capacityGain}`);
  lines.push(...techniques(item).map(c=>describeClause(c,item.group)));
  return lines;
}

/** Plain sentences explaining exactly what an item does. */
export function describeItem(item: DescribedItem, who?:AbilityBonus, hasGearSummary = false): string[] {
  if (item.unknown) return ["まだ正体がわからない。使うか鑑定すると同じ種類もわかる。"];
  const notes = hasGearSummary && (item.category==="weapon" || item.category==="armor") ? [] : describeBase(item,who);
  if (holyWater(item)) notes.push("アンデッドに投げれば必ず命中し、一撃で浄化する。他の敵は回復する。");
  if (!hasGearSummary && item.category==="weapon") notes.unshift("範囲　"+weaponReach(item).map(k=>PATTERNS[k]).join(" ＋ ")+"。");
  for (const k of seals(item)) notes.push("「"+SEALS[k]+"」"+SEAL_TEXT[k]);
  if (item.imprint) notes.push("「"+SEALS[item.imprint]+"」を刻む。"+SEAL_TEXT[item.imprint]);
  if (item.cursed) notes.push("呪われている。お祓いするまで外せない。");
  if (item.capacityGain) notes.push("最大満腹度も"+item.capacityGain+"増える（上限255）。");
  if (item.group==="key") return ["宝箱や鍵の扉の隣で使うと開けられる。シーフは鍵を消費しない。","店の限定品に必要なときは持っているだけでよい。階段は鍵なしで使える。"];
  if (item.group==="accessory") notes.push("バッグのまま身につける。装身具は同時に1つまで。");
  if (item.program?.includes("/self/silence/")) notes.push("敵に気づかれにくくなる。戦いを避けすぎると経験値が不足するので、育てたい時は外そう。");
  if (item.charges) notes.push("あと"+item.charges+"回使える。");
  notes.push(...techniques(item).map(block=>describeClause(block,item.group,who)));
  return notes;
}

function describeBase(item: DescribedItem, who?:AbilityBonus): string[] {
  const plus = item.plus ?? 0;
  if (item.category === "ammo") return [`直線上の最初の相手に、防御力を無視して${(item.attack??0)+(who?.trait==="bow" ? who.bonus??1 : 0)}ダメージ。射程は${THROW_RANGE}マス。`, "外れた矢は床に落ち、拾い直せる。"];
  if (item.category === "weapon") {
    const lines = [`装備すると攻撃力が${(item.attack ?? 0) + plus}上がる。`];
    if (item.critical) lines.push(`会心の一撃が${item.critical}%出やすくなる。`);
    return lines;
  }
  if (item.category === "armor") {
    return [`装備すると防御力が${(item.defense ?? 0) + plus}上がる。`];
  }
  const bonus = who?.trait==="prayer" && item.effect?.type==="heal" || who?.trait==="lore" && item.category==="scroll"
    ? who.bonus??1 : 0;
  const amount = (item.effect?.amount ?? 0)+bonus;
  if (item.effect && isStatus(item.effect.type)) {
    const rule = EFFECT_RULES[item.effect.type];
    const who = rule.harmful && item.category === "scroll" ? "見えている敵全員" : "自分";
    return [`${who}に${amount}ターン、${rule.label}の効果。${STATUS[item.effect.type].rule}`];
  }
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
      return [`武器の攻撃力を+${amount}する。装備していない武器も選べる。`];
    case "armorUp":
      return [`防具の防御力を+${amount}する。装備していない防具も選べる。`];
    case "fuse":
      return [`武器同士か防具同士を合成する。高いほうの基本値に両方の強化値と${amount}を足す。`,
        "範囲と特殊能力を合わせる。会心率は高い方、属性は残す装備を優先する。"];
    case "identify": return ["未識別の道具を選ぶと、この冒険中は同じ種類の正体がすべてわかる。"];
    case "store":
      return [(item.fuel===0 ? "効果は使い切った。今は保存のみ。" : BAG_DETAILS[item.storage??"keep"]+
        (item.fuel===undefined ? "" : " 残り"+Math.min(item.fuel,amount)+"回。")),
        "取り出すたびに1枠減り、最後の枠が空くとほどける。中からも使える。"];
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
