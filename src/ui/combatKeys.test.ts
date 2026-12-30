import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CombatKeys } from "./combatKeys";

function controls() {
  const attack = vi.fn((_repeat: boolean) => false);
  const actions = { attack, toggleDash: vi.fn(), beginRest: vi.fn(), endRest: vi.fn() };
  return { keys: new CombatKeys(actions,300,110), ...actions };
}

describe("attack, dash and held rest", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("sends one attack or toggle for a tap and ignores browser repeats", () => {
    const {keys,attack,toggleDash} = controls();
    keys.press("attack");
    keys.press("attack");
    expect(attack).not.toHaveBeenCalled();
    keys.release("attack");
    keys.release("attack");
    keys.press("dash");
    keys.release("dash");
    vi.advanceTimersByTime(900);
    expect(attack.mock.calls).toEqual([[false]]);
    expect(toggleDash).toHaveBeenCalledTimes(1);
  });

  for (const first of ["attack","dash"] as const) {
    const other = first === "attack" ? "dash" : "attack";
    it("recognizes a hold starting with " + first + " and stops on the first release", () => {
      const {keys,attack,toggleDash,beginRest,endRest} = controls();
      keys.press(first);
      vi.advanceTimersByTime(175);
      keys.press(other);
      vi.advanceTimersByTime(299);
      expect(beginRest).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(beginRest).toHaveBeenCalledOnce();
      expect(keys.resting).toBe(true);
      keys.release(first);
      expect(endRest).toHaveBeenCalledOnce();
      vi.advanceTimersByTime(1500);
      keys.release(other);
      expect(keys.resting).toBe(false);
      expect(attack).not.toHaveBeenCalled();
      expect(toggleDash).not.toHaveBeenCalled();
      expect(endRest).toHaveBeenCalledOnce();
    });
  }

  it("never turns a canceled or brief chord into a stray attack or a dash", () => {
    const {keys,attack,toggleDash,beginRest} = controls();
    keys.press("dash");
    keys.press("attack");
    keys.release("attack");
    keys.release("dash");
    keys.press("attack");
    keys.press("dash");
    keys.reset();
    keys.release("attack");
    keys.release("dash");
    vi.advanceTimersByTime(600);
    expect(attack).not.toHaveBeenCalled();
    expect(toggleDash).not.toHaveBeenCalled();
    expect(beginRest).not.toHaveBeenCalled();
  });

  it("runs with a direction without changing the toggle", () => {
    const {keys,toggleDash} = controls();
    expect(keys.useDash()).toBe(false);
    keys.press("dash");
    expect(keys.useDash()).toBe(true);
    keys.release("dash");
    expect(keys.useDash()).toBe(false);
    expect(toggleDash).not.toHaveBeenCalled();
  });

  it("stops repeating attacks after the original target is gone", () => {
    const {keys,attack} = controls();
    attack.mockReturnValueOnce(true);
    keys.press("attack");
    vi.advanceTimersByTime(1600);
    keys.release("attack");
    expect(attack.mock.calls).toEqual([[false],[true]]);
    keys.press("attack");
    keys.reset();
    vi.advanceTimersByTime(1600);
    expect(attack).toHaveBeenCalledTimes(2);
  });
});
