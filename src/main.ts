import Phaser from "phaser";
import { loadGameContent, type LoadedGameContent } from "./core/content";
import { GameEngine } from "./core/GameEngine";
import { INVENTORY_SIZE, type GameCommand, type GameEvent } from "./core/gameProtocol";
import type { Direction, GameSnapshot, InventoryItem, Position, TileDefinition } from "./core/types";
import { formatWorkbookIssue, type WorkbookReport, type WorkbookSource } from "./core/workbook/resolve";
import "./styles.css";

const TILE = 48;
const VIEW_WIDTH = 912;
const VIEW_HEIGHT = 624;
const MOVE_MS = 110;
const REPEAT_MS = 120;
const BEST_RECORD_KEY = "open-rogue.best-record";
const FONT = "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif";
const SOUND_PRIORITY = [
  "se.levelup",
  "se.clear",
  "se.gameover",
  "se.stairs",
  "se.defeat",
  "se.pickup",
  "se.attack",
  "se.hit",
  "se.item",
  "se.message",
];

const defaultWorkbook = { url: "/content/default/default.fods", source: "default.fods", baseUrl: "/content/default/" };
const overrideWorkbook = { url: "/content/override/override.fods", source: "override.fods", baseUrl: "/content/override/" };

interface BestRecord {
  deepestFloor: number;
  highestLevel: number;
  clears: number;
  fastestClear?: number;
}

type Phase = "title" | "playing" | "ended";

class RogueScene extends Phaser.Scene {
  private engine?: GameEngine;
  private snapshot?: GameSnapshot;
  private phase: Phase = "title";
  private seed = 0;
  private tileImages: Phaser.GameObjects.Image[][] = [];
  private readonly entitySprites = new Map<string, Phaser.GameObjects.Image>();
  private overlay?: Phaser.GameObjects.Container;
  private lastInputAt = Number.NEGATIVE_INFINITY;
  private bgmStarted = false;
  private readonly assetNotes: string[] = [];

  constructor(private readonly content: LoadedGameContent) {
    super("rogue");
  }

  preload(): void {
    const { images, audio } = this.content.catalog.pack.assets;
    for (const key of this.imageKeys()) this.load.image(key, images[key].url);
    for (const [key, source] of Object.entries(audio)) this.load.audio(key, source.url);
  }

  create(): void {
    if (this.queueAssetFallbacks()) {
      this.load.once(Phaser.Loader.Events.COMPLETE, () => this.startGame());
      this.load.start();
    } else {
      this.startGame();
    }
  }

  /** Images the start scenario can show; unused records, such as placeholder slots, are not loaded. */
  private imageKeys(): string[] {
    const { catalog } = this.content;
    return catalog.sceneImageKeys(catalog.pack.entryScenarioId).filter((key) => catalog.pack.assets.images[key]);
  }

  /** Queues the default workbook's file for every override image or sound that failed to load. */
  private queueAssetFallbacks(): boolean {
    const { images, audio } = this.content.catalog.pack.assets;
    let queued = false;
    for (const key of this.imageKeys()) {
      const source = images[key];
      if (this.textures.exists(key)) continue;
      this.assetNotes.push(`${source.url} could not be loaded${source.fallbackUrl ? ", so the default image is used" : ""}.`);
      if (source.fallbackUrl) {
        this.load.image(key, source.fallbackUrl);
        queued = true;
      }
    }
    if (!(this.sound instanceof Phaser.Sound.NoAudioSoundManager)) {
      for (const [key, source] of Object.entries(audio)) {
        if (this.cache.audio.exists(key)) continue;
        this.assetNotes.push(`${source.url} could not be loaded${source.fallbackUrl ? ", so the default sound is used" : ""}.`);
        if (source.fallbackUrl) {
          this.load.audio(key, source.fallbackUrl);
          queued = true;
        }
      }
    }
    return queued;
  }

  private startGame(): void {
    ensureHudRegions();
    renderWorkbookPanel(this.content.report, this.assetNotes);
    this.cameras.main.setBackgroundColor("#07090c");
    // Keys are handled straight from the DOM so every press counts once, even while rendering is throttled.
    window.addEventListener("keydown", (event) => this.onKey(event));
    this.input.on("pointerdown", () => {
      if (this.phase === "title") this.beginRun();
      else if (this.phase === "ended") this.newRun(true);
    });
    this.newRun(false);
  }

