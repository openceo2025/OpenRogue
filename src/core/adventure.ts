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
  treasure: "宝物",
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
  lockpick?: boolean;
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
  pattern?: import("./armory").Pattern;
  seal?: import("./armory").Seal;
  /** Applied to the target by an upgrade tool. */
  imprint?: import("./armory").Seal;
  etched?: import("./armory").Seal;
  /** Extra capabilities belong to this forged copy, never the source row. */
  inlays?: import("./armory").Seal[];
  patterns?: import("./armory").Pattern[];
  techniques?: string[];
  morePrey?: number[];
  cursed?: boolean;
  prey?: number;
  element?: import("./discovery").Element;
  visual?: import("./discovery").Visual;
  storage?: import("./discovery").BagPower;
  fuel?: number;
  capacityGain?: number;
  purify?: boolean;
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
  shop?: number;
  assistant?: number;
  wares?: number[];
  vault?: boolean;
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
export type Look = "north" | "south" | "east" | "west";
export interface Stall extends Position {
  width:number;
  height:number;
  /** First corridor tile. Historical stalls have only this field. */
  door:Position;
  /** Each current entrance has its own corridor mouth and its own keeper. */
  doors?:Position[];
}
export interface Market extends Stall {
  staff:number[];
  posts:Position[];
  goods:(Position & { id:string; no:number; price:number })[];
  unpaid:string[];
  question?:boolean;
}
export interface Resident extends Position {
  facing?: Look;
  no: number;
  helped?: boolean;
  line?: number;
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
  hand?: InventoryItem;
  keepFloor?: boolean;
  shop?: Market;
  vault?: Stall & {opened?:boolean};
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
  senseUntil?: number;
  foodUntil?: number;
  magicUntil?: number;
  blindUntil?: number;
  strengthLoss?: number;
  hexNext?: number;
  banished?: number[];
  sanctuary?: Position & {until:number};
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
  lockpick?: boolean;
  formName?: string;
  local: {
    no: number;
    name: string;
    artKey: string;
    role: Role;
    speech: string;
    line?: number;
    answers?: string[];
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
  dread: "恐怖で逃がす",
  dismiss: "特技を封じる",
  morph: "別の魔物に変える",
  siphon: "HPを吸収する",
  butcher: "魔物を肉にする",
  banish: "同じ魔物を追放する",
  findFood: "食料を探す",
  sense: "魔物を探す",
  alarm: "魔物を呼び寄せる",
  summon: "魔物を生み出す",
  sober: "装備の呪いを解く",
  curse: "装備を呪う",
  confuseTouch: "次の一撃に混乱を宿す",
  proof: "盾を防錆加工する",
  recharge: "杖に魔力を補充する",
  enchant: "装備中の武器を鍛える",
  fortify: "装備中の盾を鍛える",
  dispel: "近くの罠を消す",
  light: "周囲の地形を照らす",
  amnesia: "地図を忘れる",
  sanctuary: "聖域を作る",
  dig: "正面の壁を掘る",
  blank: "何も起こさない",
  slayer: "目の前の種族に特効を付ける",
  findMagic: "魔法の道具を探知する",
  blind: "視界を狭める",
  weaken: "力を弱める",
  grow: "レベルを1上げる",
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
export const SELF_ACTIONS: Verb[] = ["shape", "reveal", "detect", "eat", "silence", "unlock","findMagic","blind","weaken","grow",
  "findFood","sense","alarm","summon","sober","curse","confuseTouch","proof","recharge","enchant","fortify","dispel","light","amnesia","sanctuary","dig","blank","slayer"];
export const ENEMY_ACTIONS: Verb[] = ["push","pull","swap","dread","dismiss","morph","siphon","butcher","banish"];
export const NO_AMOUNT:Verb[]=["warp","swap","reveal","trap","cleanse","unlock","morph","butcher","banish",
  "alarm","summon","sober","curse","proof","amnesia","dig","blank","slayer","grow"];
export const DURATIONS:Verb[]=["shape","sleep","confuse","slow","haste","paralyze","silence","lure","dread","dismiss","sense","findFood","confuseTouch","sanctuary","findMagic","blind"];
export const FLOOR_ACTIONS: Verb[] = ["trap", "lure"];
export const STATUS_ACTIONS: StatusType[] = ["sleep", "slow", "confuse", "paralyze", "haste"];
export function verbsFor(target: Target): Verb[] {
  if (target === "floor") return FLOOR_ACTIONS;
  if (target === "friend") return ["heal"];
  return keysOf(VERBS).filter(
    (v) =>
      !FLOOR_ACTIONS.includes(v) && (target === "self" ? !ENEMY_ACTIONS.includes(v) : !SELF_ACTIONS.includes(v)),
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
  if (NO_AMOUNT.includes(c.verb)) return c.value;
  if (DURATIONS.includes(c.verb) && c.verb!=="shape" && !STATUS_ACTIONS.includes(c.verb as StatusType)) return Math.min(99,c.value);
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
      return "隣の宝箱か鍵の扉を開ける。";
    case "dread": return lead+to+"を"+units+"逃げさせる。";
    case "dismiss": return lead+to+"の特技を"+units+"封じる。";
    case "morph": return lead+to+"を別の魔物に変える（守護者は除く）。";
    case "siphon": return lead+to+"からHPを最大"+value+"吸い取る。";
    case "butcher": return lead+to+"を肉に変える。守護者と店主には効かない。";
    case "banish": return lead+to+"と同じ魔物をこの階から追放する（守護者は除く）。";
    case "findFood": return lead+units+"、食料を地図に示す。";
    case "sense": return lead+units+"、魔物を地図に示す。";
    case "findMagic": return lead+units+"、地図に巻物・杖・装身具・宝物の位置を紫で示す。";
    case "blind": return lead+units+"、迷宮で視界が隣のマスまで狭まる。";
    case "weaken": return lead+"毒で力が"+value+"下がる。解毒か宿で元に戻る。";
    case "grow": return lead+"レベルが1上がる。";
    case "alarm": return lead+"この階の魔物を目覚めさせ、自分の位置に呼び寄せる。";
    case "summon": return lead+"近くに魔物を1体呼ぶ。";
    case "sober": return lead+"装備の呪いを解く。";
    case "curse": return lead+"武器か盾を呪い、外せなくする。";
    case "confuseTouch": return lead+"次に近接攻撃を当てた敵を"+units+"混乱させる。";
    case "proof": return lead+"装備中の盾を錆びなくする。";
    case "recharge": return lead+"持っている杖の残り回数を"+value+"増やす。";
    case "enchant": case "fortify": return lead+"装備中の"+(c.verb==="enchant"?"武器":"盾")+"を＋"+value+"強化する。";
    case "dispel": return lead+"半径"+value+"マスの敵の罠を消す。";
    case "light": return lead+"半径"+c.value+"マスの地形を地図に記す。";
    case "amnesia": return lead+"探索した地図を忘れる。";
    case "sanctuary": return lead+"今いるマスを"+units+"、敵の近接攻撃から守る。床に置いても有効。";
    case "dig": return lead+"正面の壁を1マス掘る。外壁や施錠中の部屋は掘れない。";
    case "blank": return lead+"何も起こらない。";
    case "slayer": return lead+"正面の魔物の種族に対し、装備中の武器の威力が2倍になる。";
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
