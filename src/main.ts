import Phaser from "phaser";
import { loadContentPack, type ContentCatalog } from "./core/content";
import { GameEngine } from "./core/GameEngine";
import type { Direction, GameSnapshot, TileId } from "./core/types";
import "./styles.css";

const tileSize = 64;
const viewportWidth = 896;
const viewportHeight = 640;

class RogueScene extends Phaser.Scene {
  private catalog: ContentCatalog;
  private engine?: GameEngine;
  private sprites = new Map<string, Phaser.GameObjects.Image>();
  private lastMessageId = 0;
  private bgmStarted = false;

  constructor(catalog: ContentCatalog) {
    super("rogue");
    this.catalog = catalog;
  }

  preload(): void {
    for (const [key, path] of Object.entries(this.catalog.pack.assets.images)) {
      this.load.image(key, path);
    }
    for (const [key, path] of Object.entries(this.catalog.pack.assets.audio ?? {})) {
      this.load.audio(key, path);
    }
  }

  create(): void {
    this.engine = new GameEngine(this.catalog, "first-delving");
    this.input.keyboard?.on("keydown", (event: KeyboardEvent) => this.onKey(event));
    this.cameras.main.setBackgroundColor("#101418");
    this.startBgm();
    this.renderSnapshot();
  }

  private onKey(event: KeyboardEvent): void {
    if (event.key.toLowerCase() === "r") {
      this.restart();
      return;
    }
    const direction = keyToDirection(event.key);
    if (!direction || !this.engine) return;
    this.startBgm();
    this.engine.movePlayer(direction);
    this.renderSnapshot();
  }

  private renderSnapshot(): void {
    if (!this.engine) return;
    const snapshot = this.engine.snapshot();
    this.renderTiles(snapshot);
    this.renderEntities(snapshot);
    this.updateCamera(snapshot);
    renderHud(snapshot, this.catalog.pack.assets.images);
    this.bindHudActions(snapshot);
    this.playMessageSound(snapshot);
  }

  private renderTiles(snapshot: GameSnapshot): void {
    this.children.removeAll();
    const tileLookup = new Map(snapshot.tiles.map((tile) => [tile.id, tile.assetKey]));
    for (let y = 0; y < snapshot.map.height; y += 1) {
      for (let x = 0; x < snapshot.map.width; x += 1) {
        const tileId = charToTile(snapshot.map.tiles[y][x]);
        const key = tileLookup.get(tileId);
        if (!key) continue;
        this.add.image(x * tileSize + tileSize / 2, y * tileSize + tileSize / 2, key).setDisplaySize(tileSize, tileSize);
      }
    }
  }

  private renderEntities(snapshot: GameSnapshot): void {
    this.sprites.clear();
    for (const entity of snapshot.entities) {
      const sprite = this.add.image(entity.position.x * tileSize + tileSize / 2, entity.position.y * tileSize + tileSize / 2, entity.assetKey);
      sprite.setDisplaySize(tileSize, tileSize);
      sprite.setName(entity.id);
      this.sprites.set(entity.id, sprite);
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

  private playMessageSound(snapshot: GameSnapshot): void {
    if (snapshot.latestMessage.id === this.lastMessageId) return;
    this.lastMessageId = snapshot.latestMessage.id;
    if (!snapshot.latestMessage.soundKey) return;
    this.sound.play(snapshot.latestMessage.soundKey, { volume: 0.55 });
  }

  private startBgm(): void {
    if (this.bgmStarted || this.sound.locked) return;
    this.bgmStarted = true;
    this.sound.play("bgm.dungeon", { loop: true, volume: 0.35 });
  }

  private bindHudActions(snapshot: GameSnapshot): void {
    if (snapshot.status === "playing") return;
    document.querySelector("#restart-run")?.addEventListener("click", () => this.restart(), { once: true });
  }

  private restart(): void {
    this.engine = new GameEngine(this.catalog, "first-delving");
    this.lastMessageId = 0;
    this.renderSnapshot();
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

function charToTile(char: string): TileId {
  if (char === "#") return "wall";
  if (char === ">") return "exit";
  return "floor";
}

function renderHud(snapshot: GameSnapshot, images: Record<string, string>): void {
  const hud = document.querySelector("#hud");
  if (!hud) return;
  const stats = snapshot.player.stats;
  const hp = stats?.hp ?? 0;
  const maxHp = stats?.maxHp ?? 1;
  const hpPercent = Math.max(0, Math.min(100, (hp / maxHp) * 100));
  const portraitPath = images[snapshot.latestMessage.portraitKey ?? "portrait.system"] ?? images["portrait.system"];
  hud.innerHTML = `
    <header>
      <h1>Open Rogue</h1>
      <p>${snapshot.scenarioName}</p>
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
      <p>${snapshot.status === "playing" ? snapshot.objective : snapshot.status === "won" ? "Cleared." : "Defeated."}</p>
    </section>
    ${
      snapshot.status === "lost"
        ? `<section class="game-over-panel">
            <h2>Game Over</h2>
            <p>The dungeon claims this run.</p>
            <button id="restart-run" type="button">Restart Floor</button>
          </section>`
        : ""
    }
    <section>
      <h2>Message</h2>
      <div class="message-box">
        <img src="${portraitPath}" alt="" />
        <div>
          <strong>${snapshot.latestMessage.speakerName}</strong>
          <p>${snapshot.latestMessage.text}</p>
        </div>
      </div>
    </section>
    <section>
      <h2>Log</h2>
      <ol>${snapshot.messages.map((entry) => `<li>${entry.text}</li>`).join("")}</ol>
    </section>
  `;
}

loadContentPack("/content/default-pack/pack.json").then((catalog) => {
  new Phaser.Game({
    type: Phaser.AUTO,
    parent: "game-root",
    width: viewportWidth,
    height: viewportHeight,
    pixelArt: false,
    scene: new RogueScene(catalog),
  });
});
