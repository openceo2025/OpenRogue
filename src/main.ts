import Phaser from "phaser";
import { loadGameContent, type LoadedGameContent } from "./core/content";
import { decompressWorkbook } from "./decompress";
import { GameEngine } from "./core/GameEngine";
import { trialSeed, trialStart } from "./ui/trialStart";
import { DIRECTION_DELTAS, directionToward, positionsEqual } from "./core/geometry";
import { chartPoint } from "./ui/chart";
import { contacts, nextTarget } from "./ui/field";
import { cycle, knownRoute, landmarks, remainingRoute, routeWarning, tapRoute } from "./ui/route";
import { dashDirection, enemyInSight, interrupts, keepResting, restRefusal } from "./core/autoMove";
import { encodeCommand } from "./core/commandCode";
import { validNickname, ENGINE_VERSION, type GameCommand, type GameCommandResult } from "./core/gameProtocol";
import { restoreRun, RunCatalogs } from "./ui/runCatalog";
import type { Direction, GameSnapshot, Position } from "./core/types";
import { formatWorkbookIssue, type WorkbookReport, type WorkbookSource } from "./core/workbook/resolve";
import { RogueScene, VIEW_COLUMNS, VIEW_ROWS } from "./scene/RogueScene";
import { ArtLibrary } from "./ui/art";
import { DirectionKeys } from "./ui/directionKeys";
import { CombatKeys } from "./ui/combatKeys";
import { ACTIONS, DEFAULT_KEYS, cancelKey, confirmKey, fieldKey, keyDirection, rebind, type KeyAction } from "./ui/keyBindings";
import { activate, isTyping, moveFocus, pageScroll, selectDefault, tabWithin } from "./ui/keyboardFocus";
import { BestRecords } from "./ui/bestRecords";
import { nearDoor } from "./ui/marketField";
import { showEffects, showEntry } from "./ui/guide";
import { priceTag } from "./core/market";
import { adjacentPeople, interlocutor, actorAction, arrivalName, nearCache, neighbors, startingHeroes } from "./ui/kingdom";
import { Hud, type ModalState, type TitleScenario } from "./ui/hud";
import { isPointerClick, MapControl, slideDirection, type PanelTouch } from "./ui/mapControl";
import { BagDrag } from "./ui/bagDrag";
import { changesItem } from "./core/storage";
import { bagItem, capacity, underfoot } from "./core/inventory";
import {
  aimGuide, aimedEffect, canTarget, dropCommand, fuseCommand, toolCommand, mergeDestination, itemLocation, quickShot, readSource, sourceItem, targeted, dragOperation, useCommand,
  type ItemSource, type Targeting, type ThrowAim,
} from "./ui/bagActions";
import { DEFAULT_SETTINGS, loadSettings, saveSettings, speedScale, type Settings } from "./ui/settings";
import { SuspendStore, type RunIdentity, type RunSummary, type StoredRun } from "./ui/suspend";
import type { StudioSources, Trial } from "./core/studio";
import {isArrow,padFocus,PAD_EVENT,startPad,steerFocus,type PadKey} from "./ui/pad";
import type { Studio } from "./ui/studio";
import "./styles.css";
import "./ui/bag.css";
import "./ui/studioEntry.css";
import "./ui/folio.css";
import "./ui/keyboard.css";

const KEY_REPEAT_MS = 110;
const KEY_HOLD_DELAY_MS = 240;
const PAD_REPEAT_DELAY_MS = 260;
/** The stairs question waits for the step onto the stairs to finish playing. */
const STAIRS_PROMPT_DELAY_MS = 180;
const RESULT_DELAY_MS = 1100;
/** A dash plays this many times faster than walking, one step per DASH_STEP_MS at normal speed. */
const DASH_PACE = 2;
const DASH_STEP_MS = 70;
/** Holding the wait button this long starts resting. */
const WAIT_HOLD_MS = 300;
const SCENARIO_KEY = "open-rogue.scenario";

// Relative to the page, so the game also runs from a subfolder such as a GitHub Pages project site.
const defaultWorkbook = { url: "content/default/default.fods", source: "default.fods", baseUrl: "content/default/" };
const overrideWorkbook = { url: "content/override/override.fods", source: "override.fods", baseUrl: "content/override/" };

type Phase = "blocked" | "loading" | "title" | "playing" | "ended";

type SessionMode =
  | { studio: (id?:string) => void; studioOpen: () => boolean }
  | { trial: Pick<Trial,"seed"|"scenario">; quick?: boolean; hero?: number; at?: string; leave: () => void };

/** Connects the engine, the Phaser play surface, and the HTML interface, and turns keys, clicks, and touches into commands. */
class GameApp {
  private engine?: GameEngine;
  private snapshot?: GameSnapshot;
  private seed = 0;
  private phase: Phase = "loading";
  private modal: ModalState | null = null;
  private turnMode = false;
  private settings: Settings = loadSettings();
  private mapControl?: MapControl;
  private drag?: BagDrag;
  private aim?: ThrowAim;
  /** Toggle for the fixed pad, direction keys and gamepad. */
  private dashArmed = false;
  /** A dash, a planned walk or a rest in progress, which sends its next command when the timer fires. */
  private auto?: { kind: "dash" | "route"; timer: number } | { kind: "rest"; timer: number; fromHp: number };
  private heldTarget?: string;
  private heldStep?: string;
  private lastKeyAt = Number.NEGATIVE_INFINITY;
  private shiftHeld = false;
  private usingControls = false;
  private fromMenu = false;
  private readonly combatKeys = new CombatKeys({
    attack: repeat => this.keyboardAttack(repeat),
    toggleDash: () => this.turnMode ? this.toggleTurnMode() : this.toggleDash(true),
    beginRest: () => this.holdWait(true),
    endRest: () => { if (this.auto?.kind === "rest") this.stopAuto(); },
  }, WAIT_HOLD_MS, KEY_REPEAT_MS);
  private readonly directionKeys = new DirectionKeys(
    { chordMs: this.settings.keyChordMs, repeatDelayMs: KEY_HOLD_DELAY_MS, repeatMs: KEY_REPEAT_MS },
    (direction) => this.keyStep(direction),
  );
  /** The scenarios offered on the title screen: the start scenario, then every listed scenario by number. */
  private readonly offered: string[];
  private readonly libraryIds: string[];
  /** The scenario chosen on the title screen, and the one being played. */
  private scenarioId: string;
  private readonly suspends: SuspendStore;
  private readonly listeners = new AbortController();
  private sizeObserver?: ResizeObserver;
  private readonly records: BestRecords;
  private saving?: StoredRun;
  private stored?: StoredRun;
  private retrySave?: () => void;
  private confirmingDiscard = false;
  private readonly catalogs: RunCatalogs;
  private readonly hud: Hud;
  private readonly library: ArtLibrary;
  private scene!: RogueScene;
  private recovering = false;
  private game?: Phaser.Game;

  constructor(
    private readonly content: LoadedGameContent,
    private readonly root: HTMLElement,
    private readonly mode: SessionMode,
  ) {
    const { pack, scenarios } = content.catalog;
    this.catalogs = new RunCatalogs(content.catalog);
    const listed = [...scenarios.values()].filter((scenario) => scenario.listed && scenario.id !== pack.entryScenarioId);
    this.offered = [pack.entryScenarioId, ...listed.map((scenario) => scenario.id).sort()];
    const trial = "trial" in mode;
    const main = this.offered.find(id=>scenarios.get(id)?.floors[0].court);
    if (main && !content.report.overrides.includes("game")) {
      this.offered.splice(this.offered.indexOf(main),1);
      this.offered.unshift(main);
    }
    this.libraryIds = main ? [...scenarios.keys()].filter(id=>!this.offered.includes(id)) : [];
    this.scenarioId = trial ? mode.trial.scenario ?? pack.entryScenarioId : openingScenario([...this.offered,...this.libraryIds]);
    // The trial shares rules, not history. Even if a built-in scenario is tried, no record or save slot is opened.
    this.suspends = new SuspendStore(trial ? null : undefined);
    this.records = new BestRecords(pack.entryScenarioId, trial ? null : undefined);
    this.library = new ArtLibrary(pack);
    this.hud = new Hud(root, { library: this.library, enemies: content.catalog.entities, catalog: content.catalog, trial, quick:trial && mode.quick });
    document.title = pack.title;
  }

