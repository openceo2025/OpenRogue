import { destinationLabel } from "../core/terrain";
import { wearing } from "../core/armory";
import { counter, inside, nextToDoor, priceTag } from "../core/market";
import { positionsEqual } from "../core/geometry";
import { itemDisplayName } from "../core/itemText";
import { stackIndex, underfoot } from "../core/inventory";
import type { GameSnapshot } from "../core/types";
import type { ArtLibrary } from "./art";
import { escapeHtml as h } from "./html";
import "./marketField.css";

function action(name: string, label: string, disabled = false, primary = false) {
  return `<button type="button" data-action="${name}"${disabled ? " disabled" : ""}${primary ? ' class="market-primary"' : ""}>${label}</button>`;
}
export function nearDoor(s: GameSnapshot) {
  const v = s.journey?.vault;
  return !!v && !v.opened && nextToDoor(v, s.player.position);
}
export function marketPrompt(s: GameSnapshot, library: ArtLibrary) {
  const j = s.journey;
  const tag = priceTag(j, j?.hand);
  if (!j?.hand || !tag) return "";
  return `<div class="merchant-question">
    <header>${library.spriteHtml(j.hand.artKey, "item", 52)}<div>
      <small>店主　·　所持金 ${j.gold} G</small>
      <h2>${h(itemDisplayName(j.hand))}　${tag.price} G</h2>
    </div></header>
    <p>その商品をどうするおつもりですか？<br>買いますか？</p>
    <div class="modal-actions">${action("buy-hand", j.gold < tag.price ? "所持金不足" : "はい　" + tag.price + " G", j.gold < tag.price, true)}
    ${action("return-hand", "いいえ")}</div></div>`;
}
export function floorSwitch(s: GameSnapshot) {
  return `<button type="button" class="secondary-button" data-action="foot-mode" aria-pressed="${!!s.journey?.keepFloor}">自動で拾う　${s.journey?.keepFloor ? "OFF" : "ON"}</button>`;
}

/** Reuse the command strip. Keep the entire 17 × 11 board and pad available for movement. */
export function marketField(s: GameSnapshot, library: ArtLibrary) {
  const j = s.journey,
    p = s.player.position;
  const hand = j?.hand,
    shop = j?.shop;
  const floor = underfoot(s);
  const tag = priceTag(j, hand ?? floor);
  const full = s.inventory.length >= s.bagSize;
  const item = hand ?? floor;
  const stairs = s.onStairs && !j?.bossId && !s.stairBlock ?
    action("descend", destinationLabel(s.floor, s.stairTarget ?? (s.floor === s.floorCount ? 0 : s.floor+1))) : "";
  function strip(title: string, sub: string, buttons: string, art?: string) {
    return `<div class="market-strip">${art ? `<span class="field-icon">${library.spriteHtml(art, "item", 36)}</span>` : ""}
      ${floor && !hand ? '<button type="button" class="market-name" data-action="inspect-floor">' : '<div class="market-name">'}<strong>${h(title)}</strong><span>${h(sub)}</span>${floor && !hand ? '</button>' : '</div>'}${buttons}</div>`;
  }
  if (hand && tag) {
    return strip(
      hand.name + "　" + tag.price + "G",
      "手荷物 · 未精算",
      action("buy-hand", "買う", j!.gold < tag.price, true) +
        action("bag-hand", "しまう", full) +
        action("return-hand", "戻す"),
      hand.artKey,
    );
  }
  if (shop?.unpaid.length) {
    return strip(
      "未払い " + j!.debt + " G",
      "出口を封鎖中 · 所持 " + j!.gold + "G",
      action("pay-goods", "精算", j!.gold < (j!.debt ?? 0), true) +
        action("return-goods", "返品") +
        action("counter", "取引"),
    );
  }
  if (hand) {
    const swap = floor && !tag;
    return strip(
      itemDisplayName(hand),
      s.stairBlock ? "階段 · 手荷物を下ろす" : "手荷物 · 攻撃不可",
      action("set-down", swap ? "交換" : "置く", !!priceTag(j, floor), true) +
        action("throw-hand", "投げる", !!hand.contents?.length || !!j?.form) +
        (stairs || action("bag-hand", "しまう", full)),
      hand.artKey,
    );
  }
  if (tag && floor) {
    return strip(
      floor.name + " " + tag.price + "G",
      "所持 " + j!.gold + "G",
      action("lift", "持つ", false, true) + action("pickup", "拾う", full) + action("counter", "取引"),
      floor.artKey,
    );
  }
  if (nearDoor(s)) {
    return strip(
      "宝物庫の扉",
      j?.lockpick ? "解錠 · 鍵不要" : (j?.cacheKey ?? "鍵") + "で開く",
      action("door", "開ける", !!j?.form, true) + action("bag", "バッグ"),
    );
  }
  if (j?.traps.some((t) => positionsEqual(t, p)) && wearing(s, "harvest")) {
    return strip(
      "足元に仕掛け",
      "回収して設置できる",
      action("harvest", "回収", !!j.form || full, true) + (stairs || action("bag", "バッグ")),
    );
  }
  if (floor && !s.onStairs) {
    return strip(
      itemDisplayName(floor),
      full ? "バッグ満杯 · 持てます" : "足元の道具",
      action("lift", "持つ", false, true) +
        action("pickup", "拾う", full && stackIndex(s,floor)<0) +
        action("use-floor", "使う", !!j?.form),
      item?.artKey,
    );
  }
  if (shop && counter(shop, p) && !s.onStairs) {
    const insideShop = inside(shop, p);
    const label = insideShop ? "道具屋" : "店の入口";
    const note = shop.doors && shop.doors.length>1
      ? "店主"+shop.staff.length+"人 · 出入口"+shop.doors.length+"か所"
      : shop.staff.map(index=>j?.local[index]?.name).filter(Boolean).join("・");
    return strip(
      label + "　" + j!.gold + " G",
      note,
      action("counter", "取引", false, true),
    );
  }
  return "";
}
