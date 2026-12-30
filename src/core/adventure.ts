import type { Position, InventoryItem, StatusType } from "./types";
import type { Score } from "./score";

/** Workbook vocabularies are also the choices offered by the workshop. */
export const GROUPS = {
  weapon: "武器",
  armor: "盾",
  missile: "矢・投具",
  medicine: "草・薬・種",
  food: "食料",
  scroll: "巻物",
  staff: "杖",
  accessory: "装身具",
  craft: "加工道具",
  storage: "収納具",
  device: "設置具",
  key: "キーアイテム",
} as const;
export const ROLES = {
  hero: "冒険者",
  merchant: "店主",
  king: "王様",
  villager: "住人",
  lost: "迷子",
  healer: "治療師",
  peddler: "行商人",
} as const;
export const TRAITS = {
  force: "近接の威力",
  guard: "守り",
  magic: "杖の威力・持続",
  prayer: "回復量",
  stealth: "盗みの成功率",
  dance: "回避率",
  frenzy: "瀕死時の攻撃",
  bow: "射撃の威力",
  luck: "戦利品の入手率",
  lore: "巻物の威力",
  wild: "変身の持続",
  vigor: "自然回復",
} as const;
export const ABILITIES = {
  shoot: "遠射",
  flame: "炎の息",
  sleep: "眠り",
  confuse: "混乱",
  slow: "鈍足",
  paralyze: "麻痺",
  bleed: "吸血",
  rust: "腐食",
  rob: "金貨を盗む",
  blink: "転移",
  call: "仲間を呼ぶ",
  split: "分裂",
  heal: "仲間の回復",
  hide: "擬態",
  force: "強打",
  guard: "硬化",
  sense: "音を追う",
  pull: "引き寄せ",
  push: "吹き飛ばし",
  curse: "空腹",
  poison: "毒撃",
  regen: "再生",
  snare: "罠を仕掛ける",
  rush: "突進",
  leap: "跳躍",
  pierce: "貫通",
  steal: "道具を盗む",
} as const;
export const HAZARDS = {
  damage: "針",
  sleep: "眠り",
  slow: "鈍足",
  confuse: "混乱",
  paralyze: "足止め",
  warp: "転移",
  alarm: "鳴子",
  hunger: "飢え",
  rust: "錆び",
  gust: "突風",
  heal: "癒し",
  haste: "加速",
  summon: "呼び笛",
  pit: "落とし穴",
  gold: "散財",
} as const;
export type Trait = keyof typeof TRAITS;
export type Ability = keyof typeof ABILITIES;
export type Group = keyof typeof GROUPS;
export type Role = keyof typeof ROLES;
export type Hazard = keyof typeof HAZARDS;
export const keysOf = <T extends object>(dict: T) => Object.keys(dict) as (keyof T & string)[];
export interface Person {
  role: Role;
  rank: number;
  job?: string;
  sex?: "male" | "female";
  trait?: Trait;
  bonus?: number;
  next?: number;
  promoteAt?: number;
  pass?: number;
  special?: number;
  gold?: number;
  speech?: string;
  stock?: number[];
  gift?: number;
}
/** Experience levels are distinct from the four job ranks. */
export function promotionLevel(person?: Person): number | undefined {
  if (!person?.next) return;
  return person.promoteAt ?? [0, 5, 12, 22][person.rank];
}

