import { describeItem, itemCategoryLabel, itemDisplayName, itemSummary } from "../core/itemText";
import type { EquipmentSlot, GameMessage, GameSnapshot, InventoryItem, Position } from "../core/types";
import { formatWorkbookIssue, type WorkbookReport } from "../core/workbook/resolve";
import { positionsEqual } from "../core/geometry";
import { drawChart } from "./chart";
import { ARROWS, contacts, nextTarget, type EnemyRows } from "./field";
import { landmarks, knownRoute, routeWarning } from "./route";
import { paintEntrance } from "./entrance";
import type { ArtLibrary } from "./art";
import type { BestRecord } from "./bestRecords";
import { ANIMATION_SPEED_CHOICES, KEY_CHORD_CHOICES, type Settings } from "./settings";
import type { RunSummary } from "./suspend";

export type ItemSource = { kind: "bag"; slot: number } | { kind: "equipment"; slot: EquipmentSlot };

export type ModalState =
  | { view: "item"; source: ItemSource; returnTo?: "bag" }
  | { view: "bag" }
  | { view: "menu" }
  | { view: "help" }
  | { view: "stairs" }
  | { view: "route"; cursor: Position }
  | { view: "settings" };

/** A suspended run shown on the title screen. */
export interface TitleResume {
  summary?: RunSummary;
  /** False when the game has changed since the run was saved, so it cannot be continued. */
  playable: boolean;
  /** Asking whether to discard it for a new run. */
  confirming: boolean;
}

/** A scenario offered on the title screen. */
export interface TitleScenario {
  id: string;
  name: string;
  floorCount: number;
  /** A run of it is suspended. */
  suspended: boolean;
  best?: BestRecord;
}

export interface TitleView {
  snapshot: GameSnapshot;
  best?: BestRecord;
  resume?: TitleResume;
  /** Every scenario offered; the picker is shown only when there is more than one. */
  scenarios: TitleScenario[];
  selectedId: string;
}

export interface HudView {
  snapshot: GameSnapshot;
  seed: number;
  modal: ModalState | null;
  turnMode: boolean;
  /** The next direction dashes instead of stepping. */
  dashArmed: boolean;
  walking: boolean;
  settings: Settings;
  /** The run is saved as it is played, so leaving it for the title screen keeps it. */
  suspendable: boolean;
}

interface HudOptions {
  library: ArtLibrary;
  /** Enemy rows for the hit chances in the battle panel. */
  enemies: EnemyRows;
  trial: boolean;
}

const SLOT_LABELS: Record<EquipmentSlot, string> = { weapon: "武器", armor: "防具" };
const DPAD: Array<[string, string, string]> = [
  ["northwest", "↖", "左上"],
  ["north", "↑", "上"],
  ["northeast", "↗", "右上"],
  ["west", "←", "左"],
  ["", "", ""],
  ["east", "→", "右"],
  ["southwest", "↙", "左下"],
  ["south", "↓", "下"],
  ["southeast", "↘", "右下"],
];
/** The gear sign drawn as text rather than emoji. */
const GEAR = "⚙&#xFE0E;";

/** The HTML around the play area: status, equipment, bag, map, log, touch controls, dialogs, and title and result screens. */
export class Hud {
  private readonly elements = {} as Record<
    "statusBar" | "stage" | "gameRoot" | "sidebar" | "strip" | "overlay" | "banner" | "toast" | "modal" | "turnButton" | "dashButton" | "stairsButton" | "field",
    HTMLElement
  > & { minimapPanel: HTMLCanvasElement };
  private workbookHtml = "";
  private workbookProblems = 0;
  private toastTimer: number | undefined;
  private bannerTimer: number | undefined;
  /** The dialog currently drawn, so an open settings dialog is not redrawn under a dragged slider. */
  private renderedModal = "";
  /** The stairs of the scenario being shown, highlighted on the map. */
  private goalTileId = "";

  constructor(
    private readonly root: HTMLElement,
    private readonly options: HudOptions,
  ) {}

  /** The area the play view is fitted into. */
  get stage(): HTMLElement {
    return this.elements.stage;
  }

  /** The element holding the game canvas, sized to the fixed view. */
  get gameRoot(): HTMLElement {
    return this.elements.gameRoot;
  }

  mount(): void {
    this.root.innerHTML = `
      <header id="status-bar"></header>
      <main id="stage">
        <div id="game-root"></div>
        <div id="banner" aria-live="polite"></div>
        ${this.options.trial ? `<button type="button" id="studio-return" data-action="to-title">
          <span>試遊中</span> 工房へ戻る
        </button>` : ""}
        <button id="stairs-button" type="button" data-action="descend" hidden></button>
        <div id="toast" role="status"></div>
      </main>
      <section id="field" aria-label="戦況"></section>
      <div id="overlay" hidden></div>
      <aside id="sidebar"></aside>
      <section id="info-panel">
        <button id="map-button" type="button" data-action="route" aria-label="探索地図を拡大"><canvas id="minimap-panel" width="300" height="200"></canvas></button>
        <div id="message-strip" data-action="menu" aria-live="polite"></div>
      </section>
      <nav id="pad" aria-label="タッチ操作">
        <div id="dpad">${DPAD.map(([direction, arrow, label]) =>
          direction
            ? `<button type="button" data-dir="${direction}" aria-label="${label}">${arrow}</button>`
            : `<button type="button" data-pad="turn" class="turn" aria-pressed="false" aria-label="移動せずに向きだけ変える">向き</button>`,
        ).join("")}</div>
        <div id="actions">
          <button type="button" data-pad="attack" class="attack">攻撃</button>
          <button type="button" data-pad="dash" class="dash" aria-pressed="false" aria-label="走る：押してから方向を選ぶ">走る</button>
          <button type="button" data-pad="wait" class="wait" aria-label="待機：長押しで足踏み">待機</button>
          <button type="button" data-pad="bag" class="bag-button">バッグ</button>
        </div>
      </nav>
      <div id="modal" hidden></div>
    `;
    const find = (selector: string) => this.root.querySelector(selector) as HTMLElement;
    Object.assign(this.elements, {
      statusBar: find("#status-bar"),
      stage: find("#stage"),
      field: find("#field"),
      gameRoot: find("#game-root"),
      sidebar: find("#sidebar"),
      strip: find("#message-strip"),
      overlay: find("#overlay"),
      banner: find("#banner"),
      toast: find("#toast"),
      modal: find("#modal"),
      turnButton: find('#pad [data-pad="turn"]'),
      dashButton: find('#pad [data-pad="dash"]'),
      stairsButton: find("#stairs-button"),
      minimapPanel: find("#minimap-panel") as HTMLCanvasElement,
    });
  }

