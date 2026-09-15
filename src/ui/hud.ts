import { INVENTORY_SIZE } from "../core/gameProtocol";
import { describeItem, itemCategoryLabel, itemDisplayName, itemSummary } from "../core/itemText";
import type { EquipmentSlot, GameMessage, GameSnapshot, InventoryItem, TileDefinition } from "../core/types";
import { formatWorkbookIssue, type WorkbookReport } from "../core/workbook/resolve";
import type { ArtLibrary } from "./art";

export type ItemSource = { kind: "bag"; slot: number } | { kind: "equipment"; slot: EquipmentSlot };

export type ModalState =
  | { view: "item"; source: ItemSource; returnTo?: "bag" }
  | { view: "bag" }
  | { view: "menu" }
  | { view: "help" };

export interface BestRecord {
  deepestFloor: number;
  highestLevel: number;
  clears: number;
  fastestClear?: number;
}

export interface HudView {
  snapshot: GameSnapshot;
  seed: number;
  modal: ModalState | null;
  turnMode: boolean;
  mapOpen: boolean;
}

interface HudOptions {
  title: string;
  library: ArtLibrary;
  goalTileId: string;
  tiles: Map<string, TileDefinition>;
}

const SLOT_LABELS: Record<EquipmentSlot, string> = { weapon: "Weapon", armor: "Armor" };
const DPAD: Array<[string, string, string]> = [
  ["northwest", "↖", "Up-left"],
  ["north", "↑", "Up"],
  ["northeast", "↗", "Up-right"],
  ["west", "←", "Left"],
  ["", "", ""],
  ["east", "→", "Right"],
  ["southwest", "↙", "Down-left"],
  ["south", "↓", "Down"],
  ["southeast", "↘", "Down-right"],
];

