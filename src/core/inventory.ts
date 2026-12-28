import { MAX_STACK } from "./gameProtocol";
import { positionsEqual } from "./geometry";
import type { EntityInstance, GameSnapshot, InventoryItem, ItemCategory, ItemEffectType } from "./types";

type Bag = Pick<GameSnapshot, "inventory" | "bagSlots">;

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

export function moveInBag(bag: Bag, from: number, to: number): boolean {
  const index = indexOfSlot(bag, from);
  if (index < 0 || from === to) return false;
  const slots = manualSlots(bag);
  const other = slots.indexOf(to);
  if (other >= 0) slots[other] = from;
  slots[index] = to;
  return true;
}

export function stackIndex(bag: Bag, item: InventoryItem): number {
  return item.category === "ammo" ? bag.inventory.findIndex((held) =>
    held.definitionId === item.definitionId && (held.count ?? 1) + (item.count ?? 1) <= MAX_STACK,
  ) : -1;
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
const EFFECTS: ItemEffectType[] = ["heal", "maxHpUp", "food", "blast", "teleport", "reveal", "attackUp", "defenseUp", "weaponUp", "armorUp", "haste", "sleep", "paralyze", "confuse", "slow"];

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
