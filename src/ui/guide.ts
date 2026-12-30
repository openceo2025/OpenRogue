import { bindAtlas, battleAtlas, shapePreview } from "./battleAtlas";
import { enlargeable, portrait as illustration } from "./portrait";
import { sigils } from "./sigils";
import { weaponReach } from "../core/armory";
import type { ContentCatalog } from "../core/content";
import { GROUPS, keysOf } from "../core/adventure";
import { effectLines } from "../core/itemText";
import { ELEMENTS } from "../core/elements";
import { percentage, rarity } from "../core/rarity";
import { scoreURL } from "../core/score";
import type { ArtLibrary } from "./art";
import { escapeHtml as h } from "./html";
import { guideRows, matchesEntry, SHELVES, type Shelf, type GuideEntry } from "./guideRows";
import "./guide.css";

export function guideHtml() {
  return `<header class="modal-head"><h2>王国図鑑</h2><button type="button" data-atlas aria-pressed="false">属性と間合い</button>
    <button type="button" class="panel-close" data-action="close-modal">閉じる</button></header>
  ${battleAtlas()}
  <div class="guide-tools">
    <select id="guide-kind" aria-label="図鑑の種類">${keysOf(SHELVES)
      .map((k) => `<option value="${k}">${SHELVES[k]}</option>` +
        (k==="item" ? '<option value="effects">道具の効果一覧</option>' : ""))
      .join("")}</select>
    <select id="guide-filter" aria-label="分類"></select>
    <input id="guide-search" type="search" placeholder="名前・番号・効果" aria-label="名前・番号・効果を検索" maxlength="60">
  </div>
  <div class="guide-effects" aria-label="道具の効果一覧"></div>
  <div class="guide-pages">
    <article class="guide-detail" aria-live="polite"></article>
    <div class="guide-browse">
      <div class="guide-list"></div>
      <nav class="guide-nav" aria-label="図鑑のページ">
        <button type="button" data-delta="-1" aria-label="前のページ">‹</button>
        <span role="status"></span>
        <button type="button" data-delta="1" aria-label="次のページ">›</button>
      </nav>
    </div>
  </div>`;
}

