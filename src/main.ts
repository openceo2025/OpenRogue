import Phaser from "phaser";
import { loadGameContent, type LoadedGameContent } from "./core/content";
import { GameEngine } from "./core/GameEngine";
import type { GameCommand, GameCommandResult } from "./core/gameProtocol";
import type { Direction, EquipmentSlot, GameSnapshot } from "./core/types";
import { formatWorkbookIssue, type WorkbookReport, type WorkbookSource } from "./core/workbook/resolve";
import { RogueScene } from "./scene/RogueScene";
import { ArtLibrary } from "./ui/art";
import { Hud, type BestRecord, type ItemSource, type ModalState } from "./ui/hud";
import "./styles.css";

const KEY_REPEAT_MS = 110;
const PAD_REPEAT_DELAY_MS = 260;
const PAD_REPEAT_MS = 150;
const RESTART_CONFIRM_MS = 2200;
const RESULT_DELAY_MS = 1100;
const BEST_RECORD_KEY = "open-rogue.best-record";

const defaultWorkbook = { url: "/content/default/default.fods", source: "default.fods", baseUrl: "/content/default/" };
const overrideWorkbook = { url: "/content/override/override.fods", source: "override.fods", baseUrl: "/content/override/" };

const NUMPAD_DIRECTIONS: Record<string, Direction> = {
  Numpad8: "north",
  Numpad2: "south",
  Numpad4: "west",
  Numpad6: "east",
  Numpad7: "northwest",
  Numpad9: "northeast",
  Numpad1: "southwest",
  Numpad3: "southeast",
};

const KEY_DIRECTIONS: Record<string, Direction> = {
  arrowup: "north",
  w: "north",
  arrowdown: "south",
  s: "south",
  arrowleft: "west",
  a: "west",
  arrowright: "east",
  d: "east",
  q: "northwest",
  e: "northeast",
  z: "southwest",
  c: "southeast",
};

type Phase = "loading" | "title" | "playing" | "ended";

/** Connects the engine, the Phaser play surface, and the HTML interface, and turns keys, clicks, and touches into commands. */
class GameApp {
  private engine?: GameEngine;
  private snapshot?: GameSnapshot;
  private seed = 0;
  private phase: Phase = "loading";
  private modal: ModalState | null = null;
  private turnMode = false;
  private mapOpen = true;
  private restartArmedAt = Number.NEGATIVE_INFINITY;
  private lastKeyAt = Number.NEGATIVE_INFINITY;
  private readonly hud: Hud;
  private readonly scene: RogueScene;
  private game?: Phaser.Game;

  constructor(
    private readonly content: LoadedGameContent,
    root: HTMLElement,
  ) {
    const { pack } = content.catalog;
    const library = new ArtLibrary(pack);
    const scenario = content.catalog.scenarios.get(pack.entryScenarioId);
    this.hud = new Hud(root, {
      title: pack.title,
      library,
      goalTileId: scenario?.goalTileId ?? "",
      tiles: content.catalog.tiles,
    });
    this.scene = new RogueScene(pack, library, {
      ready: () => this.onSceneReady(),
      assetNotes: (notes) => this.hud.setWorkbook(content.report, notes),
    });
  }

