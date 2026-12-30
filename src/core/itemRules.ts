import type { EquipmentSlot, ItemCategory, ItemEffectType } from "./types";
import { MAX_STORAGE } from "./gameProtocol";

/** Shared vocabulary for the workbook, workshop, inspection and combat. */
export const ITEM_KINDS = {
  consumable: { label: "道具", action: "使う", effect: true },
  herb: { label: "草", action: "飲む", effect: true },
  scroll: { label: "巻物", action: "読む", effect: true },
  food: { label: "食料", action: "食べる", effect: true },
  ammo: { label: "飛び道具", action: "撃つ", effect: false },
  weapon: { label: "武器", action: "装備する", effect: false },
  armor: { label: "防具", action: "装備する", effect: false },
} satisfies Record<ItemCategory, { label: string; action: string; effect: boolean }>;

export interface EffectRule {
  label: string;
  /** Zero means this effect has no strength parameter. */
  maxAmount: number;
  harmful?: boolean;
  thrown: "effect" | "damage";
  needsEquipment?: EquipmentSlot;
}

export const EFFECT_RULES: Record<ItemEffectType, EffectRule> = {
  invoke: { label: "効果ブロックを実行", maxAmount: 0, thrown: "damage" },
  heal: { label: "HPを回復", maxAmount: 999, thrown: "effect" },
  attackUp: { label: "攻撃力を上げる", maxAmount: 999, thrown: "effect" },
  defenseUp: { label: "防御力を上げる", maxAmount: 999, thrown: "effect" },
  maxHpUp: { label: "最大HPを上げる", maxAmount: 999, thrown: "effect" },
  weaponUp: { label: "武器を強化", maxAmount: 999, thrown: "damage", needsEquipment: "weapon" },
  armorUp: { label: "防具を強化", maxAmount: 999, thrown: "damage", needsEquipment: "armor" },
  fuse: { label: "武器・防具を合成", maxAmount: 99, thrown: "damage" },
  identify: { label: "道具を識別", maxAmount: 0, thrown: "damage" },
  store: { label: "道具を収納", maxAmount: MAX_STORAGE, thrown: "damage" },
  teleport: { label: "ワープ", maxAmount: 0, thrown: "effect" },
  blast: { harmful: true, label: "見えている敵にダメージ", maxAmount: 999, thrown: "effect" },
  reveal: { label: "階の地図を表示", maxAmount: 0, thrown: "damage" },
  food: { label: "満腹度を回復", maxAmount: 999, thrown: "damage" },
  sleep: { label: "眠り", harmful: true, maxAmount: 99, thrown: "effect" },
  confuse: { label: "混乱", harmful: true, maxAmount: 99, thrown: "effect" },
  slow: { label: "鈍足", harmful: true, maxAmount: 99, thrown: "effect" },
  haste: { label: "倍速", maxAmount: 99, thrown: "effect" },
  paralyze: { label: "かなしばり", harmful: true, maxAmount: 99, thrown: "effect" },
};
