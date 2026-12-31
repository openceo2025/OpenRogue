import { crossingBlock, destinationLabel, linkOf, travelTo } from "../core/terrain";
import { escapeHtml } from "./html";
import { DEFAULT_KEYS, fieldKey, keyLabel, type KeyAction, type KeyBindings } from "./keyBindings";
import { keyboardHelp, keyDialog, keyStrip, keycap, type KeyDialog } from "./keyGuide";
import { shapePreview } from "./battleAtlas";
import { forge, quarry, weaponReach } from "../core/armory";
import { enlargeable, portrait } from "./portrait";
import { sigils, stars } from "./sigils";
import { NAME_LIMIT, type GameEvent } from "../core/gameProtocol";
import { factor } from "../core/elements";
import { priceTag } from "../core/market";
import { shares, rarity, localShare, percentage } from "../core/rarity";
import { salePrice } from "../core/expedition";
import { marketField, marketPrompt, floorSwitch } from "./marketField";
import { bindGuide, guideHtml } from "./guide";
import { actorAction, areaName, careerHtml, homecoming, interlocutor, journalHtml, nearCache, neighbors, visitHtml, type KingdomModal } from "./kingdom";
import { GROUPS } from "../core/adventure";
import { ELEMENTS, holyWater } from "../core/discovery";
import type { ContentCatalog } from "../core/content";
import { describeItem, itemCategoryLabel, itemDisplayName, itemSummary, throwSummary } from "../core/itemText";
import { bagItem, capacity, stackIndex, underfoot, upgradedPlus } from "../core/inventory";
import { STATUS_TYPES, actionCount, isStatus } from "../core/status";
import { EFFECT_RULES, ITEM_KINDS } from "../core/itemRules";
import { visibleFlight } from "../core/throwing";
import { playerHitChance } from "../core/melee";
import {
  aimedEffect, aimGuide, canTarget, mergeDestination, quickShot, readSource, sourceItem, targeted, type Fusion, type ItemSource, type Targeting, type ThrowAim,
} from "./bagActions";
import type { EquipmentSlot, GameMessage, GameSnapshot, InventoryItem, Position } from "../core/types";
import { problemHtml } from "./workbookHelp";
import type { WorkbookReport } from "../core/workbook/resolve";
import { positionsEqual } from "../core/geometry";
import { drawChart } from "./chart";
import { ARROWS, contacts, nextTarget, type EnemyRows } from "./field";
import { landmarks, knownRoute, routeWarning } from "./route";
import { paintEntrance } from "./entrance";
import type { ArtLibrary } from "./art";
import type { BestRecord } from "./bestRecords";
import { ANIMATION_SPEED_CHOICES, KEY_CHORD_CHOICES, type Settings } from "./settings";
import type { RunSummary } from "./suspend";

export type ModalState =
  | KingdomModal
  | KeyDialog
  | { view:"purchase" }
  | { view:"guide"; fromTitle?:boolean }
  | { view: "item"; source: ItemSource; returnTo?: "bag"; page?: number }
  | { view: "bag"; page?: number; exchange?: boolean; selection?: Targeting; moving?: number }
  | { view:"change"; command:Extract<import("../core/gameProtocol").GameCommand,{type:"StoreItem"}>; item:InventoryItem; bag:InventoryItem; page?:number }
  | { view: "fusion"; page?: number; recipe: Fusion }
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
  extras?: import("../core/types").ScenarioDefinition[];
  storedExtras?:Set<string>;
  selectedId: string;
}

export interface HudView {
  scenarioId?: string;
  snapshot: GameSnapshot;
  seed: number;
  modal: ModalState | null;
  turnMode: boolean;
  aim?: ThrowAim;
  ammo?: InventoryItem;
  dashArmed: boolean;
  walking: boolean;
  restingFrom?: number;
  settings: Settings;
  /** The run is saved as it is played, so leaving it for the title screen keeps it. */
  saved?: RunSummary;
  savePaused: boolean;
}

