import { isStatus } from "../core/status";
import { EFFECT_RULES, ITEM_KINDS } from "../core/itemRules";
import type { Project } from "../core/studio";
import { effectAmount, numberOf } from "../core/studio";
import type { EntityKind, ItemCategory, ItemEffectType } from "../core/types";
import type { CellUpdates } from "../core/workbook/edit";
import { ENEMY_AI, ITEM_CATEGORIES, ITEM_EFFECTS } from "../core/workbook/records";
import { escapeHtml as h } from "./hud";

export const KINDS: Record<EntityKind, string> = { player: "主人公", enemy: "敵", item: "道具" };

const AI = { chaser: "追跡する", wander: "うろつく", guard: "その場を守る" };
type Option = readonly [string | number, string];

export function optionList(choices: readonly Option[], selected?: string | number | boolean): string {
  return choices.map(([value, label]) => `<option value="${h(String(value))}"${String(value) === String(selected ?? "") ? " selected" : ""}>${h(label)}</option>`).join("");
}

const fill = (cells: CellUpdates, name: string) => h(String(cells[name] ?? ""));
const idFor = (name: string) => `studio-field-${name}`;

function num(cells: CellUpdates, name: string, label: string, min: number, max: number, optional = false): string {
  return field(name, label,
    `<input id="${idFor(name)}" name="${name}" type="number" inputmode="numeric" min="${min}" max="${max}" step="1"
      value="${fill(cells, name)}"${optional ? ` placeholder="未設定"` : " required"}>`);
}

function field(name: string, label: string, control: string, wide = false): string {
  return `<label class="st-field${wide ? " st-wide" : ""}" for="${idFor(name)}"><span>${label}</span>${control}</label>`;
}

function select(cells: CellUpdates, name: string, label: string, choices: readonly Option[], optional = false): string {
  const options = optional ? [["", "なし"], ...choices] as Option[] : choices;
  return field(name, label, `<select name="${name}" id="${idFor(name)}">${optionList(options, cells[name])}</select>`);
}

const group = (title: string, html: string, hint?: string) =>
  `<fieldset class="st-group"><legend>${title}</legend>${hint ? `<p class="st-help">${hint}</p>` : ""}<div class="st-fields">${html}</div></fieldset>`;