  setWorkbook(report: WorkbookReport, assetNotes: string[]): void {
    const problems = [
      ...report.fallbacks.flatMap((fallback) =>
        fallback.issues.map((issue) => ({ label: `${fallback.id}：初期データを使用`, text: formatWorkbookIssue(issue) })),
      ),
      ...report.warnings.map((issue) => ({ label: "無視", text: formatWorkbookIssue(issue) })),
      ...assetNotes.map((text) => ({ label: "ファイル", text })),
    ];
    this.workbookProblems = problems.length;
    const overrides = report.overrides.length;
    this.workbookHtml = `
      <p>上書き ${overrides}件を使用中 · ${problems.length === 0 ? "問題なし" : `問題 ${problems.length}件`}</p>
      ${overrides > 0 ? `<p class="hint">上書き：${escapeHtml(report.overrides.join(", "))}</p>` : ""}
      ${problems.length > 0 ? `<ul class="problems">${problems.map((problem) => `<li><strong>${escapeHtml(problem.label)}</strong> ${escapeHtml(problem.text)}</li>`).join("")}</ul>` : ""}
    `;
  }

  render(view: HudView): void {
    const { snapshot, settings } = view;
    this.elements.field.innerHTML = this.fieldHtml(view);
    this.elements.statusBar.innerHTML = this.statusBarHtml(snapshot);
    this.elements.sidebar.innerHTML = this.sidebarHtml(view);
    this.elements.strip.innerHTML = `<ol>${snapshot.messages.slice(-6).map(messageItem).join("")}</ol>`;
    this.elements.turnButton.classList.toggle("active", view.turnMode);
    this.elements.turnButton.setAttribute("aria-pressed", String(view.turnMode));
    this.elements.dashButton.classList.toggle("active", view.dashArmed);
    this.elements.dashButton.setAttribute("aria-pressed", String(view.dashArmed));
    this.root.classList.toggle("map-open", settings.showMap);
    if (settings.showMap) {
      const sideMap = this.elements.sidebar.querySelector<HTMLCanvasElement>("canvas.minimap");
      if (sideMap) drawChart(sideMap, snapshot, this.goalTileId);
      drawChart(this.elements.minimapPanel, snapshot, this.goalTileId);
    }
    const stairs = snapshot.onStairs && !view.modal;
    this.elements.stairsButton.hidden = !stairs;
    this.elements.stairsButton.textContent = snapshot.floor >= snapshot.floorCount ? "▼ ダンジョンを出る" : "▼ 階段を下りる";
    this.elements.stage.classList.toggle("on-stairs", stairs);
    this.renderModal(view);
  }

  setGoalTile(tileId: string): void {
    this.goalTileId = tileId;
  }

  /** Draws the open dialog again on the next render, such as after the settings were restored to their defaults. */
  redrawModal(): void {
    this.renderedModal = "";
  }

  /** Updates the number shown beside a slider while it is dragged. */
  showSettingValue(input: HTMLInputElement | HTMLSelectElement): void {
    if (input.type !== "range") return;
    const output = this.root.querySelector(`#${input.id}-value`);
    if (output) output.textContent = `${input.value}%`;
  }

  showTitle(view: TitleView): void {
    const { snapshot, best, resume } = view;
    const { overlay } = this.elements;
    // Redrawn in place, such as for another scenario: no entrance again, and the focus stays on the picker.
    const again = !overlay.hidden && overlay.className === "title";
    const pickerFocused = document.activeElement instanceof HTMLElement && document.activeElement.closest(".scenario-choice") !== null;
    overlay.hidden = false;
    overlay.className = "title";
    overlay.innerHTML = `
      <canvas class="entrance" width="512" height="286" aria-hidden="true"></canvas>
      <div class="overlay-card${again ? " settled" : ""}">
        <div class="title-hero">${this.options.library.spriteHtml(snapshot.player.artKey, "player", 72)}</div>
        <p class="eyebrow">Open Rogue</p>
        <h1>${escapeHtml(snapshot.scenarioName)}</h1>
        <p class="objective">${escapeHtml(snapshot.objective)}</p>
        ${scenarioPicker(view)}
        ${titleActions(resume)}
        <button type="button" class="studio-entry" data-action="studio">
          <span aria-hidden="true">◇</span> エディット工房 <small>主人公・敵・道具</small>
        </button>
        <p class="first-move">敵の方を向き、<span class="keyboard-only"><kbd>F</kbd> か</span>「攻撃」で一撃。<br class="narrow-break">空振りも1ターン使います。</p>
        ${best ? `<p class="best">これまでの最高：${best.deepestFloor}階 · レベル${best.highestLevel}${best.clears > 0 ? ` · 脱出${best.clears}回` : ""}</p>` : ""}
      </div>`;
    this.repaintTitle();
    if (pickerFocused) overlay.querySelector<HTMLElement>(".scenario-choice.selected")?.focus();
  }

  repaintTitle(): void {
    const entrance = this.elements.overlay.querySelector<HTMLCanvasElement>(".entrance");
    if (entrance) paintEntrance(entrance);
  }