  start(): void {
    const progress = document.getElementById("boot-step");
    if (progress) progress.textContent = "絵と音を準備しています…";
    this.hud.mount();
    this.hud.setWorkbook(this.content.report, []);
    // The phone layout reserves exactly the view's shape for the play area.
    document.documentElement.style.setProperty("--view-columns", String(VIEW_COLUMNS));
    document.documentElement.style.setProperty("--view-rows", String(VIEW_ROWS));
    const surface = this.hud.gameRoot;
    const lost = (event: Event) => {
      if (event.target === this.game?.canvas) this.recoverSurface();
    };
    const capture = { capture: true, signal: this.listeners.signal };
    surface.addEventListener("webglcontextlost", lost, capture);
    surface.addEventListener("contextlost", lost, capture);
    // Pixel art needs no GPU-only effects. Avoid allocating a WebGL context on small screens.
    this.mountSurface(this.hud.compact.matches);
    this.sizeObserver = new ResizeObserver(() => this.resize());
    this.sizeObserver.observe(this.hud.stage);
    const life = { signal: this.listeners.signal };
    window.addEventListener("resize", () => this.hud.repaintTitle(), life);
    this.hud.compact.addEventListener("change", () => this.render(), life);
    window.addEventListener("storage", ({ key, oldValue, newValue }) => {
      // Ending a run removes its slot first, then writes the record. Both affect the picker,
      // even when the player has a different dungeon selected in this tab.
      const record = key !== null && BestRecords.isStorageKey(key);
      if (key === null || record || key.startsWith("open-rogue.run.")) {
        this.checkStorage(record || oldValue === null || newValue === null);
      }
    }, life);
    window.addEventListener("pageshow", event => this.checkStorage(event.persisted), life);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.cancelInput();
      else this.checkStorage();
    }, life);
    window.addEventListener("keydown", (event) => this.onKey(event), life);
    window.addEventListener(PAD_EVENT,event=>this.onGamepad((event as CustomEvent<PadKey>).detail),life);
    window.addEventListener("keyup", (event) => this.onKeyUp(event), life);
    window.addEventListener("blur", () => this.cancelInput(), life);
    window.addEventListener("pagehide", () => this.cancelInput(), life);
    window.addEventListener("resize", () => this.cancelInput(), life);
    // During travel even a touch outside the pad must stop the walk, not trigger another action.
    // The listeners stay on this game's root so the workshop's own screens never reach them.
    let stoppingTravel = false;
    this.root.addEventListener("pointerdown", (event) => {
      this.root.classList.remove("using-keys", "using-pad");
      this.root.querySelectorAll(".using-pad").forEach(node => node.classList.remove("using-pad"));
      if (this.combatKeys.resting) this.stopAuto();
      this.resetKeys();
      stoppingTravel = this.auto?.kind === "route";
      if (!stoppingTravel) return;
      this.stopAuto();
      event.preventDefault();
      event.stopPropagation();
    }, { capture: true, signal: this.listeners.signal });
    this.root.addEventListener("click", (event) => {
      // Preventing pointerdown alone doesn't cancel a synthesized click on a button.
      if (!stoppingTravel || !isPointerClick(event)) this.onClick(event);
      stoppingTravel = false;
    }, life);
    this.root.addEventListener("input", (event) => this.onSettingInput(event), life);
    this.root.addEventListener("change", (event) => {
      if (event.target instanceof HTMLSelectElement && event.target.id==="anthology") {
        if (event.target.value) this.selectScenario(event.target.value);
        return;
      }
      this.onSettingInput(event);
    }, life);
    this.bindMapTouch();
    this.bindBagDrag();
    this.applySettings(this.settings);
  }

  private mountSurface(canvas: boolean): void {
    const scene = new RogueScene(this.content.catalog.pack, this.library, {
      ready: () => { if (scene === this.scene) this.onSceneReady(); },
      assetNotes: (notes) => { if (scene === this.scene) this.hud.setWorkbook(this.content.report, notes); },
    });
    this.scene = scene;
    const view = this.fitView();
    this.game = new Phaser.Game({
      type: canvas ? Phaser.CANVAS : Phaser.AUTO,
      parent: this.hud.gameRoot,
      backgroundColor: "#06070b",
      // Workbook strips choose NEAREST individually. Keep text interpolation smooth.
      pixelArt: false,
      antialias: true,
      antialiasGL: false,
      roundPixels: true,
      scale: {
        mode: Phaser.Scale.NONE,
        width: view?.deviceWidth ?? 1,
        height: view?.deviceHeight ?? 1,
        zoom: 1 / (view?.ratio ?? 1),
      },
      input: { keyboard: false, mouse: false, touch: false, gamepad: false },
      scene: this.scene,
    });
  }

  /** A phone may drop its graphics context in the background. Rebuild just the display,
   * including for unsaved workshop trials. Never replay a command or start another run. */
  private recoverSurface(): void {
    if (this.recovering || this.listeners.signal.aborted) return;
    this.cancelInput();
    this.cancelAim(false);
    this.recovering = true;
    this.root.inert = true;
    this.root.classList.add("recovering");
    this.game?.destroy(true);
    this.hud.gameRoot.replaceChildren();
    this.mountSurface(true);
    this.scene.setPace(this.pace());
    this.scene.setVolumes(this.settings.musicVolume / 100, this.settings.effectsVolume / 100);
    this.scene.setLighting(this.settings.lighting);
  }

  private resetKeys(): void {
    this.usingControls = this.shiftHeld = false;
    this.root.classList.remove("diagonal-only");
    this.combatKeys.reset();
    this.directionKeys.reset();
    this.heldStep = this.heldTarget = undefined;
  }

  private cancelInput(): void {
    this.mapControl?.cancel();
    this.drag?.cancel();
    this.resetKeys();
    this.stopAuto();
  }

  destroy(): void {
    this.listeners.abort();
    this.sizeObserver?.disconnect();
    this.resetKeys();
    this.stopAuto();
    this.phase = "loading";
    this.snapshot = undefined;
    this.game?.destroy(true);
  }

  private onSceneReady(): void {
    if (this.listeners.signal.aborted) return;
    this.recovering = false;
    this.root.classList.remove("recovering");
    this.root.inert = false;
    this.resize();
    if (this.snapshot) {
      this.scene.showFloor(this.snapshot);
      if (this.phase === "playing") this.scene.startBgm();
      this.render();
    } else this.newRun("trial" in this.mode);
    document.getElementById("boot-screen")?.remove();
  }

  private resize(): void {
    if (!this.game) return;
    const view = this.fitView();
    if (!view) return;
    // Resize first: Phaser only restyles the canvas to the new size when the zoom is set.
    this.game.scale.resize(view.deviceWidth, view.deviceHeight);
    this.game.scale.setZoom(1 / view.ratio);
    if (this.phase !== "loading" && !this.recovering) this.scene.applyViewport(view.tilePixels);
  }

  /**
   * Sizes the play view to exactly VIEW_COLUMNS × VIEW_ROWS tiles, as large as the stage allows, so the
   * screen size changes only how big the dungeon looks, never how much of it is visible.
   */
  private fitView(): ViewSize | undefined {
    const { width, height } = cssSize(this.hud.stage);
    if (width === 0 || height === 0) return undefined;
    const ratio = pixelRatio();
    const fit = Math.max(1, Math.floor(Math.min((width * ratio) / VIEW_COLUMNS, (height * ratio) / VIEW_ROWS)));
    // Whole multiples of 16 device pixels draw every art pixel the same size; give that up when it would waste much of the screen.
    const snapped = Math.floor(fit / 16) * 16;
    const tilePixels = snapped >= fit * 0.93 ? snapped : fit;
    const view: ViewSize = { ratio, tilePixels, deviceWidth: tilePixels * VIEW_COLUMNS, deviceHeight: tilePixels * VIEW_ROWS };
    const root = this.hud.gameRoot;
    root.style.width = `${view.deviceWidth / ratio}px`;
    root.style.height = `${view.deviceHeight / ratio}px`;
    return view;
  }

  /** The first run uses the seed from a ?seed= URL parameter when there is one, so a dungeon can be replayed. */
  private nextSeed(): number {
    if ("trial" in this.mode) return this.mode.trial.seed;
    const requested = new URLSearchParams(window.location.search).get("seed");
    if (!this.engine && requested !== null && /^\d{1,10}$/.test(requested) && Number(requested) <= 0xffffffff) {
      return Number(requested);
    }
    return crypto.getRandomValues(new Uint32Array(1))[0];
  }

  private firstPicture=new URLSearchParams(window.location.search).get("portrait");
  private firstAtlas=new URLSearchParams(window.location.search).get("atlas")==="1";
  private firstItems=new URLSearchParams(window.location.search).get("items");

  private newRun(skipTitle: boolean): void {
    const { catalog } = this.content;
    this.seed = this.nextSeed();
    this.cancelInput();
    this.aim = undefined;
    this.dashArmed = false;
    // The title phase first, so showing the floor also fits the view to the screen.
    this.phase = "title";
    if (!this.recovering) this.scene.stopBgm();
    this.show(new GameEngine(catalog, this.scenarioId, { seed: this.seed }));
    this.modal = null;
    this.turnMode = false;
    this.saving = undefined;
    this.retrySave = undefined;
    this.stored = "trial" in this.mode ? undefined : this.suspends.load(this.scenarioId);
    this.confirmingDiscard = false;
    this.render();
    if (skipTitle) this.beginRun();
    else {
      this.showTitle();
      if (this.firstPicture && !("studioOpen" in this.mode && this.mode.studioOpen())) {
        this.openModal({view:"guide",fromTitle:true});
        showEntry(this.root,this.firstPicture);
        this.firstPicture=null;
      } else if (this.firstAtlas) {
        this.firstAtlas=false;
        this.openModal({view:"guide",fromTitle:true});
        this.root.querySelector<HTMLButtonElement>("[data-atlas]")?.click();
      } else if(this.firstItems) {
        this.openModal({view:"guide",fromTitle:true});
        if (this.firstItems!=="1") showEffects(this.root,this.firstItems);
        this.firstItems=null;
      }
    }
  }

  /** Shows an engine's run behind the title screen or in play. */
  private show(engine: GameEngine): void {
    this.engine = engine;
    this.snapshot = engine.snapshot();
    // Some workbooks include the default scenario after the title. Reflect the active
    // scenario there so a phone's tab switcher doesn't mislabel a different adventure.
    const { pack, scenarios } = this.content.catalog;
    const suffix = "：" + scenarios.get(pack.entryScenarioId)?.name;
    document.title = pack.title.endsWith(suffix)
      ? pack.title.slice(0, -suffix.length) + "：" + this.snapshot.scenarioName
      : pack.title;
    this.hud.setGoalTile(this.content.catalog.scenarios.get(this.scenarioId)?.goalTileId ?? "");
    if (!this.recovering) this.scene.showFloor(this.snapshot);
    this.resize();
  }

  private showTitle(): void {
    if (!this.snapshot) return;
    const stored = this.stored;
    this.hud.showTitle({
      snapshot: this.snapshot,
      best: this.records.read(this.scenarioId),
      resume: stored && { summary: stored.summary, playable: this.isPlayable(stored), confirming: this.confirmingDiscard },
      scenarios: this.offered.length > 1 ? this.offered.map((id) => this.titleScenario(id)) : [],
      selectedId: this.scenarioId,
      extras:this.libraryIds.map(id=>this.content.catalog.scenarios.get(id)!),
      storedExtras:this.suspends.storedScenarios(this.libraryIds),
    });
  }

  private titleScenario(id: string): TitleScenario {
    const scenario = this.content.catalog.scenarios.get(id);
    const stored = id === this.scenarioId ? this.stored : this.suspends.load(id);
    return {
      id,
      name: scenario?.name ?? id,
      floorCount: scenario?.floors.length ?? 0,
      suspended: stored !== undefined && this.isPlayable(stored),
      best: this.records.read(id),
    };
  }

  /** Chooses another scenario on the title screen, keeping the seed, and remembers the choice. */
  private selectScenario(id: string): void {
    if (this.phase !== "title" || this.confirmingDiscard || id === this.scenarioId || (!this.offered.includes(id) && !this.libraryIds.includes(id))) return;
    this.scenarioId = id;
    rememberScenario(id);
    const url = new URL(location.href);
    if (url.searchParams.has("scenario")) {
      url.searchParams.set("scenario", String(Number(id.slice(-3))));
      try { history.replaceState(history.state, "", url); } catch { /* A file-based preview can restrict URL changes. */ }
    }
    this.show(new GameEngine(this.content.catalog, id, { seed: this.seed }));
    this.stored = this.suspends.load(id);
    this.render();
    this.showTitle();
  }

  private moveSelection(step: number): void {
    const index = this.offered.indexOf(this.scenarioId) + step;
    if (index >= 0 && index < this.offered.length) this.selectScenario(this.offered[index]);
  }

  /** Explicit suspension writes the latest summary and verifies the same slot before leaving. */
  private toTitle(): void {
    if ("trial" in this.mode) {
      this.mode.leave();
      return;
    }
    if (this.phase !== "playing" && this.phase !== "ended") return;
    if (this.phase === "playing" && this.saving && this.snapshot) {
      const result = this.suspends.save(this.saving, this.saving.tokens, summaryOf(this.snapshot), this.saving);
      if (result.status === "conflict") return this.staleTab();
      if (result.status === "failed") {
        this.blockSave(() => this.toTitle());
        return;
      }
    }
    this.newRun(false);
  }

  private titleDefault(): void {
    if (this.confirmingDiscard) return;
    if (this.stored && this.isPlayable(this.stored)) void this.continueRun();
    else this.askDiscard();
  }

  private isPlayable(run: StoredRun): boolean {
    return !run.damaged && !!this.catalogs.forSave(run);
  }

  private identity(seed: number, hash = this.catalogs.current.hash): RunIdentity {
    return { scenarioId: this.scenarioId, seed, engineVersion: ENGINE_VERSION, contentHash: hash };
  }

  private staleTab(): void {
    this.newRun(false);
    this.hud.showTitleNotice("別の画面で冒険が更新されました。最新の記録を読み直しました。");
  }

  private checkStorage(refreshList = false): void {
    if ("trial" in this.mode || ("studioOpen" in this.mode && this.mode.studioOpen())) return;
    if (this.phase === "playing" && this.saving && this.suspends.check(this.scenarioId, this.saving) === "conflict") {
      this.staleTab();
    } else if (this.phase === "title") {
      const next = this.suspends.load(this.scenarioId);
      const changed = next?.raw !== this.stored?.raw || next?.legacyTail !== this.stored?.legacyTail;
      if (changed) {
        this.stored = next;
        this.confirmingDiscard = false;
      }
      if (changed || refreshList) this.showTitle();
    }
  }

  /** The action is already applied in memory. Retry persistence only, without issuing it twice. */
  private blockSave(retry: () => void): void {
    const phase = this.phase;
    this.phase = "blocked";
    this.cancelInput();
    this.modal = null;
    this.render();
    this.retrySave = () => {
      this.retrySave = undefined;
      this.phase = phase;
      this.hud.hideOverlay();
      retry();
    };
    this.hud.showSaveError(phase === "title", !this.stored);
  }

  private beginRun(heroNo?:number): void {
    if (!this.snapshot || !this.engine || this.phase !== "title") return;
    if ("trial" in this.mode) {
      const preview = this.mode.quick && this.mode.at &&
        trialStart(this.content.catalog,this.scenarioId,this.seed,this.mode.hero,this.mode.at);
      if (preview) this.show(preview);
      else if (this.mode.quick && this.mode.hero && this.snapshot.journey?.area.court) {
        this.engine.dispatch({type:"ChooseHero",no:this.mode.hero});
        this.show(this.engine);
      }
      this.enterRun();
      if(this.snapshot.journey?.area.court) this.greetKing();
      return;
    }
    if (this.stored && !this.confirmingDiscard) return this.askDiscard();
    if (!heroNo && this.snapshot.journey?.area.court) {
      const first = startingHeroes(this.content.catalog)[0];
      if (first) {
        const no=this.snapshot.journey.hero ?? Number(first.id.slice(-3));
        this.openModal({view:"career",no});
        return;
      }
    }
    const selected=heroNo ? new GameEngine(this.content.catalog,this.scenarioId,{seed:this.seed}) : this.engine;
    const choice=heroNo ? selected.dispatch({type:"ChooseHero",no:heroNo}) : undefined;
    const result = this.suspends.save(this.identity(this.seed), choice ? encodeCommand(choice.command) : "",
      summaryOf(choice?.snapshot ?? this.snapshot), this.stored);
    if (result.status === "conflict") return this.staleTab();
    if (result.status !== "saved") return this.blockSave(() => this.beginRun(heroNo));
    if (choice) this.show(selected);
    this.saving = result.run;
    this.stored = undefined;
    this.enterRun();
    this.greetKing();
  }

  private greetKing() {
    if(!this.snapshot)return;
    const king=neighbors(this.snapshot).find(({index})=>this.snapshot?.journey?.local[index].role==="king");
    if (king && this.snapshot.journey?.area.court) this.talk(king.index);
  }

  private async continueRun(): Promise<void> {
    const stored = this.stored;
    if (!stored || stored.damaged || this.phase !== "title") return;
    const source = this.catalogs.forSave(stored);
    if (!source) return;
    this.phase = "loading";
    this.hud.showRestoreProgress(0);
    let engine: GameEngine;
    try {
      engine = await restoreRun(source.catalog, stored, percent => this.hud.showRestoreProgress(percent));
    } catch {
      this.phase = "title";
      this.stored = { ...stored, damaged: true };
      this.showTitle();
      this.hud.showTitleNotice("行動記録を確認できません。元のセーブは残しています。");
      return;
    }
    if (this.listeners.signal.aborted) return;
    this.phase = "title";
    const identity = { ...this.identity(stored.seed, source.hash), prior: engine.priorRules() };
    const result = this.suspends.save(identity, stored.tokens, summaryOf(engine.snapshot()), stored);
    if (result.status === "conflict") return this.staleTab();
    if (result.status !== "saved") return this.blockSave(() => void this.continueRun());
    this.show(engine);
    this.seed = stored.seed;
    this.saving = result.run;
    this.stored = undefined;
    this.enterRun();
  }

  private enterRun(): void {
    if (!this.snapshot) return;
    this.confirmingDiscard = false;
    if (!("trial" in this.mode)) rememberScenario(this.scenarioId);
    this.phase = "playing";
    this.hud.hideOverlay();
    this.hud.banner(arrivalName(this.snapshot),"");
    if (!this.recovering) {
      this.scene.startBgm();
      this.scene.playSound("se.message");
    }
    this.render();
    if ("trial" in this.mode) this.hud.toast(this.mode.quick ? "試遊中です。本編のセーブと記録は変わりません。" : this.mode.trial.scenario
      ? "工房の試遊：この冒険は通常のセーブに残りません。"
      : "工房の試遊：上の敵を向いて攻撃。道具は左下です。");
  }

  /** Dispatch one command and persist its result before presentation. */
  private play(command: GameCommand, options: { render?: boolean } = {}): GameCommandResult | undefined {
    if (!this.engine || this.recovering || this.phase !== "playing") return undefined;
    // A separate keyboard or gamepad action must not leave a drag pointing at a different item.
    this.drag?.cancel();
    const result = this.engine.dispatch(command);
    return this.commitAction(result, options.render !== false);
  }

  /** Commit or retire the single save synchronously, before showing the action or a death animation. */
  private commitAction(result: GameCommandResult, render: boolean): GameCommandResult | undefined {
    const saving = this.saving;
    if (saving) {
      const saved = result.snapshot.status === "playing"
        ? this.suspends.save(saving, saving.tokens + encodeCommand(result.command), summaryOf(result.snapshot), saving)
        : { status: this.suspends.finish(saving) };
      if (saved.status === "conflict") {
        this.staleTab();
        return undefined;
      }
      if (saved.status === "failed") {
        this.blockSave(() => this.commitAction(result, true));
        return undefined;
      }
      this.saving = saved.status === "saved" ? saved.run : undefined;
    }
    const { snapshot } = result;
    this.hud.trackGround(this.snapshot, snapshot, result.events);
    const learned = result.events.filter(event=>event.type==="ItemIdentified");
    if (learned.length && !(result.command.type==="Visit" && result.command.action==="appraise"))
      this.hud.reveal(learned.map(e=>e.from+"は「"+e.name+"」だった。").join("　"));
    this.snapshot = snapshot;
    this.scene.present(result.events, snapshot, result.command.type === "Wait");
    if (result.events.some((event) => event.type === "FloorChanged")) {
      this.hud.banner(arrivalName(snapshot),snapshot.journey?.area.story ?? "");
    }
    const stairs = result.events.find((event) => event.type === "StairsReached");
    if (snapshot.onStairs && snapshot.status === "playing" && !snapshot.journey?.bossId &&
        (stairs || result.events.some(event => event.type === "ActorDefeated"))) {
      this.onStairsReached(snapshot.player.position);
    }
    this.explainIgnored(result);
    if (snapshot.status !== "playing") {
      this.phase = "ended";
      this.cancelInput();
      this.modal = null;
      const record = this.records.update(this.scenarioId, snapshot);
      window.setTimeout(() => {
        if (this.snapshot === snapshot && this.phase === "ended") this.hud.showResult(snapshot, record, this.scenarioId);
      }, result.events.some(event => event.type === "TurnPassed") ? 1600 : RESULT_DELAY_MS);
    }
    if (render) this.render();
    return result;
  }

  private goalTileId(): string {
    return this.content.catalog.scenarios.get(this.scenarioId)?.goalTileId ?? "";
  }

  private pace(): number {
    return speedScale(this.settings.animationSpeed);
  }

  /** A running preference lasts until toggled off, even after opening a bag or hitting a wall. */
  private toggleDash(announce: boolean): void {
    if (this.phase !== "playing" || this.modal) return;
    this.stopAuto();
    this.dashArmed = !this.dashArmed;
    if (announce) this.hud.toast(this.dashArmed ? "走る ON · 矢印でダッシュ" : "走る OFF · 矢印で一歩");
    this.render();
  }

  private startDash(direction: Direction): void {
    this.stopAuto();
    if (this.phase !== "playing" || this.modal) {
      this.render();
      return;
    }
    if (this.snapshot?.player.statuses?.confuse) {
      this.hud.toast(routeWarning(this.snapshot)!);
      return;
    }
    this.scene.setPace(this.pace() * DASH_PACE);
    this.dashStep(direction, 0);
  }

  /** Takes one step of a dash and schedules the next unless the dash stops (see dashDirection). */
  private dashStep(direction: Direction, steps: number): void {
    this.auto = undefined;
    const before = this.snapshot;
    const result = before && this.play({ type: "MovePlayer", direction });
    const next = result && this.phase === "playing" && !this.modal ? dashDirection(before, result, direction, this.goalTileId(), steps + 1) : undefined;
    if (!next) {
      this.scene.setPace(this.pace());
      return;
    }
    this.auto = { kind: "dash", timer: window.setTimeout(() => this.dashStep(next, steps + 1), DASH_STEP_MS / this.pace()) };
  }

  private holdWait(explicit = false): void {
    if (this.phase !== "playing" || this.modal || this.auto || this.aim || !this.snapshot) return;
    const stats = this.snapshot.player.stats;
    const full = !!stats && stats.hp >= stats.maxHp && explicit;
    // An enemy in sight or a depleted food gauge always prevents auto-repeat.
    if (!stats || restRefusal(this.snapshot, full)) this.play({ type: "Wait" });
    else this.restStep(0, stats.hp, full);
  }

  private restStep(turns: number, fromHp: number, full: boolean): void {
    this.auto = undefined;
    const result = this.play({ type: "Wait" }, { render: false });
    if (!result) return;
    if (this.phase === "playing" && !this.modal && keepResting(result, turns + 1, full)) {
      const delay = this.dashArmed ? 48 : 136;
      this.auto = { kind: "rest", fromHp, timer: window.setTimeout(() => this.restStep(turns + 1, fromHp, full), delay / this.pace()) };
    } else this.finishRest(fromHp);
    this.render();
  }

  private finishRest(fromHp: number): void {
    const recovered = (this.snapshot?.player.stats?.hp ?? 0) - fromHp;
    if (this.phase === "playing" && recovered > 0) this.hud.toast(`足踏みで HP +${recovered}`);
  }

  private openRoute(): void {
    const snapshot = this.snapshot;
    if (!snapshot || this.phase !== "playing") return;
    const { stairs, items } = landmarks(snapshot, this.goalTileId());
    this.openModal({ view: "route", cursor: stairs[0] ?? items[0] ?? snapshot.player.position });
  }

  private selectRoute(point: Position | undefined): void {
    if (point && this.modal?.view === "route") {
      this.modal.cursor = point;
      this.render();
    }
  }

  private selectLandmark(action: "stairs" | "loot" | "here"): void {
    if (this.modal?.view !== "route" || !this.snapshot) return;
    const { stairs, items } = landmarks(this.snapshot, this.goalTileId());
    this.selectRoute(action === "here" ? this.snapshot.player.position :
      cycle(action === "stairs" ? stairs : items, this.modal.cursor));
  }

  /** Confirmed itineraries are not commands themselves. Clicking on a chart can never spend a turn. */
  private travel(): void {
    const snapshot = this.snapshot;
    if (!snapshot || this.modal?.view !== "route" || this.phase !== "playing" || routeWarning(snapshot)) return;
    const path = knownRoute(snapshot, this.modal.cursor, this.goalTileId());
    if (!path?.length) return;
    this.modal = null;
    this.turnMode = false;
    this.directionKeys.stopMovement();
    this.scene.setPace(this.pace() * DASH_PACE);
    this.routeStep(path);
  }

  private routeStep(path: Position[], tap?: Position): void {
    const before = this.snapshot;
    if (!before || this.phase !== "playing" || this.modal || routeWarning(before)) {
      this.stopAuto();
      return;
    }
    const direction = directionToward(before.player.position, path[0]);
    if (!direction) {
      this.stopAuto();
      return;
    }
    this.scene.guide(path);
    const route = { kind: "route" as const, timer: 0 };
    this.auto = route;
    const result = this.play({ type: "MovePlayer", direction });
    if (!result || this.auto !== route) {
      if (this.auto === route) this.stopAuto();
      return;
    }
    const next = remainingRoute(before, result, path, this.goalTileId(), tap);
    if (next.length) {
      route.timer = window.setTimeout(() => this.routeStep(next, tap), DASH_STEP_MS / this.pace());
      return;
    }
    this.stopAuto();
    // Pickups, combat and hunger already have their own log and sound.
    if (path.length > 1 && !interrupts(result)) {
      this.hud.toast(enemyInSight(result.snapshot) ? "敵を発見。ここで止まります。" : "新しい発見。ここで止まります。");
      this.scene.playSound("se.message");
    }
  }

  private faceTarget(): void {
    if (!this.snapshot || this.modal || this.phase !== "playing") return;
    const next = nextTarget(contacts(this.snapshot));
    if (!next) return;
    this.directionKeys.stopMovement();
    this.step(next.direction, true);
  }

  /** Releasing and pressing again still permits deliberate air swings. Holding never changes targets. */
  private attack(repeat: boolean): boolean {
    if (!this.snapshot || this.modal) return false;
    const person = interlocutor(this.snapshot);
    if (person) {
      if (!repeat) this.talk(person.index);
      return false;
    }
    const target = contacts(this.snapshot).find((entry) => entry.targeted)?.enemy.id;
    if (repeat && (!target || target !== this.heldTarget)) return false;
    this.heldTarget = target;
    const result = this.play({ type: "Attack" });
    if (!result || !target || !contacts(result.snapshot).some((entry) => entry.targeted && entry.enemy.id === target)) {
      this.heldTarget = undefined;
    }
    return this.heldTarget !== undefined;
  }

  /** Stops a dash, route, or rest in progress; returns whether one was running. */
  private stopAuto(): boolean {
    if (!this.auto) return false;
    const stopped = this.auto;
    window.clearTimeout(this.auto.timer);
    this.auto = undefined;
    this.scene.setPace(this.pace());
    if (stopped.kind === "route") this.scene.guide([]);
    if (stopped.kind === "rest") this.finishRest(stopped.fromHp);
    if (stopped.kind !== "dash") this.render();
    return true;
  }

  private explainIgnored(result: GameCommandResult): void {
    const ignored = result.events.find((event) => event.type === "CommandIgnored");
    if (!ignored || ignored.type !== "CommandIgnored") return;
    const message = result.events.find((event) => event.type === "MessageAdded");
    if (message?.type === "MessageAdded") this.hud.toast(message.message.text);
    else if (ignored.reason === "no-item") this.hud.toast("その枠は空です。");
    else if (ignored.reason === "nothing-equipped") this.hud.toast("そこには何も装備していません。");
    else if (ignored.reason === "not-on-stairs") this.hud.toast("階段の上に立つと先へ進めます。");
  }

  private render(): void {
    if (!this.snapshot) return;
    if (this.phase==="playing" && this.snapshot.journey?.shop?.question && this.modal?.view!=="purchase") {
      this.modal={view:"purchase"};
      this.cancelAim(false);
      this.cancelInput();
    }
    this.hud.render({
      snapshot: this.snapshot,
      scenarioId: this.scenarioId,
      seed: this.seed,
      modal: this.modal,
      turnMode: this.turnMode,
      dashArmed: this.dashArmed,
      walking: this.auto?.kind === "route",
      restingFrom: this.auto?.kind === "rest" ? this.auto.fromHp : undefined,
      settings: this.settings,
      saved: this.saving?.summary,
      savePaused: this.phase === "blocked",
      aim: this.aim,
      ammo: this.snapshot.journey?.form || this.snapshot.journey?.hand ? undefined : quickShot(this.snapshot)?.item,
    });
    if (this.modal && this.modal.view !== "route") this.focusDialog();
  }

  /** Asks whether to take the stairs once the step onto them has played, or takes them at once when asking is turned off. */
  private onStairsReached(at: Position): void {
    window.setTimeout(() => {
      const snapshot = this.snapshot;
      if (!snapshot?.onStairs || snapshot.journey?.bossId || this.phase !== "playing" || this.modal) return;
      if (snapshot.player.position.x !== at.x || snapshot.player.position.y !== at.y) return;
      if (snapshot.stairBlock) return this.hud.toast(snapshot.stairBlock);
      if (this.settings.confirmStairs) this.openModal({ view: "stairs" });
      else this.descend();
    }, STAIRS_PROMPT_DELAY_MS / this.pace());
  }

  private descend(): void {
    if (this.modal?.view === "stairs") this.modal = null;
    if (this.snapshot?.stairBlock) return this.hud.toast(this.snapshot.stairBlock);
    if (this.phase === "playing") this.play({ type: "Descend" });
    else this.render();
  }

  /** The stairs key goes down without asking, since pressing it already is the choice. */
  private takeStairs(): void {
    if (this.snapshot?.onStairs) this.descend();
    else this.hud.toast("階段の上に立つと下りられます。");
  }

  private applySettings(settings: Settings, redrawDialog = false): void {
    const bindingsChanged = this.settings.keys !== settings.keys;
    this.settings = settings;
    if (bindingsChanged) this.resetKeys();
    if (!("trial" in this.mode)) saveSettings(settings);
    this.scene.setVolumes(settings.musicVolume / 100, settings.effectsVolume / 100);
    if (this.phase==="playing") this.scene.startBgm();
    this.scene.setLighting(settings.lighting);
    if (!this.auto) this.scene.setPace(this.pace());
    this.directionKeys.setChordMs(settings.keyChordMs);
    if (redrawDialog) this.hud.redrawModal();
    this.render();
  }

  private onSettingInput(event: Event): void {
    const input = event.target;
    if (!(input instanceof HTMLInputElement || input instanceof HTMLSelectElement)) return;
    const key = input.dataset.setting;
    const settings = { ...this.settings };
    switch (key) {
      case "musicVolume":
      case "effectsVolume":
      case "keyChordMs":
        settings[key] = Number(input.value);
        break;
      case "confirmStairs":
      case "lighting":
      case "showMap":
      case "tapToMove":
        settings[key] = input instanceof HTMLInputElement && input.checked;
        break;
      case "animationSpeed":
        settings.animationSpeed = input.value === "fast" ? "fast" : "normal";
        break;
      default:
        return;
    }
    this.applySettings(settings);
    this.hud.showSettingValue(input);
  }

  /** Repeat only while the way stays quiet. In particular, don't step off stairs before the prompt. */
  private step(direction: Direction, turnOnly: boolean): boolean {
    const face = turnOnly || this.turnMode;
    if (face) this.turnMode = false;
    const result = this.play(face ? { type: "Turn", direction } : { type: "MovePlayer", direction });
    return !!result && !face && !interrupts(result) && !enemyInSight(result.snapshot);
  }

  /** A step from the arrow or WASD keys; returns whether holding the keys should keep stepping. */
  private keyStep(direction: Direction): boolean {
    if (this.phase !== "playing" || this.modal || this.auto) return false;
    if (this.aim) {
      this.previewAim(direction);
      return false;
    }
    if ((this.combatKeys.useDash() || this.dashArmed) && !this.turnMode && !this.shiftHeld) {
      this.startDash(direction);
      return false;
    }
    return this.step(direction, this.shiftHeld);
  }

  private onGamepad(key:PadKey):void{
    if(this.recovering||this.phase==="loading"||("studioOpen" in this.mode&&this.mode.studioOpen()))return;
    this.root.classList.add("using-pad");
    if(this.modal||this.phase==="title"||this.phase==="ended"||this.phase==="blocked"){
      const area=this.root.querySelector<HTMLElement>(this.modal?"#modal":"#overlay");
      if(!area)return;
      if(key==="b"){
        if(this.modal)this.closeModal();else if(this.phase==="ended")this.toTitle();
      }else if(key==="y"&&!this.modal&&this.phase==="title"&&"studio" in this.mode)this.mode.studio();
      else if(isArrow(key))steerFocus(area,key);
      else if(key==="a"){
        const active=document.activeElement;
        if(active instanceof HTMLButtonElement&&area.contains(active))active.click();
        else if(this.modal?.view==="stairs")this.descend();
        else if(this.phase==="title"&&!this.modal)this.titleDefault();
        else padFocus(area);
      }
      return;
    }
    if (this.stopAuto()) return;
    const direction = isArrow(key) ? ({ up: "north", down: "south", left: "west", right: "east" } as const)[key] : undefined;
    if (this.aim) {
      if (direction) this.previewAim(direction);
      else if (key === "a" && this.aim.direction) this.commitAim(this.aim.direction);
      else if (key === "b") this.cancelAim();
      return;
    }
    if (direction) {
      if (this.dashArmed && !this.turnMode) this.startDash(direction);
      else this.step(direction, this.turnMode);
    } else if (key === "a" && this.snapshot?.journey?.area.peace && !this.snapshot.journey.wanted && actorAction(this.snapshot)) this.interact();
    else if (key === "a") this.attack(false);
    else if (key === "b") this.openModal({ view: "bag" });
    else if (key === "x") this.play({ type: "Wait" });
    else if (key === "y") this.toggleTurnMode();
    else if (key === "start") this.openModal({ view: "menu" });
    else if (key === "r") this.takeStairs();
    else if (key === "l") this.shoot();
  }

  private onKeyUp(event: KeyboardEvent): void {
    const { code } = event;
    const action = fieldKey(this.settings.keys, code);
    if (action === "diagonal") {
      this.root.classList.remove("diagonal-only");
      this.directionKeys.restrictDiagonals(false);
    }
    if (action === "dash" || (this.shiftHeld && !event.shiftKey)) this.directionKeys.flush();
    this.shiftHeld = event.shiftKey && !fieldKey(this.settings.keys, "ShiftLeft") && !fieldKey(this.settings.keys, "ShiftRight");
    this.directionKeys.release(code);
    if (action === "attack" || action === "dash") this.combatKeys.release(action);
    if (action === "rest" && this.auto?.kind === "rest") this.stopAuto();
    if (this.heldStep === code) this.heldStep = undefined;
    if (confirmKey(this.settings.keys, code) || code === "Numpad0" || code === "KeyF") this.heldTarget = undefined;
  }

  /** Character entry and the workshop keep their own native keyboard input. */
  private onKey(event: KeyboardEvent): void {
    if (this.recovering || this.phase === "loading" || ("studioOpen" in this.mode && this.mode.studioOpen())) return;
    if (event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey) return;
    const { code, repeat, target } = event;
    if (isTyping(target)) {
      if (code === "Enter" && target instanceof HTMLInputElement && target.matches("[data-nickname]")) {
        event.preventDefault();
        if (!repeat) this.nameItem(target);
      } else if (code === "Escape") {
        event.preventDefault();
        const summary = target.closest("details")?.querySelector("summary");
        if (summary) summary.focus();
        else target.blur();
      }
      if (code !== "Tab") return;
    }
    this.root.classList.add("using-keys");
    const keys = this.settings.keys;
    const action = fieldKey(keys, code);
    const direction = keyDirection(keys, code);
    const confirm = confirmKey(keys, code);
    const cancel = cancelKey(keys, code);
    if (this.modal?.view === "keys" && this.modal.capture) {
      event.preventDefault();
      if (repeat) return;
      if (code === "Escape") {
        this.modal = { view: "keys", message: "変更を取り消しました。" };
        this.render();
      } else {
        const change = rebind(keys, this.modal.capture, code);
        this.modal = { view: "keys", capture: change.ok ? undefined : this.modal.capture, message: change.message };
        this.applySettings({ ...this.settings, keys: change.keys });
      }
      return;
    }
    if (this.modal || this.phase !== "playing") {
      this.dialogKey(event, direction, confirm, cancel);
      return;
    }
    if (this.auto) {
      event.preventDefault();
      if (!repeat && action === "run") this.toggleDash(true);
      else if (!repeat) this.cancelInput();
      return;
    }
    if (this.usingControls || code === "Tab") {
      event.preventDefault();
      if (code === "Tab") {
        this.resetKeys();
        this.usingControls = true;
        tabWithin(this.root, event.shiftKey);
      } else if (cancel) {
        this.leaveControls();
      } else if (direction) moveFocus(this.root, direction);
      else if (!repeat && action === "map" && !this.aim) {
        this.leaveControls();
        this.openRoute();
      } else if (!repeat && confirm) {
        this.usingControls = false;
        activate(this.root);
        this.leaveControls();
      }
      return;
    }
    // A quick direction followed by a command must resolve in input order.
    // In particular, never throw or shoot along the old facing during the chord window.
    if (!repeat && !direction && !cancel && action !== "diagonal" &&
        (action || confirm || code === "KeyF" || code === "Numpad0" || code === "Numpad5")) {
      this.directionKeys.flush();
      if (this.phase !== "playing" || this.modal || this.auto) {
        event.preventDefault();
        return;
      }
    }
    this.shiftHeld = event.shiftKey && !fieldKey(keys, "ShiftLeft") && !fieldKey(keys, "ShiftRight");
    if (this.aim && (confirm || cancel || (!action && code === "KeyF"))) {
      event.preventDefault();
      if (!repeat && cancel) this.cancelAim();
      else if (!repeat && this.aim.direction) this.commitAim(this.aim.direction);
      return;
    }
    if (action === "diagonal") {
      event.preventDefault();
      if (!repeat) {
        this.root.classList.add("diagonal-only");
        this.directionKeys.restrictDiagonals(true);
      }
      return;
    }
    if (direction) {
      event.preventDefault();
      if (this.combatKeys.resting || (repeat && this.aim)) return;
      if (direction === "north" || direction === "south" || direction === "east" || direction === "west") {
        if (!repeat) this.directionKeys.press(code, direction);
      } else if (!repeat || (this.heldStep === code && performance.now() - this.lastKeyAt >= KEY_REPEAT_MS)) {
        this.heldStep = this.keyStep(direction) ? code : undefined;
        this.lastKeyAt = performance.now();
      }
      return;
    }
    if (this.aim) return;
    if (action === "attack" || action === "dash") {
      event.preventDefault();
      if (!repeat) {
        if (action === "attack") {
          this.directionKeys.stopMovement();
          this.heldTarget = undefined;
          this.heldStep = undefined;
        }
        this.combatKeys.press(action);
      }
      return;
    }
    if (this.combatKeys.resting) return;
    const slot = bagSlotForKey(code);
    const strike = confirm || code === "Numpad0" || (!action && code === "KeyF");
    const wait = action === "wait" || code === "Numpad5";
    if (!action && !strike && !wait && slot === undefined && !cancel && event.key !== ">" && event.key !== "?" && code !== "KeyI") return;
    event.preventDefault();
    if (repeat && (!(strike || wait) || performance.now() - this.lastKeyAt < KEY_REPEAT_MS)) return;
    this.lastKeyAt = performance.now();
    if (cancel) {
      if (this.turnMode) this.toggleTurnMode();
      else this.openModal({ view: "menu" });
    } else if (slot !== undefined) this.openItem({ kind: "bag", slot });
    else if (strike) this.keyboardAttack(repeat);
    else if (wait) this.play({ type: "Wait" });
    else if (action === "interact") this.interact();
    else if (action === "journal" && this.snapshot?.journey) this.openModal({ view: "journal" });
    else if (action === "shoot") this.shoot();
    else if (action === "map") this.openRoute();
    else if (action === "target") this.faceTarget();
    else if (action === "stairs" || event.key === ">") this.takeStairs();
    else if (action === "bag" || (!action && code === "KeyI")) this.openModal({ view: "bag" });
    else if (action === "mini") this.toggleMap();
    else if (action === "turn") this.toggleTurnMode();
    else if (action === "settings") this.openModal({ view: "settings" });
    else if (action === "help" || event.key === "?") this.openModal({ view: "help" });
    else if (action === "run") this.toggleDash(true);
    else if (action === "rest") this.holdWait(true);
  }

  private keyboardAttack(repeat: boolean): boolean {
    if (this.phase !== "playing" || this.modal || this.auto || this.aim) return false;
    if (this.snapshot?.journey?.hand) {
      if (!repeat) this.startAim({kind:"hand"});
      return false;
    }
    return this.attack(repeat);
  }

  private leaveControls(): void {
    this.usingControls = false;
    const active = document.activeElement;
    if (active instanceof HTMLElement && !this.modal && this.phase === "playing") active.blur();
  }

  private focusDialog(preferred?: string): void {
    if (!this.root.classList.contains("using-keys")) return;
    const area = this.root.querySelector<HTMLElement>(this.modal ? "#modal" : "#overlay");
    if (area && !area.hidden) selectDefault(area, preferred);
  }

  private dialogKey(event: KeyboardEvent, direction: Direction | undefined, confirm: boolean, cancel: boolean): void {
    const { code, repeat } = event;
    const modal = this.modal;
    const area = this.root.querySelector<HTMLElement>(modal ? "#modal" : "#overlay");
    if (!area || area.hidden) return;
    const keys = this.settings.keys;
    const action = fieldKey(keys, code);
    const slot = bagSlotForKey(code);
    if (code === "Tab") {
      event.preventDefault();
      tabWithin(area, event.shiftKey);
      return;
    }
    if (cancel) {
      event.preventDefault();
      if (repeat) return;
      if (modal?.view === "purchase") this.replyHand(false);
      else if (modal?.view === "visit" && (modal.confront === true || modal.confirmSale !== undefined)) {
        this.openModal({ ...modal, confront: false, confirmSale: undefined });
      } else if (modal) this.closeModal();
      else if (this.phase === "title" && this.confirmingDiscard) this.keepRun();
      else if (this.phase === "ended") this.toTitle();
      else if (this.phase === "title") this.focusTitleAction();
      return;
    }
    if (modal?.view === "route") {
      if (action === "map") {
        event.preventDefault();
        if (!repeat) this.closeModal();
      } else if (direction) {
        event.preventDefault();
        const delta = DIRECTION_DELTAS[direction];
        const { x, y } = modal.cursor;
        if (this.snapshot) this.selectRoute({
          x: Phaser.Math.Clamp(x + delta.x, 0, this.snapshot.map.width - 1),
          y: Phaser.Math.Clamp(y + delta.y, 0, this.snapshot.map.height - 1),
        });
      } else if (action === "stairs" || action === "bag" || (!action && code === "KeyI") || code === "Home") {
        event.preventDefault();
        this.selectLandmark(code === "Home" ? "here" : action === "stairs" ? "stairs" : "loot");
      } else if (confirm) {
        event.preventDefault();
        if (!repeat && area.contains(document.activeElement)) activate(area);
        else if (!repeat) this.travel();
      }
      return;
    }
    // Space normally activates a focused HTML button on release. Its map binding
    // must never answer a question, spend an item or start a second adventure.
    if (code === "Space") event.preventDefault();
    if (confirm) {
      event.preventDefault();
      if (repeat) return;
      const active = document.activeElement;
      if (!modal && this.phase === "title" && active instanceof HTMLElement && active.matches("#anthology,.scenario-choice")) {
        if (active.matches(".scenario-choice")) active.click();
        this.focusTitleAction();
      } else {
        activate(area);
        this.focusDialog();
      }
      return;
    }
    if (modal?.view === "bag" && !modal.exchange && !modal.selection && modal.moving === undefined && code === keys.sort) {
      event.preventDefault();
      if (!repeat) this.itemAction({ type: "SortBag" });
      return;
    }
    if (direction) {
      event.preventDefault();
      if (repeat && modal?.view === "stairs") return;
      if (!modal && this.phase === "title" && !area.contains(document.activeElement) && !this.confirmingDiscard &&
        (direction === "north" || direction === "south")) this.moveSelection(direction === "north" ? -1 : 1);
      else moveFocus(area, direction);
      return;
    }
    if (pageScroll(area, code)) {
      event.preventDefault();
      return;
    }
    if (repeat) return;
    if (!modal && action === "settings") this.openModal({ view: "settings" });
    else if (modal?.view === "settings" && action === "settings") this.closeModal();
    else if (modal?.view === "stairs" && (action === "stairs" || event.key === ">")) this.descend();
    else if (slot !== undefined && (modal?.view === "item" || modal?.view === "bag")) {
      this.openItem({ kind: "bag", slot }, modal.view === "bag" ? "bag" : modal.returnTo);
    } else if (modal?.view === "item" && !action && (code === "KeyF" || code === "KeyT")) {
      this.startAim(modal.source);
    } else if (modal?.view === "item" && ((code === "KeyX" && (!action || action === "target")) || (!action && code === "Delete"))) {
      // Moving the target key to e.g. Shift must not also move the destructive drop shortcut.
      if (area.querySelector("[data-action=drop-item]")) this.dropSelected();
    } else if (modal?.view === "bag" && (action === "bag" || (!action && code === "KeyI"))) this.closeModal();
    else return;
    event.preventDefault();
  }

  private focusTitleAction(): void {
    const area = this.root.querySelector<HTMLElement>("#overlay");
    if (area) padFocus(area, area.querySelector("[data-action=keep-run],.title-actions .primary-button"));
  }

  private onClick(event: MouseEvent): void {
    const target = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-action]");
    if (!target || (this.modal && !target.closest("#modal"))) return;
    const action = target.dataset.action;
    if (this.recovering || this.phase === "loading") return;
    if (this.phase === "blocked") {
      if (action === "retry-save") this.retrySave?.();
      else if (action === "back-to-title") this.newRun(false);
      else if (action === "unsaved" && !this.saving && !this.stored) {
        this.retrySave = undefined;
        this.enterRun();
      }
      return;
    }
    if (action==="expand-picture") {
      const open=target.getAttribute("aria-expanded")==="true";
      target.setAttribute("aria-expanded",String(!open));
      const previous = target.getAttribute("aria-label") ?? "";
      target.setAttribute("aria-label",previous.replace(/(拡大|縮小)$/,open?"拡大":"縮小"));
      target.scrollIntoView({block:"nearest"});
      return;
    }
    if (action==="choose-career" || action==="choose-sex") {
      if (this.modal?.view!=="career") return;
      const scroll=this.root.querySelector(".career-grid")?.scrollTop ?? 0;
      this.modal.no=Number(target.dataset.index);
      this.render();
      this.root.querySelector(".career-grid")?.scrollTo(0,scroll);
    } else if (action==="depart" && this.modal?.view==="career") {
      const no=Number(target.dataset.index);
      this.modal=null;
      this.beginRun(no);
    } else if (action === "start") this.beginRun();
    else if (action === "continue") void this.continueRun();
    else if (action === "new-run") this.askDiscard();
    else if (action === "discard-run") this.discardRun();
    else if (action === "keep-run") this.keepRun();
    else if (action === "export-run" && this.phase === "ended" && this.engine && !("trial" in this.mode)) {
      const replay = this.engine.toReplay();
      const data = new Blob([JSON.stringify(replay)], { type: "application/json" });
      const url = URL.createObjectURL(data);
      const link = document.createElement("a");
      link.href = url;
      link.download = `open-rogue-${replay.scenarioId}-${replay.seed}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
    else if (action === "restart" && (this.phase === "ended" || "trial" in this.mode)) this.newRun(true);
    else if (action === "to-title") this.toTitle();
    else if (action === "studio" && this.phase === "title" && "studio" in this.mode) this.mode.studio();
    else if (action === "pick-scenario") this.selectScenario(target.dataset.scenario ?? "");
    else if (action === "look" && this.phase==="playing" && !this.modal && target.dataset.id) {
      this.openModal({view:"guide"});
      showEntry(this.root,target.dataset.id);
    }
    else if (action === "guide") this.openModal({ view:"guide", fromTitle:this.phase==="title" && !this.confirmingDiscard });
    else if ((action==="guide-play" || action==="guide-edit") && this.phase==="title" && this.modal?.view==="guide" && target.dataset.id) {
      this.closeModal(true);
      if (action==="guide-play") this.selectScenario(target.dataset.id);
      else if ("studio" in this.mode) this.mode.studio(target.dataset.id);
    }
    else if (action === "settings") this.openModal({ view: "settings" });
    else if (action === "keys" && this.modal?.view === "settings") this.openModal({ view: "keys" });
    else if (action === "bind-key" && this.modal?.view === "keys") {
      const capture = target.dataset.bind as KeyAction;
      if (!ACTIONS.includes(capture)) return;
      this.modal = { view: "keys", capture: this.modal.capture === capture ? undefined : capture };
      this.render();
    } else if (action === "reset-keys" && this.modal?.view === "keys") {
      this.modal = { view: "keys", message: "キーを初期配置に戻しました。" };
      this.applySettings({ ...this.settings, keys: DEFAULT_KEYS });
    } else if (action === "reset-settings") this.applySettings({ ...DEFAULT_SETTINGS }, true);
    else if (action === "close-modal") this.closeModal();
    else if (action === "modal-backdrop") {
      if (event.target === target) this.closeModal(true);
    } else if (this.phase !== "playing") return;
    else if (action==="journal" && this.snapshot?.journey) this.openModal({view:"journal"});
    else if (action==="talk") this.talk(Number(target.dataset.index));
    else if (action === "reply" && this.modal?.view === "visit") {
      const modal = this.modal;
      const index = modal.speaker ?? modal.index;
      const result = this.play({type: "Reply", index, line: Number(target.dataset.line), answer: Number(target.dataset.index)}, {render:false});
      if (result && this.phase === "playing") {
        const {latestMessage, journey} = result.snapshot;
        const notice = latestMessage.text === journey?.local[index]?.speech ? undefined : latestMessage.text;
        this.openModal({...modal, inspect: undefined, notice});
      }
    }
    else if (action==="confront" && this.modal?.view==="visit") {
      this.openModal({...this.modal, confront:!this.modal.confront});
    } else if (action==="strike-person" && this.modal?.view==="visit" && this.modal.confront && this.snapshot) {
      const speaker = this.modal.speaker ?? this.modal.index;
      const person = adjacentPeople(this.snapshot).find(x=>x.index===speaker);
      const direction = person && directionToward(this.snapshot.player.position,person.p);
      if (!direction || this.snapshot.journey?.hand) return;
      this.modal = null;
      if (this.snapshot.player.facing !== direction && !this.play({type:"Turn",direction},{render:false})) return;
      this.play({type:"Attack"});
    } else if (action==="name-item") {
      const field=target.closest(".naming")?.querySelector<HTMLInputElement>("[data-nickname]");
      if (field) this.nameItem(field);
    } else if (action==="use-floor" && this.snapshot && !this.modal) {
      const floor = underfoot(this.snapshot);
      if (!floor || this.snapshot.journey?.form || priceTag(this.snapshot.journey,floor)) return;
      const source = {kind:"floor"} as const;
      if (floor.category==="ammo" || aimedEffect(floor)) this.startAim(source,aimedEffect(floor));
      else if (floor.contents?.length) this.openItem(source);
      else if (targeted(floor)) this.openModal({view:"bag",selection:{tool:source}});
      else {
        // A one-tap action on the map must not bring up the bag after changing equipment.
        const result=this.play(useCommand(source));
        const ignored=result?.events.find(e=>e.type==="CommandIgnored");
        if (ignored?.reason==="bag-full") this.hud.toast("バッグに空きがありません。");
      }
    }
    else if (action==="buy-hand" || action==="return-hand") this.replyHand(action==="buy-hand");
    else if (action==="counter" || action==="pay-goods") {
      const index=this.snapshot?.journey?.shop?.staff[0];
      if(index!==undefined) {
        if (action==="counter") this.talk(index);
        else this.play({type:"Visit",index,action:"pay",slot:0});
      }
    }
    else if (action==="throw-hand") this.startAim({kind:"hand"});
    else if (action==="foot-mode") {
      const result=this.play({type:"FootMode"});
      if (result) this.hud.bagHint(result.snapshot.latestMessage.text);
    }
    else if (action==="lift" || action==="set-down" || action==="bag-hand" || action==="return-goods" || action==="harvest" || action==="door") {
      const commands={"lift":"Lift","set-down":"SetDown","bag-hand":"BagHand","return-goods":"ReturnGoods","harvest":"HarvestTrap","door":"OpenDoor"} as const;
      this.modal=null;
      this.play({type:commands[action]});
    }
    else if (action==="cache" || action==="imitate" || action==="revert") {
      this.modal=null;
      this.play({type:action==="cache"?"OpenCache":action==="imitate"?"Imitate":"Revert"});
    } else if (action==="inspect-offer" && this.modal?.view==="visit") {
      const inspect = Number(target.dataset.index);
      const top = this.root.querySelector(".shop-list")?.scrollTop ?? 0;
      this.openModal({...this.modal, inspect:this.modal.inspect===inspect?undefined:inspect,notice:undefined,confirmSale:undefined});
      this.root.querySelector(".shop-list")?.scrollTo(0,top);
    } else if ((action==="shop-buy" || action==="shop-sell") && this.modal?.view==="visit") {
      this.openModal({...this.modal,sell:action==="shop-sell",notice:undefined,inspect:undefined,confirmSale:undefined});
    } else if (action==="check-sale" && this.modal?.view==="visit") {
      const top=this.root.querySelector(".shop-list")?.scrollTop ?? 0;
      const inspect=Number(target.dataset.index);
      this.openModal({...this.modal,inspect,confirmSale:this.modal.confirmSale===inspect?undefined:inspect,notice:undefined});
      this.root.querySelector(".shop-list")?.scrollTo(0,top);
    } else if ((action==="buy" || action==="sell" || action==="appraise" || action==="credit" || action==="pay") && this.modal?.view==="visit") {
      const m=this.modal;
      const slot=Number(target.dataset.index ?? 0);
      const top=this.root.querySelector(".shop-list")?.scrollTop ?? 0;
      const receipt=this.play({type:"Visit",action,index:m.index,slot},{render:false});
      if (receipt && this.phase==="playing") {
        const learned=receipt.events.find(e=>e.type==="ItemIdentified");
        const notice=learned ? learned.from+"は「"+learned.name+"」だった。" : receipt.snapshot.latestMessage.text;
        this.openModal({...m,notice,inspect:action==="appraise"?slot:undefined,confirmSale:undefined});
        this.root.querySelector(".shop-list")?.scrollTo(0,top);
      }
    }
    else if (action === "cancel-aim") this.cancelAim();
    else if (action === "confirm-aim" && this.aim?.direction) this.commitAim(this.aim.direction);
    else if (action === "route") this.openRoute();
    else if (action === "bag") this.openModal({ view: "bag" });
    else if (action === "target") this.faceTarget();
    else if (action === "stairs" || action === "loot" || action === "here") this.selectLandmark(action);
    else if (action === "travel") this.travel();
    else if (action === "chart" && target instanceof HTMLCanvasElement && this.snapshot && this.modal?.view === "route") {
      this.selectRoute(chartPoint(this.snapshot, target, event.clientX, event.clientY, this.modal.cursor));
    } else if (action === "inspect-slot") {
      const source = readSource(target.dataset.source);
      if (source) this.openItem(source, this.modal?.view === "bag" ? "bag" : undefined);
    } else if (action === "inspect-floor") this.openItem({ kind: "floor" });
    else if (action === "sort") this.itemAction({ type: "SortBag" });
    else if (action === "bag-page") this.setBagPage(Number(target.dataset.page));
    else if (action === "move-slot" && this.modal?.view === "item" && this.modal.source.kind === "bag") {
      const slot = this.modal.source.slot;
      this.openModal({ view: "bag", moving: slot, page: Math.floor(slot / 20) });
      this.focusSlot(slot);
    }
    else if (action === "pickup") {
      if (this.modal) this.itemAction({type:"PickUp"});
      else this.play({type:"PickUp"});
    }
    else if (action === "exchange") this.exchangeSelected();
    else if (action === "select-ammo" && this.modal?.view === "item" && this.modal.source.kind === "bag") {
      this.itemAction({ type: "SelectAmmo", slot: this.modal.source.slot });
    } else if (action === "merge-ammo" && this.modal?.view==="item" && this.modal.source.kind==="bag" && this.snapshot) {
      const item = sourceItem(this.snapshot,this.modal.source);
      const to = item && mergeDestination(this.snapshot,item);
      if (to!==undefined) this.itemAction({type:"MoveItem",from:this.modal.source.slot,to});
    } else if (action === "confirm-change" && this.modal?.view==="change") {
      this.itemAction(this.modal.command,true);
    } else if (action === "use-stored" && this.modal?.view==="item") {
      this.useSelected(Number(target.dataset.index));
    } else if (action === "take-item" && this.modal?.view === "item" && this.modal.source.kind !== "equipment") {
      this.itemAction({ type: "TakeItem", container: itemLocation(this.modal.source), index: Number(target.dataset.index) });
    } else if (action === "fuse" && this.modal?.view === "fusion") this.itemAction(fuseCommand(this.modal.recipe));
    else if (action === "throw" && this.modal?.view === "item") this.startAim(this.modal.source);
    else if (action === "use-item") this.useSelected();
    else if (action === "drop-item") this.dropSelected();
    else if (action === "descend") this.descend();
    else if (action === "menu") this.openModal({ view: "menu" });
    else if (action === "help") this.openModal({ view: "help" });
  }

  /** A stationary finger holds its button. Starting to drag over a button walks instead. */
  private panelTouch(button: HTMLButtonElement): PanelTouch {
    const kind = button.dataset.pad;
    const press = (repeat: boolean) => {
      if (this.phase !== "playing" || this.modal || this.auto) return false;
      return this.onPad(button, repeat);
    };
    const touch: PanelTouch = {
      canWalk: !this.aim,
      tap: () => press(false),
      finish: () => {
        button.classList.remove("pressed");
        if (kind === "wait" && this.auto?.kind === "rest") this.stopAuto();
      },
    };
    button.classList.add("pressed");
    if (this.aim) return touch;
    if (kind === "wait") {
      touch.hold = { delay: WAIT_HOLD_MS, run: () => {
        this.holdWait();
        return false;
      } };
    } else if (button.dataset.dir || kind === "attack") {
      touch.hold = { delay: PAD_REPEAT_DELAY_MS, run: press };
    }
    return touch;
  }

  private bindMapTouch(): void {
    // Pointer input is handled as one gesture below. Keep native keyboard/assistive activation.
    for (const button of this.root.querySelectorAll<HTMLButtonElement>("#pad button")) {
      button.addEventListener("click", event => {
        if (!isPointerClick(event) && this.phase === "playing" && !this.modal && !this.stopAuto()) this.onPad(button);
      }, { signal: this.listeners.signal });
    }
    this.mapControl = new MapControl(this.root, {
      begin: event => {
        if (this.phase !== "playing" || this.fieldLocked() || !(event.target instanceof Element)) return;
        const target = event.target;
        if (target.closest("#pad")) {
          const button = target.closest<HTMLButtonElement>("button");
          if (this.stopAuto() && button?.dataset.pad !== "dash") return;
          if (button && !button.disabled) return this.panelTouch(button);
          if (!this.aim) return { canWalk: true, tap: () => {} };
          return;
        }
        // The strips extend the playfield, except for real controls and inventory gestures.
        if (target.closest("#status-bar, #info-panel, #field") && !target.closest("button, [data-action], [data-source], .pockets")) {
          if (this.aim || this.stopAuto()) return;
          return this.settings.tapToMove ? "walk" : { canWalk: true, tap: () => {} };
        }
        if (!this.hud.gameRoot.contains(target) || this.stopAuto()) return;
        if (this.aim) return "aim";
        if (this.settings.tapToMove) return "walk";
      },
      tap: point => this.tapDestination(point),
      walk: (direction, horizontal) => {
        if (!this.snapshot || this.phase !== "playing" || this.fieldLocked() || this.auto || this.aim) return false;
        // The floating pad always walks, including when the precision pad is in run mode.
        return this.step(this.turnMode ? direction : slideDirection(this.snapshot, direction, horizontal), false);
      },
      aim: (point, commit) => {
        if (this.fieldLocked()) return;
        const pixel = this.canvasPoint(point);
        const direction = pixel && this.scene.directionAt(pixel.x, pixel.y);
        if (direction && commit) this.commitAim(direction);
        else this.previewAim(direction);
      },
    }, this.listeners.signal);
  }

  private canvasPoint(point: Position, extend = false): Position | undefined {
    const canvas = this.hud.gameRoot.querySelector("canvas");
    const rect = canvas?.getBoundingClientRect();
    if (!canvas || !rect || !rect.width || !rect.height) return undefined;
    if (!extend && (point.x < rect.left || point.x >= rect.right || point.y < rect.top || point.y >= rect.bottom)) return undefined;
    const edge = (v:number,size:number)=>Math.max(0,Math.min(size-1,v));
    return { x: edge((point.x - rect.left) * canvas.width / rect.width,canvas.width),
      y: edge((point.y - rect.top) * canvas.height / rect.height,canvas.height) };
  }

  private fieldLocked() {
    return !!this.modal || !!this.root.querySelector('#modal:not([hidden]), #overlay:not([hidden]), [role="dialog"]:not([hidden])') ||
      ("studioOpen" in this.mode && this.mode.studioOpen());
  }

  private tapDestination(point: Position): void {
    const snapshot = this.snapshot;
    const pixel = this.canvasPoint(point,true);
    if (!snapshot || !pixel || this.fieldLocked() || this.aim || this.auto || this.phase !== "playing") return;
    const goal = this.scene.cellAt(pixel.x, pixel.y);
    const facing = this.scene.directionAt(pixel.x, pixel.y);
    if (this.turnMode) {
      if (facing) this.step(facing, true);
      return;
    }
    const npc=neighbors(snapshot).find(({p})=>positionsEqual(p,goal));
    if (npc && (snapshot.journey?.area.peace || snapshot.journey?.area.court || npc.p.facing)) return this.talk(npc.index);
    if (nearDoor(snapshot) && positionsEqual(snapshot.journey!.vault!.door,goal)) {
      this.play({type:"OpenDoor"});
      return;
    }
    if (nearCache(snapshot) && positionsEqual(snapshot.journey!.cache!,goal)) {
      this.play({type:"OpenCache"});
      return;
    }
    const visible = contacts(snapshot);
    const target = visible.find(({enemy})=>positionsEqual(enemy.position,goal)) ??
      (positionsEqual(goal,snapshot.player.position) ? undefined : visible.find(c=>c.reachable && c.distance===1 && c.direction===facing));
    if (target?.reachable) {
      if (snapshot.journey?.hand) return this.hud.toast("両手がふさがっています。置くか、投げてください。");
      // Face the exact tapped cell, even if a previous animation has not settled.
      // Each command goes through the normal synchronous suspend path.
      if (snapshot.player.facing !== target.direction && !this.play({type:"Turn",direction:target.direction},{render:false})) return;
      this.play({type:"Attack"});
      return;
    }
    const path = tapRoute(snapshot, goal, this.goalTileId());
    if (!path.length) {
      if (!positionsEqual(snapshot.player.position, goal)) {
        if (facing) this.step(facing, true);
        return;
      }
      if (snapshot.stairBlock) this.hud.toast(snapshot.stairBlock);
      else if (snapshot.onStairs && !snapshot.journey?.bossId) this.openModal({ view: "stairs" });
      else if (underfoot(snapshot)) this.openItem({ kind: "floor" });
      return;
    }
    if (snapshot.player.statuses?.confuse) {
      this.hud.toast(routeWarning(snapshot)!);
      return;
    }
    // A distant target only advances one step. Never swing through a blocked corner.
    if (routeWarning(snapshot)) {
      const direction = directionToward(snapshot.player.position, path[0]);
      if (direction) this.step(direction, false);
      return;
    }
    this.directionKeys.stopMovement();
    this.scene.setPace(this.pace() * DASH_PACE);
    this.routeStep(path, goal);
  }

  private replyHand(buy:boolean) {
    this.modal=null;
    this.play({type:buy?"BuyHand":"ReturnHand"});
  }

  private startAim(source: ItemSource | {kind:"hand"}, effect?:ThrowAim["effect"]): boolean {
    if (!this.snapshot || this.phase !== "playing") return false;
    if (this.snapshot.journey?.form) {
      this.hud.bagHint("変身中は道具を使えません。");
      return false;
    }
    if (source.kind === "equipment") {
      this.hud.bagHint("装備中の物は、外してから投げられます。");
      return false;
    }
    const item = source.kind==="hand" ? this.snapshot.journey?.hand : sourceItem(this.snapshot, source);
    if (!item) return false;
    if (source.kind!=="hand" && (this.snapshot.journey?.hand || priceTag(this.snapshot.journey,item))) {
      this.hud.bagHint("手荷物を下ろし、商品は精算してから使えます。");
      return false;
    }
    if (item.contents?.length) {
      this.hud.bagHint("中身を取り出してから投げられます。");
      return false;
    }
    this.modal = null;
    this.resetKeys();
    this.aim = { source, item, effect };
    this.previewAim(this.snapshot.player.facing);
    return true;
  }

  private previewAim(direction?: Direction): void {
    if (!this.aim || !this.snapshot || this.phase !== "playing") return;
    this.aim.direction = direction;
    const guide = aimGuide(this.snapshot, this.aim);
    this.scene.guide(guide.path, true, !!guide.name);
    this.render();
  }

  private cancelAim(render = true): void {
    if (!this.aim) return;
    this.aim = undefined;
    this.directionKeys.stopMovement();
    this.scene.guide([]);
    if (render) this.render();
  }

  private commitAim(direction: Direction): void {
    const aim = this.aim;
    if (!aim || !this.snapshot || this.phase !== "playing") return;
    this.cancelAim(false);
    const held=aim.source.kind==="hand" ? this.snapshot.journey?.hand : sourceItem(this.snapshot,aim.source);
    if (held?.id !== aim.item.id) {
      this.render();
      return;
    }
    if (this.snapshot.player.facing !== direction && !this.play({ type: "Turn", direction }, { render: false })) return;
    if (aim.source.kind==="hand") {
      this.play({type:"ThrowHand"});
      return;
    }
    if (aim.effect || aim.source.inside!==undefined) {
      this.play(useCommand(aim.source));
      return;
    }
    this.play(aim.source.kind === "floor" ? { type: "ThrowFloor" } : { type: "Throw", slot: aim.source.slot });
  }

  private shoot(): void {
    if (!this.snapshot || this.phase !== "playing" || this.modal) return;
    if (this.snapshot.journey?.form) return this.hud.toast("変身中は矢を撃てません。");
    const shot = quickShot(this.snapshot);
    if (!shot) this.hud.toast("バッグに矢がありません。");
    else this.play({ type: "Throw", slot: shot.slot });
  }

  /** Runs a touch control; returns whether holding it down should repeat it. */
  private onPad(button: HTMLButtonElement, repeat = false): boolean {
    if (this.modal) return false;
    const raw = button.dataset.dir as Direction | undefined;
    const direction = raw && this.snapshot && !this.turnMode && !this.aim ? slideDirection(this.snapshot, raw, true) : raw;
    if (this.aim) {
      if (direction) this.commitAim(direction);
      else if (button.dataset.pad === "attack" && this.aim.direction) this.commitAim(this.aim.direction);
      else this.cancelAim();
      return false;
    }
    if (direction && this.dashArmed && !this.turnMode) {
      this.startDash(direction);
      return false;
    }
    if (direction) {
      return this.step(direction, false);
    }
    switch (button.dataset.pad) {
      case "menu":
        this.openModal({ view: "menu" });
        return false;
      case "revert":
        this.play({type:"Revert"});
        return false;
      case "shoot":
        this.shoot();
        return false;
      case "attack":
        if (this.snapshot?.journey?.hand) {
          if (!repeat) this.startAim({kind:"hand"});
          return false;
        }
        return this.attack(repeat);
      case "wait":
        this.play({ type: "Wait" });
        return false;
      case "dash":
        this.toggleDash(false);
        return false;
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

  /** Opens a dialog. Only settings open outside a run, on the title and result screens. */
  private openModal(modal: ModalState): void {
    if (!this.snapshot || (this.phase !== "playing" && modal.view !== "settings" && modal.view !== "keys" && !(this.phase==="title" && (modal.view==="career" || modal.view==="guide")))) return;
    this.cancelInput();
    this.cancelAim(false);
    if (!this.modal || this.modal.view === "menu") this.fromMenu = this.modal?.view === "menu";
    this.modal = modal;
    this.render();
  }

  private interact():void {
    const s=this.snapshot;
    if (!s?.journey || this.phase!=="playing") return;
    if (nearDoor(s)) { this.play({type:"OpenDoor"});return; }
    if (nearCache(s)) { this.play({type:"OpenCache"});return; }
    const person=neighbors(s)[0];
    if (person) this.talk(person.index);
    else if (s.journey.form) this.play({type:"Imitate"});
    else this.openModal({view:"journal"});
  }

  private talk(index:number):void {
    if (!this.snapshot || !neighbors(this.snapshot).some(p=>p.index===index)) return;
    const j=this.snapshot.journey;
    if (priceTag(j,j?.hand)) return this.hud.toast("先に手に持った商品を精算するか戻してください。");
    const speaker = index;
    if (j?.shop?.staff.includes(index)) index=j.shop.staff[0];
    this.cancelInput();
    const response=this.play({type:"Visit",index:speaker,action:"talk",slot:0},{render:false});
    if (!response) return;
    const {latestMessage,journey}=response.snapshot;
    this.openModal({view:"visit",index,speaker,notice:latestMessage.text===journey?.local[speaker]?.speech?undefined:latestMessage.text});
  }

  private bindBagDrag(): void {
    const apply = (command: GameCommand | undefined) => {
      if (!command) return;
      if (this.modal) this.itemAction(command);
      else if (!this.confirmChange(command)) this.play(command);
    };
    this.drag = new BagDrag(this.root, {
      enabled: () => this.phase === "playing" && !this.aim && !this.auto &&
        (!this.modal || (this.modal.view === "bag" && !this.modal.exchange && !this.modal.selection && this.modal.moving === undefined)),
      arm: source => this.startAim(source),
      mapDirection: point => {
        const pixel = this.canvasPoint(point);
        return pixel && this.scene.directionAt(pixel.x, pixel.y);
      },
      preview: direction => this.previewAim(direction),
      commit: direction => this.commitAim(direction),
      cancelAim: () => this.cancelAim(),
      page: page => this.setBagPage(page),
      drop: source => {
        if (!this.snapshot || source.kind === "floor") return;
        if (underfoot(this.snapshot)) this.hud.bagHint("足元に道具があります。交換するには足元の枠へ。");
        else apply(dropCommand(source));
      },
      operation: (from, to) => this.snapshot && dragOperation(this.snapshot, from, to),
      transfer: (operation, to) => {
        if (operation.kind === "blocked") this.hud.bagHint(operation.label);
        else if (operation.kind === "fusion") this.chooseTarget({ tool: operation.tool }, to);
        else apply(operation.command);
      },
    }, this.listeners.signal);
  }

  private setBagPage(page: number): void {
    if (this.modal?.view !== "bag" || !this.snapshot || !Number.isInteger(page) || page < 0 || page * 20 >= this.snapshot.bagSize) return;
    this.modal.page = page;
    this.render();
  }

  private focusSlot(slot: string | number): void {
    if (this.root.classList.contains("using-keys")) {
      this.root.querySelector<HTMLElement>(`#modal button[data-source="${slot}"]:enabled`)?.focus();
    }
  }

  private openItem(source: ItemSource, returnTo?: "bag"): void {
    if (!this.snapshot) return;
    if (this.modal?.view === "bag" && this.modal.moving !== undefined) {
      if (source.kind !== "bag" || source.slot >= this.snapshot.bagSize) return;
      if (this.modal.moving === source.slot) return this.closeModal();
      this.itemAction({ type: "MoveItem", from: this.modal.moving, to: source.slot });
      this.focusSlot(source.slot);
      return;
    }
    if (source.kind === "bag" && !bagItem(this.snapshot, source.slot)) {
      this.hud.toast(`バッグの${source.slot + 1}番目は空です。`);
      return;
    }
    if (source.kind === "floor" && !underfoot(this.snapshot)) return;
    if (this.modal?.view === "bag" && this.modal.selection) {
      this.chooseTarget(this.modal.selection, source);
      return;
    }
    if (this.modal?.view === "bag" && this.modal.exchange) {
      if (source.kind === "bag") this.itemAction({ type: "ExchangeFloor", slot: source.slot });
      return;
    }
    const page = this.modal?.view === "bag" || this.modal?.view === "item" ? this.modal.page : undefined;
    this.openModal({ view: "item", source, page, returnTo });
  }

  private nameItem(input: HTMLInputElement) {
    if (this.modal?.view!=="item" || this.modal.source.kind==="equipment" || !this.snapshot) return;
    const name = input.value.trim().replace(/^？+/,"").trim();
    if (!validNickname(name)) return this.hud.bagHint("名前は16文字以内で入力してください。");
    const source = this.modal.source;
    const index = input.dataset.nickname ? Number(input.dataset.nickname) : undefined;
    const item = sourceItem(this.snapshot,{...source,inside:index});
    if (!item?.unknown) return;
    if ((item.alias ? item.name.slice(1) : "")===name) {
      input.closest("details")?.removeAttribute("open");
      return;
    }
    const result = this.play({type:"NameItem",source:itemLocation(source),name,...(index!==undefined && {index})});
    if (result && !result.events.some(e=>e.type==="CommandIgnored"))
      this.hud.bagHint(name ? "「？"+name+"」と名付けた。" : "元の呼び名に戻した。");
  }

  private closeModal(all = false): void {
    if (this.modal?.view==="purchase") return;
    this.cancelInput();
    const modal = this.modal;
    const back = modal?.view === "item" && modal.returnTo === "bag" || modal?.view === "bag" && (modal.exchange || modal.selection || modal.moving !== undefined);
    if (!all && modal?.view === "keys") this.modal = { view: "settings" };
    else if (!all && this.fromMenu && modal?.view !== "menu") this.modal = { view: "menu" };
    else if (!all && modal?.view === "change") this.modal = { view: "bag", page: modal.page };
    else if (!all && modal?.view === "fusion") {
      const { tool, base } = modal.recipe;
      this.modal = { view: "bag", page: modal.page, selection: { tool, base } };
    } else this.modal = !all && back ? { view: "bag", page: modal.page } : null;
    this.render();
    if (!this.root.classList.contains("using-keys")) return;
    if (this.modal?.view === "bag" && modal?.view === "item") {
      this.focusSlot(modal.source.kind === "floor" ? "floor" : modal.source.slot);
    } else if (this.modal?.view === "menu" && modal) {
      this.root.querySelector<HTMLElement>(`#modal button[data-action="${modal.view}"]`)?.focus();
    } else this.focusDialog();
  }

  private confirmChange(command:GameCommand) {
    if (!this.snapshot || command.type!=="StoreItem") return false;
    const {container,source} = command;
    const bag = container==="floor" ? underfoot(this.snapshot) : bagItem(this.snapshot,container);
    const item = sourceItem(this.snapshot,readSource(String(source))!);
    if (!bag || !item || !changesItem(bag,item)) return false;
    this.openModal({view:"change",command,item,bag,page:this.modal?.view==="bag"?this.modal.page:undefined});
    return true;
  }

  /** Only a spent action returns to play. Haste may leave the turn counter unchanged. */
  private itemAction(command?: GameCommand, confirmed = false): void {
    if (!command || !this.modal || !this.snapshot || (!confirmed && this.confirmChange(command))) return;
    const page = "page" in this.modal ? this.modal.page : undefined;
    const containerId = command.type==="TakeItem" && this.modal.view==="item" ? sourceItem(this.snapshot,this.modal.source)?.id : undefined;
    const result = this.play(command, { render: false });
    if (!result) return;
    const ignored = result.events.find(event => event.type === "CommandIgnored");
    if (!ignored) {
      if (result.spentAction) this.modal = null;
      else if (command.type!=="TakeItem" || this.modal.view!=="item" ||
               sourceItem(result.snapshot,this.modal.source)?.id!==containerId)
        this.modal = { view: "bag", page: command.type === "SortBag" ? 0 : page };
    }
    this.render();
    if (ignored) {
      const hint = ignored.reason === "bag-full"
        ? command.type === "StoreItem" ? "これ以上入りません。" : "バッグに空きがありません。"
        : "今はできません。";
      this.hud.bagHint(result.events.find(event => event.type === "MessageAdded")?.message.text ?? hint);
    } else if (command.type === "SortBag") this.hud.bagHint("種類ごとに、強い順に並べました。");
    else if (command.type === "SelectAmmo") this.hud.bagHint(`「撃つ」に${quickShot(result.snapshot)?.item.name}をセットしました。`);
    else if (!result.spentAction) {
      const message = result.events.find(event => event.type === "MessageAdded")?.message.text;
      if (message) this.hud.bagHint(message);
    }
  }

  private chooseTarget(selection: Targeting, source: ItemSource): void {
    if (!this.snapshot) return;
    const { tool, base } = selection;
    const item = sourceItem(this.snapshot, tool);
    if (!item) return;
    if (!canTarget(this.snapshot, selection, source)) {
      this.hud.bagHint(item.effect?.type === "fuse" ? "別の武器同士か、防具同士を選んでください。" : "その道具は選べません。");
      return;
    }
    const page = this.modal?.view === "bag" ? this.modal.page : undefined;
    if (item.effect?.type === "fuse") {
      if (base) this.openModal({ view: "fusion", recipe: { tool, base, material: source }, page });
      else this.openModal({ view: "bag", selection: { tool, base: source }, page });
    } else if (capacity(item)) this.itemAction({ type: "StoreItem", container: itemLocation(tool), source: itemLocation(source) });
    else this.itemAction(toolCommand(tool,source,item.effect?.type==="identify"));
  }

  private useSelected(inside?:number): void {
    if (!this.snapshot || this.modal?.view !== "item") return;
    const { source:owner, page } = this.modal;
    const source = owner.kind!=="equipment" && inside!==undefined ? {...owner,inside} : owner;
    const item = sourceItem(this.snapshot, source);
    if (this.snapshot.journey?.form && !(item && capacity(item) && ["keep","sort"].includes(item.storage??"keep"))) {
      return this.hud.bagHint("変身中は道具を使えません。");
    }
    if (!item) this.closeModal();
    else if (item.category === "ammo") this.startAim(source);
    else if (aimedEffect(item)) this.startAim(source, aimedEffect(item));
    else if (source.kind !== "equipment" && targeted(item)) {
      if (capacity(item) && item.contents?.length === capacity(item)) return this.hud.bagHint("これ以上入りません。");
      this.openModal({ view: "bag", page, selection: { tool: source } });
    } else this.itemAction(useCommand(source));
  }

  private dropSelected(): void {
    if (this.modal?.view === "item") this.itemAction(dropCommand(this.modal.source));
  }

  private exchangeSelected(): void {
    if (this.modal?.view !== "item") return;
    const { source, page } = this.modal;
    if (source.kind === "floor") this.openModal({ view: "bag", page, exchange: true });
    else if (source.kind === "bag") this.itemAction({ type: "ExchangeFloor", slot: source.slot });
  }

  private toggleTurnMode(): void {
    this.turnMode = !this.turnMode;
    this.render();
  }

  private toggleMap(): void {
    this.applySettings({ ...this.settings, showMap: !this.settings.showMap });
  }

  /** Asks before a new run replaces the saved one. */
  private askDiscard(): void {
    if (this.phase !== "title") return;
    if (!this.stored) {
      this.beginRun();
      return;
    }
    this.confirmingDiscard = true;
    this.showTitle();
  }

  private discardRun(): void {
    if (this.phase !== "title" || !this.stored) return;
    if (this.confirmingDiscard) this.beginRun();
  }

  private keepRun(): void {
    this.confirmingDiscard = false;
    this.showTitle();
  }
}