/** The HTML around the play area: status, equipment, bag, map, log, touch controls, dialogs, and title and result screens. */
export class Hud {
  private readonly elements = {} as Record<
    "statusBar" | "stage" | "gameRoot" | "sidebar" | "strip" | "overlay" | "banner" | "toast" | "modal" | "turnButton",
    HTMLElement
  > & { minimapPanel: HTMLCanvasElement };
  private workbookHtml = "";
  private workbookProblems = 0;
  private toastTimer: number | undefined;
  private bannerTimer: number | undefined;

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
        <div id="toast" role="status"></div>
      </main>
      <div id="overlay" hidden></div>
      <aside id="sidebar"></aside>
      <section id="info-panel">
        <canvas id="minimap-panel" width="240" height="160" aria-label="Map of the explored floor"></canvas>
        <div id="message-strip" data-action="menu" aria-live="polite"></div>
      </section>
      <nav id="pad" aria-label="Touch controls">
        <div id="dpad">${DPAD.map(([direction, arrow, label]) =>
          direction
            ? `<button type="button" data-dir="${direction}" aria-label="${label}">${arrow}</button>`
            : `<button type="button" data-pad="turn" class="turn" aria-pressed="false" aria-label="Turn without moving">TURN</button>`,
        ).join("")}</div>
        <div id="actions">
          <button type="button" data-pad="attack" class="attack">ATTACK</button>
          <button type="button" data-pad="wait" class="wait">WAIT</button>
          <button type="button" data-pad="bag" class="bag-button">BAG</button>
        </div>
      </nav>
      <div id="modal" hidden></div>
    `;
    const find = (selector: string) => this.root.querySelector(selector) as HTMLElement;
    Object.assign(this.elements, {
      statusBar: find("#status-bar"),
      stage: find("#stage"),
      gameRoot: find("#game-root"),
      sidebar: find("#sidebar"),
      strip: find("#message-strip"),
      overlay: find("#overlay"),
      banner: find("#banner"),
      toast: find("#toast"),
      modal: find("#modal"),
      turnButton: find('#pad [data-pad="turn"]'),
      minimapPanel: find("#minimap-panel") as HTMLCanvasElement,
    });
  }

  setWorkbook(report: WorkbookReport, assetNotes: string[]): void {
    const problems = [
      ...report.fallbacks.flatMap((fallback) =>
        fallback.issues.map((issue) => ({ label: `${fallback.id} uses default data`, text: formatWorkbookIssue(issue) })),
      ),
      ...report.warnings.map((issue) => ({ label: "Ignored", text: formatWorkbookIssue(issue) })),
      ...assetNotes.map((text) => ({ label: "File", text })),
    ];
    this.workbookProblems = problems.length;
    const overrides = report.overrides.length;
    this.workbookHtml = `
      <p>${overrides} override${overrides === 1 ? "" : "s"} in use · ${problems.length === 0 ? "no problems" : `${problems.length} problem${problems.length === 1 ? "" : "s"}`}</p>
      ${overrides > 0 ? `<p class="hint">Overrides: ${escapeHtml(report.overrides.join(", "))}</p>` : ""}
      ${problems.length > 0 ? `<ul class="problems">${problems.map((problem) => `<li><strong>${escapeHtml(problem.label)}</strong> ${escapeHtml(problem.text)}</li>`).join("")}</ul>` : ""}
    `;
  }

  render(view: HudView): void {
    const { snapshot } = view;
    this.elements.statusBar.innerHTML = this.statusBarHtml(snapshot, view.mapOpen);
    this.elements.sidebar.innerHTML = this.sidebarHtml(view);
    this.elements.strip.innerHTML = `<ol>${snapshot.messages.slice(-6).map(messageItem).join("")}</ol>`;
    this.elements.turnButton.classList.toggle("active", view.turnMode);
    this.elements.turnButton.setAttribute("aria-pressed", String(view.turnMode));
    this.root.classList.toggle("map-open", view.mapOpen);
    const sideMap = this.elements.sidebar.querySelector<HTMLCanvasElement>("canvas.minimap");
    if (sideMap) this.drawMinimap(sideMap, snapshot);
    if (view.mapOpen) this.drawMinimap(this.elements.minimapPanel, snapshot);
    this.renderModal(view);
  }

  showTitle(snapshot: GameSnapshot, best: BestRecord | undefined): void {
    const { overlay } = this.elements;
    overlay.hidden = false;
    overlay.className = "title";
    overlay.innerHTML = `
      <div class="overlay-card">
        <p class="eyebrow">Open Rogue</p>
        <h1>${escapeHtml(snapshot.scenarioName)}</h1>
        <p class="objective">${escapeHtml(snapshot.objective)}</p>
        <ul class="tips">
          <li><b>Face, then strike.</b> Walking into an enemy only turns you toward it. Press <kbd>F</kbd> or tap <b>Attack</b> to swing.</li>
          <li><b>Time your swings.</b> Swinging at empty air passes a turn, so an enemy steps next to you and you strike first.</li>
          <li><b>Gear up.</b> Use a weapon or armor from the bag to equip it. Every item explains what it does when you inspect it.</li>
          <li class="touch-tip"><b>Tap the map.</b> Touch to face that way, slide to aim, and let go to take one step.</li>
        </ul>
        <button type="button" class="primary-button" data-action="start">Start <kbd>Enter</kbd></button>
        ${best ? `<p class="best">Best run: floor ${best.deepestFloor} · level ${best.highestLevel}${best.clears > 0 ? ` · ${best.clears} escape${best.clears === 1 ? "" : "s"}` : ""}</p>` : ""}
      </div>`;
  }

  showResult(snapshot: GameSnapshot, record: BestRecord): void {
    const { overlay } = this.elements;
    const won = snapshot.status === "won";
    overlay.hidden = false;
    overlay.className = won ? "result won" : "result lost";
    overlay.innerHTML = `
      <div class="overlay-card">
        <p class="eyebrow">${won ? "Victory" : "Game over"}</p>
        <h1>${won ? "You Escaped!" : "You Have Fallen"}</h1>
        <p class="objective">${escapeHtml(snapshot.latestMessage.text)}</p>
        <dl class="result-stats">
          <div><dt>Floor</dt><dd>${snapshot.floor} / ${snapshot.floorCount}</dd></div>
          <div><dt>Level</dt><dd>${snapshot.progress.level}</dd></div>
          <div><dt>Defeated</dt><dd>${snapshot.progress.kills}</dd></div>
          <div><dt>Turns</dt><dd>${snapshot.turn}</dd></div>
        </dl>
        <p class="best">Best: floor ${record.deepestFloor} · level ${record.highestLevel}${record.fastestClear ? ` · fastest escape ${record.fastestClear} turns` : ""}</p>
        <button type="button" class="primary-button" data-action="restart">Delve again <kbd>Enter</kbd></button>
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

