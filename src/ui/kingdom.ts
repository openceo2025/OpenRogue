import { DEFAULT_KEYS } from "./keyBindings";
import { keycap } from "./keyGuide";
import { ABILITIES, promotionLevel, TRAITS, ROLES, type JourneyView } from "../core/adventure";
import { APPRAISAL_PRICE, idOf, salePrice, resolveName } from "../core/expedition";
import { chebyshevDistance, clearStep, DIRECTION_DELTAS, positionsEqual } from "../core/geometry";
import { portrait } from "./portrait";
import { sigils } from "./sigils";
import { bagItem, slotOfIndex } from "../core/inventory";
import { describeItem, itemDisplayName } from "../core/itemText";
import type { ContentCatalog } from "../core/content";
import type { GameSnapshot, Position, EntityDefinition, FloorDefinition } from "../core/types";
import type { ArtLibrary } from "./art";
import { escapeHtml as h } from "./html";
import { counter, inside } from "../core/market";
import "./kingdom.css";

export type KingdomModal =
  | { view: "career"; no: number }
  | { view: "visit"; index: number; sell?: boolean; notice?: string; inspect?: number; confirmSale?: number; speaker?: number; confront?: boolean }
  | { view: "journal" };

export function startingHeroes(catalog: ContentCatalog) {
  return catalog.pack.entities.filter((e) => e.kind === "player" && e.person?.role === "hero" && e.person.rank === 1);
}

const close = '<button type="button" class="panel-close" data-action="close-modal">閉じる</button>';
const coin = (n: number) => `<span class="king-coin"><i aria-hidden="true"></i>${n}<small> G</small></span>`;

function actorPath(catalog: ContentCatalog, no: number) {
  const path: EntityDefinition[] = [];
  for (let i = 0; i < 4; i++) {
    const next = catalog.entities.get(idOf("player", no));
    if (!next || path.some((e) => e.id === next.id)) break;
    path.push(next);
    if (!next.person?.next) break;
    no = next.person.next;
  }
  return path;
}

export function careerHtml(catalog: ContentCatalog, library: ArtLibrary, no: number) {
  const heroes = startingHeroes(catalog);
  const chosen = heroes.find((e) => Number(e.id.slice(-3)) === no) ?? heroes[0];
  if (!chosen?.person) return close;
  const { person: p, stats } = chosen;
  const selected = Number(chosen.id.slice(-3));
  const sex = p.sex ?? "male";
  const gift = p.gift && catalog.entities.get(idOf("item", p.gift));
  const sexes = (["male", "female"] as const).flatMap((key) => {
    const next =
      heroes.find((e) => e.person?.sex === key && e.person.job === p.job) ?? heroes.find((e) => e.person?.sex === key);
    return next
      ? [
          `<button type="button" data-action="choose-sex" data-index="${Number(next.id.slice(-3))}" aria-pressed="${sex === key}">${key === "male" ? "男" : "女"}</button>`,
        ]
      : [];
  });
  const options = heroes.filter((e) => !e.person?.sex || e.person.sex === sex);
  const cards = options.map(
    (
      e,
    ) => `<button type="button" data-action="choose-career" data-index="${Number(e.id.slice(-3))}" aria-pressed="${e === chosen}">
    ${library.spriteHtml(e.artKey, "player", 38)}<span>${h(e.person?.job ?? e.name)}</span></button>`,
  );
  const forms = actorPath(catalog, selected);
  const progress = forms
    .map(
      (e, i) =>
        `<span title="${h(e.name)}">${library.spriteHtml(e.artKey, "player", 32)}<small>Lv.${i ? promotionLevel(forms[i - 1].person) : 1}</small></span>`,
    )
    .join("<b>›</b>");
  return `<header class="modal-head"><h2>冒険者を選ぶ</h2>${close}</header>
    <div class="career-bar"><span>${options.length}職業　${forms.length}形態</span>
      <div class="king-switch">${sexes.join("")}</div>
    </div>
    <div class="career-grid" aria-label="職業">${cards.join("")}</div>
    <footer class="career-detail">
      <div class="career-readout">
        <div><h3>${h(chosen.name)}</h3><p>HP ${stats?.maxHp}　攻 ${stats?.attack}　守 ${stats?.defense}</p></div>
        <div class="form-sequence">${progress}</div>
      </div>
      <p>${p.trait ? h(TRAITS[p.trait]) + " ＋" + (p.bonus ?? 1) + (["stealth", "dance", "luck"].includes(p.trait) ? "%" : "") : "特技なし"}
      ${gift ? "　携行品　" + h(resolveName(catalog, gift)) : ""}</p>
      <button type="button" class="primary-button" data-action="depart" data-index="${selected}">この姿で王様に会う</button>
    </footer>`;
}

