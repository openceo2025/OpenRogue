import Phaser from "phaser";
import { loadGameContent, type LoadedGameContent } from "./core/content";
import { GameEngine } from "./core/GameEngine";
import { DIRECTION_DELTAS, directionToward } from "./core/geometry";
import { chartPoint } from "./ui/chart";
import { contacts, nextTarget } from "./ui/field";
import { cycle, knownRoute, landmarks, mayContinueRoute, routeWarning } from "./ui/route";
import { dashDirection, enemyInSight, interrupts, keepResting, restRefusal } from "./core/autoMove";
import { encodeCommand, encodeTokens } from "./core/commandCode";
import { ENGINE_VERSION, type GameCommand, type GameCommandResult } from "./core/gameProtocol";
import { contentHash } from "./core/gameSerialization";
import type { Direction, EquipmentSlot, GameSnapshot, Position } from "./core/types";
import { formatWorkbookIssue, type WorkbookReport, type WorkbookSource } from "./core/workbook/resolve";
import { RogueScene, VIEW_COLUMNS, VIEW_ROWS } from "./scene/RogueScene";
import { ArtLibrary } from "./ui/art";
import { DirectionKeys } from "./ui/directionKeys";
import { BestRecords } from "./ui/bestRecords";
import { Hud, type ItemSource, type ModalState, type TitleScenario } from "./ui/hud";
import { DEFAULT_SETTINGS, loadSettings, saveSettings, speedScale, type Settings } from "./ui/settings";
import { SuspendStore, type RunIdentity, type RunSummary, type StoredRun } from "./ui/suspend";
import type { StudioSources, Trial } from "./core/studio";
import {isArrow,padFocus,PAD_EVENT,startPad,steerFocus,type PadKey} from "./ui/pad";
import type { Studio } from "./ui/studio";
import "./styles.css";
import "./ui/studioEntry.css";

const KEY_REPEAT_MS = 110;
const KEY_HOLD_DELAY_MS = 240;
const PAD_REPEAT_DELAY_MS = 260;
const PAD_REPEAT_MS = 150;
/** The stairs question waits for the step onto the stairs to finish playing. */
const STAIRS_PROMPT_DELAY_MS = 180;
const RESULT_DELAY_MS = 1100;
/** A dash plays this many times faster than walking, one step per DASH_STEP_MS at normal speed. */
const DASH_PACE = 2;
const DASH_STEP_MS = 70;
/** Resting waits REST_TURNS_PER_STEP turns per REST_STEP_MS at normal speed and redraws the interface once. */
const REST_STEP_MS = 40;
const REST_TURNS_PER_STEP = 3;
/** Holding the wait button this long starts resting. */
const WAIT_HOLD_MS = 450;
const SCENARIO_KEY = "open-rogue.scenario";

// Relative to the page, so the game also runs from a subfolder such as a GitHub Pages project site.
const defaultWorkbook = { url: "content/default/default.fods", source: "default.fods", baseUrl: "content/default/" };
const overrideWorkbook = { url: "content/override/override.fods", source: "override.fods", baseUrl: "content/override/" };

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

/** Arrow keys and WASD go through DirectionKeys, which combines them into diagonals. */
const DIAGONAL_KEYS: Record<string, Direction> = {
  q: "northwest",
  e: "northeast",
  z: "southwest",
  c: "southeast",
};

type Phase = "loading" | "title" | "playing" | "ended";

type SessionMode =
  | { studio: () => void; studioOpen: () => boolean }
  | { trial: Trial; leave: () => void };

/** Connects the engine, the Phaser play surface, and the HTML interface, and turns keys, clicks, and touches into commands. */
class GameApp {
  private engine?: GameEngine;
  private snapshot?: GameSnapshot;
  private seed = 0;
  private phase: Phase = "loading";
  private modal: ModalState | null = null;
  private turnMode = false;
  private settings: Settings = loadSettings();
  /** The next direction dashes instead of stepping, after V or the dash button. */
  private dashArmed = false;
  /** A dash, a planned walk or a rest in progress, which sends its next command when the timer fires. */
  private auto?: { kind: "dash" | "rest" | "route"; timer: number };
  private heldTarget?: string;
  private heldStep?: string;
  private lastKeyAt = Number.NEGATIVE_INFINITY;
  private shiftHeld = false;
  private readonly directionKeys = new DirectionKeys(
    { chordMs: this.settings.keyChordMs, repeatDelayMs: KEY_HOLD_DELAY_MS, repeatMs: KEY_REPEAT_MS },
    (direction) => this.keyStep(direction),
  );
  /** The scenarios offered on the title screen: the start scenario, then every listed scenario by number. */
  private readonly offered: string[];
  /** The scenario chosen on the title screen, and the one being played. */
  private scenarioId: string;
  private readonly suspends: SuspendStore;
  private readonly listeners = new AbortController();
  private sizeObserver?: ResizeObserver;
  private readonly records: BestRecords;
  /** The run being saved, with its command tokens before and on the current floor. */
  private saving?: { identity: RunIdentity; before: string; tail: string; commandCount: number };
  /** A saved run of the scenario on the title screen. */
  private stored?: StoredRun;
  private confirmingDiscard = false;
  private warnedNoStorage = false;
  private readonly hash: string;
  private readonly hud: Hud;
  private readonly scene: RogueScene;
  private game?: Phaser.Game;