  showResult(snapshot: GameSnapshot, record: BestRecord): void {
    const { overlay } = this.elements;
    const won = snapshot.status === "won";
    overlay.hidden = false;
    overlay.className = won ? "result won" : "result lost";
    overlay.innerHTML = `
      <div class="overlay-card">
        <p class="eyebrow">${won ? "勝利" : "ゲームオーバー"}</p>
        <h1>${won ? "脱出成功！" : "力尽きた…"}</h1>
        <p class="objective">${escapeHtml(snapshot.latestMessage.text)}</p>
        <dl class="result-stats">
          <div><dt>階層</dt><dd>${snapshot.floor} / ${snapshot.floorCount}</dd></div>
          <div><dt>レベル</dt><dd>${snapshot.progress.level}</dd></div>
          <div><dt>倒した数</dt><dd>${snapshot.progress.kills}</dd></div>
          <div><dt>ターン</dt><dd>${snapshot.turn}</dd></div>
        </dl>
        ${this.options.trial ? `<p class="best">工房の試遊は記録されません。</p>` :
          `<p class="best">最高記録：${record.deepestFloor}階 · レベル${record.highestLevel}${record.fastestClear ? ` · 最速脱出 ${record.fastestClear}ターン` : ""}</p>`}
        <div class="title-actions">
          <button type="button" class="primary-button" data-action="restart">もう一度挑む <kbd>Enter</kbd></button>
          <button type="button" class="secondary-button" data-action="to-title">${this.options.trial ? "工房へ戻る" : "タイトルへ"} <kbd>Esc</kbd></button>
        </div>
      </div>`;
  }

  hideOverlay(): void {
    this.elements.overlay.hidden = true;
    this.elements.overlay.innerHTML = "";
  }