interface HudOptions {
  catalog: ContentCatalog;
  library: ArtLibrary;
  /** Enemy rows for the hit chances in the battle panel. */
  enemies: EnemyRows;
  trial: boolean;
  quick?: boolean;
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
const AMMO_BADGE = '<span class="ammo-equipped" aria-hidden="true">E</span>';

/** The gear sign drawn as text rather than emoji. */
const GEAR = "⚙&#xFE0E;";

/** The HTML around the play area: status, equipment, bag, map, log, touch controls, dialogs, and title and result screens. */
export class Hud {
  /** Mirrors the two layouts that hide the desktop sidebar in styles.css. */
  readonly compact = window.matchMedia("(max-width: 899px), (max-height: 540px) and (orientation: landscape)");
  private keys: KeyBindings = DEFAULT_KEYS;
  private lastPockets = "";
  private lastStrip = "";
  private scenarioId = "";
  private revealTimer?: number;
  private pickedHere?: { id: string; floor: number; at: Position };
  private readonly elements = {} as Record<
    "statusBar" | "stage" | "gameRoot" | "sidebar" | "shortcuts" | "strip" | "overlay" | "banner" | "toast" | "modal" | "turnButton" | "dashButton" | "field" | "attackButton" | "bagButton" | "shootButton" | "padMenu" | "pockets" | "pocketDrop",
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
      <button id="map-button" type="button" data-action="route" aria-label="探索地図を拡大"><canvas id="minimap-panel" width="300" height="200"></canvas></button>
      <header id="status-bar"></header>
      <main id="stage">
        <div id="game-root"></div>
        <div id="banner" aria-live="polite"></div>
        ${this.options.trial && !this.options.quick ? `<button type="button" id="studio-return" data-action="to-title">
          <span>試遊中</span> 工房へ戻る
        </button>` : ""}
        <div id="toast" role="status"></div>
      </main>
      <section id="field" aria-label="戦況"></section>
      <div id="shortcuts" aria-label="キー操作"></div>
      <div id="overlay" hidden></div>
      <aside id="sidebar"></aside>
      <section id="info-panel">
        <div class="pockets"></div>
        <div class="pocket-drop bag-band drop-band" data-pocket-drop aria-hidden="true"></div>
        <div class="log-heading"><span>冒険ログ</span><button type="button" data-action="help">操作方法</button></div>
        <div id="message-strip" aria-live="polite"></div>
      </section>
      <nav id="pad" aria-label="タッチ操作">
        <div id="dpad">${DPAD.map(([direction, arrow, label]) =>
          direction
            ? `<button type="button" data-dir="${direction}" aria-label="${label}">${arrow}</button>`
            : `<button type="button" data-pad="turn" class="turn" aria-pressed="false" aria-label="移動せずに向きだけ変える">向き</button>`,
        ).join("")}</div>
        <div id="actions">
          <button type="button" data-pad="attack" class="attack">攻撃</button>
          <button type="button" data-pad="dash" class="dash" aria-pressed="false" aria-label="走るモードの切り替え">走る</button>
          <button type="button" data-pad="wait" class="wait" aria-label="待機：長押しで足踏み">待機</button>
          <button type="button" data-pad="bag" class="bag-button">バッグ</button>
          <button type="button" data-pad="shoot" class="shoot" hidden>撃つ</button>
          <button type="button" data-pad="menu" class="pad-menu">☰ メニュー</button>
        </div>
      </nav>
      <div id="modal" hidden></div>
      <div id="reveal" role="status" aria-live="polite" hidden></div>
    `;
    const find = (selector: string) => this.root.querySelector(selector) as HTMLElement;
    Object.assign(this.elements, {
      statusBar: find("#status-bar"),
      stage: find("#stage"),
      field: find("#field"),
      gameRoot: find("#game-root"),
      sidebar: find("#sidebar"),
      shortcuts: find("#shortcuts"),
      strip: find("#message-strip"),
      overlay: find("#overlay"),
      banner: find("#banner"),
      toast: find("#toast"),
      modal: find("#modal"),
      turnButton: find('#pad [data-pad="turn"]'),
      dashButton: find('#pad [data-pad="dash"]'),
      attackButton: find('#pad [data-pad="attack"]'),
      bagButton: find('#pad [data-pad="bag"]'),
      shootButton: find('#pad [data-pad="shoot"]'),
      padMenu: find('#pad [data-pad="menu"]'),
      pockets: find('.pockets'),
      pocketDrop: find('[data-pocket-drop]'),
      minimapPanel: find("#minimap-panel") as HTMLCanvasElement,
    });
  }

  setWorkbook(report: WorkbookReport, assetNotes: string[]): void {
    const problems = [
      ...report.fallbacks.flatMap((fallback) =>
        fallback.issues.map((issue) => problemHtml(`${fallback.id} は初期データを使用`,issue)),
      ),
      ...report.warnings.map((issue) => problemHtml("上書きを見送りました",issue)),
      ...assetNotes.map((text) => `<li><strong>ファイル</strong> ${escapeHtml(text)}</li>`),
    ];
    this.workbookProblems = problems.length;
    const overrides = report.overrides.length;
    this.workbookHtml = `
      <p>上書き ${overrides}件を使用中 · ${problems.length === 0 ? "問題なし" : `問題 ${problems.length}件`}</p>
      ${overrides > 0 ? `<p class="hint">上書き：${escapeHtml(report.overrides.join(", "))}</p>` : ""}
      ${problems.length > 0 ? `<ul class="problems">${problems.join("")}</ul>` : ""}
    `;
  }

  render(view: HudView): void {
    const { snapshot, settings } = view;
    if (this.keys !== settings.keys) {
      this.keys = settings.keys;
      // The title and result stay mounted behind settings. Update their hints without restarting the scene.
      for (const badge of this.elements.overlay.querySelectorAll<HTMLElement>("kbd[data-binding]")) {
        badge.textContent = keyLabel(this.keys[badge.dataset.binding as KeyAction]);
      }
    }
    this.scenarioId = view.scenarioId ?? this.options.catalog.pack.entryScenarioId;
    this.elements.field.innerHTML = this.fieldHtml(view);
    const { aim, ammo } = view;
    const primary = aim ? (aim.effect ? "使う" : aim.item.category === "ammo" ? "撃つ" : "投げる") :
      snapshot.journey?.hand ? "投げる" : interlocutor(snapshot) ? "話す" : "攻撃";
    // Avoid rebuilding a hidden 20-slot sidebar and a second minimap for every step on a phone.
    if (this.compact.matches) {
      this.elements.statusBar.innerHTML = this.statusBarHtml(view);
      const strip = `<ol>${snapshot.messages.slice(-6).map(messageItem).join("")}${this.groundInfo(snapshot)}</ol>`;
      if (strip !== this.lastStrip) this.elements.strip.innerHTML = this.lastStrip = strip;
      const pockets = this.pocketsHtml(snapshot);
      if (pockets !== this.lastPockets) this.elements.pockets.innerHTML = this.lastPockets = pockets;
      this.elements.pocketDrop.classList.toggle("occupied", !!underfoot(snapshot));
    } else {
      this.elements.sidebar.innerHTML = this.sidebarHtml(view);
      this.elements.shortcuts.innerHTML = keyStrip(this.keys, view.dashArmed, primary, aim ? "aim" : view.turnMode ? "turn" : "walk");
    }
    this.elements.turnButton.classList.toggle("active", view.turnMode);
    this.elements.turnButton.setAttribute("aria-pressed", String(view.turnMode));
    this.elements.dashButton.classList.toggle("active", view.dashArmed);
    this.elements.dashButton.setAttribute("aria-pressed", String(view.dashArmed));
    this.root.classList.toggle("aiming", !!aim);
    this.elements.attackButton.textContent = primary;
    this.elements.attackButton.classList.toggle("talking",this.elements.attackButton.textContent==="話す");
    this.elements.bagButton.textContent = aim ? "やめる" : "バッグ";
    this.elements.dashButton.innerHTML = `走る <small>${view.dashArmed ? "ON" : "OFF"}</small>`;
    const form = snapshot.journey?.form;
    this.elements.shootButton.dataset.pad = form ? "revert" : "shoot";
    this.elements.shootButton.hidden = (!ammo && !form) || !!aim;
    this.elements.padMenu.hidden = !!ammo || !!form || !!aim;
    if (form) this.elements.shootButton.innerHTML = "変身解除 <small>"+Math.max(0,(snapshot.journey?.formUntil??0)-snapshot.turn+1)+"T</small>";
    this.elements.attackButton.toggleAttribute("disabled", !!aim && !aim.direction || !!snapshot.journey?.hand && (!!form || !!snapshot.journey.hand.contents?.length));
    if (ammo) this.elements.shootButton.innerHTML = `撃つ <small>${escapeHtml(itemDisplayName(ammo))}</small>`;
    for (const button of this.root.querySelectorAll<HTMLButtonElement>("#dpad [data-dir]")) {
      button.classList.toggle("chosen", !!aim?.direction && button.dataset.dir === aim.direction);
    }
    this.root.classList.toggle("map-open", settings.showMap);
    if (settings.showMap) {
      const canvas = this.compact.matches ? this.elements.minimapPanel : this.elements.sidebar.querySelector<HTMLCanvasElement>("canvas.minimap");
      if (canvas) drawChart(canvas, snapshot, this.goalTileId);
    }
    this.renderModal(view);
    this.syncLayers();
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
    this.pickedHere = undefined;
    this.root.querySelector<HTMLElement>("#reveal")!.hidden=true;
    const { overlay } = this.elements;
    // Redrawn in place, such as for another scenario: no entrance again, and the focus stays on the picker.
    const again = !overlay.hidden && overlay.className === "title";
    const pickerFocused = document.activeElement instanceof HTMLElement && document.activeElement.closest(".scenario-choice") !== null;
    overlay.hidden = false;
    this.syncLayers();
    overlay.className = "title";
    overlay.toggleAttribute("data-kingdom",!!snapshot.journey?.area.court);
    overlay.innerHTML = `
      <canvas class="entrance" width="512" height="286" aria-hidden="true"></canvas>
      <div class="overlay-card${again ? " settled" : ""}">
        <div class="title-choice">
          <div class="title-hero">${this.options.library.spriteHtml(snapshot.player.artKey, "player", 72)}</div>
          <p class="eyebrow">Open Rogue${snapshot.journey?.area.court?"　◆　本編":""}</p>
          <h1>${escapeHtml(snapshot.scenarioName)}</h1>
          <p class="objective">${escapeHtml(snapshot.objective)}</p>
          ${scenarioPicker(view)}
        </div>
        <div class="title-play">
          ${titleActions(resume, this.keys)}
          <div class="title-library"><button type="button" class="studio-entry" data-action="studio">
            <span aria-hidden="true">◇</span> エディット工房
          </button><button type="button" class="studio-entry" data-action="guide">王国図鑑</button></div>
          <p class="first-move">行動ごとにオートセーブ · 同じブラウザで再開</p>
          ${best ? `<p class="best">これまでの最高：${best.deepestFloor}階 · レベル${best.highestLevel}${best.clears > 0 ? ` · 脱出${best.clears}回` : ""}</p>` : ""}
        </div>
      </div>`;
    this.repaintTitle();
    if (pickerFocused) overlay.querySelector<HTMLElement>(".scenario-choice.selected")?.focus();
  }

  repaintTitle(): void {
    const entrance = this.elements.overlay.querySelector<HTMLCanvasElement>(".entrance");
    if (entrance) paintEntrance(entrance);
  }

  showTitleNotice(message: string): void {
    const notice = document.createElement("p");
    notice.className = "save-notice";
    notice.setAttribute("role", "alert");
    notice.textContent = message;
    this.elements.overlay.querySelector(".title-actions")?.before(notice);
  }

  showRestoreProgress(percent: number): void {
    const { overlay } = this.elements;
    overlay.hidden = false;
    this.syncLayers();
    overlay.className = "restoring";
    overlay.innerHTML = `<div class="overlay-card" role="status"><h2>冒険を復元中</h2>
      <progress value="${percent}" max="100"></progress> ${percent}%</div>`;
  }

  showSaveError(starting: boolean, empty: boolean): void {
    const { overlay } = this.elements;
    overlay.hidden = false;
    this.syncLayers();
    overlay.className = "save-problem";
    overlay.innerHTML = `<div class="overlay-card" role="alertdialog" aria-label="保存できません">
        <h2>保存できません</h2>
        <p class="objective">${starting ? "このブラウザに書き込めません。" : "直前の操作を保存できず、一時停止しています。この画面を閉じないでください。"}<br>
        端末の空き容量とブラウザの保存設定を確認してください。</p>
        <div class="title-actions">
          <button class="primary-button" type="button" data-action="retry-save">もう一度保存</button>
          ${starting ? '<button class="secondary-button" type="button" data-action="back-to-title">戻る</button>' : ""}
          ${starting && empty ? '<button class="danger-button" type="button" data-action="unsaved">保存せずに遊ぶ</button>' : ""}
        </div></div>`;
  }

  showResult(snapshot: GameSnapshot, record: BestRecord, scenarioId=""): void {
    const { overlay } = this.elements;
    const won = snapshot.status === "won";
    overlay.hidden = false;
    this.syncLayers();
    overlay.className = won ? "result won" : "result lost";
    overlay.innerHTML = `
      <div class="overlay-card">
        ${homecoming(snapshot,this.options.catalog,this.options.library,scenarioId) || `<p class="eyebrow">${won ? "勝利" : "ゲームオーバー"}</p>`}
        <h1>${won ? (snapshot.journey?.area.ending ? "冒険完結！" : "脱出成功！") : "力尽きた…"}</h1>
        <p class="objective">${escapeHtml(snapshot.latestMessage.text)}</p>
        <dl class="result-stats">
          <div><dt>階層</dt><dd>${snapshot.floor} / ${snapshot.floorCount}</dd></div>
          <div><dt>レベル</dt><dd>${snapshot.progress.level}</dd></div>
          <div><dt>倒した数</dt><dd>${snapshot.progress.kills}</dd></div>
          <div><dt>ターン</dt><dd>${snapshot.turn}</dd></div>
        </dl>
        ${this.options.trial ? `<p class="best">試遊は記録されません。</p>` :
          `<p class="best">最高記録：${record.deepestFloor}階 · レベル${record.highestLevel}${record.fastestClear ? ` · 最速脱出 ${record.fastestClear}ターン` : ""}</p>`}
        <div class="title-actions">
          <button type="button" class="primary-button" data-action="restart">もう一度挑む ${keycap(this.keys,"attack")}</button>
          ${this.options.trial ? "" : '<button type="button" class="secondary-button" data-action="export-run">リプレイを書き出す</button>'}
          <button type="button" class="secondary-button" data-action="to-title">${this.options.trial && !this.options.quick ? "工房へ戻る" : "タイトルへ"} ${keycap(this.keys,"dash")}</button>
        </div>
      </div>`;
  }

  hideOverlay(): void {
    this.elements.overlay.hidden = true;
    this.syncLayers();
    this.elements.overlay.innerHTML = "";
  }

  banner(title: string, subtitle: string): void {
    const { banner } = this.elements;
    banner.classList.toggle("story",subtitle.length>14);
    banner.innerHTML = `<strong>${escapeHtml(title)}</strong>${subtitle ? "<span>"+escapeHtml(subtitle)+"</span>" : ""}`;
    const line = banner.querySelector("strong")!;
    if (line.scrollWidth > banner.clientWidth && banner.clientWidth) {
      line.style.fontSize = Math.max(12,Math.floor(parseFloat(getComputedStyle(line).fontSize)*banner.clientWidth/line.scrollWidth))+"px";
    }
    banner.classList.remove("show");
    void banner.offsetWidth;
    banner.classList.add("show");
    // The class is also removed on a timer, so the banner never lingers where CSS animations are throttled.
    window.clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => banner.classList.remove("show"), 2000);
  }

  /** Show a find only while the player is on that tile, without adding a log entry per step.
   * Auto-pickup may already have merged its arrows into a different bundle. */
  trackGround(before:GameSnapshot|undefined, after:GameSnapshot, events:readonly GameEvent[]) {
    const moved = !before || before.floor!==after.floor || !positionsEqual(before.player.position,after.player.position);
    if (moved) this.pickedHere = undefined;
    const pickup = events.find(e=>e.type==="ItemPickedUp");
    const item = pickup && bagItem(after,pickup.slot);
    if (moved && item && before?.floor===after.floor) {
      this.pickedHere = {id:item.id, floor:after.floor, at:{...after.player.position}};
    }
  }

  private groundInfo(snapshot: GameSnapshot) {
    const found = this.pickedHere;
    const item = underfoot(snapshot) ?? (found && found.floor===snapshot.floor &&
      positionsEqual(found.at,snapshot.player.position) ? snapshot.inventory.find(i=>i.id===found.id) : undefined);
    if (!item) return "";
    const lines = describeItem(item,snapshot.journey);
    const detail = item.unknown ? "未識別。使うか鑑定して正体を調べよう。" :
      item.category==="weapon" || item.category==="armor" ? itemSummary(item,snapshot.journey)
      : lines[0] || itemSummary(item,snapshot.journey);
    return `<li class="ground-info"><b>${escapeHtml(itemDisplayName(item))}</b>　${escapeHtml(detail)}</li>`;
  }

  reveal(text:string) {
    const notice=this.root.querySelector<HTMLElement>("#reveal")!;
    notice.textContent = text;
    notice.hidden = false;
    window.clearTimeout(this.revealTimer);
    this.revealTimer = window.setTimeout(()=>{ notice.hidden=true; },3200);
  }

  toast(text: string): void {
    const { toast } = this.elements;
    toast.textContent = text;
    toast.classList.add("show");
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => toast.classList.remove("show"), 2200);
  }

  private saveIndicator(view: HudView): string {
    if (view.savePaused) return '<span class="save-state off">保存待ち</span>';
    if (view.snapshot.status !== "playing") {
      return `<span class="save-state">${view.snapshot.status === "won" ? "脱出成功" : "冒険終了"}</span>`;
    }
    const label = this.options.quick ? "試遊中・☰で終了" : this.options.trial ? "試遊中" : view.saved
      ? this.compact.matches ? "✓ 自動保存" : "✓ オートセーブ済み"
      : "保存なし";
    if (this.compact.matches) return `<span class="save-state${view.saved ? "" : " off"}">${label}</span>`;
    const hint = view.saved ? "保存と中断のメニュー" : "メニュー";
    return `<button type="button" data-action="menu" class="save-state${view.saved ? "" : " off"}"
      aria-label="${label}・${hint}" title="${hint}">${label}</button>`;
  }

  private statusBarHtml(view: HudView): string {
    const { snapshot } = view;
    const stats = snapshot.player.stats ?? { hp: 0, maxHp: 1, attack: 0, defense: 0 };
    const hp = percent(stats.hp, stats.maxHp);
    const xp = percent(snapshot.progress.exp, snapshot.progress.expToNext);
    return `
      <div class="status-content">
        <div class="stats-overview">
          <span class="chip" title="階層">${snapshot.floor}F<small>/${snapshot.floorCount}</small></span>
          <span class="level">Lv${snapshot.progress.level}</span>
          ${snapshot.fullness ? `<span class="sb-stat food ${fullnessClass(snapshot.fullness)}" title="満腹度">満腹<b>${snapshot.fullness.value}</b></span>` : ""}
          <span class="sb-stat power">攻<b>${snapshot.combat.attack}</b></span>
          <span class="sb-stat power">守<b>${snapshot.combat.defense}</b></span>
        </div>
        <div class="sb-bars">
          <div class="gauge hp ${hpClass(hp)}"><span style="width:${hp}%"></span><b>HP ${stats.hp} / ${stats.maxHp}</b></div>
          <div class="gauge xp thin"><span style="width:${xp}%"></span></div>
        </div>
        <div class="save-line">${this.saveIndicator(view)}
          ${snapshot.journey ? `<span class="purse" aria-label="所持金 ${snapshot.journey.gold} G">${snapshot.journey.gold} G</span>` : ""}
          ${playerStatus(snapshot) || `<span>${snapshot.turn}ターン</span>`}</div>
      </div>
      <div class="status-tools">
        <button type="button" class="icon-button${this.workbookProblems > 0 ? " alert" : ""}" data-action="menu" aria-label="メニュー" title="メニュー">☰</button>
      </div>`;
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
          <button type="button" class="icon-button${this.workbookProblems > 0 ? " alert" : ""}" data-action="menu" aria-label="メニュー" title="メニュー (Esc)">☰</button>
        </div>
      </header>
      <section class="panel map">
        <h2>探索地図 <small>押して行き先を選ぶ</small></h2>
        <button class="map-open-button" type="button" data-action="route" aria-label="探索地図を拡大"><canvas class="minimap" width="300" height="190"></canvas></button>
      </section>
      <section class="panel status">
        ${playerStatus(snapshot)}
        ${snapshot.journey?.form ? '<button type="button" data-action="revert" class="secondary-button">変身解除</button>' : ""}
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
          ${snapshot.journey ? `<div class="purse"><dt>所持金</dt><dd>${snapshot.journey.gold} G</dd></div>` : ""}
        </dl>
      </section>
      <section class="panel gear">
        <h2>装備</h2>
        <div class="gear-slots">${this.gearSlotsHtml(snapshot)}</div>
      </section>
      <section class="panel bag">
        <h2><button class="bag-open" data-action="bag" type="button">バッグ ${keycap(this.keys,"bag")}</button><small>${snapshot.inventory.length} / ${snapshot.bagSize}</small></h2>
        <div class="bag-grid compact">${this.bagSlotsHtml(snapshot, 24, false)}</div>
      </section>
      <section class="panel log">
        <h2>ログ ${this.saveIndicator(view)}</h2>
        <ol>${this.groundInfo(snapshot)}${[...snapshot.messages].reverse().map(messageItem).join("")}</ol>
      </section>`;
  }

