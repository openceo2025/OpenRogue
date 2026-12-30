import { ART_FACINGS, facingStart, framesPerFacing } from "../core/directionalArt";
import Phaser from "phaser";
import { type Visual } from "../core/discovery";
import { ART_WIDTH, ART_HEIGHT, drawSpell, spellDuration } from "./spellArt";
import { STATUS, STATUS_TYPES, isStatus } from "../core/status";
import { splitPassedTurns } from "./passedTurns";
import { attackPreview, contacts } from "../ui/field";
import { LIGHT_CELL, paintLight } from "./light";
import { scoreWav } from "../core/score";
import { idOf } from "../core/expedition";
import { unseen } from "../core/market";
import { DIRECTION_DELTAS, directionToward, positionsEqual } from "../core/geometry";
import type {
  ActorMovedEvent,
  AttackMadeEvent,
  DamageDealtEvent,
  GameEvent,
  ItemUpgradedEvent,
  ItemThrownEvent,
  StatChangedEvent,
  TeleportedEvent,
} from "../core/gameProtocol";
import type { ContentPack, Direction, EntityInstance, GameSnapshot, ItemEffectType, PixelArt, Position } from "../core/types";
import type { ArtLibrary, ArtRole } from "../ui/art";

/** World pixels per map cell. Pixel art is scaled up to fill a cell. */
export const TILE = 48;
/**
 * Every screen shows exactly this many tiles around the player, so a phone sees as much of the dungeon as a
 * computer. 17 columns cover the sight radius on both sides; 11 rows match what a computer screen showed before.
 */
export const VIEW_COLUMNS = 17;
export const VIEW_ROWS = 11;
/** The eight 45° sectors counted clockwise from east, with screen y pointing down. */
const SECTOR_DIRECTIONS: Direction[] = ["east", "southeast", "south", "southwest", "west", "northwest", "north", "northeast"];
const MOVE_MS = 140;
const ENEMY_PHASE_MS = 120;
const ENEMY_ATTACK_GAP_MS = 240;
const FONT = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', 'Hiragino Sans', 'Yu Gothic UI', Meiryo, sans-serif";
/** Loudness at the top of the volume settings. */
const MUSIC_VOLUME = 0.46;
const EFFECT_VOLUME = 0.8;
const SWING_VOLUME = 0.56;

interface ActorView {
  entity: EntityInstance;
  sprite: Phaser.GameObjects.Sprite;
  scale: number;
  hpBar?: Phaser.GameObjects.Graphics;
  statusMark?: Phaser.GameObjects.Text;
}

export interface SceneHooks {
  ready(): void;
  /** Sound files that could not be loaded, for the workbook panel. */
  assetNotes(notes: string[]): void;
}

/**
 * Draws the dungeon and animates domain events. It never decides game rules: every change it shows
 * comes from the engine's events and snapshots.
 */
export class RogueScene extends Phaser.Scene {
  private snapshot?: GameSnapshot;
  private tileImages: Phaser.GameObjects.Image[][] = [];
  private animatedTiles: Array<{ image: Phaser.GameObjects.Image; frames: number; frameRate: number }> = [];
  private readonly actors = new Map<string, ActorView>();
  private readonly residents = new Map<number, ActorView>();
  private signs?: Phaser.GameObjects.Graphics;
  private readonly priceMarks=new Map<string,Phaser.GameObjects.Text>();
  private carried?:Phaser.GameObjects.Image;
  private arc:Position[]=[];
  private song?: string;
  /** Views of removed entities that are still playing a death or pickup animation. */
  private readonly leaving = new Set<ActorView>();
  private readonly actorTweens = new Set<Phaser.Tweens.Tween>();
  private readonly artByTexture = new Map<string, PixelArt>();
  private timers: Phaser.Time.TimerEvent[] = [];
  private projectile?: Phaser.GameObjects.Image;
  private pathGuide?: Phaser.GameObjects.Graphics;
  private marker?: Phaser.GameObjects.Graphics;
  private ground?: Phaser.GameObjects.Graphics;
  private lightImage?: Phaser.GameObjects.Image;
  private spellImage?: Phaser.GameObjects.Image;
  private spellTexture?: Phaser.Textures.CanvasTexture;
  private spellTween?: Phaser.Tweens.Tween;
  private lightTexture?: Phaser.Textures.CanvasTexture;
  private lighting = true;
  private lightPosition = "";
  private hasTarget = false;
  private readonly soundTimes = new Map<string, number>();
  private bgm?: Phaser.Sound.NoAudioSound | Phaser.Sound.HTML5AudioSound | Phaser.Sound.WebAudioSound;
  private musicLevel = 1;
  private effectsLevel = 1;
  private pace = 1;

  constructor(
    private readonly pack: ContentPack,
    private readonly library: ArtLibrary,
    private readonly hooks: SceneHooks,
  ) {
    super("rogue");
  }

  preload(): void {
    for (const [key, source] of Object.entries(this.pack.audio)) {
      if (!source.url.startsWith("data:")) this.load.audio(key, source.url);
    }
  }

  create(): void {
    // Load pixel strips only on first appearance. Most of the 1,020 drawings are not on this floor.
    this.signs = this.add.graphics().setDepth(3.5);
    for (const role of ["player", "enemy", "item", "tile"] as const) this.addArtTexture(`art:placeholder:${role}`, this.library.placeholder(role));
    this.cameras.main.setBackgroundColor("#06070b");
    this.applyPace();
    this.ground = this.add.graphics().setDepth(3);
    this.marker = this.add.graphics().setDepth(14);
    this.pathGuide = this.add.graphics().setDepth(15);
    const light = this.textures.createCanvas("field-light", (VIEW_COLUMNS + 4) * LIGHT_CELL, (VIEW_ROWS + 4) * LIGHT_CELL);
    if (light) {
      this.lightTexture = light;
      this.lightImage = this.add.image(0, 0, light).setOrigin(0).setScale(TILE / LIGHT_CELL).setDepth(2);
    }
    this.decodeEmbeddedSounds();
    const notes: string[] = [];
    let queued = false;
    if (!(this.sound instanceof Phaser.Sound.NoAudioSoundManager)) {
      for (const [key, source] of Object.entries(this.pack.audio)) {
        if (this.cache.audio.exists(key) || source.url.startsWith("data:")) continue;
        notes.push(`${source.url} could not be loaded${source.fallbackUrl ? ", so the default sound is used" : ""}.`);
        if (source.fallbackUrl) {
          this.load.audio(key, source.fallbackUrl);
          queued = true;
        }
      }
    }
    this.hooks.assetNotes(notes);
    if (queued) {
      this.load.once(Phaser.Loader.Events.COMPLETE, () => this.hooks.ready());
      this.load.start();
    } else {
      this.hooks.ready();
    }
  }

  /** Decodes sounds given as data URLs, as in the standalone build, straight into the audio cache without the loader fetching them. */
  private decodeEmbeddedSounds(): void {
    if (!(this.sound instanceof Phaser.Sound.WebAudioSoundManager)) return;
    const context = this.sound.context;
    for (const [key, source] of Object.entries(this.pack.audio)) {
      if (!source.url.startsWith("data:")) continue;
      const binary = atob(source.url.slice(source.url.indexOf(",") + 1));
      const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
      context.decodeAudioData(bytes.buffer).then(
        (buffer) => {
          if(!this.sys.isActive())return;
          this.cache.audio.add(key,buffer);
          // The trial may already have entered its first turn before Web Audio finishes decoding.
          if(key==="bgm.studio")this.startBgm();
        },
        () => undefined,
      );
    }
  }

  update(time: number): void {
    for (const tile of this.animatedTiles) {
      if (tile.image.visible) tile.image.setFrame(Math.floor((time / 1000) * tile.frameRate) % tile.frames);
    }
    for (const view of [...this.actors.values(), ...this.leaving]) {
      const { x, y, visible } = view.sprite;
      view.hpBar?.setPosition(x, y);
      view.statusMark?.setPosition(x, y - TILE * 0.7).setVisible(visible);
    }
    this.drawFacingMarker();
  }

  /**
   * Zooms the camera so one tile covers the given number of canvas pixels. The canvas is always
   * VIEW_COLUMNS × VIEW_ROWS tiles, so every screen shows the same part of the dungeon.
   */
  applyViewport(canvasPixelsPerTile: number): void {
    this.cameras.main.setZoom(canvasPixelsPerTile / TILE);
    const player = this.snapshot && this.actors.get(this.snapshot.player.id);
    if (player) this.cameras.main.centerOn(player.sprite.x, player.sprite.y);
  }