  /** The first run uses the seed from a ?seed= URL parameter when there is one, so a dungeon can be replayed. */
  private nextSeed(): number {
    const requested = new URLSearchParams(window.location.search).get("seed");
    if (!this.engine && requested !== null && /^\d{1,10}$/.test(requested) && Number(requested) <= 0xffffffff) {
      return Number(requested);
    }
    return crypto.getRandomValues(new Uint32Array(1))[0];
  }

  /** Starts a run with a new seed. The title screen shows over the first floor unless skipTitle is set. */
  private newRun(skipTitle: boolean): void {
    const { catalog } = this.content;
    this.seed = this.nextSeed();
    this.engine = new GameEngine(catalog, catalog.pack.entryScenarioId, { seed: this.seed });
    this.snapshot = this.engine.snapshot();
    this.overlay?.destroy();
    this.overlay = undefined;
    this.buildFloor(this.snapshot);
    if (skipTitle) {
      this.beginRun();
    } else {
      this.phase = "title";
      this.showTitle(this.snapshot);
      this.refreshHud();
    }
  }

  private beginRun(): void {
    if (!this.snapshot) return;
    this.overlay?.destroy();
    this.overlay = undefined;
    this.phase = "playing";
    this.startBgm();
    this.cameras.main.fadeIn(300, 0, 0, 0);
    this.showBanner(`Floor ${this.snapshot.floor} · ${this.snapshot.map.name}`);
    this.playSound(this.snapshot.latestMessage.soundKey);
    this.refreshHud();
  }

  private onKey(event: KeyboardEvent): void {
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
    if (key === "r") {
      this.newRun(true);
      return;
    }
    const command = keyToCommand(event);
    if (!command) return;
    event.preventDefault();
    const now = performance.now();
    if (event.repeat && now - this.lastInputAt < REPEAT_MS) return;
    this.lastInputAt = now;
    this.play(command);
  }

  private play(command: GameCommand): void {
    if (!this.engine || this.phase !== "playing") return;
    const result = this.engine.dispatch(command);
    const snapshot = result.snapshot;
    this.startBgm();
    this.showEffects(result.events, snapshot);
    if (result.events.some((event) => event.type === "FloorChanged")) {
      this.buildFloor(snapshot);
      this.cameras.main.fadeIn(450, 0, 0, 0);
      this.showBanner(`Floor ${snapshot.floor} · ${snapshot.map.name}`);
    } else {
      this.syncEntities(snapshot, result.events);
      this.updateFog(snapshot);
    }
    this.snapshot = snapshot;
    this.playEventSounds(result.events);
    if (snapshot.status !== "playing") {
      this.phase = "ended";
      const record = updateBestRecord(snapshot);
      this.time.delayedCall(700, () => this.showEnd(snapshot, record));
    }
    this.refreshHud();
  }

  private refreshHud(): void {
    if (!this.snapshot) return;
    renderHud(this.snapshot, this.content, this.seed);
    document.querySelector("#restart-run")?.addEventListener("click", () => this.newRun(true), { once: true });
    for (const slot of document.querySelectorAll<HTMLElement>(".bag li[data-slot]")) {
      slot.addEventListener("click", () => this.play({ type: "UseItem", slot: Number(slot.dataset.slot) }), { once: true });
    }
  }

  private buildFloor(snapshot: GameSnapshot): void {
    for (const row of this.tileImages) for (const image of row) image.destroy();
    for (const sprite of this.entitySprites.values()) sprite.destroy();
    this.entitySprites.clear();
    const tileAssets = new Map(snapshot.tiles.map((tile) => [tile.id, tile.assetKey]));
    this.tileImages = snapshot.map.cells.map((row, y) =>
      row.map((tileId, x) =>
        this.add
          .image(x * TILE + TILE / 2, y * TILE + TILE / 2, tileAssets.get(tileId) ?? "__MISSING")
          .setDisplaySize(TILE, TILE)
          .setDepth(0),
      ),
    );
    const camera = this.cameras.main;
    camera.setBounds(-TILE * 3, -TILE * 3, snapshot.map.width * TILE + TILE * 6, snapshot.map.height * TILE + TILE * 6);
    this.syncEntities(snapshot, []);
    this.updateFog(snapshot);
    const player = this.entitySprites.get(snapshot.player.id);
    if (player) {
      camera.startFollow(player, true, 0.18, 0.18);
      camera.centerOn(player.x, player.y);
    }
  }