  /** The four leftmost bag positions double as quick access when a tall phone has space. */
  private pocketsHtml(snapshot: GameSnapshot): string {
    const selected = quickShot(snapshot)?.item.id;
    const cell = (source: string, label: string, item: InventoryItem | undefined) => {
      const name = item ? itemDisplayName(item) : "なし";
      const equipped = item && (item.id === selected || item.id===snapshot.journey?.accessory);
      const count = item && capacity(item) ? `${item.contents?.length ?? 0}/${capacity(item)}`
        : item?.charges ? `残${item.charges}` : item?.count ? `×${item.count}` : item?.plus ? `+${item.plus}` : "";
      return `<button type="button" class="pocket${item ? "" : " empty"}" data-source="${source}"
          ${item ? `data-drag="${escapeHtml(name)}"` : ""}
          data-action="${item ? "inspect-slot" : "bag"}" aria-label="${label} ${escapeHtml(name)}${item ? equipped ? " セット中" : "" : " バッグを開く"}">
          ${equipped ? AMMO_BADGE : ""}
          ${item ? this.options.library.spriteHtml(item.artKey, "item", 32) : ""}
          ${count ? `<span class="item-count">${count}</span>` : ""}
          <small>${label}</small>
        </button>`;
    };
    return [
      cell("weapon", "武器", snapshot.equipment.weapon),
      cell("armor", "防具", snapshot.equipment.armor),
      ...[0, 1, 2, 3].map(slot => cell(String(slot), String(slot + 1), bagItem(snapshot, slot))),
      cell("floor", "足元", underfoot(snapshot)),
    ].join("");
  }

  private rarityTable(id:string) {
    const {scenarios}=this.options.catalog;
    const scenario=scenarios.get(id);
    // Practice rooms only have fixed placements. Use the campaign as a reference and label it.
    return scenario && !shares(scenario).size ? scenarios.get("scenario-004") ?? scenario : scenario;
  }

  private rarityStars(item: InventoryItem) {
    const scenario = this.rarityTable(this.scenarioId);
    if (!scenario || item.unknown) return "";
    return stars(rarity(scenario,item.definitionId).rank);
  }

  private gearSlotsHtml(snapshot: GameSnapshot, floor = false): string {
    const sources = floor ? ["weapon", "armor", "floor"] as const : ["weapon", "armor"] as const;
    return sources.map(slot => {
      const item = slot === "floor" ? underfoot(snapshot) : snapshot.equipment[slot];
      const name = item ? itemDisplayName(item) : slot==="floor" ? "自動 "+(snapshot.journey?.keepFloor?"OFF":"ON") : "なし";
      const icon = slot === "weapon" ? "⚔" : slot === "armor" ? "⛨" : "◇";
      const label = slot === "floor" ? "足元" : SLOT_LABELS[slot];
      return `<button type="button" class="gear-slot ${slot}${item ? "" : " empty"}" data-source="${slot}"
          data-action="${slot==="floor"&&!item?"foot-mode":"inspect-slot"}" aria-label="${label} ${escapeHtml(name)}" ${item ? `data-drag="${escapeHtml(name)}"` : ""}>
          ${item ? this.options.library.spriteHtml(item.artKey, "item", 32) : `<span class="empty-icon" aria-hidden="true">${icon}</span>`}
          <span class="gear-text">
            <small>${label}${floor && item?.plus ? ` <b>+${item.plus}</b>` : ""}${item ? this.rarityStars(item) : ""}</small>
            <strong>${escapeHtml(floor && item?.plus ? item.name : name)}</strong>
            ${!floor && item ? `<em>${escapeHtml(itemSummary(item))}</em>` : ""}
          </span>
        </button>`;
    }).join("");
  }

