import { afterEach, describe, expect, it, vi } from "vitest";
import { MapControl } from "./mapControl";
import { releaseDirection } from "./bagDrag";

function controls(mode: "walk" | "aim" = "walk") {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  const stick = { hidden: false, style: { setProperty: vi.fn() }, setAttribute: vi.fn() };
  vi.stubGlobal("document", { createElement: () => stick });
  const root = Object.assign(new EventTarget(), { append: vi.fn(), setPointerCapture: vi.fn() });
  const actions = { begin: () => mode, tap: vi.fn(), walk: vi.fn(() => true), aim: vi.fn() };
  const owner = new AbortController();
  new MapControl(root as unknown as HTMLElement, actions, owner.signal);
  const pointer = (event: string, x: number, y: number, timeStamp: number, pointerId = 1) => {
    const input = new Event(event, { cancelable: true });
    Object.defineProperty(input, "timeStamp", { value: timeStamp });
    root.dispatchEvent(Object.assign(input, { clientX: x, clientY: y, button: 0, pointerId, isPrimary: pointerId === 1 }));
  };
  return { actions, owner, stick, pointer };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("one active map gesture", () => {
  it("taps the original position despite slight jitter, with no walk on a stationary long press", () => {
    const { actions, pointer, stick } = controls();
    pointer("pointerdown", 183, 220, 10);
    expect(stick.hidden).toBe(false);
    pointer("pointermove", 180, 216, 40);
    pointer("pointerup", 180, 216, 100);
    pointer("pointerdown", 160, 160, 200);
    pointer("pointerup", 160, 160, 1000);
    expect(actions.tap.mock.calls).toEqual([[{ x: 183, y: 220 }]]);
    expect(actions.walk).not.toHaveBeenCalled();
    expect(stick.hidden).toBe(true);
  });

  it("walks at ordinary speed, steers mid-stride, stops in the dead zone and never taps on release", () => {
    const { actions, pointer } = controls();
    pointer("pointerdown", 270, 310, 0);
    pointer("pointermove", 310, 309, 20);
    vi.advanceTimersByTime(150);
    expect(actions.walk.mock.calls).toEqual([["east", true]]);
    pointer("pointermove", 246, 281, 165);
    vi.advanceTimersByTime(10);
    expect(actions.walk).toHaveBeenLastCalledWith("northwest", false);
    pointer("pointermove", 271, 311, 190);
    vi.advanceTimersByTime(500);
    expect(actions.walk).toHaveBeenCalledTimes(2);
    pointer("pointerup", 271, 311, 695);
    expect(actions.tap).not.toHaveBeenCalled();
  });

  it.each(["pointercancel", "lostpointercapture", "pointerup", "abort"])("stops on %s, ignoring a second finger", reason => {
    const { actions, pointer, owner, stick } = controls();
    pointer("pointerdown", 305, 197, 0);
    pointer("pointerdown", 80, 75, 1, 2);
    pointer("pointermove", 30, 90, 3, 2);
    pointer("pointerup", 30, 90, 6, 2);
    pointer("pointermove", 304, 222, 10);
    if (reason === "abort") owner.abort();
    else pointer(reason, 304, 222, 20);
    vi.advanceTimersByTime(1500);
    expect(stick.hidden).toBe(true);
    expect(actions.walk.mock.calls).toEqual([["south", false]]);
    expect(actions.tap).not.toHaveBeenCalled();
  });

  it("resolves a fast swipe without any move event and stops repeating when the game asks", () => {
    const { actions, pointer } = controls();
    pointer("pointerdown", 60, 170, 1);
    pointer("pointerup", 90, 166, 18);
    expect(actions.walk).toHaveBeenLastCalledWith("east", true);
    actions.walk.mockReturnValue(false);
    pointer("pointerdown", 170, 170, 80);
    pointer("pointermove", 140, 170, 95);
    vi.advanceTimersByTime(600);
    pointer("pointerup", 140, 170, 720);
    expect(actions.walk.mock.calls).toHaveLength(2);
    expect(actions.tap).not.toHaveBeenCalled();
  });

  it("distinguishes a short lift from a continued throw and only commits a second gesture on release", () => {
    const anchor = { x: 117, y: 185 };
    expect(releaseDirection(anchor, { x: 115, y: 172 })).toBeUndefined();
    expect(releaseDirection(anchor, { x: 180, y: 119 })).toBe("northeast");
    expect(releaseDirection(anchor, anchor)).toBeUndefined();
    const { actions, pointer } = controls("aim");
    pointer("pointerdown", 180, 222, 80);
    pointer("pointermove", 270, 232, 120);
    pointer("pointerup", 240, 220, 290);
    expect(actions.aim.mock.calls).toEqual([[{ x: 180, y: 222 }, false], [{ x: 270, y: 232 }, false], [{ x: 240, y: 220 }, true]]);
    expect(actions.walk).not.toHaveBeenCalled();
    expect(actions.tap).not.toHaveBeenCalled();
  });
});
