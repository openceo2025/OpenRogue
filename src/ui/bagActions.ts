import type { GameCommand } from "../core/gameProtocol";
import { bagItem, slotOfIndex, underfoot } from "../core/inventory";
import type { Direction, EquipmentSlot, GameSnapshot, InventoryItem } from "../core/types";

export type ItemSource = { kind: "floor" } | { kind: "bag"; slot: number } | { kind: "equipment"; slot: EquipmentSlot };
export type Throwable = Exclude<ItemSource, { kind: "equipment" }>;
export interface ThrowAim {
  source: Throwable;
  item: InventoryItem;
  direction?: Direction;
}

export function sourceItem(snapshot: GameSnapshot, source: ItemSource): InventoryItem | undefined {
  switch (source.kind) {
    case "floor": return underfoot(snapshot);
    case "bag": return bagItem(snapshot, source.slot);
    case "equipment": return snapshot.equipment[source.slot];
  }
}

export function readSource(value: string | undefined): ItemSource | undefined {
  if (value === "floor") return { kind: "floor" };
  if (value === "weapon" || value === "armor") return { kind: "equipment", slot: value };
  if (value && /^\d+$/.test(value)) return { kind: "bag", slot: Number(value) };
  return undefined;
}

export function quickShot(snapshot: GameSnapshot, selected?: string): { item: InventoryItem; slot: number } | undefined {
  let first: { item: InventoryItem; slot: number } | undefined;
  for (const [index, item] of snapshot.inventory.entries()) {
    if (item.category !== "ammo") continue;
    const slot = slotOfIndex(snapshot, index);
    if (item.definitionId === selected) return { item, slot };
    if (!first || slot < first.slot) first = { item, slot };
  }
  return first;
}

export function useCommand(source: ItemSource): GameCommand {
  switch (source.kind) {
    case "floor": return { type: "UseFloor" };
    case "bag": return { type: "UseItem", slot: source.slot };
    case "equipment": return { type: "Unequip", slot: source.slot };
  }
}

export function dropCommand(source: ItemSource): GameCommand | undefined {
  if (source.kind === "bag") return { type: "DropItem", slot: source.slot };
  if (source.kind === "equipment") return { type: "DropEquipment", slot: source.slot };
  return undefined;
}

/** Translate a drag into exactly one ordinary command, or cancel an incompatible move. */
export function transfer(snapshot: GameSnapshot, from: ItemSource, to: ItemSource): GameCommand | undefined {
  const item = sourceItem(snapshot, from);
  if (!item) return undefined;
  const target = sourceItem(snapshot, to);
  if (item.id === target?.id) return undefined;
  if (to.kind === "equipment") return item.category === to.slot ? useCommand(from) : undefined;
  if (to.kind === "floor") {
    if (!target) return dropCommand(from);
    if (from.kind === "bag") return { type: "ExchangeFloor", slot: from.slot };
    return target.category === item.category ? { type: "UseFloor" } : undefined;
  }
  if (from.kind === "bag") return { type: "MoveItem", from: from.slot, to: to.slot };
  if (from.kind === "floor") return target ? { type: "ExchangeFloor", slot: to.slot } : { type: "PickUp", to: to.slot };
  if (!target) return { type: "Unequip", slot: from.slot, to: to.slot };
  return target.category === from.slot ? { type: "UseItem", slot: to.slot } : undefined;
}