interface ViewSize {
  ratio: number;
  /** Canvas pixels per tile. */
  tilePixels: number;
  deviceWidth: number;
  deviceHeight: number;
}

/** Number keys open bag slots: 1–9 the first nine and 0 the tenth. */
function bagSlotForKey(code: string): number | undefined {
  const match = /^Digit(\d)$/.exec(code);
  if (!match) return undefined;
  const digit = Number(match[1]);
  return digit === 0 ? 9 : digit - 1;
}

function summaryOf(snapshot: GameSnapshot): RunSummary {
  return { floor: snapshot.floor, floorCount: snapshot.floorCount, level: snapshot.progress.level, turn: snapshot.turn, savedAt: Date.now() };
}

function cssSize(element: HTMLElement): { width: number; height: number } {
  const rect = element.getBoundingClientRect();
  return { width: Math.floor(rect.width), height: Math.floor(rect.height) };
}

function pixelRatio(): number {
  return Math.min(3, Math.max(1, window.devicePixelRatio || 1));
}

/** Scenario links only preselect a listed adventure. Opening one never discards or starts a run. */
function openingScenario(offered: string[]): string {
  const number = new URLSearchParams(location.search).get("scenario");
  if (number && /^\d{1,3}$/.test(number)) {
    const id = `scenario-${number.padStart(3, "0")}`;
    if (offered.includes(id)) return id;
  }
  try {
    const id = localStorage.getItem(SCENARIO_KEY);
    if (id && offered.includes(id)) return id;
  } catch {
    // Without storage, the title screen starts on the start scenario.
  }
  return offered[0];
}

