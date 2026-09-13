import Phaser from "phaser";
import { loadGameContent, type LoadedGameContent } from "./core/content";
import { GameEngine } from "./core/GameEngine";
import type { GameEvent } from "./core/gameProtocol";
import type { Direction, GameSnapshot } from "./core/types";
import { formatWorkbookIssue, type WorkbookReport, type WorkbookSource } from "./core/workbook/resolve";
import "./styles.css";

const tileSize = 64;
const viewportWidth = 896;
const viewportHeight = 640;

const defaultWorkbook = { url: "/content/default/default.fods", source: "default.fods", baseUrl: "/content/default/" };
const overrideWorkbook = { url: "/content/override/override.fods", source: "override.fods", baseUrl: "/content/override/" };

class RogueScene extends Phaser.Scene {
  private engine?: GameEngine;
  private seed = 0;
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

  /** Images the start scenario can show; unused records, such as placeholder slots, are not loaded. */
  private imageKeys(): string[] {
    const { catalog } = this.content;
    return catalog.sceneImageKeys(catalog.pack.entryScenarioId).filter((key) => catalog.pack.assets.images[key]);
  }

  create(): void {
    if (this.queueAssetFallbacks()) {
      this.load.once(Phaser.Loader.Events.COMPLETE, () => this.startGame());
      this.load.start();
    } else {
      this.startGame();
    }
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
    this.input.keyboard?.on("keydown", (event: KeyboardEvent) => this.onKey(event));
    this.cameras.main.setBackgroundColor("#101418");
    this.restart();
  }

  private onKey(event: KeyboardEvent): void {
    if (event.key.toLowerCase() === "r") {
      this.restart();
      return;
    }
    const direction = keyToDirection(event.key);
    if (!direction || !this.engine) return;
    event.preventDefault();
    this.startBgm();
    const result = this.engine.dispatch({ type: "MovePlayer", direction });
    this.renderSnapshot(result.snapshot);
    this.playEventSounds(result.events);
  }

  private restart(): void {
    this.seed = randomSeed();
    this.engine = new GameEngine(this.content.catalog, this.content.catalog.pack.entryScenarioId, { seed: this.seed });
    const snapshot = this.engine.snapshot();
    this.startBgm();
    this.renderSnapshot(snapshot);
    this.playSound(snapshot.latestMessage.soundKey);
  }

  private renderSnapshot(snapshot: GameSnapshot): void {
    this.renderTiles(snapshot);
    this.renderEntities(snapshot);
    this.updateCamera(snapshot);
    renderHud(snapshot, this.content, this.seed);
    this.bindHudActions(snapshot);
  }

  private renderTiles(snapshot: GameSnapshot): void {
    this.children.removeAll();
    const tileAssets = new Map(snapshot.tiles.map((tile) => [tile.id, tile.assetKey]));
    snapshot.map.cells.forEach((row, y) =>
      row.forEach((tileId, x) => {
        const key = tileAssets.get(tileId);
        if (!key) return;
        this.add.image(x * tileSize + tileSize / 2, y * tileSize + tileSize / 2, key).setDisplaySize(tileSize, tileSize);
      }),
    );
  }

  private renderEntities(snapshot: GameSnapshot): void {
    for (const entity of snapshot.entities) {
      const sprite = this.add.image(
        entity.position.x * tileSize + tileSize / 2,
        entity.position.y * tileSize + tileSize / 2,
        entity.assetKey,
      );
      sprite.setDisplaySize(tileSize, tileSize);
      sprite.setName(entity.id);
    }
  }

  private updateCamera(snapshot: GameSnapshot): void {
    const worldWidth = snapshot.map.width * tileSize;
    const worldHeight = snapshot.map.height * tileSize;
    this.cameras.main.setBounds(0, 0, worldWidth, worldHeight);
    this.cameras.main.centerOn(
      snapshot.player.position.x * tileSize + tileSize / 2,
      snapshot.player.position.y * tileSize + tileSize / 2,
    );
  }

