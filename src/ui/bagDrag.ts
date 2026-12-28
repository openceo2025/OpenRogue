import type { Direction, Position } from "../core/types";
import { readSource, type DragOperation, type ItemSource } from "./bagActions";
import { ARROWS } from "./field";
import { isPointerClick, stickDirection } from "./mapControl";

interface DragActions {
  enabled: () => boolean;
  operation: (from: ItemSource, to: ItemSource) => DragOperation | undefined;
  transfer: (operation: DragOperation, to: ItemSource) => void;
  drop: (from: ItemSource) => void;
  arm: (from: ItemSource) => boolean;
  mapDirection: (point: Position) => Direction | undefined;
  preview: (direction?: Direction) => void;
  commit: (direction: Direction) => void;
  cancelAim: () => void;
  page: (page: number) => void;
}

interface Drag {
  id: number;
  origin: Position;
  from: ItemSource;
  slot: HTMLElement;
  quick: boolean;
  overMap?: boolean;
  ghost?: HTMLElement;
  label?: HTMLElement;
  over?: HTMLElement;
  pageTimer?: number;
  anchor?: Position;
  compass?: HTMLElement;
  direction?: Direction;
}

const point = (event: PointerEvent): Position => ({ x: event.clientX, y: event.clientY });
const THROW_SLOP = 26;

/** Lifting near the crossing leaves the throw ready for another tap. Returning to center disarms release. */
export function releaseDirection(anchor: Position, at: Position): Direction | undefined {
  return stickDirection(at.x - anchor.x, at.y - anchor.y, THROW_SLOP);
}

/** Capture on the persistent app, so a pointer can continue aiming after the bag has disappeared. */
export class BagDrag {
  private held?: Drag;
  private suppressClick = false;

  constructor(private readonly root: HTMLElement, private readonly actions: DragActions, signal: AbortSignal) {
    const life = { signal };
    root.addEventListener("pointerdown", event => this.begin(event), life);
    root.addEventListener("pointermove", event => this.move(event), life);
    root.addEventListener("pointerup", event => this.end(event), life);
    root.addEventListener("pointercancel", event => {
      if (event.pointerId === this.held?.id) this.cancel();
    }, life);
    root.addEventListener("lostpointercapture", event => {
      if (event.target === root && event.pointerId === this.held?.id) this.cancel();
    }, life);
    root.addEventListener("click", event => {
      if (this.suppressClick && isPointerClick(event)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.suppressClick = false;
      }
    }, { ...life, capture: true });
    root.addEventListener("contextmenu", event => {
      if (this.held || (event.target as Element).closest("[data-source]")) event.preventDefault();
    }, life);
    signal.addEventListener("abort", () => this.cancel(), { once: true });
  }

  cancel(): void {
    if (!this.held) return;
    const aiming = this.held.anchor !== undefined || this.held.overMap;
    this.clear(this.held);
    if (aiming) this.actions.cancelAim();
  }

  private begin(event: PointerEvent): void {
    if (this.held || !event.isPrimary || event.button !== 0) return;
    this.suppressClick = false;
    if (!this.actions.enabled()) return;
    const slot = (event.target as Element).closest<HTMLElement>("[data-drag]");
    const from = readSource(slot?.dataset.source);
    if (slot && from) this.held = {
      id: event.pointerId, origin: point(event), from, slot,
      quick: !!slot.closest(".pockets, #sidebar"),
    };
  }

  private clear(drag: Drag): void {
    this.held = undefined;
    window.clearTimeout(drag.pageTimer);
    drag.ghost?.remove();
    drag.compass?.remove();
    drag.over?.classList.remove("drop-target");
    drag.slot.classList.remove("dragging");
    this.root.classList.remove("drag-active", "pocket-drag");
  }