  banner(title: string, subtitle: string): void {
    const { banner } = this.elements;
    banner.innerHTML = `<strong>${escapeHtml(title)}</strong><span>${escapeHtml(subtitle)}</span>`;
    banner.classList.remove("show");
    void banner.offsetWidth;
    banner.classList.add("show");
    // The class is also removed on a timer, so the banner never lingers where CSS animations are throttled.
    window.clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => banner.classList.remove("show"), 2000);
  }

  toast(text: string): void {
    const { toast } = this.elements;
    toast.textContent = text;
    toast.classList.add("show");
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => toast.classList.remove("show"), 2200);
  }

  private statusBarHtml(snapshot: GameSnapshot): string {
    const stats = snapshot.player.stats ?? { hp: 0, maxHp: 1, attack: 0, defense: 0 };
    const hp = percent(stats.hp, stats.maxHp);
    const xp = percent(snapshot.progress.exp, snapshot.progress.expToNext);
    return `
      <span class="chip" title="階層">${snapshot.floor}F<small>/${snapshot.floorCount}</small></span>
      <span class="chip" title="レベル">Lv${snapshot.progress.level}</span>
      <div class="sb-bars">
        <div class="gauge hp ${hpClass(hp)}"><span style="width:${hp}%"></span><b>${stats.hp}/${stats.maxHp}</b></div>
        <div class="gauge xp thin"><span style="width:${xp}%"></span></div>
      </div>
      ${snapshot.fullness ? `<span class="sb-stat food ${fullnessClass(snapshot.fullness)}" title="満腹度">満腹<b>${snapshot.fullness.value}</b></span>` : ""}
      <span class="sb-stat">攻撃<b>${snapshot.combat.attack}</b></span>
      <span class="sb-stat">防御<b>${snapshot.combat.defense}</b></span>
      <button type="button" class="icon-button" data-action="settings" aria-label="設定" title="設定">${GEAR}</button>
      <button type="button" class="icon-button${this.workbookProblems > 0 ? " alert" : ""}" data-action="menu" aria-label="メニュー" title="メニュー">☰</button>`;
  }

  private sidebarHtml(view: HudView): string {
    const { snapshot } = view;
    const stats = snapshot.player.stats ?? { hp: 0, maxHp: 1, attack: 0, defense: 0 };
    const hp = percent(stats.hp, stats.maxHp);
    const xp = percent(snapshot.progress.exp, snapshot.progress.expToNext);
    const weaponBonus = snapshot.combat.attack - stats.attack;
    const armorBonus = snapshot.combat.defense - stats.defense;
    return `
      <header class="panel side-header">
        <div>
          <h1>${escapeHtml(snapshot.scenarioName)}</h1>
          <p>${snapshot.floor}階 / 全${snapshot.floorCount}階 · ${escapeHtml(snapshot.map.name)}</p>
        </div>
        <div class="header-buttons">
          <button type="button" class="icon-button" data-action="help" aria-label="操作方法" title="操作方法">?</button>
          <button type="button" class="icon-button" data-action="settings" aria-label="設定" title="設定 (O)">${GEAR}</button>
          <button type="button" class="icon-button${this.workbookProblems > 0 ? " alert" : ""}" data-action="menu" aria-label="メニュー" title="メニュー (Esc)">☰</button>
        </div>
      </header>
      <section class="panel status">
        <div class="bar-label"><span>HP</span><strong>${stats.hp} / ${stats.maxHp}</strong></div>
        <div class="gauge hp ${hpClass(hp)}"><span style="width:${hp}%"></span></div>
        <div class="bar-label"><span>レベル ${snapshot.progress.level}</span><strong>経験値 ${snapshot.progress.exp} / ${snapshot.progress.expToNext}</strong></div>
        <div class="gauge xp"><span style="width:${xp}%"></span></div>
        ${fullnessGauge(snapshot)}
        <dl class="stat-grid">
          <div title="基本 ${stats.attack} + 武器 ${weaponBonus}"><dt>攻撃</dt><dd>${snapshot.combat.attack}</dd></div>
          <div title="基本 ${stats.defense} + 防具 ${armorBonus}"><dt>防御</dt><dd>${snapshot.combat.defense}</dd></div>
          <div title="会心の一撃が出る確率"><dt>会心</dt><dd>${snapshot.combat.critical}%</dd></div>
          <div><dt>ターン</dt><dd>${snapshot.turn}</dd></div>
        </dl>
      </section>
      <section class="panel gear">
        <h2>装備</h2>
        <div class="gear-slots">${this.gearSlotsHtml(snapshot)}</div>
      </section>
      <section class="panel bag">
        <h2><button class="bag-open" data-action="bag" type="button">バッグ <kbd>B</kbd></button><small>${snapshot.inventory.length} / ${snapshot.bagSize}</small></h2>
        <div class="bag-grid compact">${this.bagSlotsHtml(snapshot, 24, false)}</div>
      </section>
      <section class="panel map">
        <h2>探索地図 <small>押して行き先を選ぶ</small></h2>
        <button class="map-open-button" type="button" data-action="route" aria-label="探索地図を拡大"><canvas class="minimap" width="300" height="190"></canvas></button>
      </section>
      <section class="panel log">
        <h2>ログ</h2>
        <ol>${[...snapshot.messages].reverse().map(messageItem).join("")}</ol>
      </section>
      <section class="panel keys">
        <p><kbd>WASD</kbd>/<kbd>↑↓←→</kbd> 移動 · 同時押しか<kbd>QEZC</kbd>で斜め · <kbd>Shift</kbd>+方向で向き · <kbd>F</kbd> 攻撃 · <kbd>Space</kbd> 待機 · <kbd>V</kbd>+方向 ダッシュ · <kbd>R</kbd> 足踏み · <kbd>1</kbd>〜<kbd>0</kbd> 道具 · <kbd>&gt;</kbd> 階段 · <kbd>O</kbd> 設定</p>
      </section>`;
  }

  private gearSlotsHtml(snapshot: GameSnapshot): string {
    return (["weapon", "armor"] as const)
      .map((slot) => {
        const item = snapshot.equipment[slot];
        return `
          <button type="button" class="gear-slot${item ? "" : " empty"}" data-action="inspect-equipment" data-slot="${slot}">
            ${item ? this.options.library.spriteHtml(item.artKey, "item", 32) : `<span class="empty-icon" aria-hidden="true">${slot === "weapon" ? "⚔" : "⛨"}</span>`}
            <span class="gear-text">
              <small>${SLOT_LABELS[slot]}</small>
              <strong>${item ? escapeHtml(itemDisplayName(item)) : "なし"}</strong>
              <em>${item ? escapeHtml(itemSummary(item)) : slot === "weapon" ? "武器を見つけよう" : "防具を見つけよう"}</em>
            </span>
          </button>`;
      })
      .join("");
  }

  private bagSlotsHtml(snapshot: GameSnapshot, iconSize: number, withNames: boolean): string {
    return Array.from({ length: withNames ? snapshot.bagSize : Math.min(10, snapshot.bagSize) }, (_, slot) => {
      const item = snapshot.inventory[slot];
      const key = slotKey(slot);
      const keyHtml = key ? `<kbd>${key}</kbd>` : "";
      if (!item) return `<div class="bag-slot empty">${keyHtml}</div>`;
      const name = itemDisplayName(item);
      return `
        <button type="button" class="bag-slot ${item.category}" data-action="inspect-bag" data-slot="${slot}" title="${escapeHtml(`${name} · ${itemSummary(item)}`)}">
          ${keyHtml}
          ${this.options.library.spriteHtml(item.artKey, "item", iconSize)}
          ${withNames ? `<span class="bag-name">${escapeHtml(name)}</span>` : ""}
        </button>`;
    }).join("");
  }

  private renderModal(view: HudView): void {
    const { modal } = this.elements;
    if (!view.modal) {
      modal.hidden = true;
      modal.innerHTML = "";
      this.renderedModal = "";
      return;
    }
    if (view.modal.view === "settings" && this.renderedModal === "settings") return;
    modal.hidden = false;
    let body: string;
    let path: Position[] | undefined;
    switch (view.modal.view) {
      case "route":
        path = knownRoute(view.snapshot, view.modal.cursor, this.goalTileId);
        body = this.routeHtml(view.snapshot, view.modal.cursor, path);
        break;
      case "item":
        body = this.itemModalHtml(view.snapshot, view.modal.source, view.modal.returnTo === "bag");
        break;
      case "bag":
        body = `
          <header class="modal-head"><h2>バッグ</h2><button type="button" class="icon-button" data-action="close-modal" aria-label="閉じる">✕</button></header>
          <h3>装備</h3>
          <div class="gear-slots">${this.gearSlotsHtml(view.snapshot)}</div>
          <h3>道具 <small>${view.snapshot.inventory.length} / ${view.snapshot.bagSize}</small></h3>
          <div class="bag-grid large">${this.bagSlotsHtml(view.snapshot, 40, true)}</div>
          <p class="hint">道具をタップすると、使う前に効果を確かめられます。<kbd>1</kbd>〜<kbd>9</kbd>と<kbd>0</kbd>キーで最初の10枠を開けます。</p>`;
        break;
      case "menu":
        body = this.menuHtml(view);
        break;
      case "help":
        body = helpHtml();
        break;
      case "stairs":
        body = stairsHtml(view.snapshot);
        break;
      case "settings":
        body = settingsHtml(view.settings);
        break;
    }
    modal.innerHTML = `<div class="modal-backdrop" data-action="modal-backdrop"><div class="modal-card ${view.modal.view}-card" role="dialog" aria-modal="true">${body}</div></div>`;
    if (view.modal.view === "route") {
      const canvas = modal.querySelector<HTMLCanvasElement>("#chart");
      if (canvas) drawChart(canvas, view.snapshot, this.goalTileId, view.modal.cursor, path);
    }
    this.renderedModal = view.modal.view;
  }

  private itemModalHtml(snapshot: GameSnapshot, source: ItemSource, fromBag: boolean): string {
    const close = `<button type="button" class="secondary-button" data-action="close-modal">${fromBag ? "戻る" : "閉じる"} <kbd>Esc</kbd></button>`;
    if (source.kind === "equipment" && !snapshot.equipment[source.slot]) {
      return `
        <header class="modal-head"><h2>${SLOT_LABELS[source.slot]}を装備していません</h2></header>
        <p class="flavor">${source.slot === "weapon" ? "武器は装備している間、攻撃力を上げます。" : "防具は装備している間、防御力を上げます。"}見つけたらバッグで調べて「装備する」を選びましょう。</p>
        <div class="modal-actions">${close}</div>`;
    }
    const item = (source.kind === "bag" ? snapshot.inventory[source.slot] : snapshot.equipment[source.slot]) as InventoryItem;
    const equipped = source.kind === "equipment";
    const primary = equipped ? "外す" : item.category === "consumable" ? "使う" : "装備する";
    const lines = describeItem(item).map((line) => `<li>${escapeHtml(line)}</li>`).join("");
    const comparison = equipped ? undefined : compareEquipment(item, snapshot);
    const warning = equipped ? undefined : useWarning(item, snapshot);
    return `
      <div class="item-head">
        <div class="item-icon">${this.options.library.spriteHtml(item.artKey, "item", 64)}</div>
        <div>
          <h2>${escapeHtml(itemDisplayName(item))}</h2>
          <p class="badges"><span class="badge ${item.category}">${itemCategoryLabel(item.category)}</span>${equipped ? `<span class="badge equipped">装備中</span>` : ""}</p>
          <p class="summary">${escapeHtml(itemSummary(item))}</p>
        </div>
      </div>
      ${item.description ? `<p class="flavor">${escapeHtml(item.description)}</p>` : ""}
      <ul class="effects">${lines}</ul>
      ${comparison ? `<p class="compare">${comparison}</p>` : ""}
      ${warning ? `<p class="warning">${escapeHtml(warning)}</p>` : ""}
      <p class="hint">${equipped ? "外すとバッグに戻り、1ターン進みます。" : primary === "使う" ? "使うと1ターン進みます。" : "装備すると1ターン進みます。装備していた物はバッグに戻ります。"}</p>
      <div class="modal-actions">
        <button type="button" class="primary-button" data-action="use-item">${primary} <kbd>Enter</kbd></button>
        ${equipped ? "" : `<button type="button" class="secondary-button" data-action="drop-item">置く <kbd>X</kbd></button>`}
        ${close}
      </div>`;
  }

  private menuHtml(view: HudView): string {
    const { snapshot, seed } = view;
    return `
      <header class="modal-head"><h2>メニュー</h2><button type="button" class="icon-button" data-action="close-modal" aria-label="閉じる">✕</button></header>
      <dl class="run-info">
        <div><dt>階層</dt><dd>${snapshot.floor} / ${snapshot.floorCount}</dd></div>
        <div><dt>ターン</dt><dd>${snapshot.turn}</dd></div>
        <div><dt>倒した数</dt><dd>${snapshot.progress.kills}</dd></div>
        <div><dt>シード</dt><dd>${seed}</dd></div>
      </dl>
      <p class="hint">${this.options.trial
        ? "この試遊は保存されません。もう一度挑むと同じシードで始まります。"
        : `URLに <code>?seed=${seed}</code> を付けて開くと、同じダンジョンをもう一度遊べます。`}</p>
      <div class="menu-buttons">
        <button type="button" class="secondary-button" data-action="settings">${GEAR} 設定</button>
        <button type="button" class="secondary-button" data-action="help">操作方法</button>
        ${this.options.trial || view.suspendable ? `<button type="button" class="secondary-button" data-action="to-title">${this.options.trial ? "工房へ戻る" : "タイトルへ"}</button>` : ""}
        <button type="button" class="danger-button" data-action="restart">新しいダンジョン</button>
      </div>
      <h3>ログ</h3>
      <ol class="log-list">${[...snapshot.messages].reverse().map(messageItem).join("")}</ol>
      <h3>ワークブック</h3>
      <div class="workbook">${this.workbookHtml}</div>`;
  }

  /** A short prompt at the decision point, not a second combat log. */
  private fieldHtml(view: HudView): string {
    const { snapshot, turnMode, dashArmed } = view;
    const { player } = snapshot;
    const visible = contacts(snapshot, this.options.enemies);
    const focus = visible.find((entry) => entry.targeted) ?? visible[0];
    const arrows = ARROWS[player.facing];
    const picture = focus?.enemy ?? player;
    let title = `${snapshot.map.name} · ${snapshot.floor}階`;
    let health = "";
    let note: string;
    let action = "";
    if (focus && focus.enemy.stats) {
      const { enemy, outgoing, incoming, outgoingChance, incomingChance, distance, direction, targeted, reachable } = focus;
      const range = ({ min, max }: typeof outgoing) => min === max ? String(min) : `${min}〜${max}`;
      const chance = (percent: number) => percent < 100 ? `（${percent}%）` : "";
      title = `${ARROWS[direction]} ${enemy.name}`;
      health = `HP ${focus.enemy.stats.hp}/${focus.enemy.stats.maxHp}`;
      const speed = (enemy.speed ?? 1) > 1 ? `${enemy.speed}回行動` : "";
      if (targeted) {
        // Kept short so "×2" still fits on a phone when both sides show a hit chance.
        note = `与${range(outgoing)}${chance(outgoingChance)}・被${range(incoming)}${chance(incomingChance)}${speed ? ` ×${enemy.speed}` : ""}`;
      } else if (reachable) {
        note = "今は空振り。「向く」で照準";
      } else if (distance === 1) {
        note = "壁の角ごしには届かない";
      } else {
        note = `${distance}マス先・射程外${speed ? `　${speed}` : ""}`;
      }
      if (nextTarget(visible)) {
        action = `<button data-action="target" type="button">${targeted ? "切替" : "向く"} <kbd>X</kbd></button>`;
      }
    } else if (snapshot.onStairs) {
      note = snapshot.floor === snapshot.floorCount ? "出口に到着" : "次の階へ進めます";
    } else if (snapshot.fullness && snapshot.fullness.value <= snapshot.fullness.max / 5) {
      note = "空腹です。バッグに食料は？";
    } else if (snapshot.turn > 5) {
      note = `${arrows} 向き　${snapshot.turn}ターン・撃破 ${snapshot.progress.kills}`;
    } else {
      note = `${arrows} 向き　敵を向いて攻撃`;
    }
    if (turnMode) note = "向き固定中：移動せず方向だけ変更";
    if (dashArmed) note = "走る方向を選ぶ";
    if (view.walking) {
      title = "経路を移動中";
      note = "画面に触れるかキーで停止";
      action = "";
    }
    const lethal = visible.some((entry) => entry.danger);
    return `<span class="field-icon">${this.options.library.spriteHtml(picture.artKey, picture.kind, 40)}</span>
      <div class="field-text">
        <strong><b>${escapeHtml(title)}</b>${health ? `<small>${escapeHtml(health)}</small>` : ""}</strong>
        <span>${escapeHtml(note)}</span>
      </div>
      ${lethal || focus?.targeted ? `<span class="in-range${lethal ? " danger" : ""}">${lethal ? "致死注意" : "射程内"}${focus?.targeted ? " <kbd>F</kbd>" : ""}</span>` : ""}
      ${action}<button data-action="route" type="button" aria-label="探索地図を開く">地図 <kbd>L</kbd></button>`;
  }

  private routeHtml(snapshot: GameSnapshot, cursor: Position, path: Position[] | undefined): string {
    const { stairs, items } = landmarks(snapshot, this.goalTileId);
    const { x, y } = cursor;
    const isHere = (point: Position) => positionsEqual(point, cursor);
    const known = snapshot.explored[y]?.[x] === "1";
    const item = known && snapshot.entities.find((entry) => entry.kind === "item" && isHere(entry.position));
    const name = !known ? "未探索" : isHere(snapshot.player.position) ? "現在地" : stairs.some(isHere) ? "階段"
      : item ? itemDisplayName(item) : path ? "目的地" : "移動できない場所";
    const warning = routeWarning(snapshot);
    const hint = warning ?? (path === undefined ? "見つけた通り道だけを選べます。" :
      path.length === 0 ? "地図をタップ、または矢印キーで行き先を選択。" : "敵や新しい部屋を見つけたら止まります。");
    const { width, height } = snapshot.map;
    const scale = Math.max(1, Math.floor(880 / Math.max(width, height)));
    return `
      <header class="modal-head"><h2>探索地図 <small>${snapshot.floor}階</small></h2>
        <button type="button" class="icon-button" data-action="close-modal" aria-label="閉じる">✕</button></header>
      <div class="chart-wrap">
        <canvas id="chart" data-action="chart" width="${width * scale}" height="${height * scale}" aria-label="地図上で目的地を選ぶ"></canvas>
      </div>
      <div class="chart-tools">
        <button type="button" data-action="here">現在地</button>
        <button type="button" data-action="stairs"${stairs.length ? "" : " disabled"}>階段</button>
        <button type="button" data-action="loot"${items.length ? "" : " disabled"}>道具 ${items.length}</button>
        <span>敵</span>
      </div>
      <div class="chart-summary"><div><strong>${escapeHtml(name)}${path?.length ? `　${path.length}歩` : ""}</strong>
        <p class="hint">${escapeHtml(hint)}</p></div>
        <button type="button" class="primary-button" data-action="travel"${!path?.length || warning ? " disabled" : ""}>移動する <kbd>Enter</kbd></button>
      </div>`;
  }
}