  start(): void {
    this.hud.mount();
    this.hud.setWorkbook(this.content.report, []);
    const root = this.hud.gameRoot;
    const { width, height } = cssSize(root);
    const ratio = pixelRatio();
    this.game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: root,
      backgroundColor: "#06070b",
      pixelArt: true,
      scale: {
        mode: Phaser.Scale.NONE,
        width: Math.max(1, Math.round(width * ratio)),
        height: Math.max(1, Math.round(height * ratio)),
        zoom: 1 / ratio,
      },
      input: { keyboard: false, mouse: false, touch: false, gamepad: false },
      scene: this.scene,
    });
    new ResizeObserver(() => this.resize()).observe(root);
    window.addEventListener("keydown", (event) => this.onKey(event));
    document.addEventListener("click", (event) => this.onClick(event));
    this.bindPad();
  }

  private onSceneReady(): void {
    this.resize();
    this.newRun(false);
  }

  private resize(): void {
    if (!this.game) return;
    const { width, height } = cssSize(this.hud.gameRoot);
    if (width === 0 || height === 0) return;
    const ratio = pixelRatio();
    this.game.scale.setZoom(1 / ratio);
    this.game.scale.resize(Math.round(width * ratio), Math.round(height * ratio));
    if (this.phase !== "loading") this.scene.applyViewport(width, height, ratio);
  }

  /** The first run uses the seed from a ?seed= URL parameter when there is one, so a dungeon can be replayed. */
  private nextSeed(): number {
    const requested = new URLSearchParams(window.location.search).get("seed");
    if (!this.engine && requested !== null && /^\d{1,10}$/.test(requested) && Number(requested) <= 0xffffffff) {
      return Number(requested);
    }
    return crypto.getRandomValues(new Uint32Array(1))[0];
  }

  private newRun(skipTitle: boolean): void {
    const { catalog } = this.content;
    this.seed = this.nextSeed();
    this.engine = new GameEngine(catalog, catalog.pack.entryScenarioId, { seed: this.seed });
    this.snapshot = this.engine.snapshot();
    this.modal = null;
    this.turnMode = false;
    this.phase = "title";
    this.scene.showFloor(this.snapshot);
    const { width, height } = cssSize(this.hud.gameRoot);
    if (width > 0 && height > 0) this.scene.applyViewport(width, height, pixelRatio());
    this.render();
    if (skipTitle) this.beginRun();
    else this.hud.showTitle(this.snapshot, readBestRecord());
  }

  private beginRun(): void {
    if (!this.snapshot || this.phase !== "title") return;
    this.phase = "playing";
    this.hud.hideOverlay();
    this.hud.banner(`Floor ${this.snapshot.floor}`, this.snapshot.map.name);
    this.scene.startBgm();
    this.scene.playSound("se.message");
    this.render();
  }

  private play(command: GameCommand): void {
    if (!this.engine || this.phase !== "playing") return;
    const result = this.engine.dispatch(command);
    const snapshot = result.snapshot;
    this.snapshot = snapshot;
    this.scene.present(result.events, snapshot);
    if (result.events.some((event) => event.type === "FloorChanged")) this.hud.banner(`Floor ${snapshot.floor}`, snapshot.map.name);
    this.explainIgnored(result);
    if (snapshot.status !== "playing") {
      this.phase = "ended";
      this.modal = null;
      const record = updateBestRecord(snapshot);
      window.setTimeout(() => {
        if (this.snapshot === snapshot && this.phase === "ended") this.hud.showResult(snapshot, record);
      }, RESULT_DELAY_MS);
    }
    this.render();
  }

  private explainIgnored(result: GameCommandResult): void {
    const ignored = result.events.find((event) => event.type === "CommandIgnored");
    if (!ignored || ignored.type !== "CommandIgnored") return;
    const message = result.events.find((event) => event.type === "MessageAdded");
    if (message?.type === "MessageAdded") this.hud.toast(message.message.text);
    else if (ignored.reason === "no-item") this.hud.toast("That bag slot is empty.");
    else if (ignored.reason === "nothing-equipped") this.hud.toast("Nothing is equipped there.");
  }

  private render(): void {
    if (!this.snapshot) return;
    this.hud.render({ snapshot: this.snapshot, seed: this.seed, modal: this.modal, turnMode: this.turnMode, mapOpen: this.mapOpen });
  }

  private step(direction: Direction, turnOnly: boolean): void {
    this.play(turnOnly || this.turnMode ? { type: "Turn", direction } : { type: "MovePlayer", direction });
  }

  private onKey(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key.toLowerCase();
    if (this.phase === "title") {
      if (key === "enter" || key === " ") {
        event.preventDefault();
        this.beginRun();
      }
      return;
    }
    if (this.phase === "ended") {
      if (key === "enter" || key === " " || key === "r") {
        event.preventDefault();
        this.newRun(true);
      }
      return;
    }
    if (this.phase !== "playing") return;
    if (this.modal) {
      this.onModalKey(event, key);
      return;
    }
    const now = performance.now();
    if (event.repeat && now - this.lastKeyAt < KEY_REPEAT_MS) {
      event.preventDefault();
      return;
    }
    const direction = NUMPAD_DIRECTIONS[event.code] ?? KEY_DIRECTIONS[key];
    const digit = /^Digit([1-8])$/.exec(event.code);
    let handled = true;
    if (direction) this.step(direction, event.shiftKey);
    else if (digit) this.openItem({ kind: "bag", slot: Number(digit[1]) - 1 });
    else if (key === "f" || key === "j" || key === "enter" || event.code === "Numpad0") this.play({ type: "Attack" });
    else if (key === " " || key === "." || event.code === "Numpad5") this.play({ type: "Wait" });
    else if (key === "b" || key === "i") this.openModal({ view: "bag" });
    else if (key === "m") this.toggleMap();
    else if (key === "t") this.toggleTurnMode();
    else if (key === "?" || key === "h") this.openModal({ view: "help" });
    else if (key === "escape") this.openModal({ view: "menu" });
    else if (key === "r") this.armRestart(now);
    else handled = false;
    if (handled) {
      event.preventDefault();
      this.lastKeyAt = now;
    }
  }

  private onModalKey(event: KeyboardEvent, key: string): void {
    const modal = this.modal;
    if (!modal) return;
    const digit = /^Digit([1-8])$/.exec(event.code);
    if (key === "escape" || key === "backspace") {
      this.closeModal();
    } else if (digit && (modal.view === "item" || modal.view === "bag")) {
      this.openItem({ kind: "bag", slot: Number(digit[1]) - 1 }, modal.view === "bag" ? "bag" : modal.returnTo);
    } else if (modal.view === "item" && (key === "enter" || key === "u" || key === " ")) {
      this.useSelected();
    } else if (modal.view === "item" && (key === "x" || key === "delete")) {
      this.dropSelected();
    } else if ((modal.view === "bag" && (key === "b" || key === "i")) || (modal.view !== "item" && key === "enter")) {
      this.closeModal();
    } else {
      return;
    }
    event.preventDefault();
  }

  private onClick(event: MouseEvent): void {
    const target = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-action]");
    if (!target) return;
    const action = target.dataset.action;
    if (action === "start") this.beginRun();
    else if (action === "restart") this.newRun(true);
    else if (this.phase !== "playing") return;
    else if (action === "inspect-bag") this.openItem({ kind: "bag", slot: Number(target.dataset.slot) }, this.modal?.view === "bag" ? "bag" : undefined);
    else if (action === "inspect-equipment") {
      this.openItem({ kind: "equipment", slot: target.dataset.slot as EquipmentSlot }, this.modal?.view === "bag" ? "bag" : undefined);
    } else if (action === "use-item") this.useSelected();
    else if (action === "drop-item") this.dropSelected();
    else if (action === "close-modal") this.closeModal();
    else if (action === "modal-backdrop") {
      if (event.target === target) this.closeModal();
    } else if (action === "menu") this.openModal({ view: "menu" });
    else if (action === "help") this.openModal({ view: "help" });
    else if (action === "toggle-map") this.toggleMap();
  }

  private bindPad(): void {
    for (const button of document.querySelectorAll<HTMLButtonElement>("#pad button")) {
      let delay: number | undefined;
      let interval: number | undefined;
      const stop = () => {
        window.clearTimeout(delay);
        window.clearInterval(interval);
        button.classList.remove("pressed");
      };
      button.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        if (this.phase === "title") {
          this.beginRun();
          return;
        }
        if (this.phase !== "playing") return;
        stop();
        button.setPointerCapture(event.pointerId);
        button.classList.add("pressed");
        if (this.onPad(button)) {
          delay = window.setTimeout(() => {
            interval = window.setInterval(() => {
              if (this.phase !== "playing" || this.modal || !this.onPad(button)) stop();
            }, PAD_REPEAT_MS);
          }, PAD_REPEAT_DELAY_MS);
        }
      });
      for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) button.addEventListener(type, stop);
      button.addEventListener("contextmenu", (event) => event.preventDefault());
    }
  }

  /** Runs a touch control; returns whether holding it down should repeat it. */
  private onPad(button: HTMLButtonElement): boolean {
    if (this.modal) return false;
    const direction = button.dataset.dir as Direction | undefined;
    if (direction) {
      this.step(direction, false);
      return !this.turnMode;
    }
    switch (button.dataset.pad) {
      case "attack":
        this.play({ type: "Attack" });
        return true;
      case "wait":
        this.play({ type: "Wait" });
        return true;
      case "turn":
        this.toggleTurnMode();
        return false;
      case "bag":
        this.openModal({ view: "bag" });
        return false;
      default:
        return false;
    }
  }

  private openModal(modal: ModalState): void {
    if (this.phase !== "playing") return;
    this.modal = modal;
    this.render();
  }

  private openItem(source: ItemSource, returnTo?: "bag"): void {
    if (source.kind === "bag" && !this.snapshot?.inventory[source.slot]) {
      this.hud.toast(`Bag slot ${source.slot + 1} is empty.`);
      return;
    }
    this.openModal({ view: "item", source, ...(returnTo ? { returnTo } : {}) });
  }

  private closeModal(): void {
    this.modal = this.modal?.view === "item" && this.modal.returnTo === "bag" ? { view: "bag" } : null;
    this.render();
  }

  private useSelected(): void {
    const modal = this.modal;
    if (modal?.view !== "item") return;
    const { source } = modal;
    if (source.kind === "equipment" && !this.snapshot?.equipment[source.slot]) {
      this.closeModal();
      return;
    }
    this.modal = modal.returnTo === "bag" ? { view: "bag" } : null;
    this.play(source.kind === "bag" ? { type: "UseItem", slot: source.slot } : { type: "Unequip", slot: source.slot });
  }

  private dropSelected(): void {
    const modal = this.modal;
    if (modal?.view !== "item" || modal.source.kind !== "bag") return;
    this.modal = modal.returnTo === "bag" ? { view: "bag" } : null;
    this.play({ type: "DropItem", slot: modal.source.slot });
  }

  private toggleTurnMode(): void {
    this.turnMode = !this.turnMode;
    this.hud.toast(this.turnMode ? "Turn lock on: directions turn you without moving." : "Turn lock off: directions move you.");
    this.render();
  }

  private toggleMap(): void {
    this.mapOpen = !this.mapOpen;
    this.render();
  }

  private armRestart(now: number): void {
    if (now - this.restartArmedAt < RESTART_CONFIRM_MS) {
      this.restartArmedAt = Number.NEGATIVE_INFINITY;
      this.newRun(true);
      return;
    }
    this.restartArmedAt = now;
    this.hud.toast("Press R again to start a new dungeon.");
  }
}

