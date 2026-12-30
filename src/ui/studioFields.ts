import { PATTERNS, SEALS, SEAL_TEXT, sealsFor, weaponReach, type Pattern, type Seal } from "../core/armory";
import { relations } from "../core/elements";
import { shapePreview } from "./battleAtlas";
import { ABILITIES, GROUPS, ROLES, TRAITS } from "../core/adventure";
import { ELEMENTS, VFX, BAGS, BAG_DETAILS, needsFuel, type BagPower } from "../core/discovery";
import { blockAction, blockForm } from "./studioBlocks";
import { isStatus } from "../core/status";
import { EFFECT_RULES, ITEM_KINDS } from "../core/itemRules";
import type { Project } from "../core/studio";
import { effectAmount, numberOf } from "../core/studio";
import type { EntityKind, ItemCategory, ItemEffectType } from "../core/types";
import type { CellUpdates } from "../core/workbook/edit";
import { ENEMY_AI, ITEM_CATEGORIES, ITEM_EFFECTS } from "../core/workbook/records";
import { escapeHtml as h } from "./html";

export const KINDS: Record<EntityKind, string> = { player: "人物", enemy: "敵", item: "道具" };

const AI = { chaser: "追跡する", wander: "うろつく", guard: "その場を守る" };
type Option = readonly [string | number, string];

export function optionList(choices: readonly Option[], selected?: string | number | boolean): string {
  return choices.map(([value, label]) => `<option value="${h(String(value))}"${String(value) === String(selected ?? "") ? " selected" : ""}>${h(label)}</option>`).join("");
}

const fill = (cells: CellUpdates, name: string) => h(String(cells[name] ?? ""));
const idFor = (name: string) => `studio-field-${name}`;