/** The number key that opens a bag slot: 1–9 for the first nine and 0 for the tenth. */
function slotKey(slot: number): string | undefined {
  if (slot < 9) return String(slot + 1);
  return slot === 9 ? "0" : undefined;
}

/** The scenarios to choose from on the title screen, when there is more than one. */
function scenarioPicker(view: TitleView): string {
  if (view.scenarios.length < 2) return "";
  const choices = view.scenarios.map((scenario) => {
    const selected = scenario.id === view.selectedId;
    const notes = [`全${scenario.floorCount}階`];
    if (scenario.best) notes.push(`最高${scenario.best.deepestFloor}階`);
    if (scenario.best && scenario.best.clears > 0) notes.push(`脱出${scenario.best.clears}回`);
    return `<button type="button" role="radio" aria-checked="${selected}" class="scenario-choice${selected ? " selected" : ""}" data-action="pick-scenario" data-scenario="${escapeHtml(scenario.id)}">
      <span class="scenario-name">${escapeHtml(scenario.name)}</span>
      <span class="scenario-notes">${notes.join(" · ")}${scenario.suspended ? ` <b class="scenario-suspended">中断中</b>` : ""}</span>
    </button>`;
  });
  return `<div class="scenario-picker" role="radiogroup" aria-label="シナリオ">${choices.join("")}</div>
    <p class="picker-hint"><kbd>↑</kbd><kbd>↓</kbd> でシナリオを選ぶ</p>`;
}

