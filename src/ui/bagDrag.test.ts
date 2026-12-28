import { afterEach, describe, expect, it, vi } from "vitest";
import { BagDrag } from "./bagDrag";

const source = { kind: "bag", slot: 4 };

/** Simulate capture on a persistent root. The bag itself disappears as soon as the throw is armed. */
function controls(quick = false) {
  vi.useFakeTimers();
  const owner = new AbortController();
  let aiming = false;
  const actions = {
    enabled: () => !aiming, operation: vi.fn(), transfer: vi.fn(), drop: vi.fn(), page: vi.fn(),
    arm: vi.fn(() => { aiming = true; return true; }),
    mapDirection: ({ x, y }: { x: number; y: number }) => y < 280 && x > 210 ? "east" as const : undefined,
    preview: vi.fn(), commit: vi.fn(), cancelAim: vi.fn(),
  };
  const element = (attribute = "") => ({
    dataset: {} as Record<string, string>, style: { setProperty: vi.fn() },
    classList: { add: vi.fn(), remove: vi.fn(), toggle: vi.fn(), contains: () => false },
    setAttribute: vi.fn(), append: vi.fn(), remove: vi.fn(), querySelector: () => null,
    hasAttribute: (name: string) => name === attribute,
    matches: (selector: string) => attribute && selector.includes("[" + attribute + "]"),
    getBoundingClientRect: () => ({ left: 35, right: 355, bottom: 195, top: 630 }),
    closest: () => quick ? {} : null,
  });
  const slot = element();
  slot.dataset = { source: "4", drag: "Herb" };
  const gear = element("data-source");
  gear.dataset.source = "weapon";
  const page = element("data-page");
  page.dataset.page = "1";
  const lower = element("data-drop-zone");
  const upper = element("data-throw-zone");
  const root = Object.assign(new EventTarget(), element(), {
    setPointerCapture: vi.fn(), closest: () => slot,
    querySelector: (selector: string) => aiming ? null : selector === "[data-throw-zone]" ? upper : lower,
  });
  vi.stubGlobal("window", { setTimeout, clearTimeout, innerWidth: 390, innerHeight: 844 });
  vi.stubGlobal("document", {
    createElement: () => element(),
    elementFromPoint: (x: number, y: number) => ({
      closest: () => !quick && x >= 300 && y > 152 && y < 195 ? page : x === 123 && y === 301 ? gear : null,
    }),
  });
  new BagDrag(root as unknown as HTMLElement, actions, owner.signal);
  function send(type: string, x: number, y: number, pointerId = 1) {
    return root.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), {
      button: 0, pointerId, isPrimary: pointerId === 1, clientX: x, clientY: y, detail: 1,
    }));
  }
  send("pointerdown", 160, 420);
  return { actions, owner, send, move: (x: number, y: number) => send("pointermove", x, y),
    lift: (x: number, y: number) => send("pointerup", x, y) };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("item gestures across the bag and map", () => {
  it("previews an upgrade without committing until released over the right slot", () => {
    const { actions, move, lift, send } = controls();
    const operation = { kind: "apply", label: "+1", command: { type: "ImproveItem", tool: 4, target: "weapon" }, spends: true };
    const target = { kind: "equipment", slot: "weapon" };
    actions.operation.mockReturnValue(operation);
    move(123, 301);
    expect(actions.operation).toHaveBeenCalledWith(source, target);
    expect(actions.transfer).not.toHaveBeenCalled();
    lift(152, 335);
    expect(actions.transfer).not.toHaveBeenCalled();
    send("pointerdown", 160, 420);
    move(123, 301);
    lift(123, 301);
    expect(actions.transfer.mock.calls).toEqual([[operation, target]]);
    expect(send("click", 123, 301)).toBe(false);
  });

  it("aims after closing the bag, commits once on release and consumes the synthetic click", () => {
    const { actions, move, lift, send } = controls();
    move(130, 180);
    expect(actions.arm).toHaveBeenCalledWith(source);
    move(200, 114);
    expect(actions.preview).toHaveBeenLastCalledWith("northeast");
    expect(actions.commit).not.toHaveBeenCalled();
    send("pointerup", 180, 180, 2);
    lift(210, 180);
    expect(actions.commit.mock.calls).toEqual([["east"]]);
    expect(send("click", 210, 180)).toBe(false);
    expect(send("click", 210, 180)).toBe(true);
  });

  it("leaves a separate tap armed after lifting near the band or returning to the compass", () => {
    for (const turnBack of [false, true]) {
      const { actions, move, lift } = controls();
      move(105, 165);
      if (turnBack) move(210, 180);
      lift(100, 170);
      expect(actions.arm).toHaveBeenCalledOnce();
      expect(actions.preview).toHaveBeenLastCalledWith(undefined);
      expect(actions.commit).not.toHaveBeenCalled();
      expect(actions.cancelAim).not.toHaveBeenCalled();
    }
  });

  it.each(["pointercancel", "lostpointercapture", "abort"])("cancels aiming on %s", reason => {
    const { actions, owner, move, lift, send } = controls();
    move(160, 165);
    move(160, 94);
    if (reason === "abort") owner.abort();
    else send(reason, 160, 94);
    lift(160, 94);
    expect(actions.cancelAim).toHaveBeenCalledOnce();
    expect(actions.commit).not.toHaveBeenCalled();
    expect(actions.drop).not.toHaveBeenCalled();
  });

  it("makes placing deliberate and never drops on a sideways drag or cancelled release", () => {
    for (const [x, y, placed] of [[12, 710, 0], [150, 634, 0], [150, 657, 1], [150, 845, 0]]) {
      const { actions, move, lift } = controls();
      move(156, 670);
      lift(x, y);
      expect(actions.drop).toHaveBeenCalledTimes(placed);
      expect(actions.commit).not.toHaveBeenCalled();
    }
  });

  it("flips a page once on hover and ignores the underlying throw zone", () => {
    const { actions, move, lift } = controls();
    move(324, 166);
    vi.advanceTimersByTime(400);
    expect(actions.page).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    move(325, 166);
    vi.advanceTimersByTime(900);
    lift(325, 166);
    expect(actions.page.mock.calls).toEqual([[1]]);
    expect(actions.arm).not.toHaveBeenCalled();
  });

  it("throws a pocket item toward the hero-relative direction only when released over the map", () => {
    for (const inside of [false, true]) {
      const { actions, move, lift } = controls(true);
      move(280, 200);
      expect(actions.preview).toHaveBeenCalledWith("east");
      lift(280, inside ? 190 : 430);
      expect(actions.commit.mock.calls).toEqual(inside ? [["east"]] : []);
      expect(actions.cancelAim).toHaveBeenCalledTimes(inside ? 0 : 1);
      expect(actions.drop).not.toHaveBeenCalled();
    }
  });
});
