import type { Direction } from "../core/types";

type Axis = "vertical" | "horizontal";
type Sign = -1 | 1;
type AxisKey = { axis: Axis; sign: Sign };

const KEYS: Record<string, AxisKey> = {
  ArrowUp: { axis: "vertical", sign: -1 },
  ArrowDown: { axis: "vertical", sign: 1 },
  ArrowLeft: { axis: "horizontal", sign: -1 },
  ArrowRight: { axis: "horizontal", sign: 1 },
};
const AXES: Partial<Record<Direction, AxisKey>> = {
  north: KEYS.ArrowUp, south: KEYS.ArrowDown, west: KEYS.ArrowLeft, east: KEYS.ArrowRight,
};
const DEFAULT_AXES: Record<string, AxisKey> = {
  ...KEYS, KeyW: KEYS.ArrowUp, KeyS: KEYS.ArrowDown, KeyA: KEYS.ArrowLeft, KeyD: KEYS.ArrowRight,
};

const DIRECTIONS: Record<string, Direction> = {
  "-1,0": "north",
  "1,0": "south",
  "0,-1": "west",
  "0,1": "east",
  "-1,-1": "northwest",
  "-1,1": "northeast",
  "1,-1": "southwest",
  "1,1": "southeast",
};

export interface DirectionKeyTiming {
  /** How long a first key waits for a second key that would make the step diagonal. */
  chordMs: number;
  /** How long after a step held keys start repeating it. */
  repeatDelayMs: number;
  /** Time between repeated steps while keys are held. */
  repeatMs: number;
}

interface PendingStep {
  vertical?: Sign;
  horizontal?: Sign;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Turns arrow and WASD keys into eight-direction steps. Two keys pressed within a moment of each other make one
 * diagonal step, and so does a key pressed while a perpendicular key is held: hold up and press right to step up and
 * to the right. Held keys keep stepping in the direction they make together.
 */
export class DirectionKeys {
  /** Held keys, with the order they were pressed in. */
  private readonly held = new Map<string, AxisKey>();
  private diagonalOnly = false;
  private pending?: PendingStep;
  private repeatTimer?: ReturnType<typeof setTimeout>;

  /** `step` takes a step and returns whether holding the keys should keep stepping. */
  constructor(
    private timing: DirectionKeyTiming,
    private readonly step: (direction: Direction) => boolean,
  ) {}

  static handles(code: string): boolean {
    return code in DEFAULT_AXES;
  }

  /** A single axis never times out into a straight step while the diagonal key is down. */
  restrictDiagonals(held: boolean): void {
    if (held === this.diagonalOnly) return;
    this.diagonalOnly = held;
    this.stopRepeat();
    if (this.pending) clearTimeout(this.pending.timer);
    this.pending = undefined;
    if (!held) this.held.clear();
  }

  /** Commit a quick dash or turn before releasing its modifier. */
  flush(): void {
    this.firePending();
  }

  /** Changes how long a first key waits for a second one. With 0 a key steps at once, and only held keys make diagonals. */
  setChordMs(chordMs: number): void {
    this.timing = { ...this.timing, chordMs };
  }

  /** A key went down. Pass only first presses, not the browser's auto-repeat; holding is handled here. */
  press(code: string, direction?: Direction): void {
    const key = direction ? AXES[direction] : DEFAULT_AXES[code];
    if (!key) return;
    // A second tap on the same axis cannot make a diagonal. Keep both intentional taps.
    if (this.pending?.[key.axis] !== undefined && this.held.size === 0) this.firePending();
    this.held.delete(code);
    this.held.set(code, key);
    this.stopRepeat();
    if (this.diagonalOnly) {
      this.fire(this.heldDirection());
      return;
    }
    if (this.pending) {
      this.pending[key.axis] = key.sign;
      if (this.pending.vertical !== undefined && this.pending.horizontal !== undefined) this.firePending();
      return;
    }
    if (this.latest(key.axis === "vertical" ? "horizontal" : "vertical") !== undefined || this.timing.chordMs <= 0) {
      this.fire(this.heldDirection());
      return;
    }
    const pending: PendingStep = { timer: setTimeout(() => this.firePending(), this.timing.chordMs) };
    pending[key.axis] = key.sign;
    this.pending = pending;
  }

  release(code: string): void {
    if (!this.held.delete(code)) return;
    if (this.held.size === 0) this.stopRepeat();
  }

  /** Forgets every key, for when the page loses focus and key releases can be missed. */
  reset(): void {
    this.diagonalOnly = false;
    this.stopMovement();
  }

  /** End a walk before attacking or aiming, without releasing a held diagonal modifier. */
  stopMovement(): void {
    this.held.clear();
    if (this.pending) clearTimeout(this.pending.timer);
    this.pending = undefined;
    this.stopRepeat();
  }

  /** Takes the step the keys pressed during the wait make, even if they were already released. */
  private firePending(): void {
    const pending = this.pending;
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending = undefined;
    this.fire(toDirection(pending.vertical, pending.horizontal));
  }

  private fire(direction: Direction | undefined): void {
    if (direction && this.step(direction)) this.scheduleRepeat(this.timing.repeatDelayMs);
  }

  private scheduleRepeat(delay: number): void {
    this.stopRepeat();
    this.repeatTimer = setTimeout(() => {
      this.repeatTimer = undefined;
      const direction = this.heldDirection();
      if (direction && this.step(direction)) this.scheduleRepeat(this.timing.repeatMs);
    }, delay);
  }

  private stopRepeat(): void {
    if (this.repeatTimer !== undefined) clearTimeout(this.repeatTimer);
    this.repeatTimer = undefined;
  }

  private heldDirection(): Direction | undefined {
    const vertical = this.latest("vertical");
    const horizontal = this.latest("horizontal");
    if (this.diagonalOnly && !(vertical && horizontal)) return undefined;
    return toDirection(vertical, horizontal);
  }

  /** The most recently pressed held key on an axis. */
  private latest(axis: Axis): Sign | undefined {
    let sign: Sign | undefined;
    for (const key of this.held.values()) {
      if (key.axis === axis) sign = key.sign;
    }
    return sign;
  }
}

function toDirection(vertical: Sign | undefined, horizontal: Sign | undefined): Direction | undefined {
  return DIRECTIONS[`${vertical ?? 0},${horizontal ?? 0}`];
}