function rememberScenario(id: string): void {
  try {
    localStorage.setItem(SCENARIO_KEY, id);
  } catch {
    // Remembering the choice is a convenience.
  }
}

async function loadContent(): Promise<{ content: LoadedGameContent; sources: StudioSources }> {
  if (import.meta.env.MODE === "standalone") {
    // The standalone build carries its workbooks and sounds in the script instead of fetching them.
    const { loadEmbeddedContent } = await import("./embedded");
    return loadEmbeddedContent();
  }
  let skipped = false;
  const [defaultText, overrideText] = await Promise.all([
    fetchText(defaultWorkbook.url, true),
    fetchText(overrideWorkbook.url, false).catch(() => { skipped = true; return undefined; }),
  ]);
  const defaults: WorkbookSource = { text: defaultText ?? "", source: defaultWorkbook.source, baseUrl: defaultWorkbook.baseUrl };
  const override: WorkbookSource | undefined =
    overrideText === undefined ? undefined : { text: overrideText, source: overrideWorkbook.source, baseUrl: overrideWorkbook.baseUrl };
  const content = loadGameContent(defaults, override);
  if (skipped) content.report.warnings.push({
    workbook:overrideWorkbook.source,
    message:"上書きブックを取得できなかったため、既定の内容で起動しました。",
    suggestion:"通信とファイルの場所を確認して、再読み込みしてください。",
  });
  return { content, sources: { defaults, override } };
}