function nextTo(snapshot: GameSnapshot, at: Position) {
  const here = snapshot.player.position;
  return (
    chebyshevDistance(here, at) <= 1 &&
    clearStep(here, at, (p) => {
      const id = snapshot.map.cells[p.y]?.[p.x];
      return snapshot.tiles.find((t) => t.id === id)?.blocks === false;
    })
  );
}

export function neighbors(snapshot: GameSnapshot) {
  const { player, journey: j } = snapshot;
  const delta = DIRECTION_DELTAS[player.facing];
  const front = { x: player.position.x + delta.x, y: player.position.y + delta.y };
  return (j?.people ?? [])
    .map((p, index) => ({ p, index }))
    .filter(({ p,index }) => (j?.shop?.staff[0]===index && counter(j.shop,player.position)) || nextTo(snapshot, p))
    .sort(
      (a, b) =>
        Number(positionsEqual(b.p, front)) - Number(positionsEqual(a.p, front)) ||
        Number(!!a.p.helped) - Number(!!b.p.helped) ||
        chebyshevDistance(player.position, a.p) - chebyshevDistance(player.position, b.p),
    );
}

/** Counter service is possible from across the room. Talking in place of
 * swinging and the deliberate attack option require an actual open adjacent tile. */
export function adjacentPeople(s: GameSnapshot) {
  return neighbors(s).filter(({p}) => !positionsEqual(s.player.position,p) && nextTo(s,p));
}

export function interlocutor(s: GameSnapshot) {
  const person = adjacentPeople(s)[0];
  if (!person) return;
  const delta = DIRECTION_DELTAS[s.player.facing];
  const front = {x:s.player.position.x+delta.x,y:s.player.position.y+delta.y};
  if (positionsEqual(person.p,front)) return person;
  if (!s.entities.some(e => e.kind==="enemy" && nextTo(s,e.position))) return person;
}

export function nearCache(snapshot: GameSnapshot): boolean {
  const j = snapshot.journey;
  return !!j?.cache && !j.form && !j.opened && nextTo(snapshot, j.cache);
}

export function areaName(s: GameSnapshot) {
  const a = s.journey?.area;
  return a?.zone ? a.zone + (a.depth && !a.peace ? " " + a.depth + "階" : "") : s.map.name;
}

/** Show local dungeon depth when available, and the campaign floor for peaceful stops. */
export function arrivalName(s:GameSnapshot) {
  const area=s.journey?.area;
  return area?.zone && area.depth && !area.peace ? areaName(s) : areaName(s)+"　"+s.floor+"階";
}

export function actorAction(s: GameSnapshot, keys = DEFAULT_KEYS) {
  const j = s.journey;
  if (!j) return "";
  const nearby = neighbors(s);
  const local = nearby.length ? j.local[nearby[0].index] : undefined;
  if (nearCache(s)) return '<button type="button" data-action="cache" class="king-act">宝箱</button>';
  if (local) {
    const label =
      local.role === "merchant" || local.role === "peddler"
        ? "取引"
        : local.role === "healer"
          ? "休む"
          : local.role === "lost"
            ? "助ける"
            : "話す";
    return `<button type="button" data-action="talk" class="king-act" data-index="${nearby[0].index}">${label} ${keycap(keys,"interact")}</button>`;
  }
  return j.form ? '<button type="button" data-action="imitate" class="king-act">特技</button>' : "";
}