  /** Undo the camera zoom and scroll, including while a previous step is still animating. */
  cellAt(canvasX: number, canvasY: number): Position {
    const point = this.cameras.main.getWorldPoint(canvasX, canvasY);
    return { x: Math.floor(point.x / TILE), y: Math.floor(point.y / TILE) };
  }

  /** Callers supply only explored route cells or the visible part of a throw. */
  guide(path: readonly Position[], aiming = false, target = false): void {
    const line = this.pathGuide;
    if (!line) return;
    line.clear();
    const color = aiming ? target ? 0xff785e : 0xffda80 : 0x68ebd2;
    for (const [index, cell] of path.entries()) {
      const { x, y } = center(cell);
      if (index === path.length - 1) {
        line.lineStyle(3, color, 1).strokeRoundedRect(x - 20, y - 20, 40, 40, 6);
        line.fillStyle(color, 0.15).fillRoundedRect(x - 20, y - 20, 40, 40, 6);
      } else {
        line.fillStyle(0x041016, 0.7).fillCircle(x, y, 6);
        line.fillStyle(color, 1).fillCircle(x, y, 4);
      }
    }
  }

  /** The direction from the player toward a canvas pixel, or undefined when the pixel is on the player's own tile. */
  directionAt(canvasX: number, canvasY: number): Direction | undefined {
    const snapshot = this.snapshot;
    if (!snapshot || snapshot.status !== "playing") return undefined;
    const point = this.cameras.main.getWorldPoint(canvasX, canvasY);
    const player = center(snapshot.player.position);
    const dx = point.x - player.x;
    const dy = point.y - player.y;
    if (Math.abs(dx) < TILE / 2 && Math.abs(dy) < TILE / 2) return undefined;
    const sector = ((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8;
    return SECTOR_DIRECTIONS[sector];
  }

  showFloor(snapshot: GameSnapshot): void {
    this.spellTween?.stop();
    this.spellImage?.setVisible(false);
    this.guide([]);
    this.settle();
    this.snapshot = snapshot;
    const previous = this.tileImages;
    for (const [y, row] of previous.entries()) {
      const kept = y < snapshot.map.height ? snapshot.map.width : 0;
      for (let x = kept; x < row.length; x++) row[x].destroy();
    }
    for (const view of [...this.actors.values(), ...this.leaving]) this.destroyView(view);
    this.actors.clear();
    this.leaving.clear();
    this.animatedTiles = [];
    const tiles = new Map(snapshot.tiles.map((tile) => [tile.id, tile]));
    this.tileImages = snapshot.map.cells.map((row, y) =>
      row.map((tileId, x) => {
        const key = this.textureKey(tiles.get(tileId)?.artKey, "tile");
        const art = this.artByTexture.get(key) as PixelArt;
        // Images remain at the same cell across floors. Reset their frame, scale and fog below.
        const image = previous[y]?.[x] ?? this.add.image(x * TILE + TILE / 2, y * TILE + TILE / 2, key, 0).setDepth(0);
        image.setTexture(key, 0).setScale(TILE / art.size);
        if (art.frames.length > 1) this.animatedTiles.push({ image, frames: art.frames.length, frameRate: art.frameRate });
        return image;
      }),
    );
    this.syncActors(snapshot);
    this.lightPosition = "";
    this.updateFog(snapshot);
    const player = this.actors.get(snapshot.player.id);
    if (player) {
      this.cameras.main.startFollow(player.sprite, true, 0.2, 0.2);
      this.cameras.main.centerOn(player.sprite.x, player.sprite.y);
    }
  }

  /** Animates the events of one command, then leaves every sprite where the snapshot says it is. */
  present(events: GameEvent[], snapshot: GameSnapshot, waiting = false): void {
    this.startBgm(snapshot);
    if (events.some((event) => event.type === "FloorChanged")) {
      // Switch geometry immediately. Input during a fade must see the new floor, and an old fade
      // completion callback must never rewind the sprites after another command or a restart.
      this.playEventSounds(events);
      this.showFloor(snapshot);
      this.cameras.main.fadeIn(280, 0, 0, 0);
      return;
    }
    this.settle();
    this.refreshTiles(snapshot);
    const prior = this.snapshot;
    this.snapshot = snapshot;

    const playerId = snapshot.player.id;
    // A quiet in-place step gives immediate feedback even when no enemy is moving.
    // Keep the sprite centered so the following camera never sways during a held rest.
    const walker = waiting && this.actors.get(playerId);
    if (walker && snapshot.status === "playing") {
      const step = this.tweens.add({
        targets: walker.sprite, angle: snapshot.turn % 2 ? 4 : -4, scaleY: walker.scale * 0.91,
        duration: 53, yoyo: true, ease: "Sine.easeInOut",
        onComplete: () => this.actorTweens.delete(step),
      });
      this.actorTweens.add(step);
    }
    const at = (delay: number, action: () => void) => {
      if (delay <= 0) action();
      else this.timers.push(this.time.delayedCall(delay, action));
    };
    const moved = new Set<string>();
    let anchor = 0;
    let enemyPhase = ENEMY_PHASE_MS;
    let enemyAttackAt = enemyPhase;
    let swung = false;
    let thrown = false;
    let blastIndex = 0;
    let source: "attack" | "item" = "attack";
    let end = MOVE_MS;
    this.updateFog(snapshot);

    const { opening, beats } = splitPassedTurns(events);
    for (const event of opening) {
      switch (event.type) {
        case "ActorTurned": {
          // A turn caused by an enemy's attack shows when that attack lands.
          const view = this.actors.get(event.actorId);
          if (view) at(anchor, () => this.applyFacing(view, event.facing));
          break;
        }
        case "MovementBlocked":
          if (event.actorId === playerId && event.reason === "tile") this.nudge(event.at);
          break;
        case "ActorMoved": {
          const isPlayer = event.actorId === playerId;
          const delay = isPlayer ? 0 : enemyPhase;
          moved.add(event.actorId);
          at(delay, () => this.moveActor(event, snapshot));
          anchor = delay;
          end = Math.max(end, delay + MOVE_MS);
          break;
        }
        case "AttackMade": {
          const isPlayer = event.attackerId === playerId;
          const anotherHit = isPlayer && swung;
          if (isPlayer && !swung && prior) {
            swung = true;
            // Paint the rest of the swing even when the room is empty. Only one
            // lunge belongs to the wielder, the other hits animate on their cells.
            const reach = attackPreview(prior,event.swingFacing ?? event.direction);
            reach.forEach(({at:cell,direction},i) => {
              if (events.some(e=>e.type==="AttackMade" && e.attackerId===playerId && positionsEqual(cell,e.at))) return;
              const target = center(cell);
              at(i*14,()=>this.slash(target.x,target.y,direction,0xffd27f,.75));
            });
          }
          let delay = 0;
          if (!isPlayer) {
            delay = Math.max(enemyAttackAt, moved.has(event.attackerId) ? enemyPhase + MOVE_MS : 0);
            enemyAttackAt = delay + ENEMY_ATTACK_GAP_MS;
          }
          source = "attack";
          at(delay, () => this.attackAnimation(event, isPlayer, snapshot, anotherHit));
          anchor = delay + 80;
          end = Math.max(end, anchor + 260);
          break;
        }
        case "ItemThrown":
          thrown = true;
          anchor = this.flyItem(event, snapshot);
          enemyAttackAt = enemyPhase = anchor + 130;
          end = Math.max(end, enemyPhase);
          break;
        case "ItemUsed": {
          const delay = thrown ? anchor : 0;
          if (!thrown) source = "item";
          const visual = event.visual;
          at(delay, () => visual ? this.spell(visual, event.at ?? snapshot.player.position, snapshot) : this.itemUseEffect(event.effect));
          if (!thrown) anchor = 180;
          end = Math.max(end, delay + 500);
          break;
        }
        case "StatusApplied":
          at(anchor, () => {
            const view = this.actors.get(event.actorId);
            if (!view?.sprite.visible) return;
            this.showMark(view, STATUS[event.status].mark);
            this.ring(view.sprite.x, view.sprite.y, event.status === "haste" ? 0xffda80 : 0xa3d7ff);
          });
          break;
        case "StatusEnded":
          at(anchor, () => {
            const view = this.actors.get(event.actorId);
            if (view) this.showMark(view, "");
          });
          break;
        case "DamageDealt": {
          const delay = source === "item" ? 180 + blastIndex++ * 110 : anchor;
          const fromItem = source === "item";
          at(delay, () => this.hitEffect(event, event.defenderId === playerId, fromItem));
          anchor = delay;
          end = Math.max(end, delay + 600);
          break;
        }
        case "ActorDefeated": {
          if (event.actorId === playerId) {
            at(anchor + 160, () => this.playerDefeated());
            break;
          }
          const view = this.actors.get(event.actorId);
          if (!view) break;
          this.actors.delete(event.actorId);
          this.leaving.add(view);
          at(anchor + 120, () => this.deathAnimation(view));
          anchor += 120;
          end = Math.max(end, anchor + 420);
          break;
        }
        case "EntityRemoved": {
          if (event.reason === "used" || event.reason === "thrown") {
            const item = this.actors.get(event.entityId);
            if (item) this.destroyView(item);
            this.actors.delete(event.entityId);
            break;
          }
          const view = event.reason === "picked-up" ? this.actors.get(event.entityId) : undefined;
          if (!view) break;
          this.actors.delete(event.entityId);
          this.leaving.add(view);
          at(MOVE_MS - 30, () => this.pickupAnimation(view));
          break;
        }
        case "ItemDropped": {
          const entity = snapshot.entities.find((candidate) => candidate.id === event.itemId);
          if (!entity || this.actors.has(entity.id)) break;
          const view = this.createView(entity);
          view.sprite.setVisible(false);
          this.actors.set(entity.id, view);
          const delay = event.droppedById === playerId ? anchor + 60 : anchor + 260;
          at(delay, () => this.popAnimation(view, snapshot));
          end = Math.max(end, delay + 420);
          break;
        }
        case "Teleported":
          at(thrown ? anchor : 0, () => this.teleportAnimation(event));
          end = Math.max(end, anchor + 520);
          break;
        case "LevelGained":
          at(anchor + 260, () => this.levelUpEffect(event.level));
          end = Math.max(end, anchor + 1000);
          break;
        case "StatChanged":
          if (event.actorId === playerId && event.reason.startsWith("item:")) at(160, () => this.statText(event));
          break;
        case "FullnessChanged":
          if (event.value > event.previousValue) at(160, () => this.floatAtPlayer(`満腹度+${event.value - event.previousValue}`, "#ffcd75", 18));
          break;
        case "ItemEquipped":
          at(0, () => this.sparkleRing(0xffcd75, "装備した"));
          break;
        case "ItemUnequipped":
          at(0, () => this.floatAtPlayer("外した", "#94b0c2", 13));
          break;
        case "ItemUpgraded":
          at(180, () => this.upgradeEffect(event));
          break;
        case "MapRevealed":
          at(0, () => this.cameras.main.flash(320, 80, 150, 255));
          break;
        case "InventoryFull":
          at(MOVE_MS, () => this.floatAtPlayer("バッグがいっぱい", "#ffcd75", 14));
          break;
        case "MessageAdded": {
          const soundKey = event.message.soundKey;
          if (soundKey && !(thrown && soundKey === "se.swing")) at(anchor, () => this.playSound(soundKey));
          break;
        }
        default:
          break;
      }
    }
    if (beats.length) {
      for (const beat of beats) at(beat.delay, () => this.passedTurn(beat.events, snapshot));
      // An exceptionally long sleep is shown as seven beats. Retire any opening animation too.
      at(beats[beats.length - 1].delay + 170, () => {
        if (this.snapshot === snapshot) this.settle();
      });
      return;
    }
    at(end + 60, () => {
      if (this.snapshot === snapshot) this.syncActors(snapshot);
    });
  }

  /** No further player input during a forced pass. Draw only observable moves and combine rapid hits. */
  private passedTurn(events: GameEvent[], snapshot: GameSnapshot): void {
    const moves = new Map<string, ActorMovedEvent>();
    let damage = 0;
    let lost = false;
    for (const event of events) {
      if (event.type === "ActorMoved") moves.set(event.actorId, event);
      if (event.type === "DamageDealt" && event.defenderId === snapshot.player.id) damage += event.amount;
      if (event.type === "StatusEnded") {
        const view = this.actors.get(event.actorId);
        if (view) this.showMark(view, "");
      }
      if (event.type === "ActorDefeated") {
        moves.delete(event.actorId);
        const view = this.actors.get(event.actorId);
        if (event.actorId === snapshot.player.id) lost = true;
        else if (view) {
          view.sprite.setVisible(false);
          view.hpBar?.clear();
        }
      }
    }
    for (const move of moves.values()) {
      const view = this.actors.get(move.actorId);
      if (!view) continue;
      const { x, y } = move.to;
      if (snapshot.visible[y]?.[x] !== "1") {
        view.sprite.setVisible(false);
        view.hpBar?.clear();
      } else this.moveActor(move, snapshot, true);
    }
    if (damage) {
      this.floatAtPlayer(`−${damage}`, "#ff7b72", 17);
      this.playSound("se.hit");
      this.cameras.main.shake(75, 0.003);
    }
    if (lost) {
      this.playSound("se.gameover");
      this.playerDefeated();
    }
  }

  private settle(): void {
    if (this.projectile) {
      this.tweens.killTweensOf(this.projectile);
      this.projectile.destroy();
      this.projectile = undefined;
    }
    for (const timer of this.timers) timer.remove(false);
    this.timers = [];
    for (const tween of this.actorTweens) tween.stop();
    this.actorTweens.clear();
    for (const view of this.leaving) this.destroyView(view);
    this.leaving.clear();
    if (this.snapshot) this.syncActors(this.snapshot);
  }

  private addArtTexture(key: string, art: PixelArt): void {
    const texture = this.textures.addCanvas(key, this.library.strip(art));
    if (!texture) return;
    art.frames.forEach((_, index) => texture.add(index, 0, index * art.size, 0, art.size, art.size));
    this.artByTexture.set(key, art);
    const length = framesPerFacing(art);
    if (length === 1) return;
    for (const facing of art.directions ? ART_FACINGS : ["south"] as const) {
      const start = facingStart(art, facing);
      this.anims.create({
        key: art.directions ? `${key}:${facing}` : key,
        frames: Array.from({ length }, (_, index) => ({ key, frame: start + index })),
        frameRate: art.frameRate,
        repeat: -1,
      });
    }
  }

  private textureKey(artKey: string | undefined, role: ArtRole): string {
    if (artKey && this.pack.art[artKey] && !this.artByTexture.has(`art:${artKey}`)) {
      this.addArtTexture(`art:${artKey}`,this.pack.art[artKey]);
    }
    return artKey !== undefined && this.artByTexture.has(`art:${artKey}`) ? `art:${artKey}` : `art:placeholder:${role}`;
  }

  private createView(entity: EntityInstance): ActorView {
    const key = this.textureKey(entity.artKey, entity.kind);
    const art = this.artByTexture.get(key) as PixelArt;
    const { x, y } = center(entity.position);
    const scale = TILE / art.size;
    const sprite = this.add
      .sprite(x, y, key, 0)
      .setScale(scale)
      .setDepth(entity.kind === "item" ? 4 : entity.kind === "player" ? 12 : 10);
    if (!art.directions && art.frames.length > 1) sprite.play({ key, startFrame: Math.floor(Math.random() * art.frames.length) });
    const view: ActorView = { entity, sprite, scale };
    if (entity.kind === "enemy") view.hpBar = this.add.graphics().setDepth(13);
    this.applyFacing(view, entity.facing);
    return view;
  }

  private destroyView(view: ActorView): void {
    this.tweens.killTweensOf(view.sprite);
    view.sprite.destroy();
    view.hpBar?.destroy();
    view.statusMark?.destroy();
  }

  private syncActors(snapshot: GameSnapshot): void {
    const present = new Set(snapshot.entities.map((entity) => entity.id));
    for (const [id, view] of this.actors) {
      if (present.has(id)) continue;
      this.destroyView(view);
      this.actors.delete(id);
    }
    for (const entity of snapshot.entities) {
      let view = this.actors.get(entity.id);
      if (!view) {
        view = this.createView(entity);
        this.actors.set(entity.id, view);
      }
      // A walk can finish on the turn a transformation expires. Check the actual texture,
      // since the move tween may already have set view.entity to the new snapshot.
      const key = this.textureKey(entity.artKey, entity.kind);
      if (view.sprite.texture.key !== key) {
        view.sprite.stop().setTexture(key,0).setFlipX(false);
        const art = this.artByTexture.get(key)!;
        view.scale = TILE/art.size;
        if (!art.directions && art.frames.length>1) view.sprite.play(key);
      }
      view.entity = entity;
      const { x, y } = center(entity.position);
      view.sprite.setPosition(x, y).setScale(view.scale).setAlpha(1).setAngle(0).clearTint();
      view.sprite.anims.timeScale = 1;
      this.applyFacing(view, entity.facing);
      this.applyVisibility(view, snapshot);
      this.drawHpBar(view, snapshot);
      const marks = entity.statuses ? STATUS_TYPES.filter(key => entity.statuses?.[key]).map(key => STATUS[key].mark).join("") : "";
      this.showMark(view, marks || (snapshot.journey?.bossId===entity.id ? "♛" : ""));
    }
  }

  private showMark(view: ActorView, text: string): void {
    if (!text) {
      view.statusMark?.destroy();
      view.statusMark = undefined;
      return;
    }
    view.statusMark ??= this.add.text(0, 0, "", {
      fontFamily: FONT, fontSize: "22px", fontStyle: "bold", color: "#ffe8a8",
      stroke: "#101526", strokeThickness: 5,
    }).setDepth(16).setOrigin(0.5);
    view.statusMark.setText(text).setPosition(view.sprite.x, view.sprite.y - TILE * 0.7).setVisible(view.sprite.visible);
  }

  private applyFacing(view: ActorView, facing: Direction): void {
    const key = view.sprite.texture.key;
    const art = this.artByTexture.get(key);
    if (art?.directions) {
      if (framesPerFacing(art) === 1) view.sprite.setFrame(facingStart(art, facing));
      else view.sprite.play(`${key}:${facing}`, true);
      return;
    }
    const dx = DIRECTION_DELTAS[facing].x;
    if (view.entity.kind !== "item" && dx !== 0) view.sprite.setFlipX(dx < 0);
  }

  private applyVisibility(view: ActorView, snapshot: GameSnapshot): void {
    const { x, y } = view.entity.position;
    const visible = snapshot.visible[y]?.[x] === "1";
    if (view.entity.kind === "player") view.sprite.setVisible(true);
    else if (view.entity.kind === "item") view.sprite.setVisible(snapshot.explored[y]?.[x] === "1").setAlpha(visible ? 1 : 0.5);
    else view.sprite.setVisible(visible);
  }

  private drawHpBar(view: ActorView, snapshot?: GameSnapshot): void {
    const bar = view.hpBar;
    const stats = view.entity.stats;
    if (!bar || !stats) return;
    bar.clear();
    const { x, y } = view.entity.position;
    if (stats.hp >= stats.maxHp || stats.hp <= 0 || (snapshot && snapshot.visible[y]?.[x] !== "1")) return;
    const width = TILE * 0.72;
    const ratio = stats.hp / stats.maxHp;
    bar.fillStyle(0x06070b, 0.85).fillRect(-width / 2 - 1, -TILE / 2 - 5, width + 2, 6);
    bar.fillStyle(ratio > 0.5 ? 0x38b764 : ratio > 0.25 ? 0xffcd75 : 0xff5f5f, 1).fillRect(-width / 2, -TILE / 2 - 4, width * ratio, 4);
    bar.setPosition(view.sprite.x, view.sprite.y);
  }

  setLighting(enabled: boolean): void {
    this.lighting = enabled;
    this.lightImage?.setVisible(enabled);
    if (enabled && this.snapshot) this.updateLighting(this.snapshot);
  }

  private updateLighting(snapshot: GameSnapshot): void {
    const texture = this.lightTexture;
    const image = this.lightImage;
    if (!texture || !image || !this.lighting) return;
    const { x, y } = snapshot.player.position;
    const position = `${x},${y}`;
    if (position === this.lightPosition) return;
    const left = x - Math.floor(VIEW_COLUMNS / 2) - 2;
    const top = y - Math.floor(VIEW_ROWS / 2) - 2;
    paintLight(texture.getContext(), snapshot, left, top);
    texture.refresh();
    image.setPosition(left * TILE, top * TILE).setVisible(true);
    this.lightPosition = position;
  }

  /** Residents are separate from the combat actor list. Their final positions come from the turn. */
  private presentArea(s:GameSnapshot) {
    const layer = this.signs;
    if (!layer) return;
    layer.clear();
    this.commerce(s,layer);
    const j = s.journey;
    for (const [i,view] of this.residents) {
      if (j?.local[i]?.artKey===view.entity.artKey) continue;
      this.destroyView(view);
      this.residents.delete(i);
    }
    if (!j) return;
    const known = (p:Position) => s.explored[p.y]?.[p.x]==="1";
    const seen = (p:Position) => s.visible[p.y]?.[p.x]==="1";
    for (const [i,person] of j.people.entries()) {
      const local = j.local[i];
      const {x,y} = center(person);
      let view = this.residents.get(i);
      if (!view) {
        view = this.createView({id:"resident-"+i,name:local.name,definitionId:idOf("player",person.no),artKey:local.artKey,
          position:person,blocks:!!(j.area.peace || j.area.court),kind:"player",facing:"south"});
        view.sprite.setDepth(8);
        this.residents.set(i,view);
      }
      const shared = positionsEqual(s.player.position,person);
      view.sprite.setPosition(x,y).setVisible(seen(person)).setAlpha(shared?.25:1);
      this.applyFacing(view,person.facing ?? directionToward(person,s.player.position) ?? "south");
      view.statusMark?.setVisible(seen(person) && !shared);
      if (!seen(person) || shared) continue;
      const vendor = local.role==="merchant" || local.role==="peddler";
      const ink = vendor || local.role==="king" ? 0xffda72 : local.role==="lost"?0x94daff:0x62f2b6;
      layer.fillStyle(0x091021,.86).fillEllipse(x,y+18,39,10);
      layer.lineStyle(3,ink,.76).strokeEllipse(x,y+18,37,10);
      const mark = vendor ? "Ｇ" : local.role==="healer" ? "＋" : local.role==="lost"?"？":local.role==="king"?"♛":"…";
      this.showMark(view,person.facing ? ({north:"▲",east:"▶",south:"▼",west:"◀"})[person.facing] : person.helped && !vendor ? "" : mark);
      if(person.facing) {
        const d=DIRECTION_DELTAS[person.facing];
        view.statusMark?.setPosition(x+d.x*23,y+d.y*21);
      }
      view.statusMark?.setColor("#"+ink.toString(16)).setFontSize(21);
    }
    if (j.cache && !j.opened && known(j.cache)) {
      const {x,y}=center(j.cache);
      const rect=(dx:number,dy:number,width:number,height:number,color:number) =>
        layer.fillStyle(color,seen(j.cache!)?1:.52).fillRect(x+dx,y+dy,width,height);
      rect(-20,-12,40,32,0x0d1323);rect(-16,-16,32,36,0x0d1323);
      rect(-16,-9,32,25,0x973d28);rect(-13,-12,26,9,0xf48639);
      rect(-16,-8,32,4,0xffb43c);rect(-12,-12,5,28,0xffd565);
      rect(7,-12,5,28,0xffd565);rect(-16,0,32,4,0x502125);
      rect(-5,-3,10,10,0xffe18d);rect(-2,0,4,5,0x50322a);
    }
    // A detection scroll can find a trap beyond sight. Only its symbol pierces the fog.
    for (const t of j.traps) {
      if (!t.seen) continue;
      const {x,y}=center(t);
      layer.lineStyle(4,t.ally?0x67ffe2:0xff846e,seen(t)?1:.5).strokeTriangle(x,y-18,x-17,y+14,x+17,y+14);
      layer.fillStyle(0xffde88).fillRect(x-2,y-7,4,10).fillRect(x-2,y+6,4,4);
    }
    if (j.lure && known(j.lure)) {
      const {x,y}=center(j.lure);
      layer.lineStyle(3,0xffe297,.88).strokeCircle(x,y,10).strokeCircle(x,y,19);
    }
  }

  /** A dig or unlock changes a cell without loading a new floor. */
  private refreshTiles(s:GameSnapshot) {
    if(!this.snapshot)return;
    const previous=this.snapshot.map;
    for(const [y,row] of s.map.cells.entries()) for(let x=0;x<row.length;x++){
      if(row[x]===previous.cells[y]?.[x])continue;
      const image=this.tileImages[y]?.[x];
      if(!image)continue;
      const key=this.textureKey(s.tiles.find(t=>t.id===row[x])?.artKey,"tile");
      const art=this.artByTexture.get(key)!;
      image.setTexture(key,0).setScale(TILE/art.size);
      this.animatedTiles=this.animatedTiles.filter(t=>t.image!==image);
      if (art.frames.length>1) this.animatedTiles.push({image,frames:art.frames.length,frameRate:art.frameRate});
      this.lightPosition="";
    }
  }

  private commerce(s:GameSnapshot,layer:Phaser.GameObjects.Graphics) {
    const j=s.journey,shop=j?.shop,here=s.player.position;
    const prices=new Set<string>();
    const known=(p:Position)=>s.explored[p.y]?.[p.x]==="1";
    if(j?.hand){
      const key=this.textureKey(j.hand.artKey,"item");
      this.carried ??= this.add.image(0,0,key,0).setDepth(19);
      this.carried.setTexture(key,0).setDisplaySize(37,37).setVisible(true);
    } else this.carried?.setVisible(false);
    if(j && shop){
      const staffVisible=shop.staff.every(i=>{
        const p=j.people[i];
        return p && s.visible[p.y]?.[p.x]==="1";
      });
      const paint=(p:Position,door=false)=>{
        if(!known(p))return;
        const {x,y}=center(p);
        const blind=staffVisible && unseen(j,p);
        const ink=blind?0x22e394:0xffbe59;
        layer.fillStyle(ink,blind?.44:.12).fillRect(x-23,y-23,46,46);
        if (blind || door) layer.lineStyle(door?4:2,ink,.93).strokeRect(x-22,y-22,44,44);
        if(blind)layer.fillStyle(0xb9ffe2,.88).fillTriangle(x-20,y-20,x-10,y-20,x-20,y-10);
        if(door)layer.fillStyle(0xffd78c).fillRect(x-16,y+14,32,4).fillRect(x-16,y+6,32,3);
      };
      for(let y=shop.y;y<shop.y+shop.height;y++)for(let x=shop.x;x<shop.x+shop.width;x++)paint({x,y});
      paint(shop.door,true);
      for(const g of shop.goods) {
        if(!known(g)||positionsEqual(g,here)||!s.entities.some(e=>e.id===g.id))continue;
        const {x,y}=center(g);
        prices.add(g.id);
        const price=this.priceMarks.get(g.id)??this.add.text(x,y+16,"",{
          fontFamily:"monospace",fontSize:"17px",fontStyle:"bold",color:"#ffe0a0",backgroundColor:"#302231",
          padding:{left:2,right:2,top:0,bottom:0}
        }).setOrigin(.5).setDepth(6);
        price.setPosition(x,y+16).setText(g.price+"G").setAlpha(s.visible[g.y]?.[g.x]==="1"?1:.65);
        price.setScale(Math.min(1,46/price.width));
        this.priceMarks.set(g.id,price);
      }
    }
    for (const [id,label] of this.priceMarks) if(!prices.has(id)) {
      label.destroy(); this.priceMarks.delete(id);
    }
    const vault=j?.vault;
    if(vault && !vault.opened && known(vault.door)) {
      const {x,y}=center(vault.door);
      layer.fillStyle(0x201b2a).fillRect(x-23,y-23,46,46);
      layer.lineStyle(4,0xffc46a,1).strokeRect(x-19,y-21,38,43);
      for(let i=-1;i<=1;i++)layer.fillStyle(0xab623e,1).fillRect(x-14+i*10+10,y-18,8,37);
      layer.fillStyle(0xffd774).fillRect(x-18,y-4,36,7).fillCircle(x,y,10);
      layer.fillStyle(0x42253b).fillCircle(x,y-2,4).fillRect(x-2,y,4,7);
    }
    if(j?.sanctuary && known(j.sanctuary)) {
      const {x,y}=center(j.sanctuary);
      layer.lineStyle(4,0x9fffe1,.85).strokeCircle(x,y,20);
      layer.lineStyle(2,0x9fffe1,.7).strokeRect(x-16,y-16,32,32);
    }
  }

  private updateFog(snapshot: GameSnapshot): void {
    this.arc=attackPreview(snapshot).map(cell=>cell.at);
    this.presentArea(snapshot);
    this.updateLighting(snapshot);
    this.hasTarget = contacts(snapshot).some((entry) => entry.targeted);
    this.tileImages.forEach((row, y) =>
      row.forEach((image, x) => {
        if (snapshot.visible[y][x] === "1") image.setVisible(true).clearTint().setAlpha(1);
        else if (snapshot.explored[y][x] === "1") {
          // Canvas ignores sprite tint. Keep remembered tiles visibly darker on both renderers.
          image.setVisible(true).setTint(0x3a4260).setAlpha(this.game.renderer.type === Phaser.CANVAS ? 0.32 : 1);
        } else image.setVisible(false);
      }),
    );
  }

  private drawFacingMarker(): void {
    const marker = this.marker;
    const ground = this.ground;
    if (!marker || !ground) return;
    marker.clear();
    ground.clear();
    const snapshot = this.snapshot;
    const player = snapshot && this.actors.get(snapshot.player.id);
    if (!snapshot || !player || snapshot.status !== "playing") return;
    for (const { entity, sprite } of this.actors.values()) {
      if (!sprite.visible) continue;
      const { x, y } = sprite;
      const item = entity.kind === "item";
      ground.fillStyle(0x02081b, 0.52 * sprite.alpha).fillEllipse(x, y + TILE * 0.36, TILE * (item ? 0.5 : 0.81), TILE * 0.23);
      if (item && sprite.alpha === 1) {
        ground.fillStyle(0x6be7ed, 0.85).fillRect(x - 5, y + TILE * 0.39, 10, 2);
      }
    }
    const delta = DIRECTION_DELTAS[snapshot.player.facing];
    const { x, y } = player.sprite;
    if(snapshot.journey?.hand && this.carried) {
      const top=y-31+Math.sin(this.time.now/160)*1.3;
      this.carried.setPosition(x,top);
      marker.fillStyle(0x171b32,.9).fillCircle(x,top,18);
      marker.lineStyle(2,0xffdd82).strokeCircle(x,top,18);
      for(const side of [-1,1]) {
        marker.fillStyle(0x1c1d2b).fillRect(x+side*15-5,y-22,10,12);
        marker.fillStyle(0xffcd92).fillRect(x+side*15-3,y-21,6,8);
      }
    }
    for(const p of this.arc) {
      const c=center(p);
      const focus=snapshot.entities.some(e=>e.kind==="enemy" && positionsEqual(e.position,p));
      const ink=focus?0xff8066:0xffd27f;
      ground.fillStyle(ink,focus?.21:.10).fillRect(c.x-20,c.y-20,40,40);
      marker.lineStyle(focus?3:2,ink,focus?.92:.53).strokeRect(c.x-20,c.y-20,40,40);
    }
    const enemy = this.hasTarget;
    const pulse = 0.88 + Math.sin(this.time.now / 180) * 0.12;
    const angle = Math.atan2(delta.y, delta.x);
    const tipX = x + Math.cos(angle) * TILE * 0.56;
    const tipY = y + Math.sin(angle) * TILE * 0.56;
    const baseX = x + Math.cos(angle) * TILE * 0.34;
    const baseY = y + Math.sin(angle) * TILE * 0.34;
    const side = TILE * 0.11;
    marker.fillStyle(enemy ? 0xff7b70 : 0xffdc86, 1);
    marker.fillTriangle(
      tipX,
      tipY,
      baseX + Math.cos(angle + Math.PI / 2) * side,
      baseY + Math.sin(angle + Math.PI / 2) * side,
      baseX + Math.cos(angle - Math.PI / 2) * side,
      baseY + Math.sin(angle - Math.PI / 2) * side,
    );
    const cx = x + delta.x * TILE;
    const cy = y + delta.y * TILE;
    const half = TILE / 2 - 3;
    const arm = TILE * 0.18;
    ground.fillStyle(enemy ? 0xff6055 : 0xffc06b, enemy ? 0.19 : 0.055).fillRect(cx - half, cy - half, half * 2, half * 2);
    marker.lineStyle(enemy ? 4 : 2.5, enemy ? 0xff8268 : 0xffedc3, enemy ? pulse : 0.67);
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ]) {
      const px = cx + sx * half;
      const py = cy + sy * half;
      marker.strokePoints([
        { x: px, y: py - sy * arm },
        { x: px, y: py },
        { x: px - sx * arm, y: py },
      ]);
    }
  }