function cssSize(element: HTMLElement): { width: number; height: number } {
  const rect = element.getBoundingClientRect();
  return { width: Math.floor(rect.width), height: Math.floor(rect.height) };
}

function pixelRatio(): number {
  return Math.min(3, Math.max(1, window.devicePixelRatio || 1));
}

function readBestRecord(): BestRecord | undefined {
  try {
    const stored = localStorage.getItem(BEST_RECORD_KEY);
    return stored ? (JSON.parse(stored) as BestRecord) : undefined;
  } catch {
    return undefined;
  }
}

function updateBestRecord(snapshot: GameSnapshot): BestRecord {
  const previous = readBestRecord();
  const won = snapshot.status === "won";
  const record: BestRecord = {
    deepestFloor: Math.max(previous?.deepestFloor ?? 0, snapshot.floor),
    highestLevel: Math.max(previous?.highestLevel ?? 0, snapshot.progress.level),
    clears: (previous?.clears ?? 0) + (won ? 1 : 0),
    fastestClear: won ? Math.min(previous?.fastestClear ?? Number.POSITIVE_INFINITY, snapshot.turn) : previous?.fastestClear,
  };
  try {
    localStorage.setItem(BEST_RECORD_KEY, JSON.stringify(record));
  } catch {
    // Best records are a convenience; play continues without storage.
  }
  return record;
}