  private syncEntities(snapshot: GameSnapshot, events: GameEvent[]): void {
    const present = new Set(snapshot.entities.map((entity) => entity.id));
    const defeated = new Set(events.flatMap((event) => (event.type === "ActorDefeated" ? [event.actorId] : [])));
    const teleported = new Set(events.flatMap((event) => (event.type === "Teleported" ? [event.actorId] : [])));
    for (const [id, sprite] of this.entitySprites) {
      if (present.has(id)) continue;
      this.entitySprites.delete(id);
      this.tweens.killTweensOf(sprite);
      if (defeated.has(id)) {
        this.burst(sprite.x, sprite.y, 0xffd8a8);
        sprite.setTintFill(0xffffff);
        this.tweens.add({
          targets: sprite,
          scaleX: sprite.scaleX * 1.35,
          scaleY: sprite.scaleY * 1.35,
          alpha: 0,
          duration: 260,
          ease: "Quad.easeOut",
          onComplete: () => sprite.destroy(),
        });
      } else {
        this.tweens.add({ targets: sprite, y: sprite.y - 14, alpha: 0, duration: 240, onComplete: () => sprite.destroy() });
      }
    }
    for (const entity of snapshot.entities) {
      const { x, y } = worldCenter(entity.position);
      let sprite = this.entitySprites.get(entity.id);
      if (!sprite) {
        sprite = this.add
          .image(x, y, entity.assetKey)
          .setDisplaySize(TILE, TILE)
          .setDepth(entity.kind === "item" ? 5 : entity.kind === "player" ? 12 : 10);
        this.entitySprites.set(entity.id, sprite);
      } else if (sprite.x !== x || sprite.y !== y) {
        this.tweens.killTweensOf(sprite);
        if (teleported.has(entity.id)) sprite.setPosition(x, y);
        else this.tweens.add({ targets: sprite, x, y, duration: MOVE_MS, ease: "Quad.easeOut" });
      }
      const visible = snapshot.visible[entity.position.y]?.[entity.position.x] === "1";
      const explored = snapshot.explored[entity.position.y]?.[entity.position.x] === "1";
      if (entity.kind === "player") sprite.setVisible(true);
      else if (entity.kind === "item") sprite.setVisible(explored).setAlpha(visible ? 1 : 0.5);
      else sprite.setVisible(visible);
    }
  }

  private updateFog(snapshot: GameSnapshot): void {
    this.tileImages.forEach((row, y) =>
      row.forEach((image, x) => {
        if (snapshot.visible[y][x] === "1") image.setVisible(true).clearTint();
        else if (snapshot.explored[y][x] === "1") image.setVisible(true).setTint(0x46506a);
        else image.setVisible(false);
      }),
    );
  }