  private moveActor(event: ActorMovedEvent, snapshot: GameSnapshot, passing = false): void {
    const view = this.actors.get(event.actorId);
    if (!view) return;
    this.applyFacing(view, event.facing);
    const entity = passing ? { ...view.entity, position: event.to } : snapshot.entities.find((candidate) => candidate.id === event.actorId);
    const visibleAfter = entity ? snapshot.visible[entity.position.y]?.[entity.position.x] === "1" : false;
    if (passing && !view.sprite.visible) {
      const start = center(event.to);
      view.sprite.setPosition(start.x, start.y);
    }
    if (visibleAfter) view.sprite.setVisible(true);
    const from = { x: view.sprite.x, y: view.sprite.y };
    const to = center(event.to);
    const state = { t: 0 };
    view.sprite.anims.timeScale = 2.4;
    const tween = this.tweens.add({
      targets: state,
      t: 1,
      duration: passing ? 110 : MOVE_MS,
      ease: "Sine.easeInOut",
      onUpdate: () => {
        view.sprite.setPosition(from.x + (to.x - from.x) * state.t, from.y + (to.y - from.y) * state.t - Math.sin(state.t * Math.PI) * TILE * 0.12);
      },
      onComplete: () => {
        this.actorTweens.delete(tween);
        view.sprite.setPosition(to.x, to.y);
        view.sprite.anims.timeScale = 1;
        if (entity) {
          view.entity = entity;
          this.applyVisibility(view, snapshot);
          this.drawHpBar(view, snapshot);
        }
      },
    });
    this.actorTweens.add(tween);
  }