function speakers(s: GameSnapshot, j: JourneyView, catalog: ContentCatalog, library: ArtLibrary, index: number) {
  const npc = j.local[index];
  const hero = j.form ? idOf("enemy",j.form) : j.hero ? idOf("player",j.hero) : s.player.definitionId;
  const left = portrait(catalog,hero,library.spriteHtml(s.player.artKey, "player", 60));
  const right = portrait(catalog,idOf("player", npc.no),library.spriteHtml(npc.artKey, "player", 60));
  const heroName = j.formName ?? catalog.entities.get(hero)?.name ?? s.player.name;
  return `<header class="duet">
    <div class="duet-player">${left}<small>${h(heroName)}</small></div>
    <div class="duet-copy"><small>${h(areaName(s))}</small>
      <h2>${h(npc.name)}</h2>${coin(j.gold)}</div>
    <div class="duet-npc">${right}<small>${h(ROLES[npc.role])}</small></div>
  </header>`;
}

export function visitHtml(
  s: GameSnapshot,
  catalog: ContentCatalog,
  library: ArtLibrary,
  modal: Extract<KingdomModal, { view: "visit" }>,
) {
  const j = s.journey;
  const { index, sell, notice } = modal;
  const p = j?.people[index];
  const npc = j?.local[index];
  if (!j || !p || !npc) return close;
  const shop = npc.role === "merchant" || npc.role === "peddler";
  const receipt = notice ? `<p role="status" class="king-receipt">${h(notice)}</p>` : "";
  const speaker = modal.speaker ?? index;
  const voice = j.local[speaker] ?? npc;
  const art = speakers(s, j, catalog, library, speaker);
  const canStrike = !j.hand && adjacentPeople(s).some(x=>x.index===speaker);
  const strike = canStrike ? '<button type="button" class="provoke" data-action="confront">攻撃する</button>' : "";
  if (canStrike && modal.confront) return `${art}<p class="king-speech">${h(voice.name)}にダメージを与えると、この階の住人全員が敵に回ります。</p>
    <div class="king-done"><button type="button" class="provoke" data-action="strike-person">攻撃する</button>
    <button type="button" class="primary-button" data-action="confront">やめる</button></div>`;
  const replies = !sell && !modal.confront && voice.answers?.length
    ? '<div class="story-answers" role="group" aria-label="返答">' + voice.answers.map((label,i) =>
      '<button type="button" data-action="reply" data-index="' + i + '" data-line="' + voice.line + '">' +
      '<span aria-hidden="true">›</span>' + h(label) + '</button>').join("") + '</div>' : "";
  const header = art + '<p class="king-speech">' + h(voice.speech) + '</p>' + replies;
  if (!shop)
    return `${header}${receipt}
    <div class="king-done"><button type="button" class="primary-button" data-action="close-modal">${npc.role === "king" ? "使命を受けて出発" : "ありがとう"}</button>${strike}</div>`;
  const market=j.shop?.staff.includes(index)?j.shop:undefined;
  const canPay = j.debt && j.keeper === index;
  const full = s.inventory.length >= s.bagSize;
  const inspected = modal.inspect !== undefined && !sell ? npc.offers[modal.inspect] : undefined;
  const offerDef = inspected && catalog.entities.get(idOf("item", inspected.no));
  const sale = sell && modal.inspect !== undefined ? bagItem(s,modal.inspect) : undefined;
  const details = sale ?? (inspected && offerDef?.item ? {...offerDef.item, name: inspected.name} : undefined);
  const preview = details && (sale || inspected)
    ? `<div class="shop-inspect" role="status">
      ${portrait(catalog, sale?.definitionId ?? offerDef!.id, library.spriteHtml(sale?.artKey ?? inspected?.artKey, "item", 40), !!details.unknown)}
      <div><b>${h(sale ? itemDisplayName(sale) : inspected!.name)} · ${sale ? salePrice(sale) : inspected!.price} G</b>
      ${sigils(details)}
      <p>${h(describeItem(details, s.journey).join(" "))}</p>
      ${inspected?.pass ? `<p>${h(inspected.pass)}を見せるだけで購入できます。階段には不要です。</p>` : ""}
      </div></div>`
    : "";
  const rows = sell
    ? s.inventory.map((item, i) => {
        const slot=slotOfIndex(s,i);
        const equipped=j.accessory===item.id;
        const packed=!!item.contents?.length;
        const confirm=packed || equipped;
        const ready=confirm && modal.confirmSale===slot;
        const price=salePrice(item);
        return `<li class="sale${ready?" pending":""}"><button type="button" class="offer-detail" data-action="inspect-offer" data-index="${slot}" aria-expanded="${modal.inspect===slot}">${library.spriteHtml(item.artKey,"item",34)}
          <span>${h(itemDisplayName(item))}
            ${packed ? "<small>中身"+item.contents!.length+"点込み</small>" : equipped ? "<small>装備中</small>" : ""}</span></button>
          ${item.unknown ? `<button type="button" data-action="appraise" data-index="${slot}" ${j.debt || j.gold<APPRAISAL_PRICE?"disabled":""}>鑑定 ${APPRAISAL_PRICE}G</button>` : ""}
          <button type="button" data-action="${confirm && !ready?"check-sale":"sell"}" data-index="${slot}" ${j.debt ? "disabled" : ""}>${j.debt ? "精算後に売却" : ready ? (packed?"中身ごと売る":"外して売る") : price+"Gで売る"}</button>
          ${ready ? `<div class="sale-check"><span>${packed ? h(item.contents!.map(x=>itemDisplayName(x)+" "+salePrice(x)+"G").join("、"))+" と本体" : "装備を外して売却"} ・ 合計 ${price}G</span>
            <button type="button" data-action="check-sale" data-index="${slot}">やめる</button></div>`:""}</li>`;
      })
    : npc.offers
        .map((item, i) => ({ item, i }))
        .sort((a, b) => Number(!!b.item.pass && !b.item.locked) - Number(!!a.item.pass && !a.item.locked))
        .map(
          ({ item, i }) => `<li${item.pass ? ' class="special"' : ""}>
      <button type="button" class="offer-detail" data-action="inspect-offer" data-index="${i}" aria-expanded="${modal.inspect === i}">
      ${library.spriteHtml(item.artKey, "item", 34)}<span>${h(item.name)}<small>${item.price} G</small>
        ${item.pass ? `<small class="shop-perk">${item.locked ? "要 " + h(item.pass) : "限定品 · 提示のみ"}</small>` : ""}</span></button>
      <button type="button" data-action="buy" data-index="${i}" ${item.locked || full || item.price > j.gold ? "disabled" : ""}>買う</button>
      <button type="button" class="credit" data-action="credit" data-index="${i}" ${item.locked || full || (j.debt && !canPay) || (market&&!inside(market,s.player.position)) ? "disabled" : ""}>後払い</button></li>`,
        );
  return `${header}
    <div class="shop-tabs"><div class="king-switch">
      <button type="button" data-action="shop-buy" aria-pressed="${!sell}">買う</button>
      <button type="button" data-action="shop-sell" aria-pressed="${!!sell}">売る</button>
    </div><span>バッグ ${s.inventory.length} / ${s.bagSize}</span></div>
    ${preview || '<div class="shop-advice">品名をタップで効果を表示</div>'}
    <ul class="shop-list">${rows.join("") || "<li>品物がありません</li>"}</ul>
    ${receipt}

    <div class="shop-bottom">
      ${canPay ? `<button type="button" data-action="pay" class="primary-button" ${j.debt! > j.gold ? "disabled" : ""}>${j.debt} G を精算</button>` : ""}
      ${market && canPay ? '<button type="button" class="secondary-button" data-action="return-goods">返品</button>' : ""}
      <button type="button" data-action="close-modal" class="secondary-button">${j.debt ? "閉じる" : market?"買い物を終える":"店を出る"}</button>
      ${strike}
    </div>`;
}