async function loadContent(): Promise<LoadedGameContent> {
  const [defaultText, overrideText] = await Promise.all([fetchText(defaultWorkbook.url, true), fetchText(overrideWorkbook.url, false)]);
  const defaults: WorkbookSource = { text: defaultText ?? "", source: defaultWorkbook.source, baseUrl: defaultWorkbook.baseUrl };
  const override: WorkbookSource | undefined =
    overrideText === undefined ? undefined : { text: overrideText, source: overrideWorkbook.source, baseUrl: overrideWorkbook.baseUrl };
  return loadGameContent(defaults, override);
}

async function fetchText(url: string, required: boolean): Promise<string | undefined> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    if (!required && response.status === 404) return undefined;
    throw new Error(`Could not load ${url} (HTTP ${response.status}).`);
  }
  return response.text();
}

function logWorkbookReport(report: WorkbookReport): void {
  const overrides = report.overrides.length > 0 ? `: ${report.overrides.join(", ")}` : "";
  console.info(`[workbook] ${report.overrides.length} override(s) in use${overrides}.`);
  for (const fallback of report.fallbacks) {
    for (const issue of fallback.issues) console.warn(`[workbook] ${fallback.id} uses default data. ${formatWorkbookIssue(issue)}`);
  }
  for (const issue of report.warnings) console.warn(`[workbook] ${formatWorkbookIssue(issue)}`);
}

function renderStartupError(error: unknown): void {
  const app = document.querySelector("#app");
  if (!app) return;
  const panel = document.createElement("main");
  panel.className = "startup-error";
  const heading = document.createElement("h1");
  heading.textContent = "Game data could not be loaded";
  const help = document.createElement("p");
  help.textContent = "Fix the problems below and save the workbook. The development server reloads the page automatically.";
  const details = document.createElement("pre");
  details.textContent = error instanceof Error ? error.message : String(error);
  panel.append(heading, help, details);
  app.replaceChildren(panel);
}

void loadContent()
  .then((content) => {
    logWorkbookReport(content.report);
    const root = document.querySelector<HTMLElement>("#app");
    if (!root) throw new Error("The page has no #app element.");
    new GameApp(content, root).start();
  })
  .catch((error: unknown) => renderStartupError(error));