  private flyItem(event: ItemThrownEvent, snapshot: GameSnapshot): number {
    const definition = this.pack.entities.find(item => item.id === event.definitionId);
    const key = this.textureKey(event.artKey ?? definition?.artKey, "item");
    const start = center(snapshot.player.position);
    const visible: Position[] = [];
    for (const point of event.path) {
      if (snapshot.visible[point.y]?.[point.x] !== "1") break;
      visible.push(point);
    }
    const end = center(visible.at(-1) ?? snapshot.player.position);
    const duration = 95 + 32 * visible.length;
    const arrow = definition?.item?.category === "ammo";
    const rotation = arrow ? Math.atan2(end.y - start.y, end.x - start.x) + Math.PI / 4 : 0;
    const sprite = this.add.image(start.x, start.y, key, 0).setDepth(28).setDisplaySize(35, 35).setRotation(rotation);
    this.projectile = sprite;
    this.playSound("se.swing");
    this.tweens.add({
      targets: sprite, duration, x: end.x, y: end.y, rotation: arrow ? rotation : Math.PI * 2,
      onComplete: () => {
        if (this.projectile === sprite) this.projectile = undefined;
        sprite.destroy();
        if (visible.length !== event.path.length) return;
        if (event.outcome === "evaded") this.floatText(end.x, end.y, "ミス", "#b6d6e3", 15);
        else if (event.outcome === "hit") this.ring(end.x, end.y, 0xffd987);
      },
    });
    return duration;
  }

