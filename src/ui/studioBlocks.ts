import {
  describeClause,
  TRIGGERS,
  TARGETS,
  VERBS,
  readProgram,
  limitFor,
  targetsFor,
  verbsFor,
  type Clause,
  type Trigger,
  type Target,
  type Verb,
} from "../core/adventure";
import type { CellUpdates } from "../core/workbook/edit";
import type { Project } from "../core/studio";
import { escapeHtml as h } from "./html";

function triggers(cells: CellUpdates): Trigger[] {
  if (cells.category === "ammo") return ["throw"];
  if (cells.category === "weapon" || cells.category === "armor" || cells.group === "accessory")
    return ["hit", "guard", "step", "throw"];
  return ["use", "throw"];
}

function verbs(target: Target): Verb[] {
  return verbsFor(target).filter((v) => v !== "unlock");
}

function blocks(cells: CellUpdates): Clause[] {
  return cells.program ? readProgram(String(cells.program)) : [];
}

function write(cells: CellUpdates, rows: Clause[]) {
  if (!rows.length) {
    delete cells.program;
    if (cells.effect === "invoke") {
      cells.effect = "heal";
      cells.amount = 8;
      delete cells.charges;
      if (cells.group === "accessory" || cells.group === "key") cells.group = "medicine";
    }
    return;
  }
  cells.program = rows.map((c) => [c.trigger, c.target, c.verb, c.value, c.chance].join("/")).join("|");
  if (rows.some((c) => c.trigger === "use") || cells.group === "accessory") {
    cells.effect = "invoke";
    for(const field of ["amount","storage","fuel","capacityGain"]) delete cells[field];
  }
  if (rows.some((c) => c.verb === "shape")) cells.sourceNo ??= 4;
  if (rows.some((c) => c.verb === "trap")) cells.trapNo ??= 1;
}

export function blockAction(cells: CellUpdates, action: string, index = 0) {
  const rows = blocks(cells);
  if (action === "meat") {
    Object.assign(cells, {
      category: "food",
      group: "food",
      effect: "invoke",
      name: "{enemy}の肉",
      sourceNo: cells.sourceNo ?? 4,
      description: "食べると素材になった魔物に変身する。",
      program: "use/self/eat/30|use/self/shape/24",
    });
    for (const k of ["charges", "attack", "defense", "amount", "count", "critical", "trapNo","fuel","alias","capacityGain","storage","visual","element"]) delete cells[k];
    return;
  }
  if (action === "key") {
    Object.assign(cells, { category: "consumable", group: "key", effect: "invoke", program: "use/self/unlock/1" });
    for (const k of ["charges", "attack", "defense", "amount", "count", "critical", "trapNo","fuel","alias","capacityGain","storage","visual","element"]) delete cells[k];
    return;
  }
  if (action === "add" && rows.length < 4) {
    const guard = cells.category === "armor" || cells.group === "accessory";
    const trigger = guard ? "guard" : triggers(cells)[0];
    const staff = cells.group === "staff";
    rows.push({
      trigger,
      target: guard ? "attacker" : staff ? "line" : trigger === "use" ? "self" : "front",
      verb: !staff && trigger === "use" ? "heal" : "damage",
      value: 8,
      chance: trigger === "use" ? 100 : 30,
    });
  } else if (action === "remove") rows.splice(index, 1);
  else if (action === "up" && index > 0) [rows[index - 1], rows[index]] = [rows[index], rows[index - 1]];
  else return;
  write(cells, rows);
}

/** Rebuild only legal sentences when an earlier choice changes the rest of the block. */
export function blockChange(cells: CellUpdates, index: number, field: string, value: string) {
  const rows = blocks(cells);
  const row = rows[index];
  if (!row) return;
  if (field === "trigger" && triggers(cells).includes(value as Trigger)) row.trigger = value as Trigger;
  if (field === "target" && targetsFor(row.trigger).includes(value as Target)) row.target = value as Target;
  if (!targetsFor(row.trigger).includes(row.target)) row.target = "front";
  if (field === "verb" && verbs(row.target).includes(value as Verb)) row.verb = value as Verb;
  if (!verbs(row.target).includes(row.verb)) row.verb = verbs(row.target)[0];
  if (field === "value" || field === "chance") row[field] = Number.isFinite(+value) ? Math.round(+value) : 1;
  row.value = Math.max(1, Math.min(limitFor(row.verb), row.value));
  row.chance = Math.max(1, Math.min(100, row.chance));
  if (cells.effect === "invoke" && cells.group !== "accessory" && !rows.some((r) => r.trigger === "use")) {
    cells.effect = "heal";
    cells.amount = 8;
    delete cells.charges;
  }
  write(cells, rows);
}

