/** Standard positions, not the letters printed on any particular brand of pad. */
export type PadKey = "up"|"down"|"left"|"right"|"a"|"b"|"x"|"y"|"l"|"r"|"start";
const KEYS: Record<PadKey,number> = { up:12,down:13,left:14,right:15,a:0,b:1,x:2,y:3,l:4,r:5,start:9 };
const ARROWS = ["up","down","left","right"] as const;
export type Arrow = typeof ARROWS[number];
export function isArrow(k: PadKey): k is Arrow { return (ARROWS as readonly string[]).includes(k); }

/** One press for every action; only directions repeat, never paint/confirm/delete. */
export class PadRepeater {
  private held = new Map<PadKey,number>();
  private active = false;
  reset(): void { this.held.clear(); this.active = false; }
  poll(keys: ReadonlySet<PadKey>, now: number): PadKey[] {
    if (!this.active) {
      if (keys.size === 0) this.active = true;
      return [];
    }
    const next: PadKey[] = [];
    for (const k of this.held.keys()) if (!keys.has(k)) this.held.delete(k);
    for (const k of keys) {
      const until = this.held.get(k);
      if (until !== undefined && (!isArrow(k) || now < until)) continue;
      this.held.set(k, now + (until === undefined ? 290 : 90));
      next.push(k);
    }
    return next;
  }
}

export const PAD_EVENT = "openrogue-pad";
export const PAD_STATUS = "openrogue-pad-status";
export function startPad(): void {
  let index = -1;
  const press = new PadRepeater();
  const reset = () => press.reset();
  window.addEventListener("blur", reset);
  document.addEventListener("visibilitychange", reset);
  function frame(now: number) {
    window.requestAnimationFrame(frame);
    if (document.hidden || !document.hasFocus()) return;
    let pad: Gamepad | undefined | null;
    try {
      const available = navigator.getGamepads?.();
      pad = available?.[index];
      if (!pad?.connected || pad.mapping !== "standard") {
        pad = available && Array.from(available).find((p) => p?.connected && p.mapping === "standard");
      }
    } catch { /* Unavailable in this browser context. */ }
    const current = pad?.index ?? -1;
    if (current !== index) {
      index = current;
      press.reset();
      window.dispatchEvent(new CustomEvent(PAD_STATUS,{detail:!!pad}));
    }
    if (!pad) return;
    const keys = new Set<PadKey>();
    for (const k of Object.keys(KEYS) as PadKey[]) if (pad.buttons[KEYS[k]]?.pressed) keys.add(k);
    if (!ARROWS.some((direction) => keys.has(direction))) {
      const [x,y] = pad.axes;
      if (Math.max(Math.abs(x),Math.abs(y)) > .58) keys.add(Math.abs(x) > Math.abs(y) ? x > 0 ? "right" : "left" : y > 0 ? "down" : "up");
    }
    for (const k of press.poll(keys,now)) window.dispatchEvent(new CustomEvent(PAD_EVENT,{detail:k}));
  }
  window.requestAnimationFrame(frame);
}

const focusSelector = 'button:not(:disabled),input:not(:disabled):not([type="file"]),textarea:not(:disabled),select:not(:disabled),summary,a[href],audio[controls],[tabindex="0"]';
export function padFocus(root: HTMLElement, target?: Element | null): void {
  root.classList.add("using-pad");
  const node = target instanceof HTMLElement ? target : visibleNodes(root)[0];
  if (!node) return;
  node.focus({preventScroll:true});
  node.scrollIntoView({block:"nearest",inline:"nearest"});
}
export function visibleNodes(root: HTMLElement): HTMLElement[] {
  const nodes = [...root.querySelectorAll<HTMLElement>(focusSelector)];
  return nodes.filter((node) => node.tabIndex >= 0 && node.getClientRects().length && !node.closest("[hidden],[inert]") &&
    getComputedStyle(node).visibility === "visible");
}
export function steerFocus(root: HTMLElement, direction: Arrow): void {
  const active = document.activeElement;
  const all = visibleNodes(root);
  if (!(active instanceof HTMLElement) || !all.includes(active)) {
    padFocus(root,all[0]);
    return;
  }
  const rect = active.getBoundingClientRect();
  const list = active.closest(".key-list, .shop-list, .career-grid, .guide-list");
  const candidates = all.flatMap(node => {
    if (node === active) return [];
    const cost = focusDistance(rect, node.getBoundingClientRect(), direction);
    if (!Number.isFinite(cost)) return [];
    // Stay in a scrolling grid until its last row before moving to the fixed footer.
    const outside = list && !list.contains(node);
    return [{ node, cost: cost + (outside ? 10000 : 0) }];
  }).sort((a,b) => a.cost - b.cost);
  if (candidates.length) padFocus(root, candidates[0].node);
}

type Box = Pick<DOMRect, "top" | "left" | "width" | "height">;

/** Compare facing edges. A wide product name must go right to its own price,
 * even if the name on the next row has a nearer centre. */
export function focusDistance(from: Box, to: Box, direction: Arrow): number {
  const horizontal = direction === "left" || direction === "right";
  const sign = direction === "left" || direction === "up" ? -1 : 1;
  const x = to.left + to.width / 2 - from.left - from.width / 2;
  const y = to.top + to.height / 2 - from.top - from.height / 2;
  const halfWidth = (to.width + from.width) / 2;
  const halfHeight = (to.height + from.height) / 2;
  const ahead = sign * (horizontal ? x : y) - (horizontal ? halfWidth : halfHeight);
  const across = Math.abs(horizontal ? y : x);
  const gap = Math.max(0, across - (horizontal ? halfHeight : halfWidth));
  if (ahead < -2 || (horizontal && gap > 0)) return Infinity;
  return Math.max(0, ahead) + gap * 2 + across * .2;
}