  private lunge(event: AttackMadeEvent, snapshot: GameSnapshot): void {
    const view = this.actors.get(event.attackerId);
    if (!view) return;
    const facing = event.swingFacing ?? event.direction;
    this.applyFacing(view, facing);
    const delta = DIRECTION_DELTAS[facing];
    const entity = snapshot.entities.find((candidate) => candidate.id === event.attackerId);
    const base = entity ? center(entity.position) : { x: view.sprite.x, y: view.sprite.y };
    view.sprite.setPosition(base.x, base.y);
    const tween = this.tweens.add({
      targets: view.sprite,
      x: base.x + delta.x * TILE * 0.34,
      y: base.y + delta.y * TILE * 0.34,
      duration: 75,
      yoyo: true,
      ease: "Quad.easeOut",
      onComplete: () => {
        this.actorTweens.delete(tween);
        view.sprite.setPosition(base.x, base.y);
      },
    });
    this.actorTweens.add(tween);
  }

  private attackAnimation(event: AttackMadeEvent, isPlayer: boolean, snapshot: GameSnapshot, anotherHit: boolean): void {
    if (!this.actors.has(event.attackerId)) return;
    if (!anotherHit) this.lunge(event,snapshot);
    const delta = DIRECTION_DELTAS[event.direction];
    const target = center(event.at);
    if (event.outcome === "hit") {
      this.slash(target.x, target.y, event.direction, isPlayer ? 0xffffff : 0xff7070, 1);
      return;
    }
    this.slash(target.x, target.y, event.direction, 0xaab4d4, 0.5);
    if (event.outcome === "evaded") {
      // The swing sound comes with the miss message; the defender leans away from the blow.
      this.dodge(event, target);
      return;
    }
    if (isPlayer) this.playSound("se.swing");
    if (event.outcome === "wall") this.burst(target.x - delta.x * TILE * 0.45, target.y - delta.y * TILE * 0.45, 0xffcd75, 6, 14);
  }

