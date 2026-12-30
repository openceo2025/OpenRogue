import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTIONS, DEFAULT_KEYS, assignable, cancelKey, confirmKey, fieldKey, keyDirection, normalizeKeys, rebind } from "./keyBindings";
import { keyDialog, keyStrip, keyboardHelp } from "./keyGuide";
import { MemoryStorage } from "./memoryStorage";
import { loadSettings, saveSettings } from "./settings";

describe("keyboard bindings", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses the new layout, with a second meaning for U in the bag", () => {
    expect(DEFAULT_KEYS).toMatchObject({
      attack: "KeyJ", dash: "KeyK", shoot: "KeyL", diagonal: "KeyO",
      turn: "KeyU", sort: "KeyU", map: "Space",
    });
    expect(fieldKey(DEFAULT_KEYS, "KeyU")).toBe("turn");
    expect(confirmKey(DEFAULT_KEYS,"KeyJ")).toBe(true);
    expect(cancelKey(DEFAULT_KEYS,"KeyK")).toBe(true);
    expect(normalizeKeys(DEFAULT_KEYS)).toEqual(DEFAULT_KEYS);
  });

  it("lets every action move, including onto a previously occupied direction", () => {
    for (const action of ACTIONS) {
      const { keys, ok } = rebind(DEFAULT_KEYS, action, "KeyA");
      expect(ok).toBe(true);
      expect(keys[action]).toBe("KeyA");
      expect(normalizeKeys(keys)).toEqual(keys);
      if (action !== "sort" && action !== "west") expect(keyDirection(keys,DEFAULT_KEYS[action])).toBe("west");
    }
    const {keys} = rebind(DEFAULT_KEYS, "attack", "KeyA");
    expect(keyDirection(keys,"KeyA")).toBeUndefined();
    expect(confirmKey(keys,"KeyA")).toBe(true);
    expect(confirmKey(keys,"KeyJ")).toBe(false);
    expect(confirmKey(keys,"Enter")).toBe(true);
    expect(cancelKey(keys,"Escape")).toBe(true);
    expect(keyDirection(keys,"ArrowLeft")).toBe("west");
    expect(keyDirection(keys,"Numpad9")).toBe("northeast");
  });

  it("keeps menu decisions and sorting unambiguous across repeated swaps", () => {
    const a = rebind(DEFAULT_KEYS, "turn", "KeyT").keys;
    expect(a.sort).toBe("KeyU");
    const b = rebind(a, "sort", "KeyS").keys;
    expect(b.turn).toBe("KeyT");
    expect(fieldKey(b,"KeyS")).toBe("south");
    expect(rebind(b, "sort", "KeyK").ok).toBe(false);
    const c = rebind(b, "dash", "KeyS").keys;
    expect(c.sort).toBe("KeyT");
    expect(c.south).toBe("KeyK");
    expect(cancelKey(c, "KeyS")).toBe(true);
    expect(cancelKey(c, "KeyK")).toBe(false);
  });

  it("renders help, keycaps and the two-button hold from the live bindings", () => {
    const a = rebind(DEFAULT_KEYS, "attack", "KeyF").keys;
    const b = rebind(a, "dash", "KeyI").keys;
    for (const html of [keyDialog(b,{view:"keys"}), keyboardHelp(b), keyStrip(b,false,"攻撃","walk")]) {
      expect(html).toContain(">F</kbd>");
      expect(html).toContain(">I</kbd>");
      expect(html).not.toContain(">J</kbd>");
      expect(html).not.toContain(">K</kbd>");
    }
    expect(keyDialog(b,{view:"keys"}).match(/data-bind=/g)).toHaveLength(ACTIONS.length);
  });

  it("shows the field action, aim and turn instructions in their own contexts", () => {
    const field = keyStrip(DEFAULT_KEYS, true, "話す", "walk");
    expect(field).toContain('data-binding="attack">J</kbd> 話す');
    expect(field).toContain("走る ON");
    expect(field).toContain("長押しで足踏み");
    const aim = keyStrip(DEFAULT_KEYS, false, "投げる", "aim");
    expect(aim).toContain(">J</kbd> 投げる");
    expect(aim).toContain(">K</kbd> やめる");
    expect(aim).not.toContain("走る");
    const turn = keyStrip(DEFAULT_KEYS, false, "攻撃", "turn");
    expect(turn).toContain("向きを変える");
    expect(turn).not.toContain("攻撃");
  });

  it("does not bind navigation, shortcuts, unknown codes or injected markup", () => {
    for (const code of ["Escape","Enter","Tab","ArrowUp","Digit0","Numpad8","MetaLeft","ControlLeft","AltRight","Process","__proto__","<img>",""]) {
      expect(assignable(code)).toBe(false);
      expect(rebind(DEFAULT_KEYS,"attack",code).ok).toBe(false);
      expect(normalizeKeys({attack:code})).toEqual(DEFAULT_KEYS);
    }
    expect(normalizeKeys({dash:"KeyJ"})).toEqual(DEFAULT_KEYS);
    expect(normalizeKeys({sort:"KeyB"})).toEqual(DEFAULT_KEYS);
  });

  it("reads older preferences and persists only the browser settings, keeping a corrupted key map recoverable", () => {
    const storage = new MemoryStorage();
    vi.stubGlobal("localStorage",storage);
    storage.setItem("open-rogue.settings", JSON.stringify({musicVolume:25,showMap:false}));
    storage.setItem("open-rogue.run.scenario-004.meta","unchanged");
    const initial = loadSettings();
    expect(initial.keys).toEqual(DEFAULT_KEYS);
    const keys = rebind(initial.keys,"map","KeyL").keys;
    saveSettings({...initial,keys});
    expect(loadSettings()).toMatchObject({musicVolume:25,showMap:false,keys});
    expect(storage.getItem("open-rogue.run.scenario-004.meta")).toBe("unchanged");
    storage.setItem("open-rogue.settings",JSON.stringify({...initial,keys:{shoot:"Space"}}));
    expect(loadSettings()).toEqual(initial);
  });
});