export function recordForm(project: Project, kind: EntityKind, cells: CellUpdates): string {
  const name = field("name", "表示名", `<input id="${idFor("name")}" name="name" type="text" value="${fill(cells, "name")}" maxlength="60" required>`, true);
  const statGroup = group("基本ステータス", name + num(cells, "maxHp", "最大HP", 1, 9999) +
    num(cells, "attack", "攻撃力", 0, 999) + num(cells, "defense", "防御力", 0, 999));
  const gear = [...project.content.catalog.entities.values()].filter((e) => e.kind === "item" && project.occupied.item.has(numberOf(e.id)));
  const itemRefs = (category?: ItemCategory) =>
    gear.filter((e) => !category || e.item?.category === category).map((e) => [numberOf(e.id), `#${numberOf(e.id)} ${e.name}`] as const);
  const withCurrent = (options: readonly Option[], key: string): Option[] => {
    const current = cells[key];
    return typeof current === "number" && !options.some(([value]) => value === current)
      ? [...options, [current, `#${current}（既存の設定）`]] : [...options];
  };
  if (kind === "player") return statGroup +
    group("初期装備", select(cells, "weapon", "武器", withCurrent(itemRefs("weapon"), "weapon"), true) +
      select(cells, "armor", "防具", withCurrent(itemRefs("armor"), "armor"), true)) +
    `<details class="st-details"><summary>成長・回復・満腹度</summary>${
      group("成長量（レベルアップ時）", num(cells, "hpPerLevel", "最大HP +", 0, 999) +
        num(cells, "attackPerLevel", "攻撃力 +", 0, 99) + num(cells, "defensePerLevel", "防御力 +", 0, 99)) +
      group("探索", num(cells, "regen", "HPが1回復する間隔", 0, 100) +
        num(cells, "bagSize", "バッグの枠数", 1, 40, true) + num(cells, "fullness", "満腹度の最大値", 1, 9999, true) +
        (cells.fullness === undefined ? "" : num(cells, "hungerTurns", "空腹になる歩調", 1, 1000, true)),
      "回復間隔が0なら自然回復なし。満腹度が空欄なら空腹なし。数値の間隔はターン数です。")
    }</details>`;
  if (kind === "enemy") return statGroup +
    group("行動と戦利品", select(cells, "ai", "行動パターン", ENEMY_AI.map((ai) => [ai, AI[ai]])) +
      select(cells, "speed", "1ターンの行動回数", [[1, "1回"], [2, "2回"]]) +
      num(cells, "accuracy", "攻撃が当たる確率（%）", 1, 100, true) +
      num(cells, "evasion", "攻撃をよける確率（%）", 0, 99, true) +
      num(cells, "exp", "倒したときの経験値", 0, 9999) +
      select(cells, "drop", "落とす道具", withCurrent(itemRefs(), "drop"), true) +
      (cells.drop === undefined ? "" : num(cells, "dropChance", "落とす確率（%）", 1, 100)),
      "当たる確率が空欄なら敵の攻撃は必ず当たり、よける確率が空欄ならこちらの攻撃は必ず当たります。");
  const category = (cells.category ?? "consumable") as ItemCategory;
  const details = ITEM_KINDS[category].effect
    ? select(cells, "effect", "使ったときの効果", ITEM_EFFECTS.map((effect) => [effect, EFFECT_RULES[effect].label])) +
      (!effectAmount(String(cells.effect ?? "heal")) ? "" : num(cells, "amount", cells.effect === "store" ? "収納数" : cells.effect === "fuse" ? "合成の加算値" : isStatus(String(cells.effect)) ? "続くターン数" : "効果の強さ", 1, EFFECT_RULES[cells.effect as ItemEffectType]?.maxAmount || 999))
    : category === "ammo"
      ? num(cells, "attack", "命中時のダメージ", 1, 99) + num(cells, "count", "ひと束の本数", 1, 99)
    : category === "weapon"
      ? num(cells, "attack", "装備中の攻撃力 +", 0, 99) + num(cells, "critical", "会心率 +（%）", 0, 50, true)
      : num(cells, "defense", "装備中の防御力 +", 0, 99);
  return group("道具の設定", name + select(cells, "category", "分類", ITEM_CATEGORIES.map((c) => [c, ITEM_KINDS[c].label])) + details +
    field("description", "調べたときの説明（任意）",
      `<textarea id="${idFor("description")}" name="description" maxlength="200" rows="2">${fill(cells, "description")}</textarea>`, true));
}

export function fieldValue(control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): string | number | undefined {
  if (control.value === "") return undefined;
  if (control instanceof HTMLInputElement && control.type === "number") return control.valueAsNumber;
  if (["weapon", "armor", "drop", "speed"].includes(control.name)) return Number(control.value);
  return control.value;
}

/** The same columns the workbook applies per category; a category switch can't leave unrelated values. */
export function updateField(cells: CellUpdates, field: string, value: ReturnType<typeof fieldValue>): boolean {
  const previous = cells.category ?? "consumable";
  cells[field] = value;
  if (field === "category") {
    const acceptsEffect = ITEM_KINDS[value as ItemCategory]?.effect;
    if (acceptsEffect && ITEM_KINDS[previous as ItemCategory]?.effect) return true;
    for (const key of ["effect", "amount", "attack", "critical", "defense", "count"]) delete cells[key];
    if (acceptsEffect) Object.assign(cells, { effect: "heal", amount: 8 });
    else if (value === "ammo") Object.assign(cells, { attack: 6, count: 5 });
    else if (value === "weapon") Object.assign(cells, { attack: 2, critical: 0 });
    else Object.assign(cells, { defense: 2 });
  } else if (field === "effect") {
    if (!effectAmount(typeof value === "string" ? value : undefined)) delete cells.amount;
    else if (value === "store") cells.amount = 4;
    else if (value === "fuse") cells.amount = 1;
    else cells.amount ??= 8;
  } else if (field === "drop") {
    if (value === undefined) delete cells.dropChance;
    else cells.dropChance ??= 100;
  } else if (field === "fullness" && value === undefined) delete cells.hungerTurns;
  return ["category", "effect", "drop", "fullness"].includes(field);
}