  private dodge(event: AttackMadeEvent, target: { x: number; y: number }): void {
    this.floatText(target.x, target.y, "ミス", "#aab4d4", 16);
    const view = event.defenderId ? this.actors.get(event.defenderId) : undefined;
    if (!view) return;
    const delta = DIRECTION_DELTAS[event.direction];
    const tween = this.tweens.add({
      targets: view.sprite,
      x: target.x + delta.x * TILE * 0.18,
      y: target.y + delta.y * TILE * 0.18,
      duration: 70,
      yoyo: true,
      ease: "Quad.easeOut",
      onComplete: () => {
        this.actorTweens.delete(tween);
        view.sprite.setPosition(target.x, target.y);
      },
    });
    this.actorTweens.add(tween);
  }

  private slash(x: number, y: number, direction: Direction, color: number, alpha: number): void {
    const delta = DIRECTION_DELTAS[direction];
    const angle = Math.atan2(delta.y, delta.x);
    const graphics = this.add.graphics({ x: x - delta.x * TILE * 0.5, y: y - delta.y * TILE * 0.5 }).setDepth(30);
    graphics.lineStyle(5, color, alpha);
    graphics.beginPath();
    graphics.arc(0, 0, TILE * 0.62, angle - 0.95, angle + 0.95);
    graphics.strokePath();
    graphics.lineStyle(2, 0xffffff, alpha * 0.8);
    graphics.beginPath();
    graphics.arc(0, 0, TILE * 0.5, angle - 0.7, angle + 0.7);
    graphics.strokePath();
    graphics.setScale(0.7);
    this.tweens.add({ targets: graphics, scale: 1.15, alpha: 0, duration: 200, ease: "Quad.easeOut", onComplete: () => graphics.destroy() });
  }

  private hitEffect(event: DamageDealtEvent, playerHit: boolean, fromItem: boolean): void {
    const view = this.actors.get(event.defenderId) ?? [...this.leaving].find((candidate) => candidate.entity.id === event.defenderId);
    if (!view || !view.sprite.visible) return;
    if (fromItem) this.lightning(view.sprite.x, view.sprite.y);
    const canvas = this.game.renderer.type === Phaser.CANVAS;
    if (canvas) view.sprite.setAlpha(0.45);
    else view.sprite.setTintFill(playerHit ? 0xff5050 : 0xffffff);
    this.time.delayedCall(90, () => {
      if (!view.sprite.active) return;
      if (canvas && !this.leaving.has(view)) view.sprite.setAlpha(1);
      else view.sprite.clearTint();
    });
    const shakeFrom = view.sprite.x;
    this.tweens.add({
      targets: view.sprite,
      x: shakeFrom + 4,
      duration: 40,
      yoyo: true,
      repeat: 1,
      onComplete: () => {
        if (view.sprite.active) view.sprite.x = shakeFrom;
      },
    });
    if (view.entity.stats) {
      view.entity = { ...view.entity, stats: { ...view.entity.stats, hp: event.remainingHp } };
      this.drawHpBar(view);
    }
    this.burst(view.sprite.x, view.sprite.y, playerHit ? 0xff6b6b : 0xffe2a8, event.critical ? 12 : 7, event.critical ? 30 : 20);
    if (event.critical) {
      this.floatText(view.sprite.x, view.sprite.y - TILE * 0.38, "会心！", "#ffcd75", 12);
      this.floatText(view.sprite.x, view.sprite.y, `${event.amount}`, "#ffcd75", 28);
      this.cameras.main.shake(140, 0.008);
    } else {
      this.floatText(view.sprite.x, view.sprite.y, `${event.amount}`, playerHit ? "#ff7b72" : "#f4f4f4", 21);
    }
    if (playerHit) this.cameras.main.shake(120, 0.005);
  }