  private showEffects(events: GameEvent[], snapshot: GameSnapshot): void {
    const positionOf = (id: string): Position | undefined => {
      const entity = snapshot.entities.find((candidate) => candidate.id === id);
      if (entity) return worldCenter(entity.position);
      const sprite = this.entitySprites.get(id);
      return sprite && { x: sprite.x, y: sprite.y };
    };
    const player = worldCenter(snapshot.player.position);
    for (const event of events) {
      switch (event.type) {
        case "DamageDealt": {
          const at = positionOf(event.defenderId);
          if (!at) break;
          const hitPlayer = event.defenderId === snapshot.player.id;
          this.floatText(
            at.x,
            at.y,
            event.critical ? `${event.amount}!` : `${event.amount}`,
            hitPlayer ? "#ff7b72" : event.critical ? "#ffd33d" : "#f0f6fc",
            event.critical ? 26 : 19,
          );
          const defender = this.entitySprites.get(event.defenderId);
          if (defender) this.flash(defender, hitPlayer ? 0xff5c5c : 0xffffff);
          const attacker = this.entitySprites.get(event.attackerId);
          const attackerAt = positionOf(event.attackerId);
          if (attacker && attackerAt && attacker !== defender && event.attackerId !== event.defenderId) {
            this.bump(attacker, attackerAt, at);
          }
          if (hitPlayer) this.cameras.main.shake(150, event.critical ? 0.012 : 0.006);
          break;
        }
        case "StatChanged":
          if (event.actorId === snapshot.player.id && event.stat === "hp" && event.value > event.previousValue && event.reason.startsWith("item:")) {
            this.floatText(player.x, player.y, `+${event.value - event.previousValue}`, "#56d364", 20);
          }
          break;
        case "ItemPickedUp":
          this.floatText(player.x, player.y - 8, snapshot.inventory[event.slot]?.name ?? "Picked up", "#9ecbff", 14);
          break;
        case "InventoryFull":
          this.floatText(player.x, player.y, "Bag full", "#e3b341", 15);
          break;
        case "LevelGained":
          this.floatText(player.x, player.y - 18, `LEVEL ${event.level}!`, "#ffd33d", 28);
          this.ring(player.x, player.y, 0xffd33d);
          this.cameras.main.flash(260, 255, 214, 102);
          break;
        case "Teleported":
          this.ring(worldCenter(event.from).x, worldCenter(event.from).y, 0xa371f7);
          this.ring(worldCenter(event.to).x, worldCenter(event.to).y, 0xa371f7);
          break;
        case "MapRevealed":
          this.cameras.main.flash(300, 110, 160, 255);
          break;
        case "ItemUsed":
          if (event.effect === "blast") this.cameras.main.flash(200, 255, 248, 200);
          break;
        case "CommandIgnored":
          if (event.reason === "no-item") this.floatText(player.x, player.y, "Empty slot", "#8b949e", 14);
          break;
        default:
          break;
      }
    }
  }

  private floatText(x: number, y: number, text: string, color: string, size: number): void {
    const label = this.add
      .text(x, y - TILE * 0.45, text, {
        fontFamily: FONT,
        fontSize: `${size}px`,
        fontStyle: "bold",
        color,
        stroke: "#0d1117",
        strokeThickness: 5,
      })
      .setOrigin(0.5)
      .setDepth(40);
    this.tweens.add({
      targets: label,
      y: label.y - 30,
      alpha: 0,
      duration: 850,
      ease: "Cubic.easeOut",
      onComplete: () => label.destroy(),
    });
  }

  private flash(sprite: Phaser.GameObjects.Image, color: number): void {
    sprite.setTintFill(color);
    this.time.delayedCall(90, () => {
      if (sprite.active) sprite.clearTint();
    });
  }

  private bump(sprite: Phaser.GameObjects.Image, from: Position, toward: Position): void {
    this.tweens.killTweensOf(sprite);
    sprite.setPosition(from.x, from.y);
    this.tweens.add({
      targets: sprite,
      x: from.x + Math.sign(toward.x - from.x) * TILE * 0.3,
      y: from.y + Math.sign(toward.y - from.y) * TILE * 0.3,
      duration: 60,
      yoyo: true,
      ease: "Quad.easeOut",
    });
  }

  private burst(x: number, y: number, color: number): void {
    for (let index = 0; index < 10; index += 1) {
      const angle = (index / 10) * Math.PI * 2;
      const dot = this.add.circle(x, y, 3, color).setDepth(30);
      this.tweens.add({
        targets: dot,
        x: x + Math.cos(angle) * 30,
        y: y + Math.sin(angle) * 30,
        alpha: 0,
        duration: 380,
        ease: "Quad.easeOut",
        onComplete: () => dot.destroy(),
      });
    }
  }

  private ring(x: number, y: number, color: number): void {
    const circle = this.add.circle(x, y, 10).setStrokeStyle(3, color).setDepth(30);
    this.tweens.add({ targets: circle, scale: 4, alpha: 0, duration: 480, ease: "Quad.easeOut", onComplete: () => circle.destroy() });
  }

  private showBanner(text: string): void {
    const banner = this.add
      .text(VIEW_WIDTH / 2, 76, text, {
        fontFamily: FONT,
        fontSize: "30px",
        fontStyle: "bold",
        color: "#f0f6fc",
        stroke: "#07090c",
        strokeThickness: 7,
      })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(90)
      .setAlpha(0);
    this.tweens.add({ targets: banner, alpha: 1, y: 64, duration: 260, hold: 1100, yoyo: true, onComplete: () => banner.destroy() });
  }

