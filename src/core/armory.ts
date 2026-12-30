import { readProgram, type Clause } from "./adventure";
import type { Direction, ItemProperties, Position, InventoryItem, Equipment } from "./types";
import { DIRECTION_DELTAS, positionsEqual } from "./geometry";

export const PATTERNS = {
  point: "正面",
  fan: "前方3マス",
  twin: "前後",
  circle: "全周8マス",
  spear: "前方2マス",
} as const;
export type Pattern = keyof typeof PATTERNS;
export const CLOCKWISE: Direction[] = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];

export function weaponPattern(item?: Pick<ItemProperties, "pattern" | "seal" | "etched">): Pattern {
  const shape = item?.etched === "reach" || item?.etched === "sweep" ? item.etched : item?.seal;
  return shape === "reach" ? "spear" : shape === "sweep" ? "fan" : (item?.pattern ?? "point");
}

export type Reach = Pattern | readonly Pattern[];

export function seals(item?: Pick<ItemProperties, "seal" | "etched" | "inlays">): Seal[] {
  return [...new Set([item?.seal, item?.etched, ...(item?.inlays ?? [])].filter((k): k is Seal => !!k))];
}

/** Union of directions, not a multiplier: a spear adds its far tip only. */
export function weaponReach(item?: ItemProperties): Pattern[] {
  const set = new Set<Pattern>([item?.pattern ?? "point", ...(item?.patterns ?? [])]);
  if (bears(item, "reach")) set.add("spear");
  if (bears(item, "sweep")) set.add("fan");
  if (set.size > 1) set.delete("point");
  return [...set];
}

export function techniques(item: Pick<ItemProperties,"program"|"techniques">): Clause[] {
  const blocks = item.program ? readProgram(item.program) : [];
  return item.techniques ? blocks.concat(item.techniques.flatMap(readProgram)) : blocks;
}

export function quarry(item?: ItemProperties) {
  return item?.prey ? [item.prey, ...(item.morePrey ?? [])] : [];
}

export function engrave(item: ItemProperties, seal: Seal, replace = false) {
  if (!replace && item.etched && item.etched !== seal && item.etched !== item.seal) {
    item.inlays = [...new Set([...(item.inlays ?? []), item.etched])].filter(k => k !== seal);
    if (!item.inlays.length) delete item.inlays;
  }
  item.etched = seal;
}

/** The preview and the engine use exactly the same recipe. Only merge distinct,
 * workbook-validated effects. No item references or nested programs are retained. */
export function forge(base: InventoryItem, material: InventoryItem, plus: number): InventoryItem {
  const result = { ...base, plus };
  for (const mark of seals(material)) {
    if (!bears(result, mark)) engrave(result, mark);
  }
  if (base.category === "weapon") {
    const shapes = [...new Set([...weaponReach(base), ...weaponReach(material)])]
      .filter(p => p !== "point" && p !== base.pattern);
    if (shapes.length) result.patterns = shapes;
    if ((material.critical ?? 0) > (base.critical ?? 0)) result.critical = material.critical;
    const prey = [...new Set([...quarry(base), ...quarry(material)])];
    if (prey.length) result.prey = prey[0];
    if (prey.length > 1) result.morePrey = prey.slice(1);
  }
  if (!base.element && material.element) result.element = material.element;
  const code = (c: Clause) => [c.trigger,c.target,c.verb,c.value,c.chance].join("/");
  const known = new Set(techniques(base).map(code));
  const additions = [...new Set(techniques(material).map(code))].filter(c => !known.has(c));
  if (additions.length) result.techniques = [...(base.techniques ?? []), ...additions];
  return result;
}

/** Each ray is traced independently. The spear can pierce a body but never a wall or a blocked corner. */
export function attackCells(
  from: Position,
  facing: Direction,
  pattern: Reach,
  step: (a: Position, b: Position) => boolean,
) {
  const shapes = typeof pattern === "string" ? [pattern] : pattern;
  const rays = new Set(shapes.flatMap(p =>
    p === "fan" ? [0, 7, 1] : p === "twin" ? [0, 4] : p === "circle" ? [0, 1, 2, 3, 4, 5, 6, 7] : [0]));
  const index = CLOCKWISE.indexOf(facing);
  const cells: { at: Position; direction: Direction }[] = [];
  for (const offset of rays) {
    const direction = CLOCKWISE[(index + offset + 8) % 8];
    const d = DIRECTION_DELTAS[direction];
    let last = from;
    for (let n = 0; n < (offset === 0 && shapes.includes("spear") ? 2 : 1); n++) {
      const at = { x: last.x + d.x, y: last.y + d.y };
      if (!step(last, at)) break;
      cells.push({ at, direction });
      last = at;
    }
  }
  return cells;
}