/** Use contiguous workbook zones, including custom adventures with no settlements. */
export function regionProgress(floors: readonly FloorDefinition[], floor: number) {
  const index = floor - 1;
  const here = floors[index];
  if (!here?.zone || floors.length < 2) return;
  const inRegion = (f?: FloorDefinition) => !!f && f.zone === here.zone && !!f.peace === !!here.peace;
  let first = index,
    last = index;
  while (first > 0 && inRegion(floors[first - 1])) first--;
  while (last + 1 < floors.length && inRegion(floors[last + 1])) last++;
  const safe = floors.findIndex((f, i) => i > index && !!f.peace);
  return {
    current: index - first + 1,
    total: last - first + 1,
    safe: safe < 0 ? undefined : safe - index,
    remaining: floors.length - floor,
  };
}

function journeyBar(s: GameSnapshot, catalog: ContentCatalog, scenarioId: string) {
  const scenario = catalog.scenarios.get(scenarioId);
  if (!scenario) return "";
  const position = regionProgress(scenario.floors, s.floor);
  if (!position) return "";
  const { current, total, safe, remaining } = position;
  const caption = !remaining
    ? "最終階"
    : safe === 1
      ? "次は安全な場所"
      : safe
        ? "次の安全な場所まで " + safe + "階"
        : "最終階まで " + remaining + "階";
  const local = total > 1;
  return `<div class="journey-progress"><div>
    <span>${local ? "この地域 " + current + " / " + total : s.journey?.area.peace ? "平和な拠点" : "冒険全体"}</span>
    <b>${caption}</b></div>
    <progress aria-label="${local ? "地域" : "冒険"}の進み具合" value="${local ? current : s.floor}" max="${local ? total : s.floorCount}"></progress></div>`;
}

