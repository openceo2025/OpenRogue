import { escapeHtml } from "./html";
import { ACTIONS, KEY_ACTIONS, keyLabel, type KeyAction, type KeyBindings } from "./keyBindings";

export type KeyDialog = { view: "keys"; capture?: KeyAction; message?: string };

export function keycap(keys: KeyBindings, action: KeyAction): string {
  return `<kbd data-binding="${action}">${escapeHtml(keyLabel(keys[action]))}</kbd>`;
}

export function keyDialog(keys: KeyBindings, dialog: KeyDialog): string {
  const k = (action: KeyAction) => keycap(keys, action);
  const group = (title: string, actions: KeyAction[]) =>
    `<h3>${title}</h3><div class="key-group">${actions.map(action => {
      const active = action === dialog.capture;
      return `<button type="button" data-action="bind-key" data-bind="${action}" aria-pressed="${active}">
        <span>${KEY_ACTIONS[action][0]}</span>${active ? "<b>入力待ち</b>" : k(action)}</button>`;
    }).join("")}</div>`;
  const prompt = dialog.capture
    ? `「${KEY_ACTIONS[dialog.capture][0]}」に使うキーを押してください。Escで取り消し。`
    : "操作を選び、割り当てたいキーを押します。使用中のキーは入れ替わります。";
  return `
    <header class="modal-head"><h2>キー設定</h2><button type="button" class="panel-close" data-action="close-modal">戻る</button></header>
    <p class="key-note" role="status">${escapeHtml(dialog.message || prompt)}</p>
    <div class="key-list">
      ${group("基本操作", ACTIONS.slice(0,8))}
      <p class="key-chord">${k("attack")} ＋ ${k("dash")} 長押しで足踏み <small>攻撃とダッシュの変更に連動</small></p>
      ${group("冒険とメニュー", ACTIONS.slice(8,18))}
      ${group("移動", ACTIONS.slice(18))}
      <p class="hint">矢印・テンキーでも移動できます。決定はEnter、戻る・メニューはEscでも操作できます。</p>
    </div>
    <div class="modal-actions">
      <button type="button" class="secondary-button" data-action="reset-keys">キーだけ初期化</button>
      <button type="button" class="primary-button" data-action="close-modal">完了</button>
    </div>`;
}

export function keyStrip(keys: KeyBindings, running: boolean, primary: string, mode: "aim" | "turn" | "walk"): string {
  const item = (action: KeyAction, label: string, extra = "") =>
    `<span class="${extra}">${keycap(keys, action)} ${escapeHtml(label)}</span>`;
  const controls = `<span class="control-keys">矢印・Tab で選択　${keycap(keys,"attack")} 決定　${keycap(keys,"dash")} 戻る</span>`;
  if (mode !== "walk") {
    return controls + `<span>↑↓←→ ${mode === "aim" ? "狙う" : "向きを変える"}</span>${item("diagonal","斜め","diagonal-key")}
      ${mode === "aim" ? item("attack", primary) : ""}${item("dash","やめる")}`;
  }
  return controls + `<span>↑↓←→ 移動</span>${item("attack", primary)}${item("dash", running ? "走る ON" : "走る", running ? "running" : "")}
    ${item("shoot","矢")}${item("diagonal","斜め","diagonal-key")}${item("turn","向き")}${item("bag","バッグ")}
    ${item("map","地図")}<span class="rest-keys">${keycap(keys,"attack")}＋${keycap(keys,"dash")} 長押しで足踏み</span>
    <span class="tab-key"><kbd>Tab</kbd> 操作欄</span><span><kbd>Esc</kbd> メニュー</span>`;
}

export function keyboardHelp(keys: KeyBindings): string {
  const k = (action: KeyAction) => keycap(keys,action);
  const row = (title: string, body: string) => `<tr><th>${title}</th><td>${body}</td></tr>`;
  return `<h3>キーボード</h3>
    <table class="controls">
      ${row("決定・戻る",`${k("attack")} 決定・攻撃・会話　${k("dash")} 戻る<br>矢印か Tab で選択。Enter・Esc も使えます。`)}
      ${row("移動",`矢印、${k("north")}${k("west")}${k("south")}${k("east")}、テンキー`)}
      ${row("斜め移動",`${k("diagonal")} を押しながら縦と横。2方向が揃うまで動きません。${k("northwest")}${k("northeast")}${k("southwest")}${k("southeast")} で直接斜めへ。`)}
      ${row("ダッシュ",`${k("dash")}＋方向でダッシュ。単独で押すと走るのオン・オフ。移動中にキーを押すと停止。`)}
      ${row("足踏み",`${k("attack")} ＋ ${k("dash")} を長押し。片方を離すと停止。${k("rest")} でも足踏み、${k("wait")} で1ターン待機。`)}
      ${row("向き・矢",`${k("turn")} のあと方向で1回だけ向きを変更。${k("target")} 敵を向く　${k("shoot")} 矢を撃つ`)}
      ${row("道具",`${k("bag")} バッグ　${k("sort")} 整頓　1〜9・0 で詳細。投げるときは方向を選び ${k("attack")} で決定。`)}
      ${row("探索地図",`${k("map")} で開閉。矢印で選択　${k("stairs")} 階段　${k("bag")} 道具　Home 現在地　${k("attack")} 出発`)}
      ${row("戦況欄",`Tab で画面のボタンに移動。足元の品や手荷物を操作できます。${k("dash")} で探索に戻ります。`)}
      ${row("冒険",`${k("interact")} 話す・宝箱・特技　${k("stairs")} 階段　${k("journal")} 記録　${k("mini")} 小地図`)}
      ${row("メニュー",`Esc メニュー・中断　${k("settings")} 設定　${k("help")} 操作方法。設定の「キー設定」で変更できます。`)}
    </table>`;
}