/** Show the same footprint, imprint and matchups that the turn engine will use. */
export function techniquePreview(cells: CellUpdates): string {
  const mark = cells.imprint || cells.seal;
  const seal = typeof mark === "string" && Object.hasOwn(SEALS, mark) ? mark as Seal : undefined;
  const pattern = typeof cells.pattern === "string" && Object.hasOwn(PATTERNS, cells.pattern)
    ? cells.pattern as Pattern : undefined;
  const blade = cells.category === "weapon" ? weaponReach({ category:"weapon", pattern, seal }) :
    seal === "reach" || seal === "sweep" ? weaponReach({ category:"weapon", seal }) : undefined;
  const element = typeof cells.element === "string" && Object.hasOwn(ELEMENTS, cells.element)
    ? cells.element as keyof typeof ELEMENTS : undefined;
  const notes = [
    blade && `<strong>${blade.map(shape=>PATTERNS[shape]).join(" ＋ ")}　<small>▲ は自分</small></strong>`,
    seal && `<span>${SEAL_TEXT[seal]}</span>`,
    element && `<span>${ELEMENTS[element]}属性${cells.category === "herb" && cells.effect === "heal" ?
      " · 回復量は相性に左右されません" : " · " + relations(element, cells.category === "armor")}</span>`,
  ].filter(Boolean);
  return notes.length ? `${blade ? shapePreview(blade) : ""}<div>${notes.join("")}</div>` : "";
}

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
  const textField = (key:string,label:string,max:number,wide=false)=>field(key,label,`<input id="${idFor(key)}" name="${key}" type="text" maxlength="${max}" value="${fill(cells,key)}">`,wide);
  if (kind === "player") return statGroup +
    group("職業・友好人物",
      select(cells,"role","役割",Object.entries(ROLES),true) +
      textField("job","職業",32) +
      select(cells,"sex","性別",[["male","男"],["female","女"]],true) +
      num(cells,"rank","形態",1,4,true) + num(cells,"next","上位形態の番号",1,255,true) +
      select(cells,"trait","得意分野",Object.entries(TRAITS),true) +
      num(cells,"promoteAt","次の形態になるLv",2,999,true) +
      num(cells,"bonus","特技の強さ",1,99,true) +
      select(cells,"gift","携行品・贈り物",itemRefs(),true) +
      textField("speech","話しかけた時の台詞",240,true) +
      num(cells,"gold","王様・迷子の報酬（G）",0,99999,true) +
      select(cells,"lockpick","解錠技能（主人公）",[["true","宝箱と扉を鍵なしで開ける"]],true) +
      textField("stock","店の品番（半角カンマ区切り、限定品と合わせて8個まで）",64,true) +
      select(cells,"pass","限定品に必要な道具",itemRefs(),true) +
      select(cells,"special","店の限定品",itemRefs(),true)) +
    group("初期装備", select(cells, "weapon", "武器", withCurrent(itemRefs("weapon"), "weapon"), true) +
      select(cells, "armor", "防具", withCurrent(itemRefs("armor"), "armor"), true)) +
    `<details class="st-details"><summary>成長・回復・満腹度</summary>${
      group("成長量（レベルアップ時）", num(cells, "hpPerLevel", "最大HP +", 0, 999) +
        num(cells, "attackPerLevel", "攻撃力 +", 0, 99) + num(cells, "defensePerLevel", "防御力 +", 0, 99)) +
      group("探索", num(cells, "regen", "HPが1回復する間隔", 0, 100) +
        num(cells, "bagSize", "バッグの枠数", 1, 40, true) + num(cells, "fullness", "初期の最大満腹度", 1, 255, true) +
        (cells.fullness === undefined ? "" : num(cells, "hungerTurns", "空腹になる歩調", 1, 1000, true)),
      "回復間隔が0なら自然回復なし。満腹度が空欄なら空腹なし。数値の間隔はターン数です。")
    }</details>`;
  if (kind === "enemy") return statGroup +
    group("系統・特技", textField("family","系統名",48) +
      select(cells,"lineage","種類",[["line","系列"],["single","単独"],["unique","固有"]],true) +
      num(cells,"rank","形態",1,4,true) +
      select(cells,"ability","特技",Object.entries(ABILITIES),true) +
      num(cells,"power","特技の強さ",1,999,true)+num(cells,"chance","発動率（%）",1,100,true)+
      num(cells,"trap","仕掛ける罠の番号",1,255,true) + select(cells,"flesh","肉の元になる品",itemRefs(),true)) +
    group("属性と弱点",
      select(cells,"element","攻防の属性",Object.entries(ELEMENTS),true) +
      select(cells,"weak","弱点（1.5倍）",Object.entries(ELEMENTS),true) +
      select(cells,"resist","耐性（半減）",Object.entries(ELEMENTS),true) +
      select(cells,"undead","アンデッド",[["true","聖水で一撃"]],true),
      "弱点と耐性を両方空欄にすると五属性の相性表が適用されます。どちらかを選ぶと指定した相性だけが有効です。") +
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
  const storage = cells.storage as BagPower | undefined;
  const power = cells.effect==="store" ? group("入れ物の効果",
    select(cells,"storage","入れたとき",Object.entries(BAGS),true) +
      (needsFuel(storage) ? num(cells,"fuel","効果の回数",1,99) : ""),
    BAG_DETAILS[storage??"keep"]) : "";
  const visual = cells.visual ?? (category==="scroll" ? "nova" : "");
  const presentation = group("属性・識別・演出",
    select(cells,"element",category==="armor"?"防御属性":"属性",Object.entries(ELEMENTS),true) +
    (category==="herb" && cells.effect==="heal" ? select(cells,"purify","投げたとき",[["true","アンデッド浄化"]],true) : "") +
    (canHide(cells)?textField("alias","未識別の仮名",32):"") +
    (cells.effect==="food"?num(cells,"capacityGain","最大満腹度の増加量",1,255,true):"") +
    (cells.effect && cells.effect!=="store" && cells.group!=="accessory" && cells.group!=="key" ? select(cells,"visual","使用時の演出",Object.entries(VFX),true) +
      `<button type="button" class="st-spell" data-studio="preview-fx" ${visual?"":"disabled"}>
        <canvas width="408" height="264" aria-hidden="true"></canvas><span>▶ 演出を試す</span>
      </button>`:""),
    canHide(cells)?"未識別を使う冒険では、同じ品目の仮名と絵を抽選。空欄なら常に正体がわかります。":"");
  const choices=sealsFor(category,String(cells.group));
  const tool=sealsFor(cells.effect==="weaponUp"?"weapon":cells.effect==="armorUp"?"armor":"");
  const techniques=(category==="weapon"?select(cells,"pattern","攻撃範囲",Object.entries(PATTERNS),true):"")+
    (choices.length?select(cells,"seal","固有印",choices.map(key=>[key,SEALS[key]]),true):"")+
    (tool.length?select(cells,"imprint","装備に刻む印",tool.map(key=>[key,SEALS[key]]),true):"");
  return group("道具の設定", name + select(cells,"group","品目",Object.entries(GROUPS),true) + select(cells, "category", "基本動作", ITEM_CATEGORIES.map((c) => [c, ITEM_KINDS[c].label])) + details + techniques +
    `<div class="st-wide st-technique" aria-live="polite">${techniquePreview(cells)}</div>` +
    num(cells,"price","店の価格",1,99999,true) + num(cells,"sound","効果音番号",1,255,true) +
    (cells.effect==="invoke" && cells.group!=="accessory" && cells.group!=="key" ? num(cells,"charges","使用回数",1,99,true):"") +
    field("description", "調べたときの説明（任意）",
      `<textarea id="${idFor("description")}" name="description" maxlength="200" rows="2">${fill(cells, "description")}</textarea>`, true)) + power + presentation + blockForm(project,cells);
}

export function fieldValue(control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): string | number | undefined {
  if (control.value === "") return undefined;
  if (control instanceof HTMLInputElement && control.type === "number") return control.valueAsNumber;
  if (["weapon", "armor", "drop", "speed", "sourceNo", "trapNo", "gift", "flesh", "special", "pass"].includes(control.name)) return Number(control.value);
  return control.value;
}

function canHide(cells:CellUpdates){
  return (cells.category==="herb" || cells.category==="scroll" || cells.group==="accessory" || cells.group==="staff") &&
    !!cells.effect && !["store","identify","weaponUp","armorUp","fuse"].includes(String(cells.effect)) &&
    !String(cells.name).includes("{enemy}");
}