  constructor(
    private readonly content: LoadedGameContent,
    private readonly root: HTMLElement,
    private readonly mode: SessionMode,
  ) {
    const { pack, scenarios } = content.catalog;
    this.hash = contentHash(pack);
    const listed = [...scenarios.values()].filter((scenario) => scenario.listed && scenario.id !== pack.entryScenarioId);
    this.offered = [pack.entryScenarioId, ...listed.map((scenario) => scenario.id).sort()];
    const trial = "trial" in mode;
    this.scenarioId = trial ? pack.entryScenarioId : rememberedScenario(this.offered);
    // The trial shares rules, not history. Even if a built-in scenario is tried, no record or save slot is opened.
    this.suspends = new SuspendStore(trial ? null : undefined);
    this.records = new BestRecords(pack.entryScenarioId, trial ? null : undefined);
    const library = new ArtLibrary(pack);
    this.hud = new Hud(root, { library, enemies: content.catalog.entities, trial });
    // The game's title names the browser tab; the interface names the scenario being played.
    document.title = pack.title;
    this.scene = new RogueScene(pack, library, {
      ready: () => this.onSceneReady(),
      assetNotes: (notes) => this.hud.setWorkbook(content.report, notes),
    });
  }

  start(): void {
    this.hud.mount();
    this.hud.setWorkbook(this.content.report, []);
    // The phone layout reserves exactly the view's shape for the play area.
    document.documentElement.style.setProperty("--view-columns", String(VIEW_COLUMNS));
    document.documentElement.style.setProperty("--view-rows", String(VIEW_ROWS));
    const view = this.fitView();
    this.game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: this.hud.gameRoot,
      backgroundColor: "#06070b",
      pixelArt: true,
      scale: {
        mode: Phaser.Scale.NONE,
        width: view?.deviceWidth ?? 1,
        height: view?.deviceHeight ?? 1,
        zoom: 1 / (view?.ratio ?? 1),
      },
      input: { keyboard: false, mouse: false, touch: false, gamepad: false },
      scene: this.scene,
    });
    this.sizeObserver = new ResizeObserver(() => this.resize());
    this.sizeObserver.observe(this.hud.stage);
    const life = { signal: this.listeners.signal };
    window.addEventListener("resize", () => this.hud.repaintTitle(), life);
    window.addEventListener("keydown", (event) => this.onKey(event), life);
    window.addEventListener(PAD_EVENT,event=>this.onGamepad((event as CustomEvent<PadKey>).detail),life);
    window.addEventListener("keyup", (event) => {
      this.shiftHeld = event.shiftKey;
      this.directionKeys.release(event.code);
      if (this.heldStep === event.code) this.heldStep = undefined;
      if (["KeyF", "KeyJ", "Enter", "Numpad0"].includes(event.code)) this.heldTarget = undefined;
    }, life);
    window.addEventListener("blur", () => {
      this.directionKeys.reset();
      this.heldStep = this.heldTarget = undefined;
      this.stopAuto();
    }, life);
    // During travel even a touch outside the pad must stop the walk, not trigger another action.
    // The listeners stay on this game's root so the workshop's own screens never reach them.
    let stoppingTravel = false;
    this.root.addEventListener("pointerdown", (event) => {
      stoppingTravel = this.auto?.kind === "route";
      if (!stoppingTravel) return;
      this.stopAuto();
      event.preventDefault();
      event.stopPropagation();
    }, { capture: true, signal: this.listeners.signal });
    this.root.addEventListener("click", (event) => {
      // Preventing pointerdown alone doesn't cancel a synthesized click on a button.
      if (!stoppingTravel || event.detail === 0) this.onClick(event);
      stoppingTravel = false;
    }, life);
    this.root.addEventListener("input", (event) => this.onSettingInput(event), life);
    this.root.addEventListener("change", (event) => this.onSettingInput(event), life);
    this.bindPad();
    this.bindMapTouch();
    this.applySettings(this.settings);
  }

  destroy(): void {
    this.listeners.abort();
    this.sizeObserver?.disconnect();
    this.directionKeys.reset();
    this.stopAuto();
    this.phase = "loading";
    this.snapshot = undefined;
    this.game?.destroy(true);
  }

  private onSceneReady(): void {
    if (this.listeners.signal.aborted) return;
    this.resize();
    this.newRun("trial" in this.mode);
  }

  private resize(): void {
    if (!this.game) return;
    const view = this.fitView();
    if (!view) return;
    // Resize first: Phaser only restyles the canvas to the new size when the zoom is set.
    this.game.scale.resize(view.deviceWidth, view.deviceHeight);
    this.game.scale.setZoom(1 / view.ratio);
    if (this.phase !== "loading") this.scene.applyViewport(view.tilePixels);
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

  private newRun(skipTitle: boolean): void {
    const { catalog } = this.content;
    this.seed = this.nextSeed();
    this.stopAuto();
    this.dashArmed = false;
    // The title phase first, so showing the floor also fits the view to the screen.
    this.phase = "title";
    this.show(new GameEngine(catalog, this.scenarioId, { seed: this.seed }));
    this.modal = null;
    this.turnMode = false;
    this.saving = undefined;
    this.stored = skipTitle ? undefined : this.suspends.load(this.scenarioId);
    this.confirmingDiscard = false;
    this.render();
    if (skipTitle) this.beginRun();
    else this.showTitle();
  }

  /** Shows an engine's run behind the title screen or in play. */
  private show(engine: GameEngine): void {
    this.engine = engine;
    this.snapshot = engine.snapshot();
    this.hud.setGoalTile(this.content.catalog.scenarios.get(this.scenarioId)?.goalTileId ?? "");
    this.scene.showFloor(this.snapshot);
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
    if (this.phase !== "title" || this.confirmingDiscard || id === this.scenarioId || !this.offered.includes(id)) return;
    this.scenarioId = id;
    rememberScenario(id);
    this.show(new GameEngine(this.content.catalog, id, { seed: this.seed }));
    this.stored = this.suspends.load(id);
    this.render();
    this.showTitle();
  }

  private moveSelection(step: number): void {
    const index = this.offered.indexOf(this.scenarioId) + step;
    if (index >= 0 && index < this.offered.length) this.selectScenario(this.offered[index]);
  }

  /** Leaves a run, or the result screen, for the title screen. A run being played stays saved to continue. */
  private toTitle(): void {
    if ("trial" in this.mode) {
      this.mode.leave();
      return;
    }
    if (this.phase === "playing" && !this.suspends.available) return;
    if (this.phase !== "playing" && this.phase !== "ended") return;
    this.newRun(false);
  }

  /** What Enter and the touch pad do on the title screen: continue a saved run, or start a new one. */
  private titleDefault(): void {
    if (this.confirmingDiscard) return;
    if (this.stored && this.isPlayable(this.stored)) this.continueRun();
    else this.beginRun();
  }

  private isPlayable(run: StoredRun): boolean {
    return run.engineVersion === ENGINE_VERSION && run.contentHash === this.hash;
  }

  private identity(seed: number): RunIdentity {
    return { scenarioId: this.scenarioId, seed, engineVersion: ENGINE_VERSION, contentHash: this.hash };
  }

  /** Starts a new run from the title screen, replacing any saved run of the scenario. */
  private beginRun(): void {
    if (!this.snapshot || !this.engine || this.phase !== "title") return;
    if ("trial" in this.mode) {
      this.enterRun();
      return;
    }
    const identity = this.identity(this.seed);
    this.saving = { identity, before: "", tail: "", commandCount: 0 };
    this.suspends.begin(identity, this.engine.serializableState(), summaryOf(this.snapshot));
    this.stored = undefined;
    this.enterRun();
    if (!this.suspends.available && !this.warnedNoStorage) {
      this.warnedNoStorage = true;
      this.hud.toast("このブラウザには保存できないので、閉じると冒険の続きは遊べません。");
    }
  }

  /**
   * Continues the saved run: from the state it had on entering its current floor, or, if that cannot be used,
   * by replaying every command from its seed. The run is then saved again from where it stands.
   */
  private continueRun(): void {
    const stored = this.stored;
    if (!stored || this.phase !== "title" || !this.isPlayable(stored)) return;
    const { catalog } = this.content;
    let engine: GameEngine | undefined;
    let commands: GameCommand[] = [];
    try {
      commands = SuspendStore.commands(stored);
      const run = { scenarioId: stored.scenarioId, seed: stored.seed, commands };
      try {
        engine = GameEngine.resume(catalog, { ...run, checkpoint: stored.checkpoint });
      } catch {
        engine = GameEngine.resume(catalog, run);
      }
    } catch {
      engine = undefined;
    }
    if (!engine || engine.snapshot().status !== "playing") {
      this.suspends.clear(stored.scenarioId);
      this.stored = undefined;
      this.showTitle();
      this.hud.toast("中断した冒険を読み込めませんでした。新しく始めてください。");
      return;
    }
    this.show(engine);
    this.seed = stored.seed;
    const identity = this.identity(stored.seed);
    const before = encodeTokens(commands);
    this.saving = { identity, before, tail: "", commandCount: commands.length };
    this.suspends.checkpoint(identity, before, commands.length, engine.serializableState(), summaryOf(engine.snapshot()));
    this.stored = undefined;
    this.enterRun();
  }

  private enterRun(): void {
    if (!this.snapshot) return;
    this.confirmingDiscard = false;
    this.phase = "playing";
    this.hud.hideOverlay();
    this.hud.banner(`${this.snapshot.floor}階`, this.snapshot.map.name);
    this.scene.startBgm();
    this.scene.playSound("se.message");
    this.render();
    if ("trial" in this.mode) this.hud.toast(this.mode.trial.scenario
      ? "工房の試遊：この冒険は通常のセーブに残りません。"
      : "工房の試遊：上の敵を向いて攻撃。道具は左下です。");
  }

  /** Sends a command to the engine and shows what happened; resting redraws the interface once for several turns. */
  private play(command: GameCommand, options: { render?: boolean } = {}): GameCommandResult | undefined {
    if (!this.engine || this.phase !== "playing") return undefined;
    const result = this.engine.dispatch(command);
    const snapshot = result.snapshot;
    this.snapshot = snapshot;
    this.saveCommand(result);
    this.scene.present(result.events, snapshot);
    if (result.events.some((event) => event.type === "FloorChanged")) this.hud.banner(`${snapshot.floor}階`, snapshot.map.name);
    const stairs = result.events.find((event) => event.type === "StairsReached");
    if (stairs?.type === "StairsReached" && snapshot.status === "playing") this.onStairsReached(stairs.at);
    this.explainIgnored(result);
    if (snapshot.status !== "playing") {
      this.phase = "ended";
      this.modal = null;
      const record = this.records.update(this.scenarioId, snapshot);
      window.setTimeout(() => {
        if (this.snapshot === snapshot && this.phase === "ended") this.hud.showResult(snapshot, record);
      }, RESULT_DELAY_MS);
    }
    if (options.render !== false) this.render();
    return result;
  }

  private goalTileId(): string {
    return this.content.catalog.scenarios.get(this.scenarioId)?.goalTileId ?? "";
  }

  private pace(): number {
    return speedScale(this.settings.animationSpeed);
  }

  /** Arms or disarms a dash: the next direction runs until something happens. */
  private toggleDash(announce: boolean): void {
    if (this.phase !== "playing" || this.modal) return;
    this.dashArmed = !this.dashArmed;
    if (this.dashArmed && announce) this.hud.toast("走る方向を押してください。");
    this.render();
  }

  private disarmDash(): void {
    if (!this.dashArmed) return;
    this.dashArmed = false;
    this.render();
  }

  private startDash(direction: Direction): void {
    this.dashArmed = false;
    this.stopAuto();
    if (this.phase !== "playing" || this.modal) {
      this.render();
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

  /** Waits until HP is full, an enemy is in sight, or anything happens. */
  private startRest(): void {
    this.dashArmed = false;
    this.stopAuto();
    if (this.phase !== "playing" || this.modal || !this.snapshot) return;
    const refusal = restRefusal(this.snapshot);
    if (refusal) {
      this.hud.toast(refusal);
      this.render();
      return;
    }
    this.restStep(0);
  }

  private restStep(turns: number): void {
    this.auto = undefined;
    let rested = turns;
    let resting = true;
    for (let count = 0; count < REST_TURNS_PER_STEP && resting; count += 1) {
      const result = this.play({ type: "Wait" }, { render: false });
      rested += 1;
      resting = result !== undefined && this.phase === "playing" && !this.modal && keepResting(result, rested);
    }
    this.render();
    if (resting) this.auto = { kind: "rest", timer: window.setTimeout(() => this.restStep(rested), REST_STEP_MS / this.pace()) };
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

  private routeKey(event: KeyboardEvent, key: string): void {
    const snapshot = this.snapshot;
    if (!snapshot || this.modal?.view !== "route") return;
    const directions: Record<string, Direction> = {
      arrowup: "north", w: "north", arrowdown: "south", s: "south",
      arrowleft: "west", a: "west", arrowright: "east", d: "east",
    };
    const direction = directions[key] ?? DIAGONAL_KEYS[key] ?? NUMPAD_DIRECTIONS[event.code];
    if (direction) {
      const { x, y } = this.modal.cursor;
      const delta = DIRECTION_DELTAS[direction];
      this.selectRoute({
        x: Phaser.Math.Clamp(x + delta.x, 0, snapshot.map.width - 1),
        y: Phaser.Math.Clamp(y + delta.y, 0, snapshot.map.height - 1),
      });
    } else if (key === "g") this.selectLandmark("stairs");
    else if (key === "i") this.selectLandmark("loot");
    else if (key === "home") this.selectLandmark("here");
    else if (key === "l" && !event.repeat) this.closeModal();
    else if (key === "enter") {
      if (event.target instanceof HTMLButtonElement && event.target.closest(".route-card")) return;
      if (!event.repeat) this.travel();
    } else return;
    event.preventDefault();
  }

  /** Confirmed itineraries are not commands themselves. Clicking on a chart can never spend a turn. */
  private travel(): void {
    const snapshot = this.snapshot;
    if (!snapshot || this.modal?.view !== "route" || this.phase !== "playing" || routeWarning(snapshot)) return;
    const path = knownRoute(snapshot, this.modal.cursor, this.goalTileId());
    if (!path?.length) return;
    this.modal = null;
    this.turnMode = false;
    this.directionKeys.reset();
    this.scene.setPace(this.pace() * DASH_PACE);
    this.routeStep(path, 0);
  }

  private routeStep(path: Position[], index: number): void {
    const before = this.snapshot;
    if (!before || this.phase !== "playing" || this.modal || routeWarning(before)) {
      this.stopAuto();
      return;
    }
    const direction = directionToward(before.player.position, path[index]);
    if (!direction) {
      this.stopAuto();
      return;
    }
    this.auto = {
      kind: "route",
      timer: window.setTimeout(() => this.routeStep(path, index + 1), DASH_STEP_MS / this.pace()),
    };
    const result = this.play({ type: "MovePlayer", direction });
    if (!result || index + 1 >= path.length) {
      this.stopAuto();
    } else if (!mayContinueRoute(before, result, path[index], this.goalTileId())) {
      this.stopAuto();
      // Pickups, combat and hunger already have their own log and sound.
      if (!interrupts(result)) {
        this.hud.toast(enemyInSight(result.snapshot) ? "敵を発見。ここで止まります。" : "新しい発見。ここで止まります。");
        this.scene.playSound("se.message");
      }
    }
  }

  private faceTarget(): void {
    if (!this.snapshot || this.modal || this.phase !== "playing") return;
    const next = nextTarget(contacts(this.snapshot));
    if (!next) return;
    this.directionKeys.reset();
    this.dashArmed = false;
    this.play({ type: "Turn", direction: next.direction });
  }

  /** Releasing and pressing again still permits deliberate air swings. Holding never changes targets. */
  private attack(repeat: boolean): boolean {
    if (!this.snapshot) return false;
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
    const travelling = this.auto.kind === "route";
    window.clearTimeout(this.auto.timer);
    this.auto = undefined;
    this.scene.setPace(this.pace());
    if (travelling) this.render();
    return true;
  }

  /** Adds a command to the suspend save: the floor's commands after every command, and a checkpoint on each new floor. */
  private saveCommand(result: GameCommandResult): void {
    const saving = this.saving;
    if (!saving || !this.engine) return;
    const token = encodeCommand(result.command);
    saving.commandCount += 1;
    if (result.snapshot.status !== "playing") {
      this.suspends.clear(saving.identity.scenarioId);
      this.saving = undefined;
    } else if (result.events.some((event) => event.type === "FloorChanged")) {
      saving.before += saving.tail + token;
      saving.tail = "";
      this.suspends.checkpoint(saving.identity, saving.before, saving.commandCount, this.engine.serializableState(), summaryOf(result.snapshot));
    } else {
      saving.tail += token;
      this.suspends.record(saving.identity.scenarioId, saving.tail, summaryOf(result.snapshot));
    }
  }

  private explainIgnored(result: GameCommandResult): void {
    const ignored = result.events.find((event) => event.type === "CommandIgnored");
    if (!ignored || ignored.type !== "CommandIgnored") return;
    const message = result.events.find((event) => event.type === "MessageAdded");
    if (message?.type === "MessageAdded") this.hud.toast(message.message.text);
    else if (ignored.reason === "no-item") this.hud.toast("その枠は空です。");
    else if (ignored.reason === "nothing-equipped") this.hud.toast("そこには何も装備していません。");
    else if (ignored.reason === "not-on-stairs") this.hud.toast("階段の上に立つと下りられます。");
  }

  private render(): void {
    if (!this.snapshot) return;
    this.hud.render({
      snapshot: this.snapshot,
      seed: this.seed,
      modal: this.modal,
      turnMode: this.turnMode,
      dashArmed: this.dashArmed,
      walking: this.auto?.kind === "route",
      settings: this.settings,
      suspendable: this.suspends.available,
    });
  }

  /** Asks whether to take the stairs once the step onto them has played, or takes them at once when asking is turned off. */
  private onStairsReached(at: Position): void {
    window.setTimeout(() => {
      const snapshot = this.snapshot;
      if (!snapshot?.onStairs || this.phase !== "playing" || this.modal) return;
      if (snapshot.player.position.x !== at.x || snapshot.player.position.y !== at.y) return;
      if (this.settings.confirmStairs) this.openModal({ view: "stairs" });
      else this.descend();
    }, STAIRS_PROMPT_DELAY_MS / this.pace());
  }

  private descend(): void {
    if (this.modal?.view === "stairs") this.modal = null;
    if (this.phase === "playing") this.play({ type: "Descend" });
    else this.render();
  }

  /** The stairs key goes down without asking, since pressing it already is the choice. */
  private takeStairs(): void {
    if (this.snapshot?.onStairs) this.descend();
    else this.hud.toast("階段の上に立つと下りられます。");
  }

  private applySettings(settings: Settings, redrawDialog = false): void {
    this.settings = settings;
    if (!("trial" in this.mode)) saveSettings(settings);
    this.scene.setVolumes(settings.musicVolume / 100, settings.effectsVolume / 100);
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
    const result = this.play(turnOnly || this.turnMode ? { type: "Turn", direction } : { type: "MovePlayer", direction });
    return !!result && !turnOnly && !this.turnMode && !interrupts(result) && !enemyInSight(result.snapshot);
  }

  /** A step from the arrow or WASD keys; returns whether holding the keys should keep stepping. */
  private keyStep(direction: Direction): boolean {
    if (this.phase !== "playing" || this.modal || this.auto) return false;
    if (this.dashArmed) {
      this.startDash(direction);
      return false;
    }
    return this.step(direction, this.shiftHeld);
  }

  private onGamepad(key:PadKey):void{
    if(this.phase==="loading"||("studioOpen" in this.mode&&this.mode.studioOpen()))return;
    this.root.classList.add("using-pad");
    if(this.modal||this.phase==="title"||this.phase==="ended"){
      const area=this.root.querySelector<HTMLElement>(this.modal?"#modal":"#overlay");
      if(!area)return;
      if(key==="b"){
        if(this.modal)this.closeModal();else if(this.phase==="ended")this.toTitle();
      }else if(key==="y"&&this.phase==="title"&&"studio" in this.mode)this.mode.studio();
      else if(isArrow(key))steerFocus(area,key);
      else if(key==="a"){
        const active=document.activeElement;
        if(active instanceof HTMLButtonElement&&area.contains(active))active.click();
        else if(this.modal?.view==="stairs")this.descend();
        else if(this.phase==="title")this.titleDefault();
        else padFocus(area);
      }
      return;
    }
    if(this.stopAuto())return;
    if(isArrow(key)){
      this.dashArmed=false;this.step({up:"north",down:"south",left:"west",right:"east"}[key] as Direction,this.turnMode);
    }else if(key==="a")this.play({type:"Attack"});
    else if(key==="b")this.openModal({view:"bag"});
    else if(key==="x")this.play({type:"Wait"});
    else if(key==="y")this.toggleTurnMode();
    else if(key==="start")this.openModal({view:"menu"});
    else if(key==="r")this.takeStairs();
  }

  private onKey(event: KeyboardEvent): void {
    if ("studioOpen" in this.mode && this.mode.studioOpen()) return;
    this.shiftHeld = event.shiftKey;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key.toLowerCase();
    if (this.modal) {
      this.onModalKey(event, key);
      return;
    }
    if (this.phase === "title" || this.phase === "ended") {
      if ((key === "enter" || key === " ") && event.target instanceof HTMLButtonElement && event.target.dataset.action === "studio") return;
      if (key === "o") {
        this.openModal({ view: "settings" });
      } else if (this.phase === "title" && this.confirmingDiscard && key === "escape") {
        this.keepRun();
      } else if (this.phase === "title" && (key === "arrowup" || key === "w" || event.code === "Numpad8")) {
        this.moveSelection(-1);
      } else if (this.phase === "title" && (key === "arrowdown" || key === "s" || event.code === "Numpad2")) {
        this.moveSelection(1);
      } else if (this.phase === "ended" && key === "escape") {
        this.toTitle();
      } else if (key === "enter" || key === " " || (this.phase === "ended" && key === "r")) {
        if (this.phase === "title") this.titleDefault();
        else this.newRun(true);
      } else {
        return;
      }
      event.preventDefault();
      return;
    }
    if (this.phase !== "playing") return;
    // Any key stops a dash or rest, and does nothing else.
    if (this.auto) {
      event.preventDefault();
      if (!event.repeat) this.stopAuto();
      return;
    }
    if (DirectionKeys.handles(event.code)) {
      event.preventDefault();
      if (!event.repeat) this.directionKeys.press(event.code);
      return;
    }
    const now = performance.now();
    if (event.repeat && now - this.lastKeyAt < KEY_REPEAT_MS) {
      event.preventDefault();
      return;
    }
    const direction = NUMPAD_DIRECTIONS[event.code] ?? DIAGONAL_KEYS[key];
    const slot = bagSlotForKey(event.code);
    // An armed dash waits for a direction; Esc or V takes it back, and other keys do their usual thing.
    if (this.dashArmed && !direction && key !== "shift") {
      this.disarmDash();
      if (key === "escape" || key === "v") {
        event.preventDefault();
        return;
      }
    }
    let handled = true;
    if (direction && this.dashArmed) this.startDash(direction);
    else if (direction) {
      if (!event.repeat || this.heldStep === event.code) {
        this.heldStep = this.step(direction, event.shiftKey) ? event.code : undefined;
      }
    } else if (slot !== undefined) this.openItem({ kind: "bag", slot });
    else if (key === "f" || key === "j" || key === "enter" || event.code === "Numpad0") this.attack(event.repeat);
    else if (key === "l" && !event.repeat) this.openRoute();
    else if (key === "x" && !event.repeat) this.faceTarget();
    else if (key === " " || key === "." || event.code === "Numpad5") this.play({ type: "Wait" });
    else if (key === ">" || key === "g") this.takeStairs();
    else if (key === "b" || key === "i") this.openModal({ view: "bag" });
    else if (key === "m") this.toggleMap();
    else if (key === "t") this.toggleTurnMode();
    else if (key === "o") this.openModal({ view: "settings" });
    else if (key === "?" || key === "h") this.openModal({ view: "help" });
    else if (key === "escape") this.openModal({ view: "menu" });
    else if (key === "v") this.toggleDash(true);
    else if (key === "r") this.startRest();
    else handled = false;
    if (handled) {
      event.preventDefault();
      this.lastKeyAt = now;
    }
  }

  private onModalKey(event: KeyboardEvent, key: string): void {
    const modal = this.modal;
    if (!modal) return;
    const slot = bagSlotForKey(event.code);
    if (key === "escape" || key === "backspace") {
      this.closeModal();
    } else if (modal.view === "route") {
      this.routeKey(event, key);
      return;
    } else if (modal.view === "stairs") {
      // A key still held from walking onto the stairs never answers the question.
      if (!event.repeat && (key === "enter" || key === " " || key === "y" || key === ">" || key === "g")) this.descend();
      else if (!event.repeat && key === "n") this.closeModal();
      else if (!event.repeat) return;
    } else if (modal.view === "settings") {
      if (key !== "o") return;
      this.closeModal();
    } else if (slot !== undefined && (modal.view === "item" || modal.view === "bag")) {
      this.openItem({ kind: "bag", slot }, modal.view === "bag" ? "bag" : modal.returnTo);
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
    else if (action === "continue") this.continueRun();
    else if (action === "new-run") this.askDiscard();
    else if (action === "discard-run") this.discardRun();
    else if (action === "keep-run") this.keepRun();
    else if (action === "restart") this.newRun(true);
    else if (action === "to-title") this.toTitle();
    else if (action === "studio" && this.phase === "title" && "studio" in this.mode) this.mode.studio();
    else if (action === "pick-scenario") this.selectScenario(target.dataset.scenario ?? "");
    else if (action === "settings") this.openModal({ view: "settings" });
    else if (action === "reset-settings") this.applySettings({ ...DEFAULT_SETTINGS }, true);
    else if (action === "close-modal") this.closeModal();
    else if (action === "modal-backdrop") {
      if (event.target === target) this.closeModal();
    } else if (this.phase !== "playing") return;
    else if (action === "route") this.openRoute();
    else if (action === "bag") this.openModal({ view: "bag" });
    else if (action === "target") this.faceTarget();
    else if (action === "stairs" || action === "loot" || action === "here") this.selectLandmark(action);
    else if (action === "travel") this.travel();
    else if (action === "chart" && target instanceof HTMLCanvasElement && this.snapshot && this.modal?.view === "route") {
      this.selectRoute(chartPoint(this.snapshot, target, event.clientX, event.clientY, this.modal.cursor));
    } else if (action === "inspect-bag") this.openItem({ kind: "bag", slot: Number(target.dataset.slot) }, this.modal?.view === "bag" ? "bag" : undefined);
    else if (action === "inspect-equipment") {
      this.openItem({ kind: "equipment", slot: target.dataset.slot as EquipmentSlot }, this.modal?.view === "bag" ? "bag" : undefined);
    } else if (action === "use-item") this.useSelected();
    else if (action === "drop-item") this.dropSelected();
    else if (action === "descend") this.descend();
    else if (action === "menu") this.openModal({ view: "menu" });
    else if (action === "help") this.openModal({ view: "help" });
  }

  private bindPad(): void {
    for (const button of this.root.querySelectorAll<HTMLButtonElement>("#pad button")) {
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
          const direction = button.dataset.dir;
          if (this.offered.length > 1 && (direction === "north" || direction === "south")) this.moveSelection(direction === "north" ? -1 : 1);
          else this.titleDefault();
          return;
        }
        if (this.phase !== "playing") return;
        stop();
        // Touching any control stops a dash or rest, and does nothing else.
        if (this.stopAuto()) return;
        button.setPointerCapture(event.pointerId);
        button.classList.add("pressed");
        if (button.dataset.pad === "wait") {
          // A tap waits one turn; holding on starts resting.
          this.onPad(button);
          delay = window.setTimeout(() => {
            if (this.phase === "playing" && !this.modal) this.startRest();
          }, WAIT_HOLD_MS);
        } else if (this.onPad(button)) {
          delay = window.setTimeout(() => {
            interval = window.setInterval(() => {
              if (this.phase !== "playing" || this.modal || this.auto || !this.onPad(button, true)) stop();
            }, PAD_REPEAT_MS);
          }, PAD_REPEAT_DELAY_MS);
        }
      });
      window.addEventListener("blur", stop, { signal: this.listeners.signal });
      this.listeners.signal.addEventListener("abort", stop, { once: true });
      for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) button.addEventListener(type, stop);
      button.addEventListener("contextmenu", (event) => event.preventDefault());
    }
  }

  /**
   * Touching the map faces the player toward the touch without using a turn, sliding the finger re-aims, and
   * lifting it steps one tile that way. Sliding back onto the player cancels the step. Mouse clicks are ignored.
   */
  private bindMapTouch(): void {
    const root = this.hud.gameRoot;
    let pointerId: number | undefined;
    let aim: Direction | undefined;
    const aimAt = (event: PointerEvent): Direction | undefined => {
      const canvas = root.querySelector("canvas");
      const rect = canvas?.getBoundingClientRect();
      if (!canvas || !rect || rect.width === 0 || rect.height === 0) return undefined;
      return this.scene.directionAt(
        ((event.clientX - rect.left) * canvas.width) / rect.width,
        ((event.clientY - rect.top) * canvas.height) / rect.height,
      );
    };
    const face = (direction: Direction | undefined) => {
      aim = direction;
      if (direction && this.snapshot?.player.facing !== direction) this.play({ type: "Turn", direction });
    };
    const release = (event: Event) => {
      if ((event as PointerEvent).pointerId !== pointerId) return;
      pointerId = undefined;
      aim = undefined;
    };
    root.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" || !this.settings.tapToMove || pointerId !== undefined || this.phase !== "playing" || this.modal) return;
      event.preventDefault();
      // Touching the map stops a dash or rest, and does nothing else.
      if (this.stopAuto()) return;
      pointerId = event.pointerId;
      root.setPointerCapture(event.pointerId);
      face(aimAt(event));
    });
    root.addEventListener("pointermove", (event) => {
      if (event.pointerId !== pointerId) return;
      const direction = aimAt(event);
      if (direction !== aim) face(direction);
    });
    root.addEventListener("pointerup", (event) => {
      if (event.pointerId !== pointerId) return;
      const direction = aim;
      release(event);
      if (!direction || this.phase !== "playing" || this.modal) return;
      if (this.dashArmed) this.startDash(direction);
      else this.step(direction, false);
    });
    root.addEventListener("pointercancel", release);
    root.addEventListener("lostpointercapture", release);
    root.addEventListener("contextmenu", (event) => event.preventDefault());
  }

  /** Runs a touch control; returns whether holding it down should repeat it. */
  private onPad(button: HTMLButtonElement, repeat = false): boolean {
    if (this.modal) return false;
    const direction = button.dataset.dir as Direction | undefined;
    if (direction && this.dashArmed) {
      this.startDash(direction);
      return false;
    }
    if (direction) {
      return this.step(direction, false);
    }
    switch (button.dataset.pad) {
      case "attack":
        this.disarmDash();
        return this.attack(repeat);
      case "wait":
        this.disarmDash();
        this.play({ type: "Wait" });
        return false;
      case "dash":
        this.toggleDash(false);
        return false;
      case "turn":
        this.disarmDash();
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
    if (!this.snapshot || (this.phase !== "playing" && modal.view !== "settings")) return;
    this.stopAuto();
    this.dashArmed = false;
    this.directionKeys.reset();
    this.heldStep = this.heldTarget = undefined;
    this.modal = modal;
    this.render();
  }

  private openItem(source: ItemSource, returnTo?: "bag"): void {
    if (source.kind === "bag" && !this.snapshot?.inventory[source.slot]) {
      this.hud.toast(`バッグの${source.slot + 1}番目は空です。`);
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
    this.hud.toast(this.turnMode ? "向き固定オン：方向を押すと向きだけ変わります。" : "向き固定オフ：方向を押すと移動します。");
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
    this.suspends.clear(this.stored.scenarioId);
    this.stored = undefined;
    this.beginRun();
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

/** The scenario chosen last time, when it is still offered, or else the start scenario. */
function rememberedScenario(offered: string[]): string {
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
  const [defaultText, overrideText] = await Promise.all([fetchText(defaultWorkbook.url, true), fetchText(overrideWorkbook.url, false)]);
  const defaults: WorkbookSource = { text: defaultText ?? "", source: defaultWorkbook.source, baseUrl: defaultWorkbook.baseUrl };
  const override: WorkbookSource | undefined =
    overrideText === undefined ? undefined : { text: overrideText, source: overrideWorkbook.source, baseUrl: overrideWorkbook.baseUrl };
  return { content: loadGameContent(defaults, override), sources: { defaults, override } };
}

async function fetchText(url: string, required: boolean): Promise<string | undefined> {
  const response = await fetch(url, { cache: "no-store" });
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
  const app = document.querySelector("#app");
  if (!app) return;
  const panel = document.createElement("main");
  panel.className = "startup-error";
  const heading = document.createElement("h1");
  heading.textContent = "ゲームデータを読み込めませんでした";
  const help = document.createElement("p");
  help.textContent = "下の問題を直してワークブックを保存してください。開発サーバーが自動で再読み込みします。";
  const details = document.createElement("pre");
  details.textContent = error instanceof Error ? error.message : String(error);
  panel.append(heading, help, details);
  app.replaceChildren(panel);
}

void loadContent()
  .then(({ content, sources }) => {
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
      studio: () => {
        if (opening) return;
        opening = true;
        void import("./ui/studio").then(({ Studio }) => {
          studio ??= new Studio(sources, (test, trial) => {
            mount(test, { trial, leave: () => {
              mount(content, standard);
              studio?.open();
            } });
          });
          studio.open();
        }).catch(() => {
          window.alert("工房を開けませんでした。ページを読み直してもう一度お試しください。");
        }).finally(() => { opening = false; });
      },
    };
    mount(content, standard);
    startPad();
  })
  .catch((error: unknown) => renderStartupError(error));