  private statusBarHtml(snapshot: GameSnapshot, mapOpen: boolean): string {
    const stats = snapshot.player.stats ?? { hp: 0, maxHp: 1, attack: 0, defense: 0 };
    const hp = percent(stats.hp, stats.maxHp);
    const xp = percent(snapshot.progress.exp, snapshot.progress.expToNext);
    return `
      <span class="chip" title="Floor">F${snapshot.floor}<small>/${snapshot.floorCount}</small></span>
      <span class="chip" title="Level">Lv${snapshot.progress.level}</span>
      <div class="sb-bars">
        <div class="gauge hp ${hpClass(hp)}"><span style="width:${hp}%"></span><b>${stats.hp}/${stats.maxHp}</b></div>
        <div class="gauge xp thin"><span style="width:${xp}%"></span></div>
      </div>
      <span class="sb-stat">ATK<b>${snapshot.combat.attack}</b></span>
      <span class="sb-stat">DEF<b>${snapshot.combat.defense}</b></span>
      <button type="button" class="icon-button map-button${mapOpen ? " active" : ""}" data-action="toggle-map" aria-pressed="${mapOpen}" aria-label="Map">MAP</button>
      <button type="button" class="icon-button${this.workbookProblems > 0 ? " alert" : ""}" data-action="menu" aria-label="Menu">☰</button>`;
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
          <h1>${escapeHtml(this.options.title)}</h1>
          <p>Floor ${snapshot.floor} / ${snapshot.floorCount} · ${escapeHtml(snapshot.map.name)}</p>
        </div>
        <div class="header-buttons">
          <button type="button" class="icon-button" data-action="help" aria-label="Controls">?</button>
          <button type="button" class="icon-button${this.workbookProblems > 0 ? " alert" : ""}" data-action="menu" aria-label="Menu">☰</button>
        </div>
      </header>
      <section class="panel status">
        <div class="bar-label"><span>HP</span><strong>${stats.hp} / ${stats.maxHp}</strong></div>
        <div class="gauge hp ${hpClass(hp)}"><span style="width:${hp}%"></span></div>
        <div class="bar-label"><span>Level ${snapshot.progress.level}</span><strong>${snapshot.progress.exp} / ${snapshot.progress.expToNext} XP</strong></div>
        <div class="gauge xp"><span style="width:${xp}%"></span></div>
        <dl class="stat-grid">
          <div title="Base ${stats.attack} + weapon ${weaponBonus}"><dt>ATK</dt><dd>${snapshot.combat.attack}</dd></div>
          <div title="Base ${stats.defense} + armor ${armorBonus}"><dt>DEF</dt><dd>${snapshot.combat.defense}</dd></div>
          <div title="Chance of a critical hit"><dt>CRIT</dt><dd>${snapshot.combat.critical}%</dd></div>
          <div><dt>TURN</dt><dd>${snapshot.turn}</dd></div>
        </dl>
      </section>
      <section class="panel gear">
        <h2>Equipment</h2>
        <div class="gear-slots">${this.gearSlotsHtml(snapshot)}</div>
      </section>
      <section class="panel bag">
        <h2>Bag <small>${snapshot.inventory.length} / ${INVENTORY_SIZE}</small></h2>
        <div class="bag-grid">${this.bagSlotsHtml(snapshot, 36)}</div>
      </section>
      <section class="panel map">
        <h2>Map</h2>
        <canvas class="minimap" width="300" height="190" aria-label="Map of the explored floor"></canvas>
      </section>
      <section class="panel log">
        <h2>Log</h2>
        <ol>${[...snapshot.messages].reverse().map(messageItem).join("")}</ol>
      </section>
      <section class="panel keys">
        <p><kbd>WASD</kbd>/<kbd>↑↓←→</kbd> move · two at once or <kbd>QEZC</kbd> diagonal · <kbd>Shift</kbd>+dir turn · <kbd>F</kbd> attack · <kbd>Space</kbd> wait · <kbd>1</kbd>–<kbd>8</kbd> items</p>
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
              <strong>${item ? escapeHtml(itemDisplayName(item)) : "None"}</strong>
              <em>${item ? escapeHtml(itemSummary(item)) : slot === "weapon" ? "Find a weapon" : "Find armor"}</em>
            </span>
          </button>`;
      })
      .join("");
  }

  private bagSlotsHtml(snapshot: GameSnapshot, iconSize: number): string {
    return Array.from({ length: INVENTORY_SIZE }, (_, slot) => {
      const item = snapshot.inventory[slot];
      if (!item) return `<div class="bag-slot empty"><kbd>${slot + 1}</kbd></div>`;
      const name = itemDisplayName(item);
      return `
        <button type="button" class="bag-slot ${item.category}" data-action="inspect-bag" data-slot="${slot}" title="${escapeHtml(`${name} · ${itemSummary(item)}`)}">
          <kbd>${slot + 1}</kbd>
          ${this.options.library.spriteHtml(item.artKey, "item", iconSize)}
          <span class="bag-name">${escapeHtml(name)}</span>
        </button>`;
    }).join("");
  }

  private renderModal(view: HudView): void {
    const { modal } = this.elements;
    if (!view.modal) {
      modal.hidden = true;
      modal.innerHTML = "";
      return;
    }
    modal.hidden = false;
    let body: string;
    switch (view.modal.view) {
      case "item":
        body = this.itemModalHtml(view.snapshot, view.modal.source, view.modal.returnTo === "bag");
        break;
      case "bag":
        body = `
          <header class="modal-head"><h2>Bag</h2><button type="button" class="icon-button" data-action="close-modal" aria-label="Close">✕</button></header>
          <h3>Equipment</h3>
          <div class="gear-slots">${this.gearSlotsHtml(view.snapshot)}</div>
          <h3>Items <small>${view.snapshot.inventory.length} / ${INVENTORY_SIZE}</small></h3>
          <div class="bag-grid large">${this.bagSlotsHtml(view.snapshot, 40)}</div>
          <p class="hint">Tap an item to see exactly what it does before you use it.</p>`;
        break;
      case "menu":
        body = this.menuHtml(view);
        break;
      case "help":
        body = helpHtml();
        break;
    }
    modal.innerHTML = `<div class="modal-backdrop" data-action="modal-backdrop"><div class="modal-card ${view.modal.view}-card" role="dialog" aria-modal="true">${body}</div></div>`;
  }

  private itemModalHtml(snapshot: GameSnapshot, source: ItemSource, fromBag: boolean): string {
    const close = `<button type="button" class="secondary-button" data-action="close-modal">${fromBag ? "Back" : "Close"} <kbd>Esc</kbd></button>`;
    if (source.kind === "equipment" && !snapshot.equipment[source.slot]) {
      return `
        <header class="modal-head"><h2>No ${source.slot} equipped</h2></header>
        <p class="flavor">${source.slot === "weapon" ? "Weapons add to your attack" : "Armor adds to your defense"} while equipped. When you find one, inspect it in the bag and choose Equip.</p>
        <div class="modal-actions">${close}</div>`;
    }
    const item = (source.kind === "bag" ? snapshot.inventory[source.slot] : snapshot.equipment[source.slot]) as InventoryItem;
    const equipped = source.kind === "equipment";
    const primary = equipped ? "Unequip" : item.category === "consumable" ? "Use" : "Equip";
    const lines = describeItem(item).map((line) => `<li>${escapeHtml(line)}</li>`).join("");
    const comparison = equipped ? undefined : compareEquipment(item, snapshot);
    const warning = equipped ? undefined : useWarning(item, snapshot);
    return `
      <div class="item-head">
        <div class="item-icon">${this.options.library.spriteHtml(item.artKey, "item", 64)}</div>
        <div>
          <h2>${escapeHtml(itemDisplayName(item))}</h2>
          <p class="badges"><span class="badge ${item.category}">${itemCategoryLabel(item.category)}</span>${equipped ? `<span class="badge equipped">Equipped</span>` : ""}</p>
          <p class="summary">${escapeHtml(itemSummary(item))}</p>
        </div>
      </div>
      ${item.description ? `<p class="flavor">${escapeHtml(item.description)}</p>` : ""}
      <ul class="effects">${lines}</ul>
      ${comparison ? `<p class="compare">${comparison}</p>` : ""}
      ${warning ? `<p class="warning">${escapeHtml(warning)}</p>` : ""}
      <p class="hint">${equipped ? "Taking it off moves it to the bag and uses a turn." : primary === "Use" ? "Using an item takes a turn." : "Equipping takes a turn. Anything already equipped goes back to the bag."}</p>
      <div class="modal-actions">
        <button type="button" class="primary-button" data-action="use-item">${primary} <kbd>Enter</kbd></button>
        ${equipped ? "" : `<button type="button" class="secondary-button" data-action="drop-item">Drop <kbd>X</kbd></button>`}
        ${close}
      </div>`;
  }

  private menuHtml(view: HudView): string {
    const { snapshot, seed } = view;
    return `
      <header class="modal-head"><h2>Menu</h2><button type="button" class="icon-button" data-action="close-modal" aria-label="Close">✕</button></header>
      <dl class="run-info">
        <div><dt>Floor</dt><dd>${snapshot.floor} / ${snapshot.floorCount}</dd></div>
        <div><dt>Turn</dt><dd>${snapshot.turn}</dd></div>
        <div><dt>Defeated</dt><dd>${snapshot.progress.kills}</dd></div>
        <div><dt>Seed</dt><dd>${seed}</dd></div>
      </dl>
      <p class="hint">Open the game with <code>?seed=${seed}</code> to play this same dungeon again.</p>
      <div class="menu-buttons">
        <button type="button" class="secondary-button" data-action="help">Controls</button>
        <button type="button" class="danger-button" data-action="restart">New dungeon</button>
      </div>
      <h3>Log</h3>
      <ol class="log-list">${[...snapshot.messages].reverse().map(messageItem).join("")}</ol>
      <h3>Workbook</h3>
      <div class="workbook">${this.workbookHtml}</div>`;
  }

  private drawMinimap(canvas: HTMLCanvasElement, snapshot: GameSnapshot): void {
    const context = canvas.getContext("2d");
    if (!context) return;
    const { map } = snapshot;
    const cell = Math.max(1, Math.floor(Math.min(canvas.width / map.width, canvas.height / map.height)));
    const left = Math.floor((canvas.width - map.width * cell) / 2);
    const top = Math.floor((canvas.height - map.height * cell) / 2);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "rgba(6, 7, 11, 0.9)";
    context.fillRect(0, 0, canvas.width, canvas.height);
    for (let y = 0; y < map.height; y += 1) {
      for (let x = 0; x < map.width; x += 1) {
        if (snapshot.explored[y][x] !== "1") continue;
        const tile = this.options.tiles.get(map.cells[y][x]);
        const visible = snapshot.visible[y][x] === "1";
        context.fillStyle =
          tile?.id === this.options.goalTileId ? "#ffcd75" : tile?.blocks ? (visible ? "#4d5a86" : "#2c3350") : visible ? "#8d9ab4" : "#4a5366";
        context.fillRect(left + x * cell, top + y * cell, cell, cell);
      }
    }
    for (const entity of snapshot.entities) {
      const { x, y } = entity.position;
      if (entity.kind === "enemy" && snapshot.visible[y]?.[x] === "1") context.fillStyle = "#ff5f5f";
      else if (entity.kind === "item" && snapshot.explored[y]?.[x] === "1") context.fillStyle = "#73eff7";
      else continue;
      context.fillRect(left + x * cell, top + y * cell, cell, cell);
    }
    const { x, y } = snapshot.player.position;
    context.fillStyle = "#ffffff";
    context.fillRect(left + x * cell - 1, top + y * cell - 1, cell + 2, cell + 2);
  }
}

function compareEquipment(item: InventoryItem, snapshot: GameSnapshot): string | undefined {
  if (item.category === "weapon") {
    const current = snapshot.equipment.weapon;
    const attack = snapshot.combat.attack - (current ? (current.attack ?? 0) + current.plus : 0) + (item.attack ?? 0) + item.plus;
    const critical = snapshot.combat.critical - (current?.critical ?? 0) + (item.critical ?? 0);
    return `If equipped: ATK ${change(snapshot.combat.attack, attack)}${critical !== snapshot.combat.critical ? ` · CRIT ${change(snapshot.combat.critical, critical, "%")}` : ""}`;
  }
  if (item.category === "armor") {
    const current = snapshot.equipment.armor;
    const defense = snapshot.combat.defense - (current ? (current.defense ?? 0) + current.plus : 0) + (item.defense ?? 0) + item.plus;
    return `If equipped: DEF ${change(snapshot.combat.defense, defense)}`;
  }
  return undefined;
}

function change(before: number, after: number, unit = ""): string {
  const difference = after - before;
  const tone = difference > 0 ? "up" : difference < 0 ? "down" : "same";
  const sign = difference > 0 ? `+${difference}` : `${difference}`;
  return `${before}${unit} → <b class="${tone}">${after}${unit}</b> <span class="${tone}">(${difference === 0 ? "no change" : `${sign}${unit}`})</span>`;
}

function useWarning(item: InventoryItem, snapshot: GameSnapshot): string | undefined {
  const stats = snapshot.player.stats;
  switch (item.effect?.type) {
    case "heal":
      return stats && stats.hp >= stats.maxHp ? "Your HP is already full, so it would have no effect now." : undefined;
    case "weaponUp":
      return snapshot.equipment.weapon ? undefined : "You have no weapon equipped, so it cannot be used yet.";
    case "armorUp":
      return snapshot.equipment.armor ? undefined : "You have no armor equipped, so it cannot be used yet.";
    case "blast":
      return snapshot.entities.some((entity) => entity.kind === "enemy" && snapshot.visible[entity.position.y]?.[entity.position.x] === "1")
        ? undefined
        : "No enemy is in sight, so the thunder would hit nothing.";
    default:
      return undefined;
  }
}

function helpHtml(): string {
  return `
    <header class="modal-head"><h2>Controls</h2><button type="button" class="icon-button" data-action="close-modal" aria-label="Close">✕</button></header>
    <h3>How to fight</h3>
    <ul class="effects">
      <li>Walking into an enemy or a wall only turns you to face it and does not use a turn.</li>
      <li>Attack swings at the tile you face. A swing always uses a turn, even when nothing is there.</li>
      <li>When an enemy attacks you, you turn to face it, so your next Attack strikes back.</li>
      <li>Let an approaching enemy step next to you by swinging or waiting, then strike first.</li>
      <li>Enemies with speed 2 act twice per turn; you cannot outrun them.</li>
      <li>Every screen shows the same 17 × 11 tiles around you, so the dungeon is just as hard on a phone as on a computer.</li>
    </ul>
    <h3>Keyboard</h3>
    <table class="controls">
      <tr><th>Move</th><td><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd>, arrows, or numpad</td></tr>
      <tr><th>Diagonal</th><td>Two direction keys at once, such as <kbd>↑</kbd>+<kbd>→</kbd>, or hold one and press the other · <kbd>Q</kbd><kbd>E</kbd><kbd>Z</kbd><kbd>C</kbd> or numpad</td></tr>
      <tr><th>Turn only</th><td><kbd>Shift</kbd> + direction, or <kbd>T</kbd> to lock turning</td></tr>
      <tr><th>Attack</th><td><kbd>F</kbd> or <kbd>Enter</kbd></td></tr>
      <tr><th>Wait</th><td><kbd>Space</kbd> or numpad <kbd>5</kbd></td></tr>
      <tr><th>Items</th><td><kbd>1</kbd>–<kbd>8</kbd> inspect · <kbd>Enter</kbd> use or equip · <kbd>X</kbd> drop · <kbd>B</kbd> bag</td></tr>
      <tr><th>Other</th><td><kbd>M</kbd> map · <kbd>Esc</kbd> menu · <kbd>R</kbd> twice for a new dungeon</td></tr>
    </table>
    <h3>Touch</h3>
    <ul class="effects">
      <li>Touch the map to face toward that spot, slide your finger to change direction, and let go to take one step that way.</li>
      <li>The pad moves you too. TURN in its center locks turning, so the pad turns you without moving.</li>
      <li>ATTACK swings, WAIT passes a turn, and BAG shows your equipment and items. Hold a button to repeat it.</li>
    </ul>`;
}

function messageItem(message: GameMessage): string {
  return `<li class="tone-${message.tone ?? "info"}">${escapeHtml(message.text)}</li>`;
}

function percent(value: number, total: number): number {
  return Math.max(0, Math.min(100, Math.round((value / Math.max(1, total)) * 100)));
}

function hpClass(hp: number): string {
  return hp > 50 ? "good" : hp > 25 ? "warn" : "bad";
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot", "'": "#039" }[character]};`);
}