  private move(event: PointerEvent): void {
    const drag = this.held;
    if (!drag || event.pointerId !== drag.id) return;
    const at = point(event);
    if (!drag.ghost) {
      if (Math.hypot(at.x - drag.origin.x, at.y - drag.origin.y) < 8) return;
      this.root.setPointerCapture(event.pointerId);
      this.suppressClick = true;
      const ghost = document.createElement("div");
      ghost.className = "drag-ghost";
      ghost.setAttribute("aria-hidden", "true");
      const icon = drag.slot.querySelector("img, .sprite");
      if (icon) ghost.append(icon.cloneNode(true));
      const label = document.createElement("span");
      label.textContent = drag.slot.dataset.drag ?? "";
      ghost.append(label);
      drag.label = label;
      this.root.append(ghost);
      drag.ghost = ghost;
      drag.slot.classList.add("dragging");
      this.root.classList.add("drag-active");
      if (drag.slot.closest(".pockets") && drag.from.kind !== "floor") this.root.classList.add("pocket-drag");
    }
    event.preventDefault();
    const ghost = drag.ghost;
    ghost.style.setProperty("--finger-x", at.x + "px");
    ghost.style.setProperty("--finger-y", at.y + "px");
    // A pocket or desktop slot starts with the dungeon visible. Aim from the hero, not
    // the edge of the inventory. Pulling back outside the map cancels the throw.
    if (drag.quick && drag.from.kind !== "equipment") {
      const direction = this.actions.mapDirection(at);
      if (!drag.overMap && direction && this.actions.arm(drag.from)) {
        drag.overMap = true;
        ghost.classList.remove("placing", "costs", "blocked");
        ghost.classList.add("aim-ghost");
      }
      if (drag.overMap) {
        if (direction !== drag.direction) this.actions.preview(direction);
        drag.direction = direction;
        ghost.classList.toggle("ready", !!direction);
        return;
      }
    }
    if (drag.anchor) {
      const direction = releaseDirection(drag.anchor, at);
      if (direction !== drag.direction) {
        this.actions.preview(direction);
        drag.direction = direction;
        ghost.classList.toggle("ready", !!direction);
        if (drag.compass) {
          drag.compass.classList.toggle("ready", !!direction);
          drag.compass.textContent = direction ? ARROWS[direction] : "◎";
        }
      }
      return;
    }
    const target = this.target(drag, at);
    if (target?.hasAttribute("data-throw-zone") && drag.from.kind !== "equipment" && this.actions.arm(drag.from)) {
      window.clearTimeout(drag.pageTimer);
      drag.anchor = at;
      const compass = document.createElement("div");
      compass.className = "throw-compass";
      compass.setAttribute("aria-hidden", "true");
      compass.style.left = at.x + "px";
      compass.style.top = at.y + "px";
      compass.style.setProperty("--diameter", THROW_SLOP * 2 + "px");
      compass.textContent = "◎";
      this.root.append(compass);
      drag.compass = compass;
      ghost.classList.remove("placing", "costs", "blocked");
      ghost.classList.add("aim-ghost");
      this.actions.preview(undefined);
      return;
    }
    if (drag.over === target) return;
    // A page flip redraws the button under the finger. Leave it before another flip can begin.
    if (drag.over?.dataset.page !== undefined && target?.dataset.page !== undefined) return;
    drag.over?.classList.remove("drop-target");
    drag.over = target;
    const placing = !!target?.matches("[data-drop-zone], [data-pocket-drop]") && !target.classList.contains("occupied");
    ghost.classList.toggle("placing", placing);
    const to = readSource(target?.dataset.source);
    const action = to && this.actions.operation(drag.from, to);
    if (drag.label) drag.label.textContent = action?.label ?? drag.slot.dataset.drag ?? "";
    ghost.classList.toggle("costs", !!action?.spends);
    ghost.classList.toggle("blocked", action?.kind === "blocked");
    if (action?.kind !== "blocked" && (!to || action)) target?.classList.add("drop-target");
    window.clearTimeout(drag.pageTimer);
    if (target?.dataset.page !== undefined) {
      drag.pageTimer = window.setTimeout(() => {
        if (this.held === drag) this.actions.page(Number(target.dataset.page));
      }, 420);
    }
  }

  private target(drag: Drag, at: Position): HTMLElement | undefined {
    if (at.x < 0 || at.x >= window.innerWidth || at.y < 0 || at.y >= window.innerHeight) return;
    const target = document.elementFromPoint(at.x, at.y)?.closest<HTMLElement>("[data-source], [data-page], [data-pocket-drop]");
    if (drag.quick || target?.dataset.page !== undefined) return target ?? undefined;
    const top = this.root.querySelector<HTMLElement>("[data-throw-zone]");
    const bottom = this.root.querySelector<HTMLElement>("[data-drop-zone]");
    const within = (rect: DOMRect) => at.x >= rect.left - 6 && at.x <= rect.right + 6;
    const upper = top?.getBoundingClientRect();
    const lower = bottom?.getBoundingClientRect();
    if (upper && within(upper) && drag.origin.y - at.y >= 26 && at.y <= upper.bottom - 8) return top ?? undefined;
    if (lower && within(lower) && at.y - drag.origin.y >= 30 && at.y >= lower.top + 12) return bottom ?? undefined;
    return target ?? undefined;
  }

  private end(event: PointerEvent): void {
    const drag = this.held;
    if (!drag || drag.id !== event.pointerId) return;
    const at = point(event);
    // The pocket target only exists while dragging.
    const target = drag.ghost && !drag.overMap && !drag.anchor ? this.target(drag, at) : undefined;
    this.clear(drag);
    if (!drag.ghost || (!drag.anchor && !drag.overMap && !this.actions.enabled())) return;
    event.preventDefault();
    if (drag.quick && drag.from.kind !== "equipment") {
      const direction = this.actions.mapDirection(at);
      if (direction && (drag.overMap || this.actions.arm(drag.from))) return this.actions.commit(direction);
      if (drag.overMap) return this.actions.cancelAim();
    }
    if (drag.anchor) {
      const direction = releaseDirection(drag.anchor, at);
      if (direction && at.x >= 0 && at.x < window.innerWidth && at.y >= 0 && at.y < window.innerHeight) this.actions.commit(direction);
      else this.actions.preview(undefined);
      return;
    }
    if (target?.hasAttribute("data-throw-zone")) {
      if (this.actions.arm(drag.from)) this.actions.preview(undefined);
      return;
    }
    if (target?.matches("[data-drop-zone], [data-pocket-drop]")) return this.actions.drop(drag.from);
    const to = readSource(target?.dataset.source);
    if (to) {
      const operation = this.actions.operation(drag.from, to);
      if (operation) this.actions.transfer(operation, to);
    }
  }
}