export interface Monster {
  element?: import("./discovery").Element;
  weak?: import("./discovery").Element;
  resist?: import("./discovery").Element;
  undead?: boolean;
  family: string;
  rank: number;
  type: "line" | "single" | "unique";
  ability?: Ability;
  chance: number;
  power: number;
  trap?: number;
  flesh?: number;
}
export interface Programmable {
  element?: import("./discovery").Element;
  visual?: import("./discovery").Visual;
  storage?: import("./discovery").BagPower;
  fuel?: number;
  capacityGain?: number;
  alias?: string;
  group?: Group;
  program?: string;
  /** Charges, provenance and upgrades are independent, per physical item. */
  charges?: number;
  sourceNo?: number;
  trapNo?: number;
  price?: number;
  sound?: number;
}
export interface JourneyFloor {
  zone?: string;
  depth?: number;
  story?: string;
  ending?: string;
  peace?: boolean;
  court?: boolean;
  boss?: number;
  npc?: number;
  npc2?: number;
  npc3?: number;
  npc4?: number;
  traps?: number;
  trap?: number;
  music?: number;
  key?: number;
  prize?: number;
  hazard?: number;
  scale?: number;
}
export interface TrapDefinition {
  id: string;
  name: string;
  hazard: Hazard;
  amount: number;
  sound?: number;
}
export interface MusicDefinition {
  id: string;
  name: string;
  score: Score;
}
export interface SoundDefinition {
  id: string;
  name: string;
  wave: "sine" | "triangle" | "square" | "sawtooth";
  from: number;
  to: number;
  ms: number;
}
export interface Resident extends Position {
  no: number;
  helped?: boolean;
  hp: number;
  stock: number[];
}
export interface PlacedTrap extends Position {
  no: number;
  seen: boolean;
  ally?: boolean;
}
export interface Journey {
  gold: number;
  people: Resident[];
  traps: PlacedTrap[];
  bossId?: string;
  hero?: number;
  oath?: boolean;
  debt?: number;
  keeper?: number;
  wanted?: boolean;
  accessory?: string;
  form?: number;
  formUntil?: number;
  silenceUntil?: number;
  lure?: Position & { until: number };
  thefts?: number;
  rescued?: number;
  opened?: boolean;
  cache?: Position;
  stolen?: { thief: string; item: InventoryItem };
  retreat?: number;
}
export interface JourneyView extends Journey {
  area: JourneyFloor;
  trait?: Trait;
  bonus?: number;
  rank?: number;
  profession?: string;
  formName?: string;
  local: {
    no: number;
    name: string;
    artKey: string;
    role: Role;
    speech: string;
    offers: { no: number; name: string; price: number; artKey: string; pass?: string; locked?: boolean }[];
  }[];
  cacheKey?: string;
  cachePrize?: string;
  trapNames: string[];
}
export const TRIGGERS = {
  use: "使った時",
  hit: "攻撃が当たった時",
  guard: "攻撃を受けた時",
  throw: "投げて当てた時",
  step: "歩いた時",
} as const;
export const TARGETS = {
  self: "自分",
  front: "正面の敵",
  friend: "正面の味方",
  line: "直線上の敵",
  nearby: "周囲の敵",
  room: "見える敵全員",
  attacker: "攻撃してきた敵",
  floor: "足元",
} as const;
export const VERBS = {
  unlock: "寄り道の宝箱を開ける",
  damage: "ダメージを与える",
  heal: "HPを回復する",
  sleep: "眠らせる",
  confuse: "混乱させる",
  slow: "鈍足にする",
  haste: "加速する",
  paralyze: "しびれさせる",
  push: "吹き飛ばす",
  pull: "引き寄せる",
  swap: "位置を交換する",
  warp: "ワープさせる",
  shape: "素材の魔物に変身する",
  lure: "音で誘い寄せる",
  trap: "罠を設置する",
  reveal: "地形を調べる",
  detect: "罠を見つける",
  eat: "満腹度を増やす",
  cleanse: "状態異常を治す",
  silence: "足音を消す",
} as const;
export type Trigger = keyof typeof TRIGGERS;
export type Target = keyof typeof TARGETS;
export type Verb = keyof typeof VERBS;
export interface Clause {
  trigger: Trigger;
  target: Target;
  verb: Verb;
  value: number;
  chance: number;
}
export const SELF_ACTIONS: Verb[] = ["shape", "reveal", "detect", "eat", "silence", "unlock"];
export const FLOOR_ACTIONS: Verb[] = ["trap", "lure"];
export const STATUS_ACTIONS: StatusType[] = ["sleep", "slow", "confuse", "paralyze", "haste"];
export function verbsFor(target: Target): Verb[] {
  if (target === "floor") return FLOOR_ACTIONS;
  if (target === "friend") return ["heal"];
  return keysOf(VERBS).filter(
    (v) =>
      !FLOOR_ACTIONS.includes(v) && (target === "self" ? !["push", "pull", "swap"].includes(v) : !SELF_ACTIONS.includes(v)),
  );
}
export function targetsFor(trigger: Trigger): Target[] {
  return keysOf(TARGETS).filter((t) => t !== "attacker" || trigger === "guard");
}
export function limitFor(verb: Verb): number {
  return verb === "damage" || verb === "heal" || verb === "eat" ? 999 : verb === "push" || verb === "pull" ? 10 : 99;
}
export function readProgram(code: string): Clause[] {
  const clauses = code.split("|");
  if (clauses.some((c) => c !== c.trim())) throw new Error("Remove spaces around each block.");
  if (
    clauses.some((c) => c.split("/")[2] === "unlock") &&
    (clauses.length !== 1 || !/^use\/self\/unlock\/1(?:\/100)?$/.test(code))
  ) {
    throw new Error("Unlock can only be used alone at a nearby optional chest.");
  }
  if (clauses.length > 4) throw new Error("Only 1 to 4 effect blocks are allowed.");
  return clauses.map((raw) => {
    const [trigger, target, verb, amount, prob = "100", ...tail] = raw.trim().split("/") as [
      Trigger,
      Target,
      Verb,
      string,
      string?,
      ...string[],
    ];
    if (
      tail.length ||
      !Object.hasOwn(TRIGGERS, trigger) ||
      !targetsFor(trigger).includes(target) ||
      !verbsFor(target).includes(verb) ||
      !/^[1-9][0-9]{0,2}$/.test(amount) ||
      +amount > limitFor(verb) ||
      !/^[1-9][0-9]{0,2}$/.test(prob) ||
      +prob > 100
    )
      throw new Error("Invalid trigger, target, action, value or chance.");
    return { trigger, target, verb, value: +amount, chance: +prob };
  });
}
export type AbilityBonus = Pick<Person, "trait" | "bonus">;