const perPage = 10;
export function bindGuide(host: HTMLElement, catalog: ContentCatalog, library: ArtLibrary, fromTitle = false) {
  const root = host.querySelector<HTMLElement>(".guide-card")!;
  bindAtlas(root);
  const shelf = root.querySelector<HTMLSelectElement>("#guide-kind")!;
  const select = root.querySelector<HTMLSelectElement>("#guide-filter")!;
  const search = root.querySelector<HTMLInputElement>("#guide-search")!;
  const list = root.querySelector<HTMLElement>(".guide-list")!;
  const effects = root.querySelector<HTMLElement>(".guide-effects")!;
  const card = root.querySelector<HTMLElement>(".guide-detail")!;
  const status = root.querySelector<HTMLElement>(".guide-nav span")!;
  let rows: GuideEntry[] = [],
    results: GuideEntry[] = [];
  let offset = 0;
  function portrait(e: GuideEntry, size: number) {
    return e.role ? library.spriteHtml(e.artKey, e.role, size) : "";
  }
  function show(e?: GuideEntry) {
    for (const b of list.querySelectorAll<HTMLButtonElement>("button"))
      b.setAttribute("aria-pressed", String(b.dataset.no === e?.no));
    card.querySelector("audio")?.pause();
    const editable = ["item", "player", "enemy", "music"].includes(shelf.value);
    const play = shelf.value === "scenario";
    const action =
      fromTitle && e && (editable || play)
        ? `<button type="button" class="guide-open" data-action="${play ? "guide-play" : "guide-edit"}"
      data-id="${h(shelf.value + "-" + e.no)}">${play ? "この物語を選択" : "この番号を工房で開く"} <span aria-hidden="true">›</span></button>`
        : "";
    const item=e && shelf.value==="item"?catalog.entities.get("item-"+e.no)?.item:undefined;
    const shape=item?.category==="weapon"?shapePreview(weaponReach(item)):"";
    const picture=e && illustration(catalog,shelf.value+"-"+e.no,portrait(e,60));
    card.innerHTML = e
      ? `<header>${picture && ["enemy","player","item"].includes(shelf.value) ? enlargeable(picture, e.name) : picture}<div><small>#${h(e.no)}　${h(e.group)}</small><h3>${h(e.name)}</h3>${item ? sigils(item) : ""}</div>${shape}</header>${action}
      ${e.facts.map((v) => `<p>${h(v)}</p>`).join("")}
      ${e.score ? '<audio aria-label="試聴" controls preload="none"></audio>' : ""}`
      : "<p>該当なし。分類や検索語を変えてみてください。</p>";
    const audio = card.querySelector("audio");
    if (audio && e?.score) {
      audio.volume = 0.35;
      audio.src = scoreURL(e.score);
    }
    card.scrollTop = 0;
  }
  function compare() {
    const main=catalog.scenarios.get("scenario-004") ?? catalog.scenarios.get(catalog.pack.entryScenarioId);
    const groupNames=new Set<string>([...Object.values(GROUPS),...results.map(e=>e.group)]);
    const groups=[...groupNames].map(group=>{
      const items=results.filter(e=>e.group===group);
      if (!items.length) return "";
      return `<section><h3>${h(group)}<small>${items.length} 種</small></h3>
        ${items.map(e=>{
          const def=catalog.entities.get("item-"+e.no)!;
          const item=def.item!;
          const rare=main && rarity(main,def.id);
          const aspect=item.element ? ELEMENTS[item.element]+"属性" : "";
          const pct=rare?.rank ? "★"+rare.rank+"　"+percentage(rare.percent) : "床抽選なし";
          const sale=item.group==="treasure" && item.price ? "売値 "+Math.floor(item.price/2)+" G" : undefined;
          const summary=[aspect,item.charges && item.charges+"回",sale,pct,e.sources?.[0]].filter(Boolean);
          const name=e.name;
          return `<article>
            <div>${portrait(e,36)}</div><div>
              <b><small>#${e.no}</small> ${h(name)}</b>
              <small>${h(summary.join(" ・ "))}</small>
              <p>${effectLines({...item,name}).map(h).join(" ")}</p>
            </div>
            ${fromTitle?`<button type="button" data-action="guide-edit" data-id="${def.id}" aria-label="${h(name)}を工房で開く">工房</button>`:""}
          </article>`;
        }).join("")}</section>`;
    }).join("");
    effects.innerHTML=results.length ? `<p>${results.length}種　割合は${h(main?.name ?? "")}の床抽選1個あたり。店・固定配置・宝箱・戦利品は含みません。</p>`+groups :
      "<p>該当なし。分類や検索語を変えてみてください。</p>";
    effects.scrollTop=0;
  }
  function draw(selected?:GuideEntry) {
    if (shelf.value==="effects") return compare();
    const page = results.slice(offset, offset + perPage);
    list.innerHTML = page
      .map(
        (e) => `<button type="button" data-no="${h(e.no)}">
      ${portrait(e, 32)}<span><small>#${h(e.no)}</small>${h(e.name)}</span></button>`,
      )
      .join("");
    list.scrollTop = 0;
    status.textContent = (results.length ? offset + 1 : 0) + "–" + (offset + page.length) + " / " + results.length + "件";
    for (const b of root.querySelectorAll<HTMLButtonElement>("[data-delta]")) b.disabled = results.length <= perPage;
    show(selected ?? page[0]);
    if (selected) list.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:"nearest"});
  }
  function filter() {
    offset = 0;
    results = rows.filter((e) => (!select.value || e.group === select.value) && matchesEntry(e, search.value));
    draw();
  }
  function loadShelf() {
    const compareItems=shelf.value==="effects";
    root.classList.toggle("comparing",compareItems);
    if (compareItems) card.querySelector("audio")?.pause();
    else effects.replaceChildren();
    rows = guideRows(catalog, compareItems ? "item" : shelf.value as Shelf);
    select.replaceChildren(new Option("すべての分類", ""));
    for (const g of new Set(rows.map((e) => e.group))) select.add(new Option(g, g));
    search.value = "";
    filter();
  }
  root.addEventListener("record", event=>{
    const match = /^(item|enemy|player)-(\d{3})$/.exec((event as CustomEvent<string>).detail);
    if (!match) return;
    shelf.value = match[1];
    loadShelf();
    const index = results.findIndex(e=>e.no===match[2]);
    if (index<0) return;
    offset = index-index%perPage;
    draw(results[index]);
  });
  shelf.addEventListener("change", loadShelf);
  select.addEventListener("change", filter);
  search.addEventListener("input", filter);
  root.addEventListener("click", (event) => {
    const b = (event.target as Element).closest("button");
    if (b?.dataset.no) show(results.find((e) => e.no === b.dataset.no));
    if (b?.dataset.delta) {
      offset += Number(b.dataset.delta) * perPage;
      if (offset < 0) offset = Math.floor((results.length - 1) / perPage) * perPage;
      if (offset >= results.length) offset = 0;
      draw();
    }
  });
  loadShelf();
}

/** Jump straight from the field or a shared link to the same numbered guide record. */
export function showEntry(host: HTMLElement, id: string) {
  host.querySelector(".guide-card")?.dispatchEvent(new CustomEvent("record",{detail:id}));
}

export function showEffects(host: HTMLElement, category: string) {
  const shelf = host.querySelector<HTMLSelectElement>("#guide-kind");
  const filter = host.querySelector<HTMLSelectElement>("#guide-filter");
  if (!shelf || !filter) return;
  shelf.value="effects";
  shelf.dispatchEvent(new Event("change"));
  if (Object.hasOwn(GROUPS,category)) {
    filter.value=GROUPS[category as keyof typeof GROUPS];
    filter.dispatchEvent(new Event("change"));
  }
}
