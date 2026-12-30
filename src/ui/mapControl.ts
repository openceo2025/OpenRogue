import { clearStep, DIRECTION_DELTAS, positionsEqual } from "../core/geometry";
import type { Direction, GameSnapshot, Position } from "../core/types";

const SECTORS: Direction[] = ["east", "southeast", "south", "southwest", "west", "northwest", "north", "northeast"];
const DEAD_ZONE = 12;
const WALK_MS = 155;
const TAP_MS = 420;

/** A touch-generated click can have a zero click count. Keyboard clicks have no pointer type. */
export function isPointerClick(event: MouseEvent): boolean {
  return event.detail > 0 || !!("pointerType" in event && event.pointerType);
}

/** Eight equal sectors, measured from the finger's starting point in CSS pixels. */
export function stickDirection(dx: number, dy: number, radius = DEAD_ZONE): Direction | undefined {
  if (Math.hypot(dx, dy) < radius) return undefined;
  return SECTORS[(Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8];
}

/**
 * Both touch pads assist diagonal steps at walls. A monster in an open diagonal is still
 * faced, never sidestepped. Do not inspect unknown map cells or hidden enemies.
 */
export function slideDirection(snapshot: GameSnapshot, direction: Direction, horizontal: boolean): Direction {
  const delta = DIRECTION_DELTAS[direction];
  if (!delta.x || !delta.y) return direction;
  const from = snapshot.player.position;
  const to = { x: from.x + delta.x, y: from.y + delta.y };
  const open = ({ x, y }: Position) => snapshot.explored[y]?.[x] === "1"
    && snapshot.tiles.some(tile => tile.id === snapshot.map.cells[y][x] && !tile.blocks);
  if (clearStep(from, to, open)) return direction;
  const across: Direction = delta.x > 0 ? "east" : "west";
  const along: Direction = delta.y > 0 ? "south" : "north";
  const choices = horizontal ? [across, along] : [along, across];
  for (const candidate of choices) {
    const d = DIRECTION_DELTAS[candidate];
    const at = { x: from.x + d.x, y: from.y + d.y };
    if (snapshot.journey?.people.some(p=>(snapshot.journey?.area.peace || snapshot.journey?.area.court || p.facing) && positionsEqual(p,at))) continue;
    if (open(at) && !snapshot.entities.some(entity => entity.blocks && positionsEqual(entity.position, at)
        && snapshot.visible[at.y]?.[at.x] === "1")) return candidate;
  }
  return direction;
}

/** A button gets a tap on release or a stationary hold. Dragging first always wins. */
export interface PanelTouch {
  tap: () => void;
  hold?: { delay: number; run: (repeat: boolean) => boolean };
  finish?: () => void;
  canWalk: boolean;
}

interface MapActions {
  begin: (event: PointerEvent) => "walk" | "aim" | PanelTouch | undefined;
  tap: (point: Position) => void;
  walk: (direction: Direction, horizontal: boolean) => boolean;
  aim: (point: Position, commit: boolean) => void;
}

interface Gesture {
  mode: "walk" | "aim" | PanelTouch;
  held?: boolean;
  stopped?: boolean;
  id: number;
  start: number;
  origin: Position;
  moved: boolean;
  direction?: Direction;
  horizontal: boolean;
  timer?: number;
}

const client = (event: PointerEvent) => ({ x: event.clientX, y: event.clientY });

/** One pointer owns either a tap, a floating pad, or an already armed throw until released. */
export class MapControl {
  private current?: Gesture;
  private consumed = false;
  private readonly stick: HTMLElement;

  constructor(private readonly root: HTMLElement, private readonly actions: MapActions, signal: AbortSignal) {
    const life = { signal };
    this.stick = document.createElement("div");
    this.stick.className = "walk-stick";
    this.stick.hidden = true;
    this.stick.setAttribute("aria-hidden", "true");
    this.stick.innerHTML = '<i></i><b></b>';
    root.append(this.stick);
    root.addEventListener("pointerdown", event => this.begin(event), life);
    root.addEventListener("pointermove", event => this.move(event), life);
    root.addEventListener("pointerup", event => this.release(event), life);
    const cancel = (event: PointerEvent) => { if (event.pointerId === this.current?.id) this.cancel(); };
    root.addEventListener("pointercancel", cancel, life);
    root.addEventListener("lostpointercapture", event => {
      if (event.target === root) cancel(event);
    }, life);
    // Safari can synthesize a click at the release point after the underlying button became
    // inert. Do not let that click fall through to a freshly opened backdrop or an item.
    root.addEventListener("click", event => {
      if (!this.consumed || !isPointerClick(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.consumed = false;
    }, { ...life, capture: true });
    root.addEventListener("contextmenu", event => { if (this.current) event.preventDefault(); }, life);
    signal.addEventListener("abort", () => this.cancel(), { once: true });
  }

  cancel(): void {
    if (!this.current) return;
    const { mode, timer } = this.current;
    this.current = undefined;
    window.clearTimeout(timer);
    this.stick.hidden = true;
    if (typeof mode === "object") mode.finish?.();
  }

  private begin(event: PointerEvent): void {
    if (this.current || event.button !== 0 || !event.isPrimary) return;
    const mode = this.actions.begin(event);
    this.consumed = mode !== undefined;
    if (!mode) return;
    event.preventDefault();
    this.root.setPointerCapture(event.pointerId);
    this.current = { mode, id: event.pointerId, start: event.timeStamp, origin: client(event), moved: false, horizontal: true };
    const gesture = this.current;
    if (mode === "aim") this.actions.aim(client(event), false);
    else {
      this.stick.hidden = mode !== "walk";
      this.stick.style.left = event.clientX + "px";
      this.stick.style.top = event.clientY + "px";
      this.point(0, 0);
      if (typeof mode === "object" && mode.hold) {
        const { delay, run } = mode.hold;
        const repeat = () => {
          if (this.current !== gesture || gesture.moved) return;
          const again = !!gesture.held;
          gesture.held = true;
          if (run(again) && this.current === gesture) gesture.timer = window.setTimeout(repeat, WALK_MS);
        };
        gesture.timer = window.setTimeout(repeat, delay);
      }
    }
  }

  private move(event: PointerEvent): void {
    const gesture = this.current;
    if (!gesture || event.pointerId !== gesture.id) return;
    if (gesture.mode === "aim") return this.actions.aim(client(event), false);
    if (gesture.held || gesture.stopped) return;
    const dx = event.clientX - gesture.origin.x;
    const dy = event.clientY - gesture.origin.y;
    this.point(dx, dy);
    const direction = stickDirection(dx, dy);
    gesture.horizontal = Math.abs(dx) >= Math.abs(dy);
    if (direction === gesture.direction) return;
    gesture.direction = direction;
    if (!direction) {
      window.clearTimeout(gesture.timer);
      gesture.timer = undefined;
      return;
    }
    if (!gesture.moved) {
      gesture.moved = true;
      window.clearTimeout(gesture.timer);
      gesture.timer = undefined;
      if (typeof gesture.mode === "object" && !gesture.mode.canWalk) {
        gesture.stopped = true;
        return;
      }
      this.stick.hidden = false;
    }
    if (gesture.timer === undefined) this.repeat(gesture);
  }

  private repeat(gesture: Gesture): void {
    if (this.current !== gesture || !gesture.direction) return;
    gesture.timer = undefined;
    const more = this.actions.walk(gesture.direction, gesture.horizontal);
    if (!more) gesture.stopped = true;
    if (more && this.current === gesture) gesture.timer = window.setTimeout(() => this.repeat(gesture), WALK_MS);
  }

  private point(dx: number, dy: number): void {
    const factor = Math.min(1, 32 / (Math.hypot(dx, dy) || 1));
    this.stick.style.setProperty("--dx", dx * factor + "px");
    this.stick.style.setProperty("--dy", dy * factor + "px");
  }

  private release(event: PointerEvent): void {
    const gesture = this.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    this.cancel();
    if (gesture.mode === "aim") return this.actions.aim(client(event), true);
    if (gesture.moved || gesture.held) return;
    // A fast swipe can arrive without any intervening pointermove on a busy phone.
    const dx = event.clientX - gesture.origin.x;
    const dy = event.clientY - gesture.origin.y;
    const direction = stickDirection(dx, dy);
    if (direction) {
      if (gesture.mode === "walk" || gesture.mode.canWalk) this.actions.walk(direction, Math.abs(dx) >= Math.abs(dy));
    } else if (typeof gesture.mode === "object") gesture.mode.tap();
    else if (event.timeStamp - gesture.start < TAP_MS) this.actions.tap(gesture.origin);
  }
}