  private playEventSounds(events: GameEvent[]): void {
    const messages = events.filter((event) => event.type === "MessageAdded");
    this.playSound(messages[messages.length - 1]?.message.soundKey);
  }

  private playSound(soundKey?: string): void {
    if (!soundKey || !this.cache.audio.exists(soundKey)) return;
    this.sound.play(soundKey, { volume: 0.55 });
  }

  private startBgm(): void {
    const bgmKey = this.content.catalog.pack.bgmKey;
    if (this.bgmStarted || this.sound.locked || !bgmKey || !this.cache.audio.exists(bgmKey)) return;
    this.bgmStarted = true;
    this.sound.play(bgmKey, { loop: true, volume: 0.35 });
  }

  private bindHudActions(snapshot: GameSnapshot): void {
    if (snapshot.status === "playing") return;
    document.querySelector("#restart-run")?.addEventListener("click", () => this.restart(), { once: true });
  }
}

function keyToDirection(key: string): Direction | undefined {
  const normalized = key.toLowerCase();
  if (normalized === "arrowup" || normalized === "w") return "north";
  if (normalized === "arrowdown" || normalized === "s") return "south";
  if (normalized === "arrowleft" || normalized === "a") return "west";
  if (normalized === "arrowright" || normalized === "d") return "east";
  return undefined;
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
  const portrait =
    pack.assets.images[snapshot.latestMessage.portraitKey ?? pack.systemPortraitKey] ??
    pack.assets.images[pack.systemPortraitKey];
  hud.innerHTML = `
    <header>
      <h1>${escapeHtml(pack.title)}</h1>
      <p>${escapeHtml(snapshot.scenarioName)}</p>
      <p class="hint">Move: arrow keys or WASD · Restart: R · Seed ${seed}</p>
    </header>
    <section>
      <h2>Status</h2>
      <div class="hp-readout">
        <span>HP</span>
        <strong>${hp}/${maxHp}</strong>
      </div>
      <div class="hp-gauge" aria-label="HP ${hp} of ${maxHp}">
        <span style="width: ${hpPercent}%"></span>
      </div>
      <dl>
        <div><dt>Turn</dt><dd>${snapshot.turn}</dd></div>
        <div><dt>ATK</dt><dd>${stats?.attack ?? 0}</dd></div>
        <div><dt>DEF</dt><dd>${stats?.defense ?? 0}</dd></div>
      </dl>
    </section>
    <section>
      <h2>Objective</h2>
      <p>${snapshot.status === "playing" ? escapeHtml(snapshot.objective) : snapshot.status === "won" ? "Cleared." : "Defeated."}</p>
    </section>
    ${resultPanel(snapshot)}
    <section>
      <h2>Message</h2>
      <div class="message-box">
        <img src="${escapeHtml(portrait?.url ?? "")}" data-fallback="${escapeHtml(portrait?.fallbackUrl ?? "")}" alt="" />
        <div>
          <strong>${escapeHtml(snapshot.latestMessage.speakerName)}</strong>
          <p>${escapeHtml(snapshot.latestMessage.text)}</p>
        </div>
      </div>
    </section>
    <section>
      <h2>Log</h2>
      <ol>${snapshot.messages.map((entry) => `<li>${escapeHtml(entry.text)}</li>`).join("")}</ol>
    </section>
  `;
  bindImageFallbacks(hud);
}

function resultPanel(snapshot: GameSnapshot): string {
  if (snapshot.status === "lost") {
    return `<section class="result-panel defeat">
      <h2>Game Over</h2>
      <p>The dungeon claims this run.</p>
      <button id="restart-run" type="button">Restart Floor</button>
    </section>`;
  }
  if (snapshot.status === "won") {
    return `<section class="result-panel victory">
      <h2>Cleared</h2>
      <p>You escaped on turn ${snapshot.turn}.</p>
      <button id="restart-run" type="button">Play Again</button>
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

function randomSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}

void loadContent()
  .then((content) => {
    logWorkbookReport(content.report);
    new Phaser.Game({
      type: Phaser.AUTO,
      parent: "game-root",
      width: viewportWidth,
      height: viewportHeight,
      pixelArt: false,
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
