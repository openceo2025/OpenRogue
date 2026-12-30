import { wearing } from "../core/armory";
import { counter, inside, nextToDoor, priceTag, unseen } from "../core/market";
import { positionsEqual } from "../core/geometry";
import { itemDisplayName } from "../core/itemText";
import { underfoot } from "../core/inventory";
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
  const stairs = s.onStairs && !j?.bossId ? action("descend", s.floor === s.floorCount ? "出る" : "降りる") : "";
  const blind = j && unseen(j, p);
  const view = blind ? "死角" : "視野内";
  function strip(title: string, sub: string, buttons: string, art?: string) {
    return `<div class="market-strip${blind ? " blind" : ""}">${art ? `<span class="field-icon">${library.spriteHtml(art, "item", 36)}</span>` : ""}
      <div class="market-name"><strong>${h(title)}</strong><span>${h(sub)}</span></div>${buttons}</div>`;
  }
  if (hand && tag) {
    return strip(
      hand.name + "　" + tag.price + "G",
      view + " · 頭上に商品",
      action("buy-hand", "買う", j!.gold < tag.price, true) +
        action("bag-hand", "バッグ", full) +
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
      "手荷物 · 攻撃不可",
      action("set-down", swap ? "交換" : "置く", !!priceTag(j, floor), true) +
        action("throw-hand", "投げる", !!hand.contents?.length || !!j?.form) +
        (stairs || action("bag-hand", "しまう", full)),
      hand.artKey,
    );
  }
  if (tag && floor) {
    return strip(
      floor.name + " " + tag.price + "G",
      view + " · 所持 " + j!.gold + "G",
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
        action("inspect-floor", "詳細") +
        (full ? action("bag", "バッグ") : action("pickup", "拾う")),
      item?.artKey,
    );
  }
  if (shop && counter(shop, p) && !s.onStairs) {
    const insideShop = inside(shop, p);
    const label = insideShop ? (blind ? "全員の死角" : "店主の視野内") : "道具屋";
    const note = insideShop ? "緑が死角 · 1ターンごとに向きが変わる" : "値札に乗ると持ち上げられます";
    return strip(
      label + "　" + j!.gold + " G",
      note,
      action("counter", "取引", false, true) + action("shop-help", "仕組み"),
    );
  }
  return "";
}

export function marketHelp() {
  return `<div class="market-help"><h2>道具屋の歩き方</h2>
    <p><b>値札の上で「持つ」</b>と、商品が頭上に。手がふさがっている間は攻撃できません。「拾う」でバッグに入れると店主が出口をふさぎます。店内で精算か返品を。</p>
    <p>店主は毎ターン、上下左右のどれかを向きます。同じ方向を向くこともあります。背後90度、全員の死角に入る床は緑色です。</p>
    <p>頭上に掲げたまま、ずっと死角を通って入口に出れば盗みは成功。店内で見つかれば購入か返品。未払いで無理に持ち出すと追われます。</p>
    <div class="modal-actions">${action("close-modal", "戻る", false, true)}</div></div>`;
}
