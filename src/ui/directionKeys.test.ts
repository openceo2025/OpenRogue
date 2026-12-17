import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Direction } from "../core/types";
import { DirectionKeys } from "./directionKeys";

const TIMING = { chordMs: 100, repeatDelayMs: 240, repeatMs: 110 };

function keysRecording(repeat = true): { keys: DirectionKeys; steps: Direction[] } {
  const steps: Direction[] = [];
  const keys = new DirectionKeys(TIMING, (direction) => {
    steps.push(direction);
    return repeat;
  });
  return { keys, steps };
}

describe("DirectionKeys", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("steps straight once no second key arrives within the chord window", () => {
    const { keys, steps } = keysRecording();

    keys.press("ArrowUp");
    vi.advanceTimersByTime(99);
    expect(steps).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(steps).toEqual(["north"]);

    keys.release("ArrowUp");
    vi.advanceTimersByTime(1000);
    expect(steps).toEqual(["north"]);
  });

  it("keeps two fast successive taps on the same axis distinct", () => {
    const { keys, steps } = keysRecording();
    for (const key of ["KeyS", "KeyS", "KeyW"]) {
      keys.press(key);
      keys.release(key);
      vi.advanceTimersByTime(25);
    }
    vi.advanceTimersByTime(300);
    expect(steps).toEqual(["south", "south", "north"]);
  });

  it("steps diagonally when a second key arrives within the window, even after quick taps", () => {
    const { keys, steps } = keysRecording();

    keys.press("ArrowUp");
    vi.advanceTimersByTime(40);
    keys.press("ArrowRight");
    expect(steps).toEqual(["northeast"]);
    keys.release("ArrowUp");
    keys.release("ArrowRight");

    keys.press("KeyS");
    keys.release("KeyS");
    vi.advanceTimersByTime(60);
    keys.press("KeyA");
    keys.release("KeyA");
    vi.advanceTimersByTime(1000);
    expect(steps).toEqual(["northeast", "southwest"]);
  });

  it("steps diagonally at once when a key is pressed while a perpendicular key is held", () => {
    const { keys, steps } = keysRecording();

    keys.press("ArrowUp");
    vi.advanceTimersByTime(340);
    expect(steps).toEqual(["north", "north"]);

    keys.press("ArrowRight");
    expect(steps.at(-1)).toBe("northeast");
    keys.release("ArrowRight");
    keys.press("ArrowLeft");
    expect(steps.at(-1)).toBe("northwest");
    expect(steps).toHaveLength(4);
  });

  it("keeps stepping in the direction the held keys make together", () => {
    const { keys, steps } = keysRecording();

    keys.press("ArrowDown");
    keys.press("ArrowRight");
    vi.advanceTimersByTime(350);
    expect(steps).toEqual(["southeast", "southeast", "southeast"]);

    keys.release("ArrowRight");
    vi.advanceTimersByTime(110);
    expect(steps.at(-1)).toBe("south");

    keys.release("ArrowDown");
    vi.advanceTimersByTime(1000);
    expect(steps).toHaveLength(4);
  });

  it("does not repeat a step that should not repeat, such as turning in place", () => {
    const { keys, steps } = keysRecording(false);

    keys.press("ArrowUp");
    keys.press("ArrowRight");
    vi.advanceTimersByTime(1000);

    expect(steps).toEqual(["northeast"]);
  });

  it("steps at once when the chord wait is off, and still steps diagonally with a held key", () => {
    const { keys, steps } = keysRecording();
    keys.setChordMs(0);

    keys.press("ArrowUp");
    expect(steps).toEqual(["north"]);
    keys.press("ArrowRight");
    expect(steps).toEqual(["north", "northeast"]);
  });

  it("forgets pressed and held keys on reset", () => {
    const { keys, steps } = keysRecording();

    keys.press("ArrowUp");
    vi.advanceTimersByTime(100);
    keys.reset();
    keys.press("ArrowRight");
    keys.reset();
    vi.advanceTimersByTime(1000);

    expect(steps).toEqual(["north"]);
  });
});