/** The buttons of the title screen, with a suspended run to continue when there is one. */
function titleActions(resume: TitleResume | undefined): string {
  const settings = `<button type="button" class="secondary-button" data-action="settings">${GEAR} 設定 <kbd>O</kbd></button>`;
  if (!resume) {
    return `<div class="title-actions"><button type="button" class="primary-button" data-action="start">はじめる <kbd>Enter</kbd></button>${settings}</div>`;
  }
  const summary = resume.summary ? escapeHtml(runSummaryText(resume.summary)) : "";
  if (!resume.playable) {
    return `<div class="resume-card"><p>ゲームが更新されたため、中断した冒険${summary ? `（${summary}）` : ""}の続きは遊べません。</p></div>
      <div class="title-actions"><button type="button" class="primary-button" data-action="start">はじめから <kbd>Enter</kbd></button>${settings}</div>`;
  }
  if (resume.confirming) {
    return `<div class="resume-card warning-card"><p>中断した冒険${summary ? `（${summary}）` : ""}は消えます。新しく始めますか？</p></div>
      <div class="title-actions"><button type="button" class="danger-button" data-action="discard-run">消して始める</button><button type="button" class="secondary-button" data-action="keep-run">やめる <kbd>Esc</kbd></button></div>`;
  }
  return `<div class="resume-card"><p class="resume-label">中断した冒険</p><p class="resume-summary">${summary}</p></div>
    <div class="title-actions"><button type="button" class="primary-button" data-action="continue">つづきから <kbd>Enter</kbd></button><button type="button" class="secondary-button" data-action="new-run">はじめから</button>${settings}</div>`;
}

function runSummaryText(summary: RunSummary): string {
  const saved = new Date(summary.savedAt).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  return `${summary.floor}階 / 全${summary.floorCount}階 · レベル${summary.level} · ${summary.turn}ターン · ${saved}`;
}