  private deathAnimation(view: ActorView): void {
    this.showMark(view, "");
    view.hpBar?.clear();
    view.sprite.setTintFill(0xffffff);
    this.burst(view.sprite.x, view.sprite.y, 0xffffff, 14, 34);
    this.tweens.add({
      targets: view.sprite,
      scaleX: view.scale * 1.35,
      scaleY: view.scale * 0.2,
      alpha: 0,
      duration: 300,
      ease: "Quad.easeIn",
      onComplete: () => {
        this.leaving.delete(view);
        this.destroyView(view);
      },
    });
  }

  private playerDefeated(): void {
    const view = this.snapshot && this.actors.get(this.snapshot.player.id);
    if (!view) return;
    view.sprite.setTint(0xff6060);
    view.sprite.anims.pause();
    this.tweens.add({ targets: view.sprite, angle: 90, alpha: 0.7, duration: 420, ease: "Bounce.easeOut" });
    this.cameras.main.shake(260, 0.012);
  }

  private pickupAnimation(view: ActorView): void {
    const player = this.snapshot && this.actors.get(this.snapshot.player.id);
    const target = player ? { x: player.sprite.x, y: player.sprite.y - TILE * 0.3 } : { x: view.sprite.x, y: view.sprite.y - 20 };
    this.tweens.add({
      targets: view.sprite,
      x: target.x,
      y: target.y,
      scale: view.scale * 0.35,
      alpha: 0,
      duration: 220,
      ease: "Quad.easeIn",
      onComplete: () => {
        this.leaving.delete(view);
        this.destroyView(view);
      },
    });
    this.burst(target.x, target.y, 0x73eff7, 6, 16);
  }

  private popAnimation(view: ActorView, snapshot: GameSnapshot): void {
    this.applyVisibility(view, snapshot);
    const { x, y } = center(view.entity.position);
    view.sprite.setPosition(x, y - TILE * 0.5).setScale(0);
    this.tweens.add({ targets: view.sprite, y, scale: view.scale, duration: 320, ease: "Back.easeOut" });
    this.burst(x, y, 0xffcd75, 8, 20);
  }

  private teleportAnimation(event: TeleportedEvent): void {
    const view = this.actors.get(event.actorId);
    if (!view) return;
    const from = center(event.from);
    const to = center(event.to);
    view.sprite.setPosition(from.x, from.y);
    this.ring(from.x, from.y, 0x9b59d0);
    const tween = this.tweens.add({
      targets: view.sprite,
      scaleX: 0,
      scaleY: view.scale * 1.6,
      alpha: 0,
      duration: 180,
      ease: "Quad.easeIn",
      onComplete: () => {
        view.sprite.setPosition(to.x, to.y);
        if (event.actorId === this.snapshot?.player.id) this.cameras.main.centerOn(to.x, to.y);
        if (this.snapshot?.visible[event.to.y]?.[event.to.x] !== "1") {
          view.sprite.setVisible(false).setScale(view.scale).setAlpha(1);
          this.actorTweens.delete(tween);
          return;
        }
        this.ring(to.x, to.y, 0x9b59d0);
        this.tweens.add({
          targets: view.sprite,
          scaleX: view.scale,
          scaleY: view.scale,
          alpha: 1,
          duration: 220,
          ease: "Back.easeOut",
          onComplete: () => this.actorTweens.delete(tween),
        });
      },
    });
    this.actorTweens.add(tween);
  }

  // A single low-resolution texture is reused across casts. The turn stream never waits on it.
  private spell(key:Visual, position:Position, snapshot:GameSnapshot) {
    if (!this.spellTexture) {
      const texture=this.textures.createCanvas("spell-effect",ART_WIDTH,ART_HEIGHT);
      if (!texture) return;
      this.spellTexture=texture;
      this.spellImage=this.add.image(0,0,texture).setScale(2).setDepth(29);
    }
    const layer=this.spellImage!;
    const texture=this.spellTexture;
    this.spellTween?.stop();
    const at=center(position);
    layer.setPosition(at.x,at.y).setVisible(true);
    const marks=(snapshot.journey?.traps ?? []).filter(t=>t.seen && !t.ally)
      .map(t=>({x:t.x-position.x,y:t.y-position.y}));
    const duration=spellDuration(key);
    let frame=-1;
    const paint=(t:number)=>{
      const step=Math.floor(t*duration/28);
      if (frame===step) return;
      frame=step;
      drawSpell(texture.getContext(),key,t,marks);
      texture.refresh();
    };
    paint(0);
    this.spellTween=this.tweens.addCounter({
      from:0,to:1,duration,onUpdate:tween=>paint(tween.progress),
      onComplete:()=>layer.setVisible(false),
    });
  }

  private itemUseEffect(effect: ItemEffectType): void {
    const player = this.playerView();
    if (!player) return;
    const { x, y } = player.sprite;
    if (isStatus(effect)) {
      this.rise(x, y, effect === "haste" ? 0xffcd75 : 0x9aafff, 8);
      return;
    }
    switch (effect) {
      case "heal":
        this.rise(x, y, 0x38b764, 12);
        break;
      case "maxHpUp":
        this.rise(x, y, 0xff8fb1, 12);
        this.ring(x, y, 0xff8fb1);
        break;
      case "attackUp":
      case "weaponUp":
        this.rise(x, y, 0xef7d57, 10);
        break;
      case "defenseUp":
      case "armorUp":
        this.rise(x, y, 0x41a6f6, 10);
        break;
      case "blast":
        this.cameras.main.flash(180, 255, 240, 170);
        break;
      case "reveal":
        this.ring(x, y, 0x41a6f6);
        break;
      case "food":
        this.rise(x, y, 0xffcd75, 10);
        break;
      case "teleport":
        break;
    }
  }

  private statText(event: StatChangedEvent): void {
    const change = event.value - event.previousValue;
    if (change <= 0) return;
    const labels: Record<string, [string, string]> = {
      hp: [`HP+${change}`, "#56d364"],
      maxHp: [`最大HP+${change}`, "#ff8fb1"],
      attack: [`攻撃+${change}`, "#ef7d57"],
      defense: [`防御+${change}`, "#41a6f6"],
    };
    const [text, color] = labels[event.stat];
    if (event.stat === "hp" && this.snapshot?.player.stats && event.value === this.snapshot.player.stats.maxHp && change < 1) return;
    this.floatAtPlayer(text, color, 18);
  }

  private upgradeEffect(event: ItemUpgradedEvent): void {
    this.sparkleRing(event.slot === "weapon" ? 0xef7d57 : 0x41a6f6, `${event.slot === "weapon" ? "武器" : "防具"}+${event.plus}`);
  }

  private levelUpEffect(level: number): void {
    const player = this.playerView();
    if (!player) return;
    const { x, y } = player.sprite;
    this.ring(x, y, 0xffcd75);
    this.time.delayedCall(120, () => this.ring(x, y, 0xffffff));
    this.rise(x, y, 0xffcd75, 16);
    this.floatText(x, y - TILE * 0.3, `レベル${level}！`, "#ffcd75", 26, 1300);
    this.cameras.main.flash(260, 255, 214, 120);
  }

  private sparkleRing(color: number, label: string): void {
    const player = this.playerView();
    if (!player) return;
    this.ring(player.sprite.x, player.sprite.y, color);
    this.burst(player.sprite.x, player.sprite.y, color, 10, 26);
    this.floatAtPlayer(label, `#${color.toString(16).padStart(6, "0")}`, 15);
  }

