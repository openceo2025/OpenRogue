import type { World } from "./expedition";
import { idOf, journey } from "./expedition";
import { addToBag, bagItem, carriedItem } from "./inventory";
import { atThreshold, bill, detectHand, giveBack, inside, priceTag, purchaseHand, refund, removeOffer, reserved, unseen } from "./market";
import { positionsEqual } from "./geometry";
import { wearing } from "./armory";
import type { GameCommand, GameEvent } from "./gameProtocol";
import type { EntityInstance } from "./types";

const handOnly = ["Attack", "Imitate", "Throw", "ThrowFloor", "SelectAmmo"];
const touchesGround = (c: GameCommand) =>
  ["UseFloor", "ExchangeFloor", "ThrowFloor"].includes(c.type) ||
  ["source", "container", "tool", "target", "material"].some((k) => Reflect.get(c, k) === "floor");

/** An unpaid object cannot be laundered by equipping it, fusing it, nesting it, using
 * it underfoot, or merging its arrows. Free turns cannot reroll a keeper's gaze. */
export function blockedAction(w: World, c: GameCommand) {
  const j = w.state.journey;
  if (!j) return;
  const s = j.shop;
  if (s?.question && !["BuyHand", "ReturnHand"].includes(c.type)) return "店主に返事をしよう。";
  if (j.hand) {
    if (handOnly.includes(c.type)) return "手荷物を置くか、投げるか、バッグに入れよう。";
    if (["UseItem", "UseFloor", "UseStored"].includes(c.type)) return "手荷物を下ろしてから使おう。";
    if (priceTag(j, j.hand) && (c.type === "Visit" || c.type === "Reply" || c.type === "PickUp"))
      return "手に持った品を先に精算するか、売り場へ戻そう。";
  }
  if (!s) return;
  if (reserved(j, w.player.position) && (touchesGround(c) || c.type === "DropItem" || c.type === "DropEquipment"))
    return "売り場の品は「持つ」か「拾う」で手に取ろう。";
  if (s.unpaid.length) {
    if (c.type === "PickUp" && reserved(j, w.player.position)) return;
    if (c.type === "UseItem" && !s.unpaid.includes(bagItem(w.state, c.slot)?.id ?? "")) return;
    if (!["Wait", "Turn", "MovePlayer", "ReturnGoods", "Visit", "Reply", "Attack", "Descend", "Revert"].includes(c.type))
      return "先に店主と精算するか返品しよう。";
  }
}

export function handleHand(w: World, c: GameCommand, floor: EntityInstance | undefined, events: GameEvent[]) {
  const { state, player } = w,
    j = journey(state);
  const hand = j.hand;
  const full = state.inventory.length >= (w.hero.bagSize ?? 20);
  const tag = priceTag(j, hand);
  const remove = () => {
    if (!floor) return;
    state.entities = state.entities.filter((e) => e !== floor);
    w.emit(events, { type: "EntityRemoved", entityId: floor.id, reason: "picked-up" });
  };
  const fail = (s: string) => {
    w.say(s, events, "danger");
    return false;
  };
  switch (c.type) {
    case "FootMode":
      if (j.keepFloor) delete j.keepFloor;
      else j.keepFloor = true;
      w.say(j.keepFloor ? "足元で止まる。持ち上げる道具を選べる。" : "道具を自動で拾う。", events);
      return "free";
    case "Lift":
      if (!floor?.item || hand) return false;
      j.hand = carriedItem(floor);
      remove();
      w.say(j.hand.name + "を頭上に掲げた。", events, "loot", j.hand);
      detectHand(w, events);
      return "free";
    case "BagHand":
      if (!hand) return false;
      if (tag && j.shop && atThreshold(j.shop,player.position)) return fail("店の奥へ一歩移動してからバッグに入れよう。");
      if (full) return fail("バッグに空きがない。");
      addToBag(state, hand);
      delete j.hand;
      if (tag) bill(w, hand, events);
      else w.say(hand.name + "をバッグに入れた。", events, "loot");
      return "free";
    case "SetDown":
      if (!hand) return false;
      if (tag) {
        if (!giveBack(w, hand, events)) return false;
        delete j.hand;
      } else {
        if (reserved(j, player.position)) return fail("そこは商品の売り場だ。");
        if (floor?.item) {
          j.hand = carriedItem(floor);
          remove();
          w.say(j.hand.name + "と手荷物を入れ替えた。", events, "loot");
        } else {
          delete j.hand;
          w.say(hand.name + "を置いた。", events, "loot");
        }
        w.place(hand, player.position, events);
      }
      return "action";
    case "ReturnHand":
      if (!tag || !hand || !giveBack(w, hand, events)) return false;
      delete j.hand;
      return "free";
    case "BuyHand":
      return purchaseHand(w, events) && "free";
    case "ReturnGoods":
      return refund(w, events) && "free";
    case "HarvestTrap": {
      const i = j.traps.findIndex((t) => t.seen && positionsEqual(t, player.position));
      if (i < 0 || !wearing(state, "harvest")) return false;
      if (full) return fail("罠をしまう空きがない。");
      const trap = j.traps[i];
      const candidates = w.catalog.pack.entities.filter(
        (e) => e.item?.group === "device" && e.item.program?.includes("use/floor/trap/"),
      );
      const kit = candidates.find((e) => e.item?.trapNo === trap.no) ?? candidates[0];
      if (!kit) return fail("この冒険では回収できない。");
      const held = w.item(kit.id);
      held.trapNo = trap.no;
      const name = w.catalog.pack.traps?.find((t) => t.id === idOf("trap", trap.no))?.name;
      held.name = (name ?? "罠") + "の仕掛け";
      held.description = "足元に置くと、踏んだ魔物に「" + (name ?? "罠") + "」が発動する。";
      addToBag(state, held);
      j.traps.splice(i, 1);
      w.say(held.name + "を回収した。", events, "loot", held);
      return "action";
    }
  }
  return false;
}

/** Resolve crossing with the direction that was visible before moving. Then the next
 * turn draws new directions and checks anyone still holding unpaid merchandise. */
export function leaveWithHand(w: World, events: GameEvent[]) {
  const j = w.state.journey,
    hand = j?.hand,
    tag = priceTag(j, hand);
  if (!j?.shop || !hand || !tag) return;
  if (inside(j.shop, w.player.position)) return detectHand(w, events);
  removeOffer(j, hand);
  j.shop.goods = j.shop.goods.filter((t) => t !== tag);
  const detected = j.shop.question;
  delete j.shop.question;
  if (!detected && unseen(j, w.player.position)) {
    j.thefts = (j.thefts ?? 0) + 1;
    w.identify(hand, events);
    w.say("死角を抜けた！　" + hand.name + "を気づかれずに持ち出した。", events, "loot", hand);
  } else {
    j.keeper = j.shop.staff[0];
    j.debt = tag.price;
  }
}
