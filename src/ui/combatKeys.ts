type Button = "attack" | "dash";

interface CombatActions {
  attack: (repeat: boolean) => boolean;
  toggleDash: () => void;
  beginRest: () => void;
  endRest: () => void;
}

/**
 * One gesture owns both buttons until release. Taps commit on key up, so the
 * first half of a chord can't spend a turn. Only a locked target can repeat.
 */
export class CombatKeys {
  private readonly down = new Set<Button>();
  private used = false;
  private chord = false;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private readonly actions: CombatActions, private readonly holdMs: number, private readonly repeatMs: number) {}

  press(button: Button): void {
    if (this.down.has(button)) return;
    this.down.add(button);
    if (this.chord) return;
    if (this.down.size === 2) {
      this.clearTimer();
      this.chord = this.used = true;
      this.timer = setTimeout(() => this.actions.beginRest(), this.holdMs);
    } else if (button === "attack") {
      this.timer = setTimeout(() => this.attack(false), this.holdMs);
    }
  }

  /** A direction with the dash key runs once without toggling the running preference. */
  useDash(): boolean {
    if (!this.down.has("dash") || this.chord) return false;
    this.used = true;
    return true;
  }

  get resting(): boolean {
    return this.chord;
  }

  release(button: Button): void {
    if (!this.down.delete(button)) return;
    this.clearTimer();
    const tap = !this.used;
    if (this.chord && this.down.size === 1) this.actions.endRest();
    if (!this.down.size) this.reset();
    if (!tap) return;
    if (button === "attack") this.actions.attack(false);
    else this.actions.toggleDash();
  }

  reset(): void {
    this.clearTimer();
    this.down.clear();
    this.chord = this.used = false;
  }

  private attack(repeat: boolean): void {
    this.used = true;
    if (this.actions.attack(repeat) && this.down.has("attack") && !this.chord) {
      this.timer = setTimeout(() => this.attack(true), this.repeatMs);
    }
  }

  private clearTimer(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }
}
