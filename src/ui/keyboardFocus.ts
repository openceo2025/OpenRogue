import type { Direction } from "../core/types";
import { padFocus, steerFocus, visibleNodes, type Arrow } from "./pad";

const arrows: Partial<Record<Direction, Arrow>> = {
  north: "up", south: "down", west: "left", east: "right",
};

export function isTyping(target: EventTarget | null): target is HTMLInputElement | HTMLTextAreaElement {
  return target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && ["text","search","number"].includes(target.type));
}

/** Make the next confirmation predictable, including after a mouse-opened dialog. */
export function selectDefault(area: HTMLElement, preferred?: string): HTMLElement | undefined {
  const active = document.activeElement;
  if (active instanceof HTMLElement && area.contains(active) && !active.matches(":disabled")) return active;
  const nodes = visibleNodes(area);
  const choices = [
    preferred,
    "[data-action=keep-run]", // Never default to erasing an adventure.
    "[data-action=return-hand]",
    ".bag-grid button", ".bag-card .gear-slot:not(.empty)",
    "[data-action=depart]", "[data-action=reply]", "[data-action=shop-sell][aria-pressed=true]", "[data-action=shop-buy]", "[data-action=keys]",
    ".keys-card [data-bind=attack]",
    ".item-card [data-action=use-item]", ".item-card [data-action=close-modal]",
    ".menu-card [data-action=to-title]", ".primary-button",
    "[data-action=close-modal]",
  ];
  for (const selector of choices) {
    const first = selector && nodes.find(node => node.matches(selector));
    if (first) {
      padFocus(area, first);
      return first;
    }
  }
  if (nodes.length) padFocus(area, nodes[0]);
  return nodes[0];
}

/** Tab provides a second path through irregular grids and long scrolling forms. */
export function tabWithin(area: HTMLElement, backwards: boolean): void {
  const nodes = visibleNodes(area);
  if (!nodes.length) return;
  const index = nodes.indexOf(document.activeElement as HTMLElement);
  const next = index < 0 ? (backwards ? nodes.length - 1 : 0) :
    (index + (backwards ? -1 : 1) + nodes.length) % nodes.length;
  padFocus(area, nodes[next]);
}

export function moveFocus(area: HTMLElement, direction: Direction): void {
  const arrow = arrows[direction];
  if (!arrow) return;
  const active = selectDefault(area);
  if (arrow === "left" || arrow === "right") {
    const delta = arrow === "left" ? -1 : 1;
    if (active instanceof HTMLInputElement && active.type === "range") {
      active.stepUp(delta);
      active.dispatchEvent(new Event("input", { bubbles: true }));
      return;
    }
    if (active instanceof HTMLSelectElement) {
      const index = active.selectedIndex + delta;
      if (active.options[index] && !active.options[index].disabled) {
        active.selectedIndex = index;
        active.dispatchEvent(new Event("change", { bubbles: true }));
        if (!active.isConnected) padFocus(area, area.querySelector("select"));
      }
      return;
    }
  }
  steerFocus(area, arrow);
}

export function activate(area: HTMLElement): void {
  const node = selectDefault(area);
  if (node instanceof HTMLSelectElement || node instanceof HTMLInputElement && node.type === "range") {
    tabWithin(area, false);
  } else if (node instanceof HTMLAudioElement) {
    if (node.paused) void node.play().catch(() => {});
    else node.pause();
  } else if (node?.matches("button,summary,a[href],input[type=checkbox]")) {
    node.click();
    if (node.matches("details[open] > summary")) node.parentElement?.querySelector("input")?.focus();
  }
}

/** Long instructions, item descriptions and logs can be taller than the visible dialog. */
export function pageScroll(area: HTMLElement, code: string): boolean {
  if (!["PageDown","PageUp","Home","End"].includes(code)) return false;
  const card = area.querySelector<HTMLElement>(".modal-card") ?? area;
  const boxes = [...card.querySelectorAll<HTMLElement>(".key-list,.item-description,.guide-detail,.log-list,.shop-list"),card];
  const scrollers = boxes.filter(node => node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY));
  const box = scrollers.find(node => node.contains(document.activeElement)) ?? scrollers[0];
  if (!box) return false;
  if (code === "Home" || code === "End") box.scrollTop = code === "Home" ? 0 : box.scrollHeight;
  else box.scrollTop += box.clientHeight * (code === "PageDown" ? .8 : -.8);
  return true;
}