async function fetchText(url: string, required: boolean): Promise<string | undefined> {
  // A build ships a small compressed copy of the base. Old hosts, ordinary .fods
  // distributions and older browsers still work. Always fetch overrides directly.
  if (required && import.meta.env.PROD && typeof DecompressionStream !== "undefined") {
    try {
      const response = await fetch(`${url}.gz?v=${ENGINE_VERSION}`, { cache: "no-store" });
      if (response.ok) return await decompressWorkbook(await response.blob());
    } catch {
      // Some static hosts already expand .gz, or do not serve it at all.
    }
  }
  // Version both workbooks alongside the hashed script when a static host dispatches a new ruleset.
  const response = await fetch(`${url}?v=${ENGINE_VERSION}`, { cache: "no-store" });
  if (!response.ok) {
    if (!required && response.status === 404) return undefined;
    throw new Error(`${url} を読み込めませんでした（HTTP ${response.status}）。`);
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
  document.getElementById("boot-screen")?.remove();
  const app = document.querySelector("#app");
  if (!app) return;
  const panel = document.createElement("main");
  panel.className = "startup-error";
  const heading = document.createElement("h1");
  heading.textContent = "ゲームデータを読み込めませんでした";
  const help = document.createElement("p");
  help.textContent = import.meta.env.DEV
    ? "下の問題を直してワークブックを保存してください。開発サーバーが自動で再読み込みします。"
    : "通信状況を確認して、もう一度お試しください。再読み込みで中断データは上書きされません。";
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "primary-button";
  retry.textContent = "再読み込み";
  retry.addEventListener("click", () => location.reload());
  const details = document.createElement("pre");
  details.textContent = error instanceof Error ? error.message : String(error);
  panel.append(heading, help, retry, details);
  app.replaceChildren(panel);
}

void loadContent()
  .then(async ({ content, sources }) => {
    logWorkbookReport(content.report);
    let root = document.querySelector<HTMLElement>("#app");
    if (!root) throw new Error("The page has no #app element.");
    let app: GameApp;
    let studio: Studio | undefined;
    let opening = false;
    const mount = (loaded: LoadedGameContent, mode: SessionMode) => {
      app?.destroy();
      // Old Phaser renders are torn down on its next frame; don't reuse a container it still owns.
      const next = document.createElement("div");
      next.id = "app";
      root?.replaceWith(next);
      root = next;
      app = new GameApp(loaded, next, mode);
      app.start();
    };
    const standard: SessionMode = {
      studioOpen: () => opening || (studio?.isOpen ?? false),
      studio: (id?:string) => {
        if (opening) return;
        opening = true;
        void import("./ui/studio").then(({ Studio }) => {
          studio ??= new Studio(sources, (test, trial) => {
            mount(test, { trial, leave: () => {
              mount(content, standard);
              studio?.open();
            } });
          });
          studio.open(id);
        }).catch(() => {
          window.alert("工房を開けませんでした。ページを読み直してもう一度お試しください。");
        }).finally(() => { opening = false; });
      },
    };
    // Explicit trial links use the same isolated storage as the workshop. Ordinary
    // scenario links still open the title and never touch the current adventure.
    const url=new URL(window.location.href);
    const query=url.searchParams;
    const trialId="scenario-"+(query.get("scenario")??"").padStart(3,"0");
    let trialContent=content;
    // Only this bundled workbook can be launched as an example. Leave the title,
    // the creator's draft, ordinary runs and the regular override untouched.
    if (query.get("trial")==="1" && trialId==="scenario-005" && query.get("example")==="ferry") {
      try {
        const [{default:text},{loadWithAudio}]=await Promise.all([
          import("../docs/examples/first-ferry.fods?raw"), import("./core/studio")
        ]);
        const sample=loadWithAudio({...sources,override:{source:"first-ferry.fods",baseUrl:sources.defaults.baseUrl,text}});
        if (sample.report.fallbacks.length) throw new Error("Invalid example workbook");
        trialContent=sample;
      } catch {
        window.alert("見本の読み込みに失敗しました。通信を確認し、もう一度開いてください。");
        mount(content,standard);
        startPad();
        return;
      }
    }
    const selected=trialContent.catalog.scenarios.get(trialId);
    if(query.get("trial")==="1" && selected && (selected.listed || trialId===content.catalog.pack.entryScenarioId)) {
      const raw=query.get("seed")??trialSeed(query.get("at"));
      const seed=/^\d{1,10}$/.test(raw)&&Number(raw)<=0xffffffff ? Number(raw) : crypto.getRandomValues(new Uint32Array(1))[0];
      const choice=Number(query.get("hero"));
      const hero=startingHeroes(trialContent.catalog).some(h=>Number(h.id.slice(-3))===choice) ? choice : undefined;
      mount(trialContent,{trial:{seed,scenario:trialId},quick:true,hero,at:query.get("at")??undefined,leave:()=>{
        query.delete("trial");
        if (trialContent !== content) {query.delete("example");query.set("scenario","4");}
        query.delete("at");
        query.delete("seed");
        query.delete("hero");
        window.history.replaceState(null,"",url);
        mount(content,standard);
      }});
    } else mount(content, standard);
    startPad();
  })
  .catch((error: unknown) => renderStartupError(error));
