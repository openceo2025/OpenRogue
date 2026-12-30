import { DEFAULT_KEYS, normalizeKeys, type KeyBindings } from "./keyBindings";

/**
 * Player preferences, kept in this browser. They change how the game sounds, looks, and is controlled, never its
 * rules or how hard it is.
 */
export interface Settings {
  /** Music and sound effect loudness, 0–100. */
  musicVolume: number;
  effectsVolume: number;
  /** Ask before taking the stairs instead of going down as soon as the player steps on them. */
  confirmStairs: boolean;
  showMap: boolean;
  /** Pixel lighting can be disabled to see workbook art exactly as authored. */
  lighting: boolean;
  /** How long an arrow or WASD key waits for a second key that would make the step diagonal. */
  keyChordMs: number;
  keys: KeyBindings;
  /** Tap a destination or drag from a floating origin to walk. */
  tapToMove: boolean;
  /** How fast moves, attacks, dashes, and rests play out. */
  animationSpeed: AnimationSpeed;
}

export type AnimationSpeed = "normal" | "fast";

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  musicVolume: 60,
  effectsVolume: 65,
  confirmStairs: true,
  showMap: true,
  lighting: true,
  keyChordMs: 100,
  keys: DEFAULT_KEYS,
  tapToMove: true,
  animationSpeed: "normal",
};

export const ANIMATION_SPEED_CHOICES: ReadonlyArray<{ value: AnimationSpeed; label: string; scale: number }> = [
  { value: "normal", label: "ふつう", scale: 1 },
  { value: "fast", label: "速い", scale: 2 },
];

/** How many times faster than normal animations play at a speed. */
export function speedScale(speed: AnimationSpeed): number {
  return ANIMATION_SPEED_CHOICES.find((choice) => choice.value === speed)?.scale ?? 1;
}

export const KEY_CHORD_CHOICES: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0, label: "なし（すぐに動く）" },
  { value: 60, label: "短め（0.06秒）" },
  { value: 100, label: "ふつう（0.1秒）" },
  { value: 150, label: "長め（0.15秒）" },
];

const STORAGE_KEY = "open-rogue.settings";

export function loadSettings(): Settings {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    return normalizeSettings(stored && typeof stored === "object" ? (stored as Record<string, unknown>) : {});
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Settings are a convenience; play continues with them unsaved.
  }
}

/** Keeps every stored value that is still valid and uses the default for the rest. */
function normalizeSettings(stored: Record<string, unknown>): Settings {
  const volume = (key: "musicVolume" | "effectsVolume") => {
    const value = stored[key];
    return typeof value === "number" && value >= 0 && value <= 100 ? Math.round(value) : DEFAULT_SETTINGS[key];
  };
  const flag = (key: "confirmStairs" | "showMap" | "tapToMove" | "lighting") => {
    const value = stored[key];
    return typeof value === "boolean" ? value : DEFAULT_SETTINGS[key];
  };
  const chord = KEY_CHORD_CHOICES.find((choice) => choice.value === stored.keyChordMs);
  const speed = ANIMATION_SPEED_CHOICES.find((choice) => choice.value === stored.animationSpeed);
  return {
    musicVolume: volume("musicVolume"),
    effectsVolume: volume("effectsVolume"),
    confirmStairs: flag("confirmStairs"),
    showMap: flag("showMap"),
    lighting: flag("lighting"),
    keys: normalizeKeys(stored.keys),
    keyChordMs: chord ? chord.value : DEFAULT_SETTINGS.keyChordMs,
    tapToMove: flag("tapToMove"),
    animationSpeed: speed ? speed.value : DEFAULT_SETTINGS.animationSpeed,
  };
}