  private showTitle(snapshot: GameSnapshot): void {
    const { pack } = this.content.catalog;
    const best = readBestRecord();
    const lines = [
      this.centerText(158, pack.title.toUpperCase(), 40, "#f0f6fc"),
      this.centerText(222, snapshot.objective, 18, "#9ecbff"),
      this.centerText(262, `${snapshot.floorCount} floors · take the stairs down on each one`, 15, "#8b949e"),
      this.pulse(this.centerText(350, "Press Enter to begin", 26, "#ffd33d")),
      this.centerText(430, "Move  Arrows / WASD      Diagonal  Q E Z C      Wait  Space", 15, "#c9d1d9"),
      this.centerText(458, "Use items  1 – 8      Restart  R", 15, "#c9d1d9"),
    ];
    if (best) {
      const clears = best.clears > 0 ? ` · ${best.clears} escape${best.clears === 1 ? "" : "s"}` : "";
      lines.push(this.centerText(520, `Best run: floor ${best.deepestFloor} · level ${best.highestLevel}${clears}`, 14, "#8b949e"));
    }
    this.showOverlay(0.84, lines);
  }

  private showEnd(snapshot: GameSnapshot, record: BestRecord): void {
    if (this.phase !== "ended" || this.snapshot !== snapshot) return;
    const won = snapshot.status === "won";
    const { progress } = snapshot;
    const fastest = record.fastestClear ? ` · fastest escape ${record.fastestClear} turns` : "";
    this.showOverlay(0.78, [
      this.centerText(200, won ? "YOU ESCAPED" : "YOU HAVE FALLEN", 46, won ? "#56d364" : "#ff7b72"),
      this.centerText(
        268,
        `Floor ${snapshot.floor} of ${snapshot.floorCount} · Level ${progress.level} · ${progress.kills} defeated · ${snapshot.turn} turns`,
        18,
        "#f0f6fc",
      ),
      this.centerText(306, `Best: floor ${record.deepestFloor} · level ${record.highestLevel}${fastest}`, 15, "#8b949e"),
      this.pulse(this.centerText(390, "Press Enter to delve again", 26, "#ffd33d")),
    ]);
  }

  private showOverlay(shade: number, items: Phaser.GameObjects.GameObject[]): void {
    this.overlay?.destroy();
    const background = this.add.rectangle(VIEW_WIDTH / 2, VIEW_HEIGHT / 2, VIEW_WIDTH, VIEW_HEIGHT, 0x07090c, shade);
    this.overlay = this.add.container(0, 0, [background, ...items]).setScrollFactor(0).setDepth(100);
  }

  private centerText(y: number, text: string, size: number, color: string): Phaser.GameObjects.Text {
    return this.add
      .text(VIEW_WIDTH / 2, y, text, {
        fontFamily: FONT,
        fontSize: `${size}px`,
        fontStyle: size >= 24 ? "bold" : "normal",
        color,
        align: "center",
        wordWrap: { width: VIEW_WIDTH - 140 },
        stroke: "#07090c",
        strokeThickness: size >= 24 ? 6 : 0,
      })
      .setOrigin(0.5);
  }