/** The same columns the workbook applies per category; a category switch can't leave unrelated values. */
export function updateField(cells: CellUpdates, field: string, value: ReturnType<typeof fieldValue>): boolean {
  const refresh=changeField(cells,field,value);
  if (field==="category" || field==="effect" || field==="group" || field==="storage") {
    if (cells.category!=="weapon") delete cells.pattern;
    if (!sealsFor(String(cells.category),String(cells.group)).some(k=>k===cells.seal)) delete cells.seal;
    if (!sealsFor(cells.effect==="weaponUp"?"weapon":cells.effect==="armorUp"?"armor":"").some(k=>k===cells.imprint)) delete cells.imprint;
    if(cells.effect!=="store")delete cells.storage;
    if(!needsFuel(cells.storage as BagPower|undefined))delete cells.fuel;
    else cells.fuel??=3;
    if(cells.effect!=="food")delete cells.capacityGain;
    if(cells.category!=="herb" || cells.effect!=="heal")delete cells.purify;
    if(!canHide(cells))delete cells.alias;
    if(!cells.effect || cells.effect==="store" || cells.group==="accessory" || cells.group==="key")delete cells.visual;
  }
  return refresh || field==="storage";
}

function changeField(cells:CellUpdates,field:string,value:ReturnType<typeof fieldValue>):boolean{
  const previous = cells.category ?? "consumable";
  cells[field] = value;
  if (field==="group") {
    if (value==="key") blockAction(cells,"key");
    else if (value==="accessory") {
      for(const k of ["attack","defense","amount","critical","count","charges"]) delete cells[k];
      Object.assign(cells,{category:"consumable",effect:"invoke",program:"guard/attacker/damage/5/40"});
    } else if(value==="treasure") {
      for(const k of ["attack","defense","amount","critical","count","charges","sourceNo","trapNo","seal","alias","capacityGain"]) delete cells[k];
      Object.assign(cells,{category:"consumable",effect:"invoke",program:"use/room/damage/60",price:1400,element:cells.element??"fire"});
    } else if (value==="staff") {
      for(const k of ["attack","defense","amount","critical","count"]) delete cells[k];
      Object.assign(cells,{category:"consumable",effect:"invoke",program:"use/line/damage/20/100",charges:4});
    } else {
      const base:Record<string,string>={weapon:"weapon",armor:"armor",medicine:"herb",missile:"ammo",food:"food",scroll:"scroll",storage:"consumable",craft:"consumable",device:"consumable"};
      if (value && base[value] && base[value]!==cells.category) updateField(cells,"category",base[value]);
      if (cells.effect==="invoke" && (!String(cells.program).includes("use/") || String(cells.program).includes("/unlock/"))) {
        delete cells.program;
        cells.effect="heal";
        cells.amount=8;
      }
      if (value==="storage" || value==="device" || value==="craft") {
        for (const k of ["program","charges","amount"]) delete cells[k];
        Object.assign(cells,value==="storage"?{effect:"store",amount:4}:value==="device"?{effect:"invoke",program:"use/floor/trap/1",trapNo:1}:{effect:"fuse",amount:1});
      }
      if (value==="food" && cells.effect!=="invoke") Object.assign(cells,{effect:"food",amount:40});
    }
    return true;
  }
  if (field === "category") {
    const acceptsEffect = ITEM_KINDS[value as ItemCategory]?.effect;
    if (acceptsEffect && ITEM_KINDS[previous as ItemCategory]?.effect) return true;
    if (!acceptsEffect) cells.group = value==="ammo" ? "missile" : value;
    else if (["weapon","armor","missile"].includes(String(cells.group))) cells.group="medicine";
    for (const key of ["effect", "amount", "attack", "critical", "defense", "count","program","charges","trapNo"]) delete cells[key];
    if (acceptsEffect) Object.assign(cells, { effect: "heal", amount: 8 });
    else if (value === "ammo") Object.assign(cells, { attack: 6, count: 5 });
    else if (value === "weapon") Object.assign(cells, { attack: 2, critical: 0 });
    else Object.assign(cells, { defense: 2 });
  } else if (field === "effect") {
    if (value==="invoke" && !cells.program) blockAction(cells,"add");
    if (value!=="invoke") {
      delete cells.program;
      delete cells.charges;
      if (["accessory","key","staff","treasure"].includes(String(cells.group))) cells.group="medicine";
    }
    if (!effectAmount(typeof value === "string" ? value : undefined)) delete cells.amount;
    else if (value === "store") cells.amount = 4;
    else if (value === "fuse") cells.amount = 1;
    else cells.amount ??= 8;
  } else if (field==="ability" && value==="snare") {
    cells.trap ??= 1;
    return true;
  } else if (field === "drop") {
    if (value === undefined) delete cells.dropChance;
    else cells.dropChance ??= 100;
  } else if (field === "fullness" && value === undefined) delete cells.hungerTurns;
  return ["category", "effect", "drop", "fullness", "sourceNo"].includes(field);
}