/** The engine and the item card share the same profession adjustments. */
export function blockValue(c: Clause, group?: Group, who?: AbilityBonus) {
  const spell = (group === "staff" && who?.trait === "magic") || (group === "scroll" && who?.trait === "lore");
  const bonus =
    spell || (c.verb === "shape" && who?.trait === "wild") || (c.verb === "heal" && who?.trait === "prayer")
      ? (who?.bonus ?? 1)
      : 0;
  if (STATUS_ACTIONS.includes(c.verb as StatusType)) return Math.min(99, c.value + Math.ceil(bonus / 4));
  if (c.verb === "push" || c.verb === "pull") return Math.min(10, c.value + bonus);
  return c.value + bonus;
}

export function describeClause(c: Clause, group?: Group, who?: AbilityBonus): string {
  const value = blockValue(c, group, who);
  const to =
    c.trigger === "throw" && c.target === "front"
      ? "当たった敵"
      : c.trigger === "throw" && c.target === "floor"
        ? "着地点"
        : TARGETS[c.target];
  const when = c.trigger === "throw" && c.target === "floor" ? "投げた時" : TRIGGERS[c.trigger];
  const lead = when + "、" + (c.chance < 100 ? c.chance + "%の確率で" : "");
  const changes = value > c.value ? "（職業補正＋" + (value - c.value) + "込み）" : "";
  const units = value + "ターン";
  switch (c.verb) {
    case "unlock":
      return "対応する宝箱を開ける。";
    case "damage":
      return lead + to + "に" + value + "ダメージ" + changes + "。";
    case "heal":
      return lead + to + "のHPを最大" + value + "回復" + changes + "。";
    case "shape":
      return lead + units + "、素材になった魔物に変身" + changes + "。";
    case "lure":
      return lead + units + "、" + to + "の音で敵を誘う。";
    case "trap":
      return lead + to + "に敵用の罠を置く。";
    case "detect":
      return lead + "半径" + value + "マスの罠を発見。";
    case "eat":
      return lead + "満腹度を" + value + "回復" + changes + "。";
    case "reveal":
      return lead + "この階の地図を明らかにする。";
    case "silence":
      return lead + units + "、足音を消す。";
    case "cleanse":
      return lead + to + "の悪い状態を治す。";
    case "swap":
      return lead + to + "と位置を交換。";
    case "warp":
      return lead + to + (c.target === "self" ? "がワープ。" : "をワープさせる。");
    case "push":
    case "pull":
      return lead + to + "を最大" + value + "マス" + VERBS[c.verb] + changes + "。";
    case "haste":
      return lead + to + "が" + units + "、加速する" + changes + "。";
    case "sleep":
    case "slow":
    case "paralyze":
    case "confuse":
      return lead + to + "を" + units + "、" + VERBS[c.verb] + changes + "。";
  }
}

export function describeProgram(code: string, group?: Group, who?: AbilityBonus): string {
  return readProgram(code)
    .map((c) => describeClause(c, group, who))
    .join("");
}
export function iconPrice(item: Programmable): number {
  return item.price ?? 50;
}
