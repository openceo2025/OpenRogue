import { changesItem } from "../core/storage";
import { readProgram } from "../core/adventure";
import { visibleFlight } from "../core/throwing";
import { positionsEqual } from "../core/geometry";
import type { GameCommand } from "../core/gameProtocol";
import { bagItem, capacity, isGear, mergeCount, slotOfIndex, underfoot, upgradedPlus } from "../core/inventory";
import type { Direction, EquipmentSlot, GameSnapshot, InventoryItem, ItemLocation, LooseItem } from "../core/types";

export type ItemSource = { kind: "floor"; inside?: number } | { kind: "bag"; slot: number; inside?: number } | { kind: "equipment"; slot: EquipmentSlot };
export type Throwable = Exclude<ItemSource, { kind: "equipment" }>;
export interface ThrowAim {
  source: Throwable | { kind:"hand" };
  item: InventoryItem;
  direction?: Direction;
  effect?: "line" | "front" | "friend" | "dig";
}

/** Aiming an item is only a preview. The chosen turn and use are ordinary commands. */
export function aimedEffect(item:InventoryItem): ThrowAim["effect"] {
  if (item.unknown && item.group==="staff") return "line";
  if (item.effect?.type !== "invoke" || !item.program || item.group==="accessory") return;
  for (const {trigger,target,verb} of readProgram(item.program)) {
    if (trigger==="use" && verb==="dig") return "dig";
    if (trigger==="use" && verb==="slayer") return "front";
    if (trigger==="use" && (target==="line" || target==="front" || target==="friend")) return target;
  }
}

export function aimGuide(s:GameSnapshot, aim:ThrowAim) {
  if (!aim.direction || s.player.statuses?.confuse) return { path:[], name:undefined };
  const flight = visibleFlight(s,aim.direction);
  if (aim.effect === "friend") {
    const at = flight.path[0];
    const i = at ? s.journey?.people.findIndex(p=>positionsEqual(p,at)) : -1;
    return { path:flight.path.slice(0,1), name:i!==undefined && i>=0 ? s.journey?.local[i].name : undefined };
  }
  if (aim.effect === "front" || aim.effect === "dig") return {
    path:flight.path.slice(0,1), name:flight.path.length===1 ? flight.target?.name : undefined,
  };
  return { path:flight.path, name:flight.target?.name };
}

export function sourceItem(snapshot: GameSnapshot, source: ItemSource): InventoryItem | undefined {
  if (source.kind==="equipment") return snapshot.equipment[source.slot];
  const owner = source.kind==="floor" ? underfoot(snapshot) : bagItem(snapshot,source.slot);
  return source.inside===undefined ? owner : owner?.contents?.[source.inside];
}

export function readSource(value: string | undefined): ItemSource | undefined {
  if (value === "floor") return { kind: "floor" };
  if (value === "weapon" || value === "armor") return { kind: "equipment", slot: value };
  if (value && /^\d+$/.test(value)) return { kind: "bag", slot: Number(value) };
  return undefined;
}

export { quickShot } from "../core/inventory";