function compareEquipment(item: InventoryItem, snapshot: GameSnapshot): string | undefined {
  if (item.category === "weapon") {
    const current = snapshot.equipment.weapon;
    const attack = snapshot.combat.attack - (current ? (current.attack ?? 0) + current.plus : 0) + (item.attack ?? 0) + item.plus;
    const critical = snapshot.combat.critical - (current?.critical ?? 0) + (item.critical ?? 0);
    return `装備すると：攻撃 ${change(snapshot.combat.attack, attack)}${critical !== snapshot.combat.critical ? ` · 会心 ${change(snapshot.combat.critical, critical, "%")}` : ""}`;
  }
  if (item.category === "armor") {
    const current = snapshot.equipment.armor;
    const defense = snapshot.combat.defense - (current ? (current.defense ?? 0) + current.plus : 0) + (item.defense ?? 0) + item.plus;
    return `装備すると：防御 ${change(snapshot.combat.defense, defense)}`;
  }
  return undefined;
}

function change(before: number, after: number, unit = ""): string {
  const difference = after - before;
  const tone = difference > 0 ? "up" : difference < 0 ? "down" : "same";
  const sign = difference > 0 ? `+${difference}` : `${difference}`;
  return `${before}${unit} → <b class="${tone}">${after}${unit}</b> <span class="${tone}">(${difference === 0 ? "変化なし" : `${sign}${unit}`})</span>`;
}

function useWarning(item: InventoryItem, snapshot: GameSnapshot): string | undefined {
  const stats = snapshot.player.stats;
  switch (item.effect?.type) {
    case "heal":
      return stats && stats.hp >= stats.maxHp ? "HPが満タンなので、今使っても効果がありません。" : undefined;
    case "weaponUp":
      return snapshot.equipment.weapon ? undefined : "武器を装備していないので、まだ使えません。";
    case "armorUp":
      return snapshot.equipment.armor ? undefined : "防具を装備していないので、まだ使えません。";
    case "blast":
      return snapshot.entities.some((entity) => entity.kind === "enemy" && snapshot.visible[entity.position.y]?.[entity.position.x] === "1")
        ? undefined
        : "見える範囲に敵がいないので、雷は何にも当たりません。";
    default:
      return undefined;
  }
}

function stairsHtml(snapshot: GameSnapshot): string {
  const last = snapshot.floor >= snapshot.floorCount;
  return `
    <div class="stairs-head">
      <span class="stairs-icon" aria-hidden="true">▼</span>
      <div>
        <p class="eyebrow">${snapshot.floor}階 / 全${snapshot.floorCount}階</p>
        <h2>${last ? "ダンジョンを出ますか？" : `${snapshot.floor + 1}階へ下りますか？`}</h2>
      </div>
    </div>
    <p class="flavor">${last ? "この階段は外へ続いています。出ると探索は脱出成功で終わります。" : "上の階には戻れません。この階に残した物は置いていくことになります。"}</p>
    <div class="modal-actions">
      <button type="button" class="primary-button" data-action="descend">${last ? "出る" : "下りる"} <kbd>Enter</kbd></button>
      <button type="button" class="secondary-button" data-action="close-modal">とどまる <kbd>Esc</kbd></button>
    </div>
    <p class="hint">あとで下りるときは、階段の上で<kbd>&gt;</kbd>キーを押すか「階段を下りる」をタップします。この確認は設定でオフにできます。</p>`;
}

function settingsHtml(settings: Settings): string {
  const slider = (id: string, key: "musicVolume" | "effectsVolume", label: string) => `
    <div class="setting">
      <label class="setting-label" for="${id}"><span>${label}</span><output id="${id}-value" for="${id}">${settings[key]}%</output></label>
      <input type="range" id="${id}" min="0" max="100" step="5" value="${settings[key]}" data-setting="${key}">
    </div>`;
  const toggle = (id: string, key: "confirmStairs" | "showMap" | "tapToMove" | "lighting", label: string, note: string) => `
    <label class="setting toggle" for="${id}">
      <span class="setting-text"><b>${label}</b><small>${note}</small></span>
      <input type="checkbox" role="switch" id="${id}" data-setting="${key}"${settings[key] ? " checked" : ""}>
    </label>`;
  const speedOptions = ANIMATION_SPEED_CHOICES.map(
    (choice) => `<option value="${choice.value}"${choice.value === settings.animationSpeed ? " selected" : ""}>${choice.label}</option>`,
  ).join("");
  const chordOptions = KEY_CHORD_CHOICES.map(
    (choice) => `<option value="${choice.value}"${choice.value === settings.keyChordMs ? " selected" : ""}>${choice.label}</option>`,
  ).join("");
  return `
    <header class="modal-head"><h2>設定</h2><button type="button" class="icon-button" data-action="close-modal" aria-label="閉じる">✕</button></header>
    <h3>サウンド</h3>
    ${slider("setting-music", "musicVolume", "音楽")}
    ${slider("setting-effects", "effectsVolume", "効果音")}
    <h3>プレイ</h3>
    ${toggle("setting-stairs", "confirmStairs", "階段で確認する", "オフにすると、階段に乗った時点で下ります。")}
    ${toggle("setting-lighting", "lighting", "迷宮の光と影", "オフにすると、地形を元のドット絵の色で表示します。")}
    ${toggle("setting-map", "showMap", "地図を表示する", "探索したフロアを画面の横か下に表示します。<kbd>M</kbd>キーでも切り替えられます。")}
    <div class="setting">
      <label class="setting-text" for="setting-speed"><b>演出の速さ</b><small>歩く、攻撃するなどの動きの速さです。ダッシュと足踏みも速くなります。</small></label>
      <select id="setting-speed" data-setting="animationSpeed">${speedOptions}</select>
    </div>
    <h3>操作</h3>
    <div class="setting">
      <label class="setting-text" for="setting-chord"><b>斜め入力の待ち時間</b><small>矢印キーやWASDを押したとき、2つ目のキーを待つ時間です。2つ同時に押すと斜めに進みます。</small></label>
      <select id="setting-chord" data-setting="keyChordMs">${chordOptions}</select>
    </div>
    ${toggle("setting-tap", "tapToMove", "マップをタップして移動", "タッチ画面用：触れた方向を向き、離すと1歩進みます。")}
    <p class="hint">設定はこのブラウザに保存されます。ゲームのルールや難しさは変わりません。</p>
    <div class="modal-actions">
      <button type="button" class="secondary-button" data-action="reset-settings">初期設定に戻す</button>
      <button type="button" class="primary-button" data-action="close-modal">完了 <kbd>Esc</kbd></button>
    </div>`;
}

