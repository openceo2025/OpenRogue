import type { ContentCatalog } from "../core/content";
import { keysOf } from "../core/adventure";
import { scoreURL } from "../core/score";
import type { ArtLibrary } from "./art";
import { escapeHtml as h } from "./html";
import { guideRows, matchesEntry, SHELVES, type Shelf, type GuideEntry } from "./guideRows";
import "./guide.css";

export function guideHtml() {
  return `<header class="modal-head"><h2>王国図鑑</h2>
    <button type="button" class="panel-close" data-action="close-modal">閉じる</button></header>
  <div class="guide-tools">
    <select id="guide-kind" aria-label="図鑑の種類">${keysOf(SHELVES)
      .map((k) => `<option value="${k}">${SHELVES[k]}</option>`)
      .join("")}</select>
    <select id="guide-filter" aria-label="分類"></select>
    <input id="guide-search" type="search" placeholder="名前・番号・効果" aria-label="名前・番号・効果を検索" maxlength="60">
  </div>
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
  const shelf = root.querySelector<HTMLSelectElement>("#guide-kind")!;
  const select = root.querySelector<HTMLSelectElement>("#guide-filter")!;
  const search = root.querySelector<HTMLInputElement>("#guide-search")!;
  const list = root.querySelector<HTMLElement>(".guide-list")!;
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
    card.innerHTML = e
      ? `<header>${portrait(e, 60)}<div><small>#${h(e.no)}　${h(e.group)}</small><h3>${h(e.name)}</h3></div></header>${action}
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
  function draw() {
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
    show(page[0]);
  }
  function filter() {
    offset = 0;
    results = rows.filter((e) => (!select.value || e.group === select.value) && matchesEntry(e, search.value));
    draw();
  }
  function loadShelf() {
    rows = guideRows(catalog, shelf.value as Shelf);
    select.replaceChildren(new Option("すべての分類", ""));
    for (const g of new Set(rows.map((e) => e.group))) select.add(new Option(g, g));
    search.value = "";
    filter();
  }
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