  private bagSlotsHtml(snapshot: GameSnapshot, iconSize: number, withNames: boolean, page = 0, moving?: number): string {
    const start = page * 20;
    const selected = quickShot(snapshot)?.item.id;
    const length = Math.min(withNames ? 20 : 10, snapshot.bagSize - start);
    return Array.from({ length }, (_, offset) => {
      const slot = start + offset;
      const item = bagItem(snapshot, slot);
      const key = slotKey(slot);
      const keyHtml = key ? `<kbd>${key}</kbd>` : "";
      if (!item && moving !== undefined) return `<button type="button" class="bag-slot empty" data-action="inspect-slot"
        data-source="${slot}" aria-label="空き枠 ${slot + 1}">${keyHtml}</button>`;
      if (!item) return `<div class="bag-slot empty" data-source="${slot}" aria-label="空き枠 ${slot + 1}">${keyHtml}</div>`;
      const name = escapeHtml(itemDisplayName(item));
      const equipped = selected === item.id || item.id===snapshot.journey?.accessory;
      const amount = capacity(item) ? `${item.contents?.length ?? 0}/${capacity(item)}` : item.charges ? `残${item.charges}` : item.count ? `×${item.count}` : withNames && item.category === "weapon"
        ? `攻${(item.attack ?? 0) + item.plus}` : withNames && item.category === "armor"
        ? `守${(item.defense ?? 0) + item.plus}` : item.plus ? `+${item.plus}` : "";
      return `<button type="button" class="bag-slot ${item.category}${slot === moving ? " moving" : ""}" data-action="inspect-slot" data-source="${slot}"
          data-drag="${name}" aria-label="${slot + 1}番 ${name}${equipped ? " セット中" : ""}" title="${name} · ${escapeHtml(itemSummary(item))}">
          ${keyHtml}${equipped ? AMMO_BADGE : ""}${withNames ? this.rarityStars(item) : ""}
          ${this.options.library.spriteHtml(item.artKey, "item", iconSize)}
          ${amount ? `<span class="item-count">${amount}</span>` : ""}
          ${withNames ? `<span class="bag-name">${escapeHtml(item.name)}</span>` : ""}
        </button>`;
    }).join("");
  }

  private bagHtml(snapshot: GameSnapshot, modal: Extract<ModalState, { view: "bag" }>): string {
    const { page = 0, exchange, selection, moving } = modal;
    const rearrange = moving !== undefined && bagItem(snapshot, moving);
    const floor = underfoot(snapshot);
    const pages = snapshot.bagSize > 20;
    const count = `<small>${snapshot.inventory.length}/${snapshot.bagSize}</small>`;
    const tool = selection && sourceItem(snapshot, selection.tool);
    const base = selection?.base && sourceItem(snapshot, selection.base);
    const choosing = exchange || !!selection || !!rearrange;
    const identify = tool?.effect?.type==="identify";
    const consequence = rearrange ? "移動・入れ替え・矢をまとめる · 行動消費なし" : identify ? "選んで識別 · 1回行動" : exchange ? "交換してもターンは進みません" : capacity(tool) ? "出し入れに行動は使いません"
      : tool?.effect?.type === "fuse" ? "確定する前に仕上がりを確認できます" : "選んで強化 · 1回行動";
    const keyboardHint = !this.compact.matches && this.root.classList.contains("using-keys")
      ? `矢印で選択　${keycap(this.keys,"attack")} ${choosing ? "決定" : "詳細"}　${keycap(this.keys,"dash")} 戻る${choosing ? "" : "　詳細の「枠を移す」で並べ替え"}` : "";
    const heading = rearrange ? "並べ替え" : identify ? "識別" : exchange ? "交換" : !tool ? "バッグ" : capacity(tool) ? "収納" : tool.effect?.type === "fuse" ? "合成" : "強化";
    const prompt = rearrange ? `${itemDisplayName(rearrange)}の移動先を選ぶ` : identify ? "？の付いた道具を選ぶ" : exchange ? "足元と交換する道具を選ぶ" : !tool ? ""
      : capacity(tool) ? `${tool.name}に入れる道具を選ぶ`
      : base ? `${itemDisplayName(base)}に使う素材を選ぶ`
      : tool.effect?.type === "fuse" ? "残す武器か防具を選ぶ" : `${tool.name}を使う${tool.effect?.type === "weaponUp" ? "武器" : "防具"}を選ぶ`;
    return `
      <header class="modal-head">
        <h2>${heading} ${count}</h2>
        ${choosing ? "" : `<button type="button" class="sort" data-action="sort" title="種類ごとに強い順に整理">⇅ 整頓 ${keycap(this.keys,"sort")}</button>`}
        <button type="button" class="panel-close" data-action="close-modal">${choosing ? "戻る" : "閉じる"}</button>
      </header>
      <div class="bag-tools">
        ${choosing ? `<div class="bag-band target-prompt">${escapeHtml(prompt)}</div>`
          : snapshot.journey?.form ? '<div class="bag-band target-prompt">変身中 · 使用・装備・投げるは解除後に</div>'
          : '<div class="bag-band throw-band" data-throw-zone>↑ 上へドラッグで投げる</div>'}
        ${pages ? `<button type="button" class="bag-band page-turn" data-action="bag-page" data-page="${1 - page}"
          title="タップまたはドラッグ中にここで止めて切り替え">${page ? "‹ 1–20" : "21–" + snapshot.bagSize + " ›"}</button>` : ""}
      </div>
      <div class="gear-slots">${this.gearSlotsHtml(snapshot, true)}</div>
      <div class="bag-grid large${snapshot.bagSize <= 6 ? " small-bag" : ""}">${this.bagSlotsHtml(snapshot, 36, true, page, moving)}</div>
      ${choosing ? `<div class="bag-band target-terms">${consequence}</div>` : `<div class="bag-band drop-band${floor ? " occupied" : ""}" data-drop-zone>
        ${floor ? "足元の枠へドラッグで交換" : "↓ 下で離して置く · 1回行動"}
      </div>`}
      <p class="bag-hint" role="status">${keyboardHint || (choosing ? "使える枠だけが明るくなっています" : !floor ? "空の足元で自動拾い切替 · ドラッグで並べ替え" : pages ? "ドラッグ中はページの番号で止めて切り替え" : "選んで詳細 · ドラッグで移動や装備")}</p>`;
  }

  bagHint(message: string): void {
    const hint = this.elements.modal.querySelector(".bag-hint");
    if (hint) hint.textContent = message;
    else this.toast(message);
  }

  /** Keep focus, keyboard activation and screen readers inside the topmost interactive layer. */
  private syncLayers(): void {
    const { overlay, modal } = this.elements;
    const active = !modal.hidden ? modal : !overlay.hidden ? overlay : undefined;
    for (const layer of this.root.children) {
      if (!(layer instanceof HTMLElement)) continue;
      const inert = active !== undefined && layer !== active;
      if (layer.inert !== inert) layer.inert = inert;
    }
  }

  private renderModal(view: HudView): void {
    const { modal } = this.elements;
    if (view.modal?.view === "guide" && this.renderedModal === "guide") return;
    if (this.renderedModal === "guide") modal.querySelector("audio")?.pause();
    if (!view.modal) {
      modal.hidden = true;
      modal.innerHTML = "";
      this.renderedModal = "";
      return;
    }
    if (view.modal.view === "settings" && this.renderedModal === "settings") return;
    const previous = modal.querySelector<HTMLElement>(":focus");
    const focusedSource = previous?.dataset.source;
    const focusedAction = previous?.dataset.action;
    const focusedIndex = previous?.dataset.index;
    const previousScroll = modal.querySelector(".modal-card")?.scrollTop;
    const keyScroll = modal.querySelector(".key-list")?.scrollTop;
    modal.hidden = false;
    let body: string;
    let path: Position[] | undefined;
    switch (view.modal.view) {
      case "purchase": body=marketPrompt(view.snapshot,this.options.library); break;
      case "guide": body=guideHtml(); break;
      case "career":
        body = careerHtml(this.options.catalog,this.options.library,view.modal.no);
        break;
      case "visit":
        body = visitHtml(view.snapshot,this.options.catalog,this.options.library,view.modal);
        break;
      case "journal":
        body = journalHtml(view.snapshot,this.options.catalog,this.options.library,view.scenarioId);
        break;
      case "route":
        path = knownRoute(view.snapshot, view.modal.cursor, this.goalTileId);
        body = this.routeHtml(view.snapshot, view.modal.cursor, path);
        break;
      case "item":
        body = this.itemModalHtml(view.snapshot, view.modal.source, view.modal.returnTo === "bag",view.scenarioId);
        break;
      case "bag":
        body = this.bagHtml(view.snapshot, view.modal);
        break;
      case "change": {
        const {item,bag}=view.modal;
        body=`<header class="modal-head"><h2>${escapeHtml(bag.name)}に入れる</h2></header>
          <p class="warning">${escapeHtml(itemDisplayName(item))} は別の道具に変化します。元には戻せません。</p>
          <div class="modal-actions"><button type="button" class="primary-button" data-action="confirm-change">変化させる</button>
          <button type="button" class="secondary-button" data-action="close-modal">やめる</button></div>`;
        break;
      }
      case "fusion":
        body = this.fusionHtml(view.snapshot, view.modal.recipe);
        break;
      case "menu":
        body = this.menuHtml(view);
        break;
      case "help":
        body = helpHtml(this.keys);
        break;
      case "stairs":
        body = stairsHtml(view.snapshot);
        break;
      case "keys":
        body = keyDialog(this.keys, view.modal);
        break;
      case "settings":
        body = settingsHtml(view.settings);
        break;
    }
    const title = { keys:"キー設定", purchase:"商品の購入", change:"変化の確認", guide:"王国図鑑", career:"冒険者を選ぶ", visit:"会話と取引", journal:"旅の記録", bag: "バッグ", fusion: "合成の確認", item: "道具の詳細", stairs: "階段", menu: "メニュー", help: "操作方法", settings: "設定", route: "探索地図" };
    modal.innerHTML = `<div class="modal-backdrop" data-action="modal-backdrop"><div class="modal-card ${view.modal.view}-card" role="dialog" aria-label="${title[view.modal.view]}" aria-modal="true">${body}</div></div>`;
    if (view.modal.view === "guide") bindGuide(modal,this.options.catalog,this.options.library,view.modal.fromTitle);
    if (view.modal.view === "bag" && (view.modal.selection || view.modal.exchange || view.modal.moving !== undefined)) {
      const { selection } = view.modal;
      let choices = 0;
      for (const slot of modal.querySelectorAll<HTMLButtonElement>("button[data-source]")) {
        const source = readSource(slot.dataset.source);
        const eligible = source && (selection ? canTarget(view.snapshot, selection, source) : source.kind === "bag");
        slot.disabled = !eligible;
        slot.classList.toggle("eligible", !!eligible);
        if (eligible) choices++;
      }
      if (!choices) {
        const tool = selection && sourceItem(view.snapshot, selection.tool);
        this.bagHint(view.snapshot.bagSize > 20 ? "このページに対象がありません"
          : tool?.effect?.type === "fuse" ? "武器が2つか、防具が2つ必要です" : "選べる道具がありません");
      }
    }
    if (view.modal.view === "route") {
      const canvas = modal.querySelector<HTMLCanvasElement>("#chart");
      if (canvas) drawChart(canvas, view.snapshot, this.goalTileId, view.modal.cursor, path);
    }
    const keyList = modal.querySelector(".key-list");
    if (keyList && keyScroll !== undefined) keyList.scrollTop = keyScroll;
    if (view.modal.view === this.renderedModal && focusedAction) {
      const same = [...modal.querySelectorAll<HTMLButtonElement>("button")].find(button =>
        !button.disabled && button.dataset.action === focusedAction && button.dataset.bind === previous?.dataset.bind && button.dataset.source === focusedSource && button.dataset.index === focusedIndex);
      if (same) {
        const card = modal.querySelector(".modal-card");
        if (card && previousScroll !== undefined) card.scrollTop = previousScroll;
        same.focus({ preventScroll: true });
      }
    }
    this.renderedModal = view.modal.view;
  }