export function covers(
  pattern: Reach,
  from: Position,
  facing: Direction,
  at: Position,
  step: (a: Position, b: Position) => boolean,
) {
  return attackCells(from, facing, pattern, step).some((p) => positionsEqual(p.at, at));
}

/** An imprint changes a particular instance. Base effects and the original sheet stay intact. */
export const SEALS = {
  reach: "貫通",
  sweep: "薙ぎ払い",
  drain: "吸血",
  butcher: "肉化",
  undead: "退魔",
  excavate: "採掘",
  reflect: "反射",
  ward: "防錆",
  sturdy: "踏ん張り",
  shelter: "息よけ",
  quick: "早業",
  true: "必中",
  harvest: "罠回収",
  quiet: "忍び足",
  hunger: "節約",
  seek: "探索",
  thrower: "遠投",
  venom: "毒",
  guard: "守り",
  clarity: "明鏡",
  anchor: "不動",
  thorns: "棘",
  lucky: "幸運",
  flight: "浮遊",
  force: "剛力",
  sustain: "抗毒",
  aim: "器用",
} as const;
export type Seal = keyof typeof SEALS;
export const SEAL_TEXT: Record<Seal, string> = {
  reach: "前方2マスを貫いて攻撃する。",
  sweep: "正面と左右斜め前を同時に攻撃する。",
  drain: "近接で実際に奪ったHPの1/4を吸収する（最低1）。",
  butcher: "近接で倒すと、通常の戦利品抽選に先立ち35%で肉にする。",
  undead: "アンデッドへの近接ダメージが2倍。",
  excavate: "正面の壁を1マス掘る。外壁と封じられた部屋は掘れない。",
  reflect: "射撃と炎の息のダメージを半減し、残りを撃ち返す。",
  ward: "腐食や錆びの罠でも強化値が落ちない。",
  sturdy: "HP満タンなら致命傷を受けても1残る。",
  shelter: "炎の息のダメージを1/4にする。",
  quick: "近接命中時、15%で次の行動が速くなる。",
  true: "近接攻撃が必ず命中する。",
  harvest: "見つけた罠の上に安全に乗り、「回収」で設置具として持ち帰れる。",
  quiet: "足音を消して敵に気づかれにくくなる。",
  hunger: "満腹度の減りを半分にする。",
  seek: "歩くたび半径2マスの罠を発見する。",
  thrower: "矢・投具の威力が5上がる。",
  venom: "命中した敵に3ターン、毎ターン4ダメージを与える。",
  guard: "近接攻撃のダメージを2減らす（最低1）。",
  clarity: "混乱と眠り、目くらましを防ぐ。",
  force: "装着中は攻撃力が3上がる。",
  sustain: "毒で力が下がらない。",
  aim: "近接と投射の命中率を15ポイント上げる。",
  anchor: "吹き飛ばしと引き寄せを防ぐ。",
  thorns: "近接で受けたダメージの1/3を返す（最低1）。",
  lucky: "魔物の戦利品が出る確率が10ポイント上がる。",
  flight: "足元の罠を踏まずに通れる。",
};

export function bears(item: Pick<ItemProperties, "seal" | "etched" | "inlays"> | undefined, seal: Seal) {
  return item?.seal === seal || item?.etched === seal || !!item?.inlays?.includes(seal);
}

export function wearing(
  state: { equipment: Equipment; inventory: InventoryItem[]; journey?: { accessory?: string } },
  seal: Seal,
) {
  if (bears(state.equipment.weapon, seal) || bears(state.equipment.armor, seal)) return true;
  const id = state.journey?.accessory;
  return (
    !!id &&
    bears(
      state.inventory.find((i) => i.id === id),
      seal,
    )
  );
}

export function sealsFor(category: string, group?: string): Seal[] {
  if (group === "accessory")
    return [
      "harvest",
      "quiet",
      "hunger",
      "seek",
      "thrower",
      "clarity",
      "anchor",
      "lucky",
      "flight",
      "ward",
      "force",
      "sustain",
      "aim",
      "guard",
    ];
  if (category === "weapon") return ["reach", "sweep", "drain", "butcher", "undead", "excavate", "quick", "true", "venom"];
  if (category === "armor")
    return ["reflect", "ward", "sturdy", "shelter", "guard", "clarity", "anchor", "thorns", "flight", "hunger"];
  return category === "ammo" ? ["venom"] : [];
}