function helpHtml(): string {
  return `
    <header class="modal-head"><h2>操作方法</h2><button type="button" class="icon-button" data-action="close-modal" aria-label="閉じる">✕</button></header>
    <h3>遊び方</h3>
    <ul class="effects">
      <li>敵や壁に向かって歩くと、そちらを向くだけでターンは進みません。</li>
      <li>攻撃は、向いている方向の1マスを攻撃します。何もなくても1ターン進みます。</li>
      <li>敵に攻撃されると、その敵の方を向きます。そのまま攻撃すれば反撃できます。</li>
      <li>近づいてくる敵には、空振りや待機で間合いを計り、先に攻撃しましょう。</li>
      <li>戦況欄の「与」は与えるダメージ、「被」は受けるダメージの目安です。通常の一撃分で、会心は含みません。「（85%）」はその攻撃が当たる確率で、必ず当たるときは出ません。「×2」なら敵は2回行動します。射程内なら「攻撃」でその敵を狙えます。</li>
      <li>「向く」「切替」は隣接する敵に向き直るだけで、ターンを使いません。致死注意は隣の敵の一連の攻撃がすべて会心なら倒され得るときの警告です。</li>
      <li>「地図」で探索済みの行き先を選び、「移動する」で歩きます。歩数分のターンを使い、敵が見えた時や道具を拾った時などに止まります。途中で止めるにはタップかキーを押します。</li>
      <li>速さ2の敵は1ターンに2回行動します。走って逃げ切ることはできません。</li>
      <li>階段に乗ると、下りるかどうかを聞かれます。上の階には戻れません。</li>
      <li>どの画面でも、見える範囲は周りの17×11マスで同じです。スマホでもPCでも難しさは変わりません。</li>
    </ul>
    <h3>キーボード</h3>
    <table class="controls">
      <tr><th>移動</th><td><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd>、矢印キー、テンキー</td></tr>
      <tr><th>斜め移動</th><td>方向キーを2つ同時に（<kbd>↑</kbd>+<kbd>→</kbd>など）、または片方を押したままもう片方 · <kbd>Q</kbd><kbd>E</kbd><kbd>Z</kbd><kbd>C</kbd>、テンキー</td></tr>
      <tr><th>向きだけ</th><td><kbd>Shift</kbd>+方向、または<kbd>T</kbd>で向き固定</td></tr>
      <tr><th>敵を向く</th><td><kbd>X</kbd>で隣接する敵の方を向く・切り替える</td></tr>
      <tr><th>探索地図</th><td><kbd>L</kbd>で開閉 · 矢印で選択 · <kbd>G</kbd> 階段 · <kbd>I</kbd> 道具 · <kbd>Enter</kbd> で移動</td></tr>
      <tr><th>攻撃</th><td><kbd>F</kbd>または<kbd>Enter</kbd></td></tr>
      <tr><th>待機</th><td><kbd>Space</kbd>またはテンキーの<kbd>5</kbd></td></tr>
      <tr><th>ダッシュ</th><td><kbd>V</kbd>を押してから方向 · 通路は曲がり角に沿って進み、敵が見えた時、道具や階段の隣、分かれ道、部屋の入口で止まります</td></tr>
      <tr><th>足踏み</th><td><kbd>R</kbd> · HPが満タンになるか、敵が見えるか、何か起きるまで待ちます</td></tr>
      <tr><th>階段</th><td>階段の上で<kbd>&gt;</kbd>か<kbd>G</kbd> · 確認では<kbd>Enter</kbd>で下り、<kbd>Esc</kbd>でとどまる</td></tr>
      <tr><th>道具</th><td><kbd>1</kbd>〜<kbd>9</kbd>、<kbd>0</kbd>で最初の10枠を調べる · <kbd>Enter</kbd>で使う・装備 · <kbd>X</kbd>で置く · <kbd>B</kbd>でバッグ</td></tr>
      <tr><th>その他</th><td><kbd>O</kbd> 設定 · <kbd>M</kbd> 地図 · <kbd>Esc</kbd> メニュー · 新しいダンジョンはメニューから</td></tr>
    </table>
    <h3>タッチ</h3>
    <ul class="effects">
      <li>マップに触れるとその方向を向き、指を滑らせると向きが変わり、離すとその方向へ1歩進みます。</li>
      <li>パッドでも移動できます。中央の「向き」を押すと向き固定になり、パッドで向きだけ変えられます。</li>
      <li>「攻撃」で攻撃、「待機」で1ターン待ち、「バッグ」で装備と道具を確認します。攻撃の長押しは同じ敵を狙える間だけ続きます。</li>
      <li>「走る」を押してから方向を押すとダッシュします。「待機」を長押しすると足踏みします。どちらも、画面のどこかに触れると止まります。</li>
      <li>階段の上では「階段を下りる」をタップします。${GEAR}で設定を開きます。</li>
    </ul>`;
}

function messageItem(message: GameMessage): string {
  return `<li class="tone-${message.tone ?? "info"}">${escapeHtml(message.text)}</li>`;
}

function percent(value: number, total: number): number {
  return Math.max(0, Math.min(100, Math.round((value / Math.max(1, total)) * 100)));
}

/** The fullness gauge of the side panel, for players with fullness. */
function fullnessGauge(snapshot: GameSnapshot): string {
  const fullness = snapshot.fullness;
  if (!fullness) return "";
  const empty = fullness.value === 0 ? "（空腹）" : "";
  return `<div class="bar-label"><span>満腹度${empty}</span><strong>${fullness.value} / ${fullness.max}</strong></div>
        <div class="gauge food ${fullnessClass(fullness)}"><span style="width:${percent(fullness.value, fullness.max)}%"></span></div>`;
}

function fullnessClass(fullness: { value: number; max: number }): string {
  const share = percent(fullness.value, fullness.max);
  return fullness.value === 0 ? "bad" : share > 20 ? "good" : "warn";
}

function hpClass(hp: number): string {
  return hp > 50 ? "good" : hp > 25 ? "warn" : "bad";
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot", "'": "#039" }[character]};`);
}