function button(action: string, label: string, index = 0, disabled = false) {
  return `<button type="button" data-studio="block" data-block-action="${action}" data-index="${index}" ${disabled ? "disabled" : ""}>${label}</button>`;
}

export function blockForm(project: Project, cells: CellUpdates): string {
  const parts = blocks(cells);
  const locked = parts[0]?.verb === "unlock";
  const option = (v: string | number, label: string, selected: unknown) =>
    `<option value="${h(String(v))}"${selected === v ? " selected" : ""}>${h(label)}</option>`;
  const body = parts
    .map((c, i) => {
      const id = (name: string) => `id="block-${i}-${name}" data-index="${i}" data-block-field="${name}"`;
      const choose = (
        name: "trigger" | "target" | "verb",
        label: string,
        keys: readonly string[],
        dictionary: Record<string, string>,
      ) =>
        `<label class="st-field"><span>${label}</span><select ${id(name)}>${keys.map((k) => option(k, dictionary[k], c[name])).join("")}</select></label>`;
      const number = (name: "value" | "chance", label: string, max: number) => `<label class="st-field"><span>${label}</span>
      <input type="number" inputmode="numeric" ${id(name)} min="1" max="${max}" value="${c[name]}" required></label>`;
      return `<div class="st-clause">
      <header><strong>効果 ${i + 1}</strong>${i ? button("up", "↑ 前へ", i) : ""}${button("remove", "削除", i)}</header>
      ${
        locked
          ? "<p>使った時、隣の宝箱がこの鍵に対応していれば開きます。鍵を失っても出口には進めます。</p>"
          : `
      <div class="st-sentence">
      ${choose("trigger", "いつ", triggers(cells), TRIGGERS)}
      ${choose("target", "だれに", targetsFor(c.trigger), TARGETS)}
      ${choose("verb", "何をする", verbs(c.target), VERBS)}
      ${["warp", "swap", "reveal", "trap", "cleanse"].includes(c.verb) ? "" : number("value", ["shape", "sleep", "confuse", "slow", "haste", "paralyze", "silence", "lure"].includes(c.verb) ? "持続ターン" : "強さ・距離", limitFor(c.verb))}
      ${number("chance", "確率（%）", 100)}
      </div>
      <p class="st-example" data-description="${i}">${h(describeClause(c))}</p>`
      }
    </div>`;
    })
    .join("");
  const food = parts.some((c) => c.verb === "shape") || cells.sourceNo || String(cells.name).includes("{enemy}");
  const trap = parts.some((c) => c.verb === "trap") || cells.trapNo;
  const list = (name: "sourceNo" | "trapNo", label: string, entries: { id: string; name: string }[], required: boolean) => `
    <label class="st-field st-wide"><span>${label}</span><select name="${name}" id="studio-field-${name}" ${required ? "required" : ""}>
      ${required ? "" : option("", "なし", cells[name])}${entries.map((e) => option(Number(e.id.slice(-3)), "#" + e.id.slice(-3) + " " + e.name, cells[name])).join("")}
    </select></label>`;
  const monsters = project.content.catalog.pack.entities.filter((e) => e.kind === "enemy");
  const source = monsters.find((e) => Number(e.id.slice(-3)) === cells.sourceNo);
  const preview = String(cells.name ?? "").replaceAll("{enemy}", () => source?.name ?? "魔物");
  const supportsUse = triggers(cells).includes("use");
  return `<fieldset class="st-group st-blocks"><legend>効果ブロック　${parts.length} / 4</legend>
    <p class="st-help">上から順に実行します。選んだ内容は道具の行に保存されます。</p>
    ${body}
    <div class="st-block-actions">${button("add", "＋ 効果を追加", 0, locked || parts.length >= 4)}
      ${supportsUse ? button("meat", "変身肉の例") + button("key", "鍵の例") : ""}
    </div>
    ${
      food
        ? `<div class="st-form-source">
       ${list("sourceNo", "参照する魔物（初期値）", monsters, true)}
       <p>表示名　<strong>${h(preview)}</strong></p><p class="st-help">名前に {enemy} を書くと、道具ごとの魔物名に変わります。敵から取れた肉は倒した相手を記憶します。</p>
      </div>`
        : ""
    }
    ${trap ? list("trapNo", "設置する罠", project.content.catalog.pack.traps ?? [], true) : ""}
    ${supportsUse && !food && !locked ? list("sourceNo", "名前で参照する魔物（任意）", monsters, false) : ""}
    ${cells.program ? `<details class="st-program-code"><summary>表計算での記法</summary><code>${h(String(cells.program))}</code></details>` : ""}
  </fieldset>`;
}
