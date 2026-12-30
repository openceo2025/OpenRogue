/** Clockwise around the pentagon is the strongest matchup. The inner star
 * points to the other advantage. Every reverse direction is its reciprocal. */
export const ELEMENTS = {
  fire: "火",
  grass: "草",
  earth: "土",
  storm: "雷",
  water: "水",
} as const;
export type Element = keyof typeof ELEMENTS;
export const ELEMENT_KEYS = Object.keys(ELEMENTS) as Element[];

export const EDGES: Record<Element, { double: Element; boost: Element; why: string; secondary: string }> = {
  fire: { double: "grass", boost: "storm", why: "火が草を焼く", secondary: "炎が雷の熱を取り込む" },
  grass: { double: "earth", boost: "water", why: "根が岩を割る", secondary: "草が水を吸う" },
  earth: { double: "storm", boost: "fire", why: "雷が大地に逃げる", secondary: "土が火を覆う" },
  storm: { double: "water", boost: "grass", why: "雷が水面を走る", secondary: "落雷が大樹を裂く" },
  water: { double: "fire", boost: "earth", why: "水が火を消す", secondary: "水が土を削る" },
};

export function matchup(attack?: Element, defense?: Element): number {
  if (!attack || !defense || attack === defense) return 1;
  if (EDGES[attack].double === defense) return 2;
  if (EDGES[defense].double === attack) return 1 / 2;
  return EDGES[attack].boost === defense ? 1.5 : 1 / 1.5;
}

export const factor = (n: number) => (n === 2 / 3 ? "2/3" : n === 1 / 2 ? "1/2" : n === 4 / 3 ? "4/3" : String(n));

export function relations(element: Element, defense = false) {
  const vs = (n: number) =>
    ELEMENTS[ELEMENT_KEYS.find((k) => (defense ? matchup(k, element) : matchup(element, k)) === n)!];
  return (
    (defense ? "被ダメージ　" : "攻撃　") +
    (defense ? [1 / 2, 2 / 3, 1.5, 2] : [2, 1.5, 2 / 3, 1 / 2])
      .map((n) => vs(n) + (defense ? "から" : "に") + factor(n) + "倍")
      .join("、") +
    "。同属性は等倍。"
  );
}