function chronicle(s: GameSnapshot, catalog: ContentCatalog, scenarioId: string) {
  const scenario = catalog.scenarios.get(scenarioId);
  if (!scenario) return "";
  const lines = scenario.floors
    .slice(0, s.floor)
    .flatMap((f, index) => {
      if (!f.story) return [];
      return [`<li><strong>${index + 1}F　${h(f.zone ?? "旅の途中")}</strong><p>${h(f.story)}</p></li>`];
    })
    .reverse();
  return lines.length > 1
    ? `<details class="king-history"><summary>ここまでの物語　${lines.length}件</summary><ol>${lines.join("")}</ol></details>`
    : "";
}

export function homecoming(s: GameSnapshot, catalog: ContentCatalog, library: ArtLibrary, scenarioId: string) {
  const j = s.journey;
  if (!j?.area.ending || s.status !== "won") return "";
  const first = catalog.scenarios.get(scenarioId)?.floors[0];
  const royal = first?.court
    ? [first.npc, first.npc2, first.npc3, first.npc4]
        .map((n) => catalog.entities.get(idOf("player", n ?? 0)))
        .filter((e) => !!e)
        .slice(0, 2)
    : [];
  const hero = catalog.entities.get(idOf("player", j.hero ?? 0)) ?? s.player;
  const companion = (n: number) => (royal[n] ? library.spriteHtml(royal[n].artKey, "player", 46) : "");
  return `<header class="king-ending"><p>✦　${h(s.scenarioName)}　✦</p>
    <div>${companion(0)}${library.spriteHtml(hero.artKey, "player", 74)}${companion(1)}</div>
    <strong>${h(hero.name)}</strong>　${coin(j.gold)}
    ${j.rescued ? "　救助 " + j.rescued + "人" : ""}${j.thefts ? "　盗み " + j.thefts + "回" : ""}
    </header>`;
}