export function useCommand(source: ItemSource): GameCommand {
  if (source.kind!=="equipment" && source.inside!==undefined) {
    return {type:"UseStored",container:itemLocation(source),index:source.inside};
  }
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

export interface Targeting {
  tool: Throwable;
  base?: ItemSource;
}

export type Fusion = Required<Targeting> & { material: ItemSource };

export function itemLocation(source: Throwable): LooseItem;
export function itemLocation(source: ItemSource): ItemLocation;
export function itemLocation(source: ItemSource): ItemLocation {
  return source.kind === "floor" ? "floor" : source.slot;
}

export function targeted(item: InventoryItem): boolean {
  const effect = item.effect?.type;
  return effect === "identify" || effect === "weaponUp" || effect === "armorUp" || effect === "fuse" || effect === "store";
}

/** The tap chooser, grid highlights and drag gestures all check the same eligible destinations. */
export function canTarget(snapshot: GameSnapshot, selection: Targeting, source: ItemSource): boolean {
  const tool = sourceItem(snapshot, selection.tool);
  const target = sourceItem(snapshot, source);
  if (!tool || !target || tool.id === target.id) return false;
  if (snapshot.journey?.form && !(capacity(tool) && ["keep","sort"].includes(tool.storage??"keep"))) return false;
  if (tool.effect?.type==="identify") return !!target.unknown;
  if (capacity(tool)) return !capacity(target) && (tool.contents?.length ?? 0) < capacity(tool);
  if (tool.effect?.type !== "fuse") return upgradedPlus(tool, target) !== undefined;
  if (!isGear(target)) return false;
  if (selection.base) {
    const base = sourceItem(snapshot, selection.base);
    return !!base && upgradedPlus(tool, base, target) !== undefined;
  }
  return [...snapshot.inventory, snapshot.equipment[target.category], underfoot(snapshot)]
    .some(item => item && item.id !== target.id && item.category === target.category);
}

export function mergeDestination(snapshot: GameSnapshot, held:InventoryItem) {
  const index = snapshot.inventory.findIndex(other=>mergeCount(held,other)>0);
  return index<0 ? undefined : slotOfIndex(snapshot,index);
}

export function toolCommand(tool:Throwable, target:ItemSource, identify:boolean):GameCommand {
  if (tool.inside!==undefined) return {type:"UseStored",container:itemLocation(tool),index:tool.inside,target:itemLocation(target)};
  return {type:identify ? "IdentifyItem" : "ImproveItem",tool:itemLocation(tool),target:itemLocation(target)};
}

export function fuseCommand({ tool, base, material }: Fusion): GameCommand {
  if (tool.inside!==undefined) return {type:"UseStored",container:itemLocation(tool),index:tool.inside,target:itemLocation(base),material:itemLocation(material)};
  return { type: "FuseItems", tool: itemLocation(tool), target: itemLocation(base), material: itemLocation(material) };
}

/** Translate a drag into exactly one ordinary command, or cancel an incompatible move. */
export function transfer(snapshot: GameSnapshot, from: ItemSource, to: ItemSource): GameCommand | undefined {
  const item = sourceItem(snapshot, from);
  if (!item) return undefined;
  const target = sourceItem(snapshot, to);
  if (item.id === target?.id) return undefined;
  if (target && capacity(target) && to.kind !== "equipment") {
    return canTarget(snapshot, { tool: to }, from)
      ? { type: "StoreItem", container: itemLocation(to), source: itemLocation(from) } : undefined;
  }
  if (snapshot.journey?.form) {
    if (from.kind==="equipment" || to.kind==="equipment") return;
    if (to.kind==="floor" && from.kind==="bag") return target ? {type:"ExchangeFloor",slot:from.slot} : dropCommand(from);
    if (from.kind==="floor" && to.kind==="bag") return target ? {type:"ExchangeFloor",slot:to.slot} : {type:"PickUp",to:to.slot};
    if (from.kind==="bag" && to.kind==="bag") return {type:"MoveItem",from:from.slot,to:to.slot};
    return;
  }
  if (from.kind!=="equipment" && item.effect?.type==="identify" && target?.unknown) return toolCommand(from,to,true);
  if (from.kind !== "equipment" && targeted(item) && isGear(target) && !capacity(item) && item.effect?.type!=="identify") {
    return upgradedPlus(item, target) !== undefined ? { type: "ImproveItem", tool: itemLocation(from), target: itemLocation(to) } : undefined;
  }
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

export type DragOperation = { label: string; spends?: boolean } & (
  | { kind: "apply"; command: GameCommand }
  | { kind: "fusion"; tool: Throwable }
  | { kind: "blocked" }
);

/** Use the same interpretation while hovering and on release, including in the quick slots. */
export function dragOperation(snapshot: GameSnapshot, from: ItemSource, to: ItemSource): DragOperation | undefined {
  const held = sourceItem(snapshot, from);
  const target = sourceItem(snapshot, to);
  if (!held || held.id === target?.id) return;
  if (!snapshot.journey?.form && from.kind !== "equipment" && held.effect?.type === "fuse" && isGear(target)) {
    return canTarget(snapshot, { tool: from }, to)
      ? { kind: "fusion", tool: from, label: "合成 · 素材を選ぶ" }
      : { kind: "blocked", label: target.category === "weapon" ? "武器がもう1つ必要" : "防具がもう1つ必要" };
  }
  const command = transfer(snapshot, from, to);
  if (!command) {
    const label = capacity(target) ? capacity(held) ? "袋は入れられません" : "これ以上入りません"
      : held.effect?.type === "weaponUp" ? "武器を選んでください"
      : held.effect?.type === "armorUp" ? "防具を選んでください" : "ここには移せません";
    return { kind: "blocked", label };
  }
  const action = { kind: "apply", command } as const;
  switch (command.type) {
    case "MoveItem": {
      const count = mergeCount(held,target);
      return {...action,label:count ? "まとめる ＋"+count+"本" : target ? "入れ替え" : "移動"};
    }
    case "StoreItem": return { ...action, label: target && changesItem(target,held) ? "変化を確認" : "収納" };
    case "IdentifyItem": return {...action,label:"識別 · 1回行動",spends:true};
    case "ImproveItem": return { ...action, label: `強化 +${held.effect!.amount} · 1回行動`, spends: true };
    case "UseFloor":
    case "UseItem": return { ...action, label: "装備" };
    case "Unequip": return { ...action, label: "装備を外す" };
    case "ExchangeFloor": return { ...action, label: "足元と交換" };
    case "PickUp": return { ...action, label: "拾う · 1回行動", spends: true };
    case "DropItem":
    case "DropEquipment": return { ...action, label: "置く · 1回行動", spends: true };
    default: return { ...action, label: target ? "入れ替え" : "移動" };
  }
}
