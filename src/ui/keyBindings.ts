import type { Direction } from "../core/types";

/** Physical keys keep working with a Japanese layout. Navigation and Escape are always available. */
export const KEY_ACTIONS = {
  attack: ["攻撃・決定", "KeyJ"],
  dash: ["ダッシュ・戻る", "KeyK"],
  shoot: ["矢を撃つ", "KeyL"],
  diagonal: ["斜め移動", "KeyO"],
  turn: ["向きだけ変える", "KeyU"],
  sort: ["バッグの整頓", "KeyU"],
  map: ["探索地図", "Space"],
  bag: ["バッグ", "KeyB"],
  rest: ["足踏み（単独キー）", "KeyR"],
  interact: ["話す・調べる・特技", "KeyN"],
  stairs: ["階段・出口", "KeyG"],
  target: ["敵を向く", "KeyX"],
  wait: ["1ターン待つ", "Period"],
  journal: ["旅の記録", "KeyP"],
  settings: ["設定", "KeyY"],
  help: ["操作方法", "KeyH"],
  mini: ["小地図の表示切替", "KeyM"],
  run: ["走るの切替", "KeyV"],
  north: ["上", "KeyW"],
  south: ["下", "KeyS"],
  west: ["左", "KeyA"],
  east: ["右", "KeyD"],
  northwest: ["左上", "KeyQ"],
  northeast: ["右上", "KeyE"],
  southwest: ["左下", "KeyZ"],
  southeast: ["右下", "KeyC"],
} as const;

export type KeyAction = keyof typeof KEY_ACTIONS;
export type KeyBindings = Readonly<Record<KeyAction, string>>;
export const ACTIONS = Object.keys(KEY_ACTIONS) as KeyAction[];
export const DEFAULT_KEYS: KeyBindings = Object.freeze(Object.fromEntries(
  ACTIONS.map(action => [action, KEY_ACTIONS[action][1]]),
) as Record<KeyAction, string>);

const SYMBOLS: Record<string, string> = {
  Space: "Space", Period: ".", Comma: ",", Slash: "/", Semicolon: ";", Minus: "−", Equal: "=",
  BracketLeft: "[", BracketRight: "]", Backslash: "\\", Backquote: "`", Quote: "'", IntlYen: "¥",
  IntlRo: "ろ", ShiftLeft: "左Shift", ShiftRight: "右Shift", Insert: "Insert", Delete: "Delete",
  NumpadAdd: "テン＋", NumpadSubtract: "テン−", NumpadMultiply: "テン×", NumpadDivide: "テン÷",
};

export function assignable(code: unknown): code is string {
  return typeof code === "string" && (/^Key[A-Z]$/.test(code) || Object.hasOwn(SYMBOLS, code));
}

export function keyLabel(code: string): string {
  return /^Key[A-Z]$/.test(code) ? code.slice(3) : Object.hasOwn(SYMBOLS, code) ? SYMBOLS[code] : "?";
}

export function fieldKey(keys: KeyBindings, code: string): Exclude<KeyAction, "sort"> | undefined {
  return ACTIONS.find((a): a is Exclude<KeyAction, "sort"> => a !== "sort" && keys[a] === code);
}

/** Sorting is local to the bag. Sharing a key with facing (or another field-only action) is intentional. */
function blocksSort(keys: KeyBindings, code: string): boolean {
  return [keys.attack, keys.dash, keys.bag].includes(code);
}

export function normalizeKeys(value: unknown): KeyBindings {
  if (!value || typeof value !== "object") return DEFAULT_KEYS;
  const input = value as Record<string, unknown>;
  const keys = { ...DEFAULT_KEYS };
  const used = new Set<string>();
  for (const action of ACTIONS) {
    const code = input[action] ?? keys[action];
    if (!assignable(code) || (action !== "sort" && used.has(code))) return DEFAULT_KEYS;
    if (action !== "sort") used.add(code);
    keys[action] = code;
  }
  return blocksSort(keys, keys.sort) ? DEFAULT_KEYS : keys;
}

export type KeyChange = { keys: KeyBindings; message: string; ok: boolean };

export function rebind(keys: KeyBindings, action: KeyAction, code: string): KeyChange {
  if (!assignable(code)) return { keys, ok: false, message: "英字・記号・左右のShiftから選んでください。矢印・数字・Enter・Esc・Tabは固定です。" };
  const next = { ...keys, [action]: code };
  const other = fieldKey(keys, code);
  const name = KEY_ACTIONS[action][0];
  let message = "「" + name + "」に " + keyLabel(code) + " を割り当てました。";
  if (action === "sort" && blocksSort(keys, code)) {
    return { keys, ok: false, message: "バッグ内で決定・戻る・バッグに使うキーは選べません。" };
  }
  if (other && action !== "sort" && other !== action) {
    next[other] = keys[action];
    message = "「" + name + "」と「" + KEY_ACTIONS[other][0] + "」のキーを入れ替えました。";
  }
  if (blocksSort(next, next.sort)) {
    next.sort = next.turn;
    message += " 整頓は " + keyLabel(next.sort) + " です。";
  }
  return { keys: next, ok: true, message };
}

const FIXED: Record<string, Direction> = {
  ArrowUp: "north", ArrowDown: "south", ArrowLeft: "west", ArrowRight: "east",
  Numpad8: "north", Numpad2: "south", Numpad4: "west", Numpad6: "east",
  Numpad7: "northwest", Numpad9: "northeast", Numpad1: "southwest", Numpad3: "southeast",
};

export function keyDirection(keys: KeyBindings, code: string): Direction | undefined {
  if (Object.hasOwn(FIXED, code)) return FIXED[code];
  const action = fieldKey(keys, code);
  switch (action) {
    case "north": case "south": case "east": case "west":
    case "northwest": case "northeast": case "southwest": case "southeast": return action;
  }
}

export function confirmKey(keys: KeyBindings, code: string): boolean {
  return code === keys.attack || code === "Enter" || code === "NumpadEnter";
}

export function cancelKey(keys: KeyBindings, code: string): boolean {
  return code === keys.dash || code === "Escape" || code === "Backspace";
}