export function journalHtml(s: GameSnapshot, catalog: ContentCatalog, library: ArtLibrary, scenarioId = "") {
  const j = s.journey;
  if (!j) return close;
  const hero = catalog.entities.get(idOf("player", j.hero ?? 0));
  const boss = s.entities.find((e) => e.id === j.bossId);
  const form = j.form ? catalog.entities.get(idOf("enemy", j.form)) : undefined;
  const talent = form?.monster?.ability ?? "force";
  const next = hero?.person?.next && catalog.entities.get(idOf("player", hero.person.next));
  const neighborsHere = neighbors(s).map(
    ({ index }) =>
      `<button type="button" data-action="talk" data-index="${index}">${library.spriteHtml(j.local[index].artKey, "player", 28)}${h(j.local[index].name)}と話す</button>`,
  );
  const accessory = s.inventory.find((i) => i.id === j.accessory);
  const song = catalog.pack.music?.find((t) => t.id === idOf("music", j.area.music ?? 0));
  return `<header class="modal-head"><h2>旅の記録</h2>${close}</header>
    <div class="person-heading">${library.spriteHtml(hero?.artKey ?? s.player.artKey, "player", 58)}
    <div><small>${h(j.profession ?? "冒険者")}　${hero?.person?.sex === "female" ? "女" : hero?.person?.sex === "male" ? "男" : ""}　${j.profession ? "職業Lv." + (j.rank ?? 1) : ""}</small>
      <h2>${h(hero?.name ?? s.player.name)}　Lv.${s.progress.level}</h2></div>${coin(j.gold)}</div>
    ${j.trait ? `<p class="journal-trait">${TRAITS[j.trait]} ＋${j.bonus ?? 1}　${accessory ? h(accessory.name) : ""}</p>` : ""}
    ${
      next
        ? `<div class="next-form">${library.spriteHtml(next.artKey, "player", 36)}
    <div>Lv.${promotionLevel(hero?.person)} で <b>${h(next.name)}</b> へ
      ${next.person?.trait ? "<small>" + TRAITS[next.person.trait] + " ＋" + (next.person.bonus ?? 1) + "</small>" : ""}</div></div>`
        : ""
    }
    <h3>${h(areaName(s))}　<small>通算 ${s.floor} / ${s.floorCount}</small></h3>
    ${journeyBar(s, catalog, scenarioId)}
    <p class="king-speech">${h(j.area.story ?? s.objective)}</p>
    ${
      j.silenceUntil && accessory?.program?.includes("/self/silence/")
        ? '<p class="shop-bill">静音中は敵が近づきにくくなります。経験値を稼ぐなら装身具を外しましょう。</p>'
        : ""
    }
    ${boss ? `<p class="shop-bill owes">${h(boss.name)}を倒すと階段が開きます。階段で待つと主が近づいてきます。</p>` : ""}
    ${j.shop ? `<p class="shop-bill">この階に道具屋があります。店主は${j.shop.staff.length}人。店主の向きに注目しましょう。</p>` : ""}
    ${j.vault ? `<p class="shop-bill">${j.vault.opened?"宝物庫の扉を開けました。":"この階に任意の宝物庫があります。宝の鍵かシーフの技で開けられます。"}</p>` : ""}
    ${j.cache || j.vault ? `<p class="shop-bill">${j.vault ? "宝物庫の扉" : "宝箱"}　${j.opened ? "解錠済み" : j.lockpick ? "鍵なしで解錠できます。" : h(j.cacheKey ?? "鍵") + "で開けます。開けずに進むこともできます。"}</p>` : ""}
    <div class="journal-actions">
      ${neighborsHere.join("")}
      ${nearCache(s) ? '<button type="button" data-action="cache">宝箱を開ける</button>' : ""}
      ${
        j.form
          ? `<button type="button" data-action="imitate">${h(form?.name ?? "魔物")}の特技「${ABILITIES[talent]}」</button>
        <button type="button" data-action="revert">元の姿に戻る（残り ${Math.max(0, (j.formUntil ?? 0) - s.turn + 1)}ターン）</button>`
          : ""
      }
      <button type="button" data-action="route">探索地図</button>
    </div>
    <p class="shop-bill">経験値 ${s.progress.exp} / ${s.progress.expToNext}　撃破 ${s.progress.kills}体　${s.turn}ターン<br>救助 ${j.rescued ?? 0}人　盗み ${j.thefts ?? 0}回　${j.debt ? "未払い " + j.debt + " G" : ""}</p>
    ${song ? `<small class="journal-song">♫　${h(song.name)}</small>` : ""}
    ${chronicle(s, catalog, scenarioId)}`;
}