  private pulse(text: Phaser.GameObjects.Text): Phaser.GameObjects.Text {
    this.tweens.add({ targets: text, alpha: 0.35, duration: 750, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
    return text;
  }

  private playEventSounds(events: GameEvent[]): void {
    const keys = new Set(events.flatMap((event) => (event.type === "MessageAdded" && event.message.soundKey ? [event.message.soundKey] : [])));
    this.playSound(SOUND_PRIORITY.find((key) => keys.has(key)) ?? [...keys][0]);
  }

  private playSound(soundKey?: string): void {
    if (!soundKey || !this.cache.audio.exists(soundKey)) return;
    this.sound.play(soundKey, { volume: 0.5 });
  }

  private startBgm(): void {
    const bgmKey = this.content.catalog.pack.bgmKey;
    if (this.bgmStarted || this.sound.locked || !bgmKey || !this.cache.audio.exists(bgmKey)) return;
    this.bgmStarted = true;
    this.sound.play(bgmKey, { loop: true, volume: 0.3 });
  }
}

function worldCenter(position: Position): Position {
  return { x: position.x * TILE + TILE / 2, y: position.y * TILE + TILE / 2 };
}

function move(direction: Direction): GameCommand {
  return { type: "MovePlayer", direction };
}

function keyToCommand(event: KeyboardEvent): GameCommand | undefined {
  const digit = /^Digit([1-8])$/.exec(event.code);
  if (digit) return { type: "UseItem", slot: Number(digit[1]) - 1 };
  const numpad: Record<string, GameCommand> = {
    Numpad8: move("north"),
    Numpad2: move("south"),
    Numpad4: move("west"),
    Numpad6: move("east"),
    Numpad7: move("northwest"),
    Numpad9: move("northeast"),
    Numpad1: move("southwest"),
    Numpad3: move("southeast"),
    Numpad5: { type: "Wait" },
  };
  if (numpad[event.code]) return numpad[event.code];
  switch (event.key.toLowerCase()) {
    case "arrowup":
    case "w":
      return move("north");
    case "arrowdown":
    case "s":
      return move("south");
    case "arrowleft":
    case "a":
      return move("west");
    case "arrowright":
    case "d":
      return move("east");
    case "q":
      return move("northwest");
    case "e":
      return move("northeast");
    case "z":
      return move("southwest");
    case "c":
      return move("southeast");
    case " ":
    case ".":
      return { type: "Wait" };
    default:
      return undefined;
  }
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
    fastestClear: won
      ? Math.min(previous?.fastestClear ?? Number.POSITIVE_INFINITY, snapshot.turn)
      : previous?.fastestClear,
  };
  try {
    localStorage.setItem(BEST_RECORD_KEY, JSON.stringify(record));
  } catch {
    // Best records are a convenience; play continues without storage.
  }
  return record;
}

function ensureHudRegions(): void {
  const hud = document.querySelector("#hud");
  if (!hud || hud.querySelector("#hud-play")) return;
  const play = document.createElement("div");
  play.id = "hud-play";
  const workbook = document.createElement("div");
  workbook.id = "hud-workbook";
  hud.replaceChildren(play, workbook);
}

function renderHud(snapshot: GameSnapshot, content: LoadedGameContent, seed: number): void {
  const hud = document.querySelector("#hud-play");
  if (!hud) return;
  const { pack } = content.catalog;
  const stats = snapshot.player.stats;
  const hp = stats?.hp ?? 0;
  const maxHp = stats?.maxHp ?? 1;
  const hpPercent = Math.max(0, Math.min(100, (hp / maxHp) * 100));
  const hpClass = hpPercent > 50 ? "good" : hpPercent > 25 ? "warn" : "bad";
  const { progress } = snapshot;
  const xpPercent = Math.min(100, (progress.exp / progress.expToNext) * 100);
  const image = (key: string | undefined) => (key ? pack.assets.images[key] : undefined);
  const portrait = image(snapshot.latestMessage.portraitKey) ?? image(pack.systemPortraitKey);
  const slots = Array.from({ length: INVENTORY_SIZE }, (_, index) => snapshot.inventory[index]);
  hud.innerHTML = `
    <header>
      <h1>${escapeHtml(pack.title)}</h1>
      <p>Floor ${snapshot.floor} / ${snapshot.floorCount} · ${escapeHtml(snapshot.map.name)}</p>
      <p class="hint">Seed ${seed}</p>
    </header>
    <section class="status">
      <div class="bar-label"><span>HP</span><strong>${hp} / ${maxHp}</strong></div>
      <div class="gauge hp ${hpClass}" aria-label="HP ${hp} of ${maxHp}"><span style="width: ${hpPercent}%"></span></div>
      <div class="bar-label"><span>Level ${progress.level}</span><strong>${progress.exp} / ${progress.expToNext} XP</strong></div>
      <div class="gauge xp" aria-label="Experience ${progress.exp} of ${progress.expToNext}"><span style="width: ${xpPercent}%"></span></div>
      <dl>
        <div><dt>ATK</dt><dd>${stats?.attack ?? 0}</dd></div>
        <div><dt>DEF</dt><dd>${stats?.defense ?? 0}</dd></div>
        <div><dt>Turn</dt><dd>${snapshot.turn}</dd></div>
        <div><dt>Defeated</dt><dd>${progress.kills}</dd></div>
      </dl>
    </section>
    ${resultPanel(snapshot)}
    <section>
      <h2>Bag</h2>
      <ol class="bag">${slots
        .map((item, index) =>
          item
            ? `<li data-slot="${index}" title="Press ${index + 1} to use"><kbd>${index + 1}</kbd><img src="${escapeHtml(image(item.assetKey)?.url ?? "")}" alt="" /><span>${escapeHtml(item.name)}</span><small>${escapeHtml(describeEffect(item))}</small></li>`
            : `<li class="empty"><kbd>${index + 1}</kbd><span>Empty</span></li>`,
        )
        .join("")}</ol>
    </section>
    <section>
      <h2>Map</h2>
      <canvas id="minimap" width="320" height="220" aria-label="Map of the explored floor"></canvas>
    </section>
    <section>
      <h2>Log</h2>
      <div class="message-box">
        <img src="${escapeHtml(portrait?.url ?? "")}" data-fallback="${escapeHtml(portrait?.fallbackUrl ?? "")}" alt="" />
        <div>
          <strong>${escapeHtml(snapshot.latestMessage.speakerName)}</strong>
          <p>${escapeHtml(snapshot.latestMessage.text)}</p>
        </div>
      </div>
      <ol class="log">${[...snapshot.messages]
        .reverse()
        .slice(1)
        .map((entry) => `<li class="tone-${entry.tone ?? "info"}">${escapeHtml(entry.text)}</li>`)
        .join("")}</ol>
    </section>
    <section class="controls">
      <h2>Controls</h2>
      <p><kbd>↑</kbd><kbd>↓</kbd><kbd>←</kbd><kbd>→</kbd> or <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> move · <kbd>Q</kbd><kbd>E</kbd><kbd>Z</kbd><kbd>C</kbd> diagonal · <kbd>Space</kbd> wait · <kbd>1</kbd>–<kbd>8</kbd> use item · <kbd>R</kbd> restart</p>
    </section>
  `;
  bindImageFallbacks(hud);
  const canvas = hud.querySelector<HTMLCanvasElement>("#minimap");
  const scenario = content.catalog.scenarios.get(pack.entryScenarioId);
  if (canvas && scenario) drawMinimap(canvas, snapshot, content.catalog.tiles, scenario.goalTileId);
}

function describeEffect(item: InventoryItem): string {
  const { type, amount } = item.effect;
  switch (type) {
    case "heal":
      return `Restores ${amount} HP`;
    case "attackUp":
      return `+${amount} attack`;
    case "defenseUp":
      return `+${amount} defense`;
    case "maxHpUp":
      return `+${amount} max HP`;
    case "teleport":
      return "Warps you across the floor";
    case "blast":
      return `${amount} damage to all enemies in sight`;
    case "reveal":
      return "Reveals the whole floor";
  }
}

function drawMinimap(
  canvas: HTMLCanvasElement,
  snapshot: GameSnapshot,
  tiles: Map<string, TileDefinition>,
  goalTileId: string,
): void {
  const context = canvas.getContext("2d");
  if (!context) return;
  const { map } = snapshot;
  const cell = Math.max(1, Math.floor(Math.min(canvas.width / map.width, canvas.height / map.height)));
  const left = Math.floor((canvas.width - map.width * cell) / 2);
  const top = Math.floor((canvas.height - map.height * cell) / 2);
  context.fillStyle = "#0d1117";
  context.fillRect(0, 0, canvas.width, canvas.height);
  for (let y = 0; y < map.height; y += 1) {
    for (let x = 0; x < map.width; x += 1) {
      if (snapshot.explored[y][x] !== "1") continue;
      const tile = tiles.get(map.cells[y][x]);
      const visible = snapshot.visible[y][x] === "1";
      context.fillStyle =
        tile?.id === goalTileId ? "#3fb950" : tile?.blocks ? (visible ? "#4f5f82" : "#2f3747") : visible ? "#9aa4b1" : "#545c68";
      context.fillRect(left + x * cell, top + y * cell, cell, cell);
    }
  }
  for (const entity of snapshot.entities) {
    const { x, y } = entity.position;
    const visible = snapshot.visible[y]?.[x] === "1";
    const explored = snapshot.explored[y]?.[x] === "1";
    if (entity.kind === "enemy" && visible) context.fillStyle = "#ff7b72";
    else if (entity.kind === "item" && explored) context.fillStyle = "#e3b341";
    else continue;
    context.fillRect(left + x * cell, top + y * cell, cell, cell);
  }
  const { x, y } = snapshot.player.position;
  context.fillStyle = "#ffffff";
  context.fillRect(left + x * cell - 1, top + y * cell - 1, cell + 2, cell + 2);
}

function resultPanel(snapshot: GameSnapshot): string {
  if (snapshot.status === "lost") {
    return `<section class="result-panel defeat">
      <h2>Game Over</h2>
      <p>Fallen on floor ${snapshot.floor} after ${snapshot.turn} turns.</p>
      <button id="restart-run" type="button">Delve Again</button>
    </section>`;
  }
  if (snapshot.status === "won") {
    return `<section class="result-panel victory">
      <h2>Escaped</h2>
      <p>You escaped on turn ${snapshot.turn} at level ${snapshot.progress.level}.</p>
      <button id="restart-run" type="button">Delve Again</button>
    </section>`;
  }
  return "";
}

function renderWorkbookPanel(report: WorkbookReport, assetNotes: string[]): void {
  const panel = document.querySelector("#hud-workbook");
  if (!panel) return;
  const problems = [
    ...report.fallbacks.flatMap((fallback) =>
      fallback.issues.map((issue) => ({ label: `${fallback.id} uses default data`, text: formatWorkbookIssue(issue) })),
    ),
    ...report.warnings.map((issue) => ({ label: "Ignored", text: formatWorkbookIssue(issue) })),
    ...assetNotes.map((text) => ({ label: "File", text })),
  ];
  const overrides = report.overrides.length;
  const summary = `${overrides} override${overrides === 1 ? "" : "s"} in use · ${
    problems.length === 0 ? "no problems" : `${problems.length} problem${problems.length === 1 ? "" : "s"}`
  }`;
  panel.innerHTML = `
    <section class="workbook-panel${problems.length > 0 ? " has-problems" : ""}">
      <h2>Workbook</h2>
      <p>${escapeHtml(summary)}</p>
      ${overrides > 0 ? `<p class="hint">Overrides: ${escapeHtml(report.overrides.join(", "))}</p>` : ""}
      ${
        problems.length > 0
          ? `<details open>
              <summary>Problems in the workbooks</summary>
              <ul>${problems.map((problem) => `<li><strong>${escapeHtml(problem.label)}</strong> ${escapeHtml(problem.text)}</li>`).join("")}</ul>
            </details>`
          : ""
      }
    </section>
  `;
}

function bindImageFallbacks(root: Element): void {
  for (const image of root.querySelectorAll<HTMLImageElement>("img[data-fallback]")) {
    const fallback = image.dataset.fallback;
    if (!fallback) continue;
    image.addEventListener(
      "error",
      () => {
        image.src = fallback;
      },
      { once: true },
    );
  }
}

async function loadContent(): Promise<LoadedGameContent> {
  const [defaultText, overrideText] = await Promise.all([
    fetchText(defaultWorkbook.url, true),
    fetchText(overrideWorkbook.url, false),
  ]);
  const defaults: WorkbookSource = {
    text: defaultText ?? "",
    source: defaultWorkbook.source,
    baseUrl: defaultWorkbook.baseUrl,
  };
  const override: WorkbookSource | undefined =
    overrideText === undefined
      ? undefined
      : { text: overrideText, source: overrideWorkbook.source, baseUrl: overrideWorkbook.baseUrl };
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

void loadContent()
  .then((content) => {
    logWorkbookReport(content.report);
    new Phaser.Game({
      type: Phaser.AUTO,
      parent: "game-root",
      width: VIEW_WIDTH,
      height: VIEW_HEIGHT,
      backgroundColor: "#07090c",
      scene: new RogueScene(content),
    });
  })
  .catch((error: unknown) => renderStartupError(error));

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    if (character === "&") return "&amp;";
    if (character === "<") return "&lt;";
    if (character === ">") return "&gt;";
    if (character === '"') return "&quot;";
    return "&#039;";
  });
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