  private nudge(at: Position): void {
    const player = this.playerView();
    if (!player || this.snapshot === undefined) return;
    const base = center(this.snapshot.player.position);
    const toward = center(at);
    const tween = this.tweens.add({
      targets: player.sprite,
      x: base.x + (toward.x - base.x) * 0.12,
      y: base.y + (toward.y - base.y) * 0.12,
      duration: 55,
      yoyo: true,
      onComplete: () => {
        this.actorTweens.delete(tween);
        player.sprite.setPosition(base.x, base.y);
      },
    });
    this.actorTweens.add(tween);
  }

  private lightning(x: number, y: number): void {
    const points = [{ x: x + Phaser.Math.Between(-20, 20), y: y - TILE * 4 }];
    for (let step = 1; step < 6; step += 1) {
      points.push({ x: x + Phaser.Math.Between(-14, 14), y: y - TILE * 4 + (TILE * 4 * step) / 6 });
    }
    points.push({ x, y });
    const bolt = this.add.graphics().setDepth(35);
    bolt.lineStyle(6, 0xffcd75, 0.55).strokePoints(points);
    bolt.lineStyle(2, 0xffffff, 1).strokePoints(points);
    this.tweens.add({ targets: bolt, alpha: 0, duration: 260, delay: 60, onComplete: () => bolt.destroy() });
    this.ring(x, y, 0xffcd75);
  }

  private floatAtPlayer(text: string, color: string, size: number): void {
    const player = this.playerView();
    if (player) this.floatText(player.sprite.x, player.sprite.y - TILE * 0.2, text, color, size);
  }

  private floatText(x: number, y: number, text: string, color: string, size: number, duration = 900): void {
    const label = this.add
      .text(x, y - TILE * 0.45, text, {
        fontFamily: FONT,
        fontSize: `${size}px`,
        fontStyle: "bold",
        color,
        stroke: "#06070b",
        strokeThickness: Math.max(3, Math.round(size / 4)),
        resolution: Math.min(4, Math.max(1, Math.ceil(this.cameras.main.zoom))),
      })
      .setOrigin(0.5)
      .setDepth(40)
      .setScale(0.6);
    this.tweens.add({ targets: label, scale: 1, duration: 120, ease: "Back.easeOut" });
    this.tweens.add({
      targets: label,
      y: label.y - 34,
      alpha: 0,
      delay: duration * 0.35,
      duration: duration * 0.65,
      ease: "Cubic.easeIn",
      onComplete: () => label.destroy(),
    });
  }

  private burst(x: number, y: number, color: number, count: number, distance: number): void {
    for (let index = 0; index < count; index += 1) {
      const angle = (index / count) * Math.PI * 2 + Math.random() * 0.5;
      const size = 3 + Math.floor(Math.random() * 3);
      const dot = this.add.rectangle(x, y, size, size, color).setDepth(30);
      this.tweens.add({
        targets: dot,
        x: x + Math.cos(angle) * distance * (0.6 + Math.random() * 0.6),
        y: y + Math.sin(angle) * distance * (0.6 + Math.random() * 0.6),
        alpha: 0,
        duration: 320 + Math.random() * 160,
        ease: "Quad.easeOut",
        onComplete: () => dot.destroy(),
      });
    }
  }

  private rise(x: number, y: number, color: number, count: number): void {
    for (let index = 0; index < count; index += 1) {
      const dot = this.add.rectangle(x + Phaser.Math.Between(-18, 18), y + Phaser.Math.Between(0, 18), 4, 4, color).setDepth(30);
      this.tweens.add({
        targets: dot,
        y: dot.y - Phaser.Math.Between(30, 56),
        alpha: 0,
        delay: index * 35,
        duration: 600,
        ease: "Sine.easeOut",
        onComplete: () => dot.destroy(),
      });
    }
  }

  private ring(x: number, y: number, color: number): void {
    const circle = this.add.circle(x, y, 10).setStrokeStyle(3, color).setDepth(30);
    this.tweens.add({ targets: circle, scale: 4, alpha: 0, duration: 480, ease: "Quad.easeOut", onComplete: () => circle.destroy() });
  }

  private playerView(): ActorView | undefined {
    return this.snapshot && this.actors.get(this.snapshot.player.id);
  }

  private playEventSounds(events: GameEvent[]): void {
    for (const event of events) {
      if (event.type === "MessageAdded" && event.message.soundKey) this.playSound(event.message.soundKey);
    }
  }

  /** Plays every animation this many times faster than normal: 1 is normal, 2 twice as fast. */
  setPace(pace: number): void {
    this.pace = pace;
    this.applyPace();
  }

  private applyPace(): void {
    // The scene's clock and tweens exist only once Phaser has booted the scene.
    if (this.time) this.time.timeScale = this.pace;
    if (this.tweens) this.tweens.timeScale = this.pace;
  }

  /** Sets how loud music and sound effects play, each from 0 (silent) to 1 (loudest). */
  setVolumes(music: number, effects: number): void {
    this.musicLevel = music;
    this.effectsLevel = effects;
    this.bgm?.setVolume(MUSIC_VOLUME * music);
  }

  playSound(soundKey: string): void {
    if (this.effectsLevel <= 0) return;
    if (soundKey.startsWith("sound-")) {
      this.playTone(soundKey);
      return;
    }
    if (!this.cache.audio.exists(soundKey)) return;
    const now = this.time.now;
    if (now - (this.soundTimes.get(soundKey) ?? Number.NEGATIVE_INFINITY) < 60) return;
    this.soundTimes.set(soundKey, now);
    this.sound.play(soundKey, { volume: (soundKey === "se.swing" ? SWING_VOLUME : EFFECT_VOLUME) * this.effectsLevel });
  }

  private playTone(key:string) {
    if (!(this.sound instanceof Phaser.Sound.WebAudioSoundManager) || this.sound.locked) return;
    const tone=this.pack.sounds?.find(t=>t.id===key);
    if (!tone) return;
    const now=this.time.now;
    if (now-(this.soundTimes.get(key) ?? -Infinity)<85) return;
    this.soundTimes.set(key,now);
    const context=this.sound.context;
    const osc=context.createOscillator(), gain=context.createGain();
    const t=context.currentTime, end=t+tone.ms/1000;
    osc.type=tone.wave;
    osc.frequency.setValueAtTime(tone.from,t);
    osc.frequency.exponentialRampToValueAtTime(tone.to,end);
    gain.gain.setValueAtTime(0,t);
    gain.gain.linearRampToValueAtTime(.09*this.effectsLevel,t+.006);
    gain.gain.exponentialRampToValueAtTime(.00001,end);
    osc.connect(gain).connect(context.destination);
    osc.onended=()=>{osc.disconnect();gain.disconnect();};
    osc.start(t);osc.stop(end);
  }

  stopBgm(): void {
    this.bgm?.stop();
    this.bgm?.destroy();
    this.bgm=undefined;
    if (this.song?.startsWith("music-")) this.cache.audio.remove(this.song);
    this.song=undefined;
  }

  startBgm(snapshot=this.snapshot): void {
    const no=snapshot?.journey?.area.music;
    const tune=no && this.pack.bgmKey!=="bgm.studio" && this.sound instanceof Phaser.Sound.WebAudioSoundManager ?
      this.pack.music?.find(t=>t.id===idOf("music",no)) : undefined;
    const bgmKey = tune?.id ?? this.pack.bgmKey;
    if (this.song!==bgmKey) this.stopBgm();
    if (this.bgm || this.sound.locked || !bgmKey || this.musicLevel<=0) return;
    if (tune && this.sound instanceof Phaser.Sound.WebAudioSoundManager && !this.cache.audio.exists(bgmKey)) {
      // Play the same PCM the workshop exports. Keep only this floor's decoded track in memory.
      const wave=scoreWav(tune.score);
      const data=new DataView(wave.buffer,wave.byteOffset,wave.byteLength);
      const buffer=this.sound.context.createBuffer(1,(wave.length-44)/2,data.getUint32(24,true));
      const channel=buffer.getChannelData(0);
      for (let i=0;i<channel.length;i++) channel[i]=data.getInt16(44+i*2,true)/32768;
      this.cache.audio.add(bgmKey,buffer);
    }
    if (!this.cache.audio.exists(bgmKey)) return;
    this.song=bgmKey;
    this.bgm = this.sound.add(bgmKey, { loop: true, volume: MUSIC_VOLUME * this.musicLevel });
    this.bgm.play();
  }
}

function center(position: Position): Position {
  return { x: position.x * TILE + TILE / 2, y: position.y * TILE + TILE / 2 };
}