  private fusionHtml(snapshot: GameSnapshot, recipe: Fusion): string {
    const tool = sourceItem(snapshot, recipe.tool)!;
    const base = sourceItem(snapshot, recipe.base)!;
    const material = sourceItem(snapshot, recipe.material)!;
    const result = forge(base, material, upgradedPlus(tool, base, material)!);
    const label = (item: InventoryItem) => this.options.library.spriteHtml(item.artKey, "item", 36) +
      `<div><strong>${escapeHtml(itemDisplayName(item))}</strong><small>${escapeHtml(itemSummary(item))}</small>${sigils(item)}</div>`;
    return `<header class="modal-head"><h2>合成の確認</h2></header>
      <div class="fusion-recipe">
        <div>${label(base)}</div><b>＋</b><div>${label(material)}</div>
      </div>
      <div class="fusion-result"><b>完成</b>${label(result)}${result.category==="weapon" ? shapePreview(weaponReach(result)) : ""}</div>
      <div class="modal-actions">
        <button type="button" class="secondary-button" data-action="close-modal">戻る</button>
        <button type="button" class="primary-button" data-action="fuse">合成する · 1回行動</button>
      </div>`;
  }

  private itemModalHtml(snapshot: GameSnapshot, source: ItemSource, fromBag: boolean,scenarioId?:string): string {
    const close = `<button type="button" class="secondary-button" data-action="close-modal">${fromBag ? "戻る" : "閉じる"} ${keycap(this.keys,"dash")}</button>`;
    const item = sourceItem(snapshot, source);
    if (!item) {
      return `<header class="modal-head"><h2>${source.kind === "equipment" ? SLOT_LABELS[source.slot] + "なし" : "空き枠"}</h2></header>
        <p class="flavor">バッグの中で、ここに装備する道具をドラッグできます。</p><div class="modal-actions">${close}</div>`;
    }
    const equipped = source.kind === "equipment";
    const ground = source.kind === "floor";
    const sale=priceTag(snapshot.journey,item);
    const scenario=this.options.catalog.scenarios.get(scenarioId??"");
    const table=this.rarityTable(scenarioId??"");
    const rare=table && !item.unknown ? rarity(table,item.definitionId) : undefined;
    const local=scenario?.floors[snapshot.floor-1];
    const floor = underfoot(snapshot);
    const storage = capacity(item);
    const loaded = !!item.contents?.length;
    const transformed = !!snapshot.journey?.form;
    const usable = !sale && (!snapshot.journey?.hand || equipped) && (!transformed || (storage && ["keep","sort"].includes(item.storage??"keep")));
    const combine = source.kind==="bag" && item.category==="ammo" && mergeDestination(snapshot,item)!==undefined;
    const primary = item.group==="accessory" ? (snapshot.journey?.accessory===item.id?"外す":"身につける") : item.group==="key" ? "鍵を使う" : item.group==="treasure" ? "砕いて使う" : aimedEffect(item) ? (item.group==="staff" ? "杖を構える" : "方向を選ぶ") : equipped ? "外す" : storage ? "入れる" : item.effect?.type === "fuse" ? "合成する"
      : targeted(item) ? "対象を選ぶ" : ITEM_KINDS[item.category].action;
    const effects = describeItem(item,snapshot.journey,true);
    const families = new Set(quarry(item).map(no => {
      const e = this.options.catalog.entities.get("enemy-"+String(no).padStart(3,"0"));
      return e?.monster?.family || e?.name;
    }).filter(Boolean));
    if (families.size) effects.push([...families].join("・")+"への特効。");
    const lines = effects.map(line => `<li>${escapeHtml(line)}</li>`).join("");
    const comparison = equipped ? undefined : compareEquipment(item, snapshot);
    const warning = equipped ? undefined : useWarning(item, snapshot);
    const shot = item.category === "ammo";
    const selected = shot && quickShot(snapshot)?.item.id === item.id;
    const exchange = ground ? snapshot.inventory.length > 0 : source.kind === "bag" && !!floor;
    const canPick = snapshot.inventory.length < snapshot.bagSize || stackIndex(snapshot, item) >= 0;
    const hint = sale ? "商品　"+sale.price+" G · 精算すると使えます。" : transformed ? "変身中も置く・拾う・交換・取り出すはできます。"
      : item.effect?.type==="identify" ? "？の付いた道具に重ねて識別できます。"
      : storage ? loaded ? "中から直接使えます。装備を替えると以前の装備がここに戻ります。" : "バッグで、しまう道具を袋に重ねても入ります。"
      : selected ? "「撃つ」でこの束から1本ずつ撃ちます。"
      : equipped ? "外してもターンは進みません。" : ground && comparison ? "入れ替えた装備は足元に残ります。"
      : targeted(item) ? "バッグで装備に重ねるか、ボタンで対象を選びます。"
      : "装備と交換は自由。使用・拾う・置く・投げるは1回行動。";
    return `
      <div class="item-description">
        <div class="item-head">
          <div class="item-icon">${enlargeable(portrait(this.options.catalog,item.definitionId,this.options.library.spriteHtml(item.artKey,"item",64),item.unknown),item.name)}</div>
          <div>
            <h2>${escapeHtml(itemDisplayName(item))}</h2>
            <p class="badges"><span class="badge ${item.category}">${item.group?GROUPS[item.group]:itemCategoryLabel(item.category)}</span>
              ${equipped || ground ? `<span class="badge equipped">${ground ? "足元" : "装備中"}</span>` : ""}</p>
            ${sigils(item)}
            <p class="summary">${escapeHtml(itemSummary(item,snapshot.journey))}</p>
          </div>
          ${!item.unknown && item.category==="weapon" ? shapePreview(weaponReach(item)) : ""}
        </div>
        ${item.unknown && !sale ? naming(item) : ""}
        ${loaded ? `<div class="stored-items">${item.contents!.map((entry, index) =>
          `<div class="stored-row">${this.options.library.spriteHtml(entry.artKey,"item",28)}
            <span>${escapeHtml(itemDisplayName(entry))}<small>${escapeHtml(itemSummary(entry,snapshot.journey))}</small></span>
            <button type="button" data-action="use-stored" data-index="${index}" ${transformed?"disabled":""}>${entry.group==="accessory"?"装着":entry.category==="ammo"?"撃つ":entry.category==="weapon" || entry.category==="armor" ? "装備":"使う"}</button>
            <button type="button" data-action="take-item" data-index="${index}">取り出す</button></div>${entry.unknown && !sale ? naming(entry,index) : ""}`).join("")}</div>` : ""}
        ${rare && table && local ? `<p class="loot-rank">${stars(rare.rank)}${rare.label.replace(/^★\d+ /,"")}
          ${table!==scenario ? " · "+escapeHtml(table.name)+" 基準" : ""}
          ${rare.rank ? " · 床抽選 "+percentage(rare.percent)+(table===scenario ? " ／ この階 "+percentage(localShare(local,item.definitionId)) : "") : ""}</p>`:""}
        ${!item.unknown && item.price ? `<p class="sale-price">${item.contents?.length?"中身込みの":""}売値 ${salePrice(item)} G</p>`:""}
        ${item.description && !(item.imprint && item.description.startsWith("装備を強化し、新しい印を加える。")) ? `<p class="flavor">${escapeHtml(item.description)}</p>` : ""}
        ${lines ? `<ul class="effects">${lines}</ul>` : ""}
        ${comparison ? `<p class="compare">${comparison}</p>` : ""}
        ${warning ? `<p class="warning">${escapeHtml(warning)}</p>` : ""}
        ${!transformed && !equipped && !shot && !loaded ? `<p class="throw-summary">投げると${escapeHtml(throwSummary(item,snapshot.journey))}</p>` : ""}
        <p class="hint bag-hint" role="status">${hint}</p>
      </div>
      <div class="modal-actions">
        <button type="button" class="primary-button" data-action="use-item" ${!usable || storage && storage === item.contents?.length ? "disabled" : ""}>${primary}${!equipped && item.effect && isStatus(item.effect.type) && EFFECT_RULES[item.effect.type].harmful && item.category !== "scroll" ? "（自分）" : ""} ${keycap(this.keys,"attack")}</button>
        ${!sale && !snapshot.journey?.hand && !transformed && !equipped && !shot && !loaded ? `<button type="button" class="secondary-button" data-action="throw">投げる ${fieldKey(this.keys,"KeyF") ? "" : "<kbd>F</kbd>"}</button>` : ""}
        ${combine ? '<button type="button" class="secondary-button" data-action="merge-ammo">矢をまとめる</button>' : ""}
        ${!transformed && !ground && shot ? `<button type="button" class="secondary-button" data-action="select-ammo"${selected ? " disabled" : ""}>${selected ? "E セット中" : "矢をセット"}</button>` : ""}
        ${ground && !snapshot.journey?.hand ? '<button type="button" class="secondary-button" data-action="lift">手に持つ</button>' : ""}
        ${ground ? `<button type="button" class="secondary-button" data-action="pickup" ${canPick ? "" : "disabled"}>${canPick ? "拾う" : "満杯"}</button>` : ""}
        ${!sale && exchange ? '<button type="button" class="secondary-button" data-action="exchange">交換</button>' : ""}
        ${source.kind === "bag" ? '<button type="button" class="secondary-button" data-action="move-slot">枠を移す</button>' : ""}
        ${!sale && !ground && !floor ? `<button type="button" class="secondary-button" data-action="drop-item">置く ${this.keys.target === "KeyX" || !fieldKey(this.keys,"KeyX") ? "<kbd>X</kbd>" : ""}</button>` : ""}
        ${close}
      </div>`;
  }

