import { MAX_STACK } from "./gameProtocol";
import { positionsEqual } from "./geometry";
import type { EntityInstance, GameSnapshot, InventoryItem, ItemCategory, ItemEffectType } from "./types";

type Bag = Pick<GameSnapshot, "inventory" | "bagSlots" | "ammoId">;

/**
 * Keep the inventory dense for old runs and bots. Once a player drags an item, its visible
 * slot stays put even when a neighbouring slot is consumed. Commands always use visible slots.
 */
export function slotOfIndex(bag: Bag, index: number): number {
  return bag.bagSlots?.[index] ?? index;
}

export function indexOfSlot(bag: Bag, slot: number): number {
  return bag.bagSlots ? bag.bagSlots.indexOf(slot) : slot < bag.inventory.length ? slot : -1;
}

export function bagItem(bag: Bag, slot: number): InventoryItem | undefined {
  return bag.inventory[indexOfSlot(bag, slot)];
}

export function removeFromBag(bag: Bag, index: number): void {
  bag.inventory.splice(index, 1);
  bag.bagSlots?.splice(index, 1);
}

function manualSlots(bag: Bag): number[] {
  return bag.bagSlots ??= bag.inventory.map((_, i) => i);
}

/** The caller checks capacity and that the requested slot is free. */
export function addToBag(bag: Bag, item: InventoryItem, to?: number): number {
  if (to !== undefined) manualSlots(bag);
  let slot = to ?? bag.inventory.length;
  if (bag.bagSlots) {
    if (to === undefined) {
      slot = 0;
      while (bag.bagSlots.includes(slot)) slot++;
    }
    bag.bagSlots.push(slot);
  }
  bag.inventory.push(item);
  return slot;
}

/** A dragged stack fills its destination first. Extra arrows stay in the original slot. */
export function mergeCount(from: InventoryItem, to?: InventoryItem) {
  if (!to || from.category !== "ammo" || to.category !== "ammo" || to.definitionId !== from.definitionId ||
      from.id === to.id || from.plus !== to.plus) return 0;
  return Math.max(0, Math.min(from.count ?? 1, MAX_STACK - (to.count ?? 1)));
}

function mergeInto(bag: Bag, index: number, target: InventoryItem) {
  const source = bag.inventory[index];
  const count = mergeCount(source, target);
  if (!count) return false;
  target.count = (target.count ?? 1) + count;
  source.count = (source.count ?? 1) - count;
  if (!source.count) {
    if (bag.ammoId === source.id) bag.ammoId = target.id;
    removeFromBag(bag, index);
  }
  return true;
}

export function groupAmmo(bag: Bag) {
  for (let i = 0; i < bag.inventory.length; i++) {
    const target = bag.inventory[i];
    if (target.category !== "ammo") continue;
    for (let k = bag.inventory.length - 1; k > i && (target.count ?? 1) < MAX_STACK; k--) {
      mergeInto(bag, k, target);
    }
  }
}

export function moveInBag(bag: Bag, from: number, to: number, combine = true): boolean {
  const index = indexOfSlot(bag, from);
  if (index < 0 || from === to) return false;
  const slots = manualSlots(bag);
  const other = slots.indexOf(to);
  if (other >= 0 && combine && mergeInto(bag,index,bag.inventory[other])) return true;
  if (other >= 0) slots[other] = from;
  slots[index] = to;
  return true;
}

/** The marker and the shoot command must agree, including while loading an older save. */
export function quickShot(snapshot: Bag & Pick<GameSnapshot, "ammoId">): { item: InventoryItem; slot: number } | undefined {
  let first: { item: InventoryItem; slot: number } | undefined;
  for (const [index, item] of snapshot.inventory.entries()) {
    if (item.category !== "ammo") continue;
    const slot = slotOfIndex(snapshot, index);
    if (item.id === snapshot.ammoId) return { item, slot };
    if (!first || slot < first.slot) first = { item, slot };
  }
  return first;
}

export function stackIndex(bag: Bag, item: InventoryItem): number {
  return item.category === "ammo" ? bag.inventory.findIndex((held) =>
    held.definitionId === item.definitionId && (held.count ?? 1) + (item.count ?? 1) <= MAX_STACK,
  ) : -1;
}

export function capacity(item?: InventoryItem): number {
  return item?.effect?.type === "store" ? item.effect.amount : 0;
}

export function isGear(item?: InventoryItem): item is InventoryItem & { category: "weapon" | "armor" } {
  return item?.category === "weapon" || item?.category === "armor";
}

/** Keep the base's identity and critical chance, the stronger raw stat, and both upgrades. */
export function upgradedPlus(tool: InventoryItem, target: InventoryItem, material?: InventoryItem): number | undefined {
  if (!isGear(target) || !tool.effect) return;
  const { type, amount } = tool.effect;
  if (type === "fuse") {
    if (!material || material.id === target.id || material.category !== target.category) return;
    const stat = target.category === "weapon" ? "attack" : "defense";
    return target.plus + material.plus + Math.max(0, (material[stat] ?? 0) - (target[stat] ?? 0)) + amount;
  }
  if (!material && type === (target.category === "weapon" ? "weaponUp" : "armorUp")) return target.plus + amount;
}

export function carriedItem(entity: EntityInstance): InventoryItem {
  if (!entity.item) throw new Error("Only floor items can be carried.");
  const { id, definitionId, name, artKey, plus = 0, item } = entity;
  return { id, definitionId, name, artKey, plus, ...item, ...(item.effect && { effect: { ...item.effect } }) };
}

export function underfoot(snapshot: GameSnapshot): InventoryItem | undefined {
  const entity = snapshot.entities.find((other) => other.item && positionsEqual(other.position, snapshot.player.position));
  return entity && carriedItem(entity);
}

const GROUPS: ItemCategory[] = ["weapon", "armor", "ammo", "food", "herb", "scroll", "consumable"];
const EFFECTS: ItemEffectType[] = ["heal", "maxHpUp", "food", "blast", "teleport", "reveal", "attackUp", "defenseUp", "weaponUp", "armorUp", "fuse", "store", "haste", "sleep", "paralyze", "confuse", "slow"];

function strength(item: InventoryItem): number {
  return (item.attack ?? item.defense ?? item.effect?.amount ?? 0) + item.plus;
}

/** No locale-dependent ordering: a replay made in one browser must work in another. */
export function compareItems(a: InventoryItem, b: InventoryItem): number {
  const group = GROUPS.indexOf(a.category) - GROUPS.indexOf(b.category);
  const effect = a.effect && b.effect ? EFFECTS.indexOf(a.effect.type) - EFFECTS.indexOf(b.effect.type) : 0;
  return group || effect || strength(b) - strength(a) || (b.critical ?? 0) - (a.critical ?? 0)
    || (b.count ?? 0) - (a.count ?? 0)
    || (a.definitionId < b.definitionId ? -1 : a.definitionId > b.definitionId ? 1 : 0);
}