  private menuHtml(view: HudView): string {
    const { snapshot, seed } = view;
    return `
      <header class="modal-head"><h2>メニュー</h2><button type="button" class="panel-close" data-action="close-modal" aria-label="閉じる">閉じる</button></header>
      ${snapshot.journey ? `<button type="button" class="journey-status" data-action="journal">
        <span>${escapeHtml(areaName(snapshot))}<small>${escapeHtml(snapshot.player.name)} ・ Lv${snapshot.progress.level}</small></span>
        <b>${snapshot.journey.wanted ? "追跡中　" : snapshot.journey.debt ? "未払い "+snapshot.journey.debt+" G　" : ""}${snapshot.journey.gold} G ›</b>
      </button>` : ""}
      <dl class="run-info">
        <div><dt>階層</dt><dd>${snapshot.floor} / ${snapshot.floorCount}</dd></div>
        <div><dt>ターン</dt><dd>${snapshot.turn}</dd></div>
        <div><dt>倒した数</dt><dd>${snapshot.progress.kills}</dd></div>
        <div><dt>シード</dt><dd>${seed}</dd></div>
      </dl>
      ${this.options.trial ? '<p class="hint">試遊中は保存されません。</p>' : view.saved
        ? `<section class="save-card">
          <p><strong>✓ オートセーブ済み</strong> <time>${saveTime(view.saved)}</time></p>
          <p>行動ごとに自動保存。同じ端末・ブラウザで続けられます。敗北・脱出で中断データは消えます。</p>
          <button type="button" class="primary-button" data-action="to-title">保存して中断</button>
        </section>`
        : '<p class="save-notice">保存なしでプレイ中です。この画面を閉じると冒険が消えます。</p>'}
      <div class="menu-buttons">
        ${snapshot.journey ? '<button type="button" class="secondary-button" data-action="journal">旅の記録・会話・特技</button>' : ""}
        ${floorSwitch(snapshot)}
        <button type="button" class="secondary-button" data-action="settings">${GEAR} 設定</button>
        <button type="button" class="secondary-button" data-action="guide">王国図鑑</button>
        <button type="button" class="secondary-button" data-action="help">操作方法</button>
        ${this.options.trial ? `<button type="button" class="secondary-button" data-action="to-title">${this.options.quick?"タイトルへ":"工房へ戻る"}</button>
        <button type="button" class="danger-button" data-action="restart">もう一度試す</button>` : ""}
      </div>
      ${this.workbookProblems ? `<h3>ワークブックの確認</h3><div class="workbook">${this.workbookHtml}</div>` : ""}
      <h3>ログ</h3>
      <ol class="log-list">${this.groundInfo(snapshot)}${[...snapshot.messages].reverse().map(messageItem).join("")}</ol>
      ${this.workbookProblems ? "" : `<h3>ワークブック</h3><div class="workbook">${this.workbookHtml}</div>`}`;
  }

  /** A short prompt at the decision point, not a second combat log. */
  private fieldHtml(view: HudView): string {
    const { snapshot, turnMode, dashArmed } = view;
    const { player } = snapshot;
    if (view.aim) {
      const { item, direction } = view.aim;
      if (view.aim.effect) {
        const { name, path } = aimGuide(snapshot,view.aim);
        const detail = player.statuses?.confuse ? "混乱で方向が変わる" :
          view.aim.effect==="dig" ? direction ? "正面の壁を1マス掘る" : "掘る方向を選んでください" :
          name ? name+" に使用" : !direction ? "方向を選んでください" :
          !path.length ? "正面は壁 · 使用すると消費" :
          view.aim.effect==="friend" ? "正面に味方がいません" : "正面に敵が見えません";
        const label = item.group==="staff" ? "振る" : "使う";
        return `<span class="field-icon">${this.options.library.spriteHtml(item.artKey,"item",36)}</span>
          <div class="field-text"><strong><b>${direction ? ARROWS[direction]+" " : ""}${escapeHtml(itemDisplayName(item))}</b></strong>
          <span>${escapeHtml(detail)}</span></div>
          <button data-action="confirm-aim" type="button" ${direction ? "" : "disabled"}>${label}</button>
          <button data-action="cancel-aim" type="button">やめる</button>`;
      }
      const flight = direction && visibleFlight(snapshot, direction);
      const target = flight?.target;
      const row = target && this.options.enemies.get(target.definitionId);
      const purify = row?.monster?.undead && holyWater(item);
      const chance = purify ? 100 : playerHitChance(row);
      const arrow = direction ? ARROWS[direction] + " " : "";
      const verb = item.category === "ammo" ? "撃つ" : "投げる";
      const info = player.statuses?.confuse ? "混乱中・方向はランダム" : target?.kind==="player" ? `友好 · ${target.name}` : target ? `${target.name} · 命中${chance}%`
        : flight?.path.length === 0 ? "すぐ前に壁" : direction ? `この方向に${verb}` : "なぞるか方向をタップ";
      return `<span class="field-icon">${this.options.library.spriteHtml(item.artKey, "item", 36)}</span>
        <div class="field-text"><strong><b>${arrow}${escapeHtml(itemDisplayName(item))}</b></strong>
        <span>${escapeHtml(info)} · ${escapeHtml(throwSummary(item, snapshot.journey, row?.monster))}</span></div>
        <button data-action="confirm-aim" type="button" ${direction ? "" : "disabled"}>${verb}</button>
        <button data-action="cancel-aim" type="button">やめる</button>`;
    }
    const foot = underfoot(snapshot);
    if (!view.walking && !view.turnMode && view.restingFrom===undefined) {
      const strip=marketField(snapshot,this.options.library);
      if(strip)return strip;
    }
    const visible = contacts(snapshot, this.options.enemies);
    const focus = visible.find(entry => entry.targeted) ?? visible.find(entry => entry.reachable)
      ?? visible.find(entry => entry.aimable && entry.inLine) ?? visible.find(entry => entry.aimable) ?? visible[0];
    const arrows = ARROWS[player.facing];
    const picture = focus?.enemy ?? player;
    let title = snapshot.journey ? areaName(snapshot) : `${snapshot.map.name} · ${snapshot.floor}階`;
    let health = "";
    let note: string;
    let action = "";
    if (focus && focus.enemy.stats) {
      const { enemy, outgoing, incoming, outgoingChance, incomingChance, distance, direction, targeted, reachable } = focus;
      const range = ({ min, max }: typeof outgoing) => min === max ? String(min) : `${min}〜${max}`;
      const chance = (percent: number) => percent < 100 ? `（${percent}%）` : "";
      title = `${ARROWS[direction]} ${enemy.name}`;
      const monster = this.options.enemies.get(enemy.definitionId)?.monster;
      const weakness = monster?.weak ? " 弱" + ELEMENTS[monster.weak] : monster?.element ? " "+ELEMENTS[monster.element] : "";
      const risk = focus.incomingRatio>1 ? " 被×"+factor(focus.incomingRatio) : "";
      const protection = focus.incomingRatio<1 ? " 被×"+factor(focus.incomingRatio) : "";
      const power = focus.outgoingRatio!==1 ? " 与×"+factor(focus.outgoingRatio) : "";
      health = `HP ${focus.enemy.stats.hp}/${focus.enemy.stats.maxHp}${weakness}${risk || power || protection}`;
      const { actions } = focus;
      const status = statusText(enemy, snapshot.turn);
      if (status) title += ` · ${status}`;
      const speed = actions > 1 ? `${actions}回行動` : !actions ? "休み" : "";
      if (targeted) {
        // Kept short so "×2" still fits on a phone when both sides show a hit chance.
        const retaliation = !actions ? "休み" : `被${range(incoming)}${chance(incomingChance)}${actions > 1 ? ` ×${actions}` : ""}`;
        note = `与${range(outgoing)}${chance(outgoingChance)}・${retaliation}`;
      } else if (focus.inLine && view.ammo) {
        note = `射線上 · ${throwSummary(view.ammo, snapshot.journey, monster)} · 命中${outgoingChance}%`;
      } else if (reachable) {
        note = view.settings.tapToMove ? (this.compact.matches ? "敵をタップで攻撃" : "向いて攻撃 · 敵をクリックでも攻撃") : "「向く」で照準";
      } else if (distance === 1) {
        note = "壁の角ごしには届かない";
      } else {
        const cue = focus.aimable ? "向けば撃てる" : view.ammo ? "射線を合わせよう" : "近接攻撃の範囲外";
        note = `${distance}マス先・${cue}${speed ? `　${speed}` : ""}`;
      }
      if (nextTarget(visible)) {
        action = `<button data-action="target" type="button">${targeted || (focus.aimable && focus.inLine) ? "切替" : "向く"} ${keycap(this.keys,"target")}</button>`;
      }
    } else if (snapshot.onStairs) {
      note = snapshot.journey?.bossId ? "封印中 · ここで待つと主が来る" : snapshot.floor === snapshot.floorCount ? "出口に到着" : "次の階へ進めます";
    } else if (snapshot.fullness && snapshot.fullness.value <= snapshot.fullness.max / 5) {
      note = "空腹です。バッグに食料は？";
    } else if (snapshot.turn <= 5 && view.settings.tapToMove) {
      note = this.compact.matches ? "滑らせて歩く · タップで走る" : "矢印で歩く · 行き先をクリックして走る";
    } else if (snapshot.turn > 5) {
      note = `${arrows} 向き　${snapshot.turn}ターン・撃破 ${snapshot.progress.kills}`;
    } else {
      note = `${arrows} 向き　敵を向いて攻撃`;
    }
    if (dashArmed && !turnMode && !focus) note = "走る ON · 矢印でダッシュ";
    if (!focus && foot) note = `足元に${itemDisplayName(foot)}`;
    if (turnMode) note = "次の1回だけ向きを変更";
    else if (player.statuses?.confuse) note = "混乱中・移動と攻撃は方向がランダム";
    if (view.walking) {
      title = "経路を移動中";
      note = "画面に触れるかキーで停止";
      action = "";
    }
    if (view.restingFrom !== undefined && player.stats) {
      title = dashArmed ? "高速で足踏み中" : "足踏み中";
      note = `HP +${player.stats.hp - view.restingFrom}　離すと止まります`;
    }
    const j = snapshot.journey;
    const interact = j && !view.walking && !view.restingFrom && !turnMode ? actorAction(snapshot, this.keys) : "";
    if (!focus && interact && j) {
      const contact = neighbors(snapshot)[0];
      if (nearCache(snapshot)) { title="宝箱"; note=j.lockpick?"解錠 · 鍵不要":(j.cacheKey??"鍵")+"で開く · 任意"; }
      else if (contact) {
        title=j.local[contact.index].name;
        note = j.area.peace || j.area.court
          ? (!this.compact.matches ? "相手に向いて話す · クリックでも会話" : neighbors(snapshot).length > 1 ? "相手をタップして話す" : "人物をタップしても話せます")
          : this.compact.matches ? "人物をタップで入れ替え" : "相手のマスに移動して入れ替え";
      } else if (j.form) note="特技が使えます · 道具は変身解除後に";
    }
    if (!focus && j?.debt) note="未払い "+j.debt+(j.shop?" G · 店内で精算":" G · 店から3マスで盗み");
    const lethal = visible.some((entry) => entry.danger);
    return `${focus ? `<button type="button" class="field-icon" data-action="look" data-id="${escapeHtml(picture.definitionId)}" aria-label="${escapeHtml(picture.name)}の詳細">${this.options.library.spriteHtml(picture.artKey,picture.kind,40)}</button>` : `<span class="field-icon">${this.options.library.spriteHtml(picture.artKey, picture.kind, 40)}</span>`}
      <div class="field-text">
        <strong><b>${escapeHtml(title)}</b>${health ? `<small>${escapeHtml(health)}</small>` : ""}</strong>
        <span>${escapeHtml(note)}</span>
      </div>
      ${lethal || focus?.targeted ? `<span class="in-range${lethal ? " danger" : ""}">${lethal ? "致死注意" : "射程内"}${focus?.targeted ? " " + keycap(this.keys,"attack") : ""}</span>` : ""}
      ${interact && !snapshot.onStairs ? interact : action}${snapshot.onStairs && !view.modal ? `<button id="stairs-button" type="button" data-action="${snapshot.journey?.bossId?"journal":"descend"}">${snapshot.journey?.bossId ? "封印中" : stairLabel(snapshot)}</button>` :
        foot ? '<button type="button" data-action="inspect-floor">足元</button>' :
        `<button data-action="route" type="button" aria-label="探索地図を開く">地図 ${keycap(this.keys,"map")}</button>`}`;
  }

  private routeHtml(snapshot: GameSnapshot, cursor: Position, path: Position[] | undefined): string {
    const { stairs, items } = landmarks(snapshot, this.goalTileId);
    const { x, y } = cursor;
    const isHere = (point: Position) => positionsEqual(point, cursor);
    const known = snapshot.explored[y]?.[x] === "1";
    const item = known && snapshot.entities.find((entry) => entry.kind === "item" && isHere(entry.position));
    const tile = known && snapshot.tiles.find(t=>t.id === snapshot.map.cells[y]?.[x]);
    const link = tile && linkOf(tile, this.goalTileId);
    const to = link && travelTo(link.to, snapshot.floor, snapshot.floorCount);
    const name = !known ? "未探索" : isHere(snapshot.player.position) ? "現在地" :
      link && tile ? tile.name + (typeof to === "number" ? (to ? " → " + to + "階" : " → 出口") : "") :
      tile && tile.terrain ? tile.name
      : item ? itemDisplayName(item) : path ? "目的地" : "移動できない場所";
    const warning = routeWarning(snapshot);
    const gate = link ? crossingBlock(link,!!snapshot.journey?.hand,snapshot.inventory.length) : undefined;
    const hazard = tile && tile.terrain === "poison" ? "踏むと" + (tile.power??3) + "ターンのあいだ毒を受けます。" :
      tile && (tile.terrain === "spikes" || tile.terrain === "magma") ?
        "踏むと" + (tile.power??(tile.terrain==="spikes" ? 4 : 10)) + "ダメージを受けます。" : undefined;
    const hint = warning ?? gate ?? hazard ?? (path === undefined ? "見つけた通り道だけを選べます。" :
      path.length === 0 ? "地図上か矢印キーで行き先を選択。" : "敵や新しい部屋を見つけたら止まります。");
    const { width, height } = snapshot.map;
    const scale = Math.max(1, Math.floor(880 / Math.max(width, height)));
    return `
      <header class="modal-head"><h2>探索地図 <small>${snapshot.floor}階</small></h2>
        <button type="button" class="panel-close" data-action="close-modal" aria-label="閉じる">閉じる</button></header>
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
        <button type="button" class="primary-button" data-action="travel"${!path?.length || warning ? " disabled" : ""}>移動する ${keycap(this.keys,"attack")}</button>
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
  const saved = view.storedExtras ?? new Set<string>();
  const sorted = [...(view.extras ?? [])].sort((a,b)=>Number(saved.has(b.id))-Number(saved.has(a.id)));
  const short=view.extras?.length?`<label class="anthology-label">
    <select id="anthology" aria-label="短編を選ぶ">
      <option value="">職業別の短編　全${view.extras.length}編${saved.size?" · 保存 "+saved.size+"件":""}</option>
      ${sorted.map(s=>`<option value="${escapeHtml(s.id)}"${view.selectedId===s.id?" selected":""}>${saved.has(s.id)?"保存あり　":""}#${escapeHtml(s.id.slice(-3))}　${escapeHtml(s.name)}（${s.floors.length}階）</option>`).join("")}
    </select></label>`:"";
  return `<div class="scenario-picker" role="radiogroup" aria-label="シナリオ">${choices.join("")}</div>
    ${short || '<p class="picker-hint"><kbd>↑</kbd><kbd>↓</kbd> でシナリオを選ぶ</p>'}`;
}

/** The buttons of the title screen, with a suspended run to continue when there is one. */
function titleActions(resume: TitleResume | undefined, keys: KeyBindings): string {
  const settings = `<button type="button" class="secondary-button" data-action="settings">${GEAR} 設定 ${keycap(keys,"settings")}</button>`;
  if (!resume) {
    return `<div class="title-actions"><button type="button" class="primary-button" data-action="start">はじめる ${keycap(keys,"attack")}</button>${settings}</div>`;
  }
  const summary = resume.summary ? escapeHtml(runSummaryText(resume.summary)) : "";
  if (resume.confirming) {
    return `<div class="resume-card warning-card"><p>中断した冒険${summary ? `（${summary}）` : ""}は消えます。新しく始めますか？</p></div>
      <div class="title-actions"><button type="button" class="danger-button" data-action="discard-run">消して始める</button><button type="button" class="secondary-button" data-action="keep-run">やめる ${keycap(keys,"dash")}</button></div>`;
  }
  if (!resume.playable) {
    return `<div class="resume-card"><p>中断した冒険${summary ? `（${summary}）` : ""}を確認できません。データは保持しています。</p></div>
      <div class="title-actions"><button type="button" class="primary-button" data-action="new-run">はじめから ${keycap(keys,"attack")}</button>${settings}</div>`;
  }
  return `<div class="resume-card"><p class="resume-label">✓ オートセーブ済み</p><p class="resume-summary">${summary}</p></div>
    <div class="title-actions"><button type="button" class="primary-button" data-action="continue">つづきから ${keycap(keys,"attack")}</button><button type="button" class="secondary-button" data-action="new-run">はじめから</button>${settings}</div>`;
}

function saveTime(summary: RunSummary): string {
  return new Date(summary.savedAt).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function runSummaryText(summary: RunSummary): string {
  const saved = new Date(summary.savedAt).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  return `${summary.floor}階 / 全${summary.floorCount}階 · レベル${summary.level} · ${summary.turn}ターン · ${saved}`;
}

function naming(item: InventoryItem, index?:number) {
  const value=item.alias ? item.name.slice(1) : "";
  return `<details class="naming">
    <summary>${index===undefined?"":escapeHtml(item.name)+"に"}${value ? "名前を変える" : "名前をつける"}</summary>
    <div><input type="text" aria-label="未識別の道具の名前" data-nickname="${index??""}"
      value="${escapeHtml(value)}" maxlength="${NAME_LIMIT}" placeholder="${escapeHtml(item.alias??item.name)}" autocomplete="off" enterkeyhint="done">
    <button type="button" class="secondary-button" data-action="name-item">決定</button></div>
    <small>同じ種類に反映 · 空欄で元に戻す</small>
  </details>`;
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

function statusText(actor: GameSnapshot["player"], turn: number): string {
  const active = STATUS_TYPES.flatMap(key => {
    const until = actor.statuses?.[key];
    return until === undefined ? [] : [`${EFFECT_RULES[key].label} あと${until - turn + 1}`];
  });
  if (actor.poisonUntil !== undefined && actor.poisonUntil >= turn) active.push("毒 あと" + (actor.poisonUntil-turn+1));
  return active.join("・");
}

function playerStatus(snapshot: GameSnapshot): string {
  const j=snapshot.journey;
  const text = [statusText(snapshot.player,snapshot.turn),
    j?.blindUntil && "暗闇 "+(j.blindUntil-snapshot.turn+1),
    j?.strengthLoss && "毒 攻−"+j.strengthLoss].filter(Boolean).join("・");
  if (!text) return "";
  const again = snapshot.actionsLeft === 1 && actionCount(snapshot.player, snapshot.turn) === 2;
  return `<b class="status-ailments">${again ? "もう1回動ける · " : ""}${text}</b>`;
}

function useWarning(item: InventoryItem, snapshot: GameSnapshot): string | undefined {
  if(item.group==="treasure")return "使うと宝石が砕け、売れなくなります。売値 "+salePrice(item)+" G";
  const stats = snapshot.player.stats;
  if (item.effect && isStatus(item.effect.type) && EFFECT_RULES[item.effect.type].harmful) {
    if (item.category === "herb") return "飲むと自分にかかります。敵には投げて使います。";
    if (item.category !== "scroll") return "使うと自分にかかります。";
    if (!contacts(snapshot).length) return "見えている敵がいないので、今は効果がありません。";
  }
  switch (item.effect?.type) {
    case "heal":
      return stats && stats.hp >= stats.maxHp ? "HPが満タンなので、今使っても効果がありません。" : undefined;
    case "blast":
      return snapshot.entities.some((entity) => entity.kind === "enemy" && snapshot.visible[entity.position.y]?.[entity.position.x] === "1")
        ? undefined
        : "見える範囲に敵がいないので、雷は何にも当たりません。";
    default:
      return undefined;
  }
}

function stairLabel(s: GameSnapshot) {
  if (s.stairBlock) return s.journey?.hand ? "手荷物あり" : "荷物あり";
  if (s.stairTarget !== undefined) return destinationLabel(s.floor,s.stairTarget);
  return s.floor >= s.floorCount ? "出る" : "降りる";
}
function stairsHtml(snapshot: GameSnapshot): string {
  return `<div class="modal-actions">
    <button type="button" class="primary-button" data-action="descend">${stairLabel(snapshot)}</button>
    <button type="button" class="secondary-button" data-action="close-modal">やめる</button>
  </div>`;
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
    <header class="modal-head"><h2>設定</h2><button type="button" class="panel-close" data-action="close-modal" aria-label="閉じる">閉じる</button></header>
    <button type="button" class="key-entry" data-action="keys"><span>キー設定</span>
      <span>${keycap(settings.keys,"attack")} ${keycap(settings.keys,"dash")} ${keycap(settings.keys,"shoot")}　›</span></button>
    <h3>サウンド</h3>
    ${slider("setting-music", "musicVolume", "音楽")}
    ${slider("setting-effects", "effectsVolume", "効果音")}
    <h3>プレイ</h3>
    ${toggle("setting-stairs", "confirmStairs", "階段で確認する", "オフにすると、階段に乗った時点で行き先へ進みます。")}
    ${toggle("setting-lighting", "lighting", "迷宮の光と影", "オフにすると、地形を元のドット絵の色で表示します。")}
    ${toggle("setting-map", "showMap", "地図を表示する", `スマホでは画面の上に、PCでは横に表示します。${keycap(settings.keys,"mini")} でも切り替えられます。`)}
    <div class="setting">
      <label class="setting-text" for="setting-speed"><b>演出の速さ</b><small>歩く、攻撃するなどの動きの速さです。ダッシュと足踏みも速くなります。</small></label>
      <select id="setting-speed" data-setting="animationSpeed">${speedOptions}</select>
    </div>
    <h3>操作</h3>
    <div class="setting">
      <label class="setting-text" for="setting-chord"><b>斜め入力の待ち時間</b><small>2つ目の方向を待つ時間です。${keycap(settings.keys,"diagonal")} を押している間は縦と横が揃ってから動きます。</small></label>
      <select id="setting-chord" data-setting="keyChordMs">${chordOptions}</select>
    </div>
    ${toggle("setting-tap", "tapToMove", "マップでの移動", "地図と上下の表示欄をタップして移動。隣の敵をタップで攻撃。オフでも矢印は使えます。")}
    <p class="hint">設定はこのブラウザに保存されます。ゲームのルールや難しさは変わりません。</p>
    <div class="modal-actions">
      <button type="button" class="secondary-button" data-action="reset-settings">初期設定に戻す</button>
      <button type="button" class="primary-button" data-action="close-modal">完了 ${keycap(settings.keys,"dash")}</button>
    </div>`;
}

function helpHtml(keys: KeyBindings): string {
  return `
    <header class="modal-head"><h2>操作方法</h2><button type="button" class="panel-close" data-action="close-modal" aria-label="閉じる">閉じる</button></header>
    <div class="keyboard-help">${keyboardHelp(keys)}</div>
    <h3>3つの移動</h3>
    <ul class="effects">
      <li><b>一歩ずつ</b>　下の矢印で8方向へ。斜めが壁なら通れる方向へ滑ります。「向き」は次の1回だけ向きを変えます。</li>
      <li><b>歩く</b>　迷宮や下の操作パネルに触れて指を滑らせると、そこが十字キーに。斜めで壁に当たると壁沿いに歩き、指を離すと止まります。</li>
      <li><b>走る</b>　タップした場所まで最短経路で移動。壁や暗い場所なら、到達できる近くの床まで。もう一度触れると停止。途中の道具は拾い、敵が見えたときやバッグに入りきらないときに止まります。上下のステータスやメッセージ欄でも移動できます。敵が見える間は一歩ずつ移動。隣の敵をタップすると向いて攻撃します。</li>
      <li>「走る」をオンにすると下の矢印でもダッシュ。切るまで続きます。画面上部の地図を開くと、離れた場所も選べます。</li>
    </ul>
    <h3>王国の歩き方</h3>
    <ul class="effects">
      <li>城や街の人に重なることはできません。迷宮で出会う人とは歩いて場所を入れ替えられます。隣で「話す」「取引」「休む」を選びます。接している人が複数なら、メニューの「旅の記録」から相手を選べます。</li>
      <li>会話から相手を攻撃できます。矢や杖でも、住人を傷つけるとその階の全員が敵になります。</li>
      <li>宝箱も宝物庫の扉も「宝の鍵」を1本使います。シーフは鍵が不要。開けなくても先へ進めます。階段が封印中なら、その階の主を倒しましょう。</li>
      <li>杖を選ぶと方向を指定できます。素振りで正面の罠を発見。変身中も拾う・置く・交換ができます。道具を使うには「変身解除」で元の姿に戻ります。</li>
    </ul>
    <h3>道具と装備</h3>
    <ul class="effects">
      <li>バッグで道具をタップして詳細を確認。冒険画面に並ぶ小さな枠でも道具を移せます。ドラッグで並べ替え、武器・防具の枠に運ぶと装備します。同じ種類の矢は重ねるかソートで99本までまとまります。並べ替えとソートは行動を使いません。</li>
      <li>下の帯で離すと置きます。「足元」の枠で使う・拾う・交換ができます。装備・取り外し・交換は自由。置くと1回行動します。</li>
      <li>メニューで「自動で拾う」をOFFにすると、足元の道具を「持つ」で頭上に掲げられます。バッグが満杯でも1つだけ運べます。攻撃や使用をするには、置く・投げる・しまうのいずれかで手を空けましょう。</li>
      <li>上の帯に運ぶと投げる準備。続けて指を動かし、方向を決めて離すか、いったん離してマップか矢印で方向を選びます。「やめる」で取り消せます。</li>
      <li>冒険画面の小さな枠からは、迷宮へ直接ドラッグして投げられます。主人公から見た方向に飛びます。迷宮の外に戻して離すと取り消しです。</li>
      <li>砥石などを武器や防具に重ねると強化。鍛接の印を残す装備に重ねて素材を選ぶと、印と攻撃範囲が加わります。重なるマスには1回だけ当たります。</li>
      <li>袋に道具を重ねて収納します。中身は直接使えます。取り出すか使い切ると1枠減り、最後の枠が空くと袋がほどけます。矢は束で1枠です。</li>
      <li>「？」は未識別の品です。詳細で名前をつけると、同じ種類に反映されます。使うか、識別の巻物・識別の袋・店の鑑定で正体が分かります。</li>
      <li>王国図鑑の「属性と間合い」で相性を確認。火は金に2倍、木に1.5倍。逆向きは1/2倍と2/3倍です。同属性と無属性は等倍。「与」は武器で与えるダメージ、「被」は盾で受けるダメージです。聖水を投げるとアンデッドを浄化し、生者は回復します。</li>
      <li>矢の「E」はセット中の印。「撃つ」で正面へ1本。眠り草などは飲むと自分に、投げて当てると敵に効きます。混乱中は移動・攻撃・投げる方向がランダムです。</li>
    </ul>
    <h3>戦う・休む・中断する</h3>
    <ul class="effects">
      <li>隣の敵をタップで攻撃。矢印でぶつかると向きだけ変わります。通常攻撃は正面1マス。武器によって前方3マス、前後、全周8マス、前方2マスに変わります。何体に当たっても空振りでも1回行動します。</li>
      <li>「与」「被」は通常の一撃の目安。括弧内は命中率。「×2」は2回行動。「致死注意」は隣の敵の攻撃がすべて会心なら倒され得る合図です。</li>
      <li>待機は1回。押し続けると安全な間だけ足踏みして回復します。「走る」がオンなら早く進みます。空腹に注意。</li>
      <li>階段は手荷物を下ろしてから使います。行き先は探索地図で確認できます。落とし穴や転移陣は踏むと移動します。メニューやバッグは周りの暗い部分をタップして閉じられます。</li>
      <li>通常の冒険は行動ごとに自動保存。メニューの「保存して中断」でタイトルへ。同じ端末とブラウザで「つづきから」を選びます。敗北・脱出すると中断データは消えます。</li>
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

export { escapeHtml } from "./html";
