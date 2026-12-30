/** Clockwise from the top: fire, earth, metal, water, wood.
 * Attack along the star for ×2 or counterclockwise along the rim for ×1.5. */
export const ELEMENTS = {
  fire: "火",
  earth: "土",
  metal: "金",
  water: "水",
  wood: "木",
} as const;
export type Element = keyof typeof ELEMENTS;
export const ELEMENT_KEYS = Object.keys(ELEMENTS) as Element[];

export const EDGES: Record<Element, { double: Element; boost: Element; why: string; secondary: string }> = {
  fire: { double: "metal", boost: "wood", why: "火が金属を溶かす", secondary: "火が木を燃やす" },
  earth: { double: "water", boost: "fire", why: "土が水をせき止める", secondary: "土が火を覆う" },
  metal: { double: "wood", boost: "earth", why: "金属の刃が木を切る", secondary: "鋤が土を掘り起こす" },
  water: { double: "fire", boost: "metal", why: "水が火を消す", secondary: "水が金属をさびさせる" },
  wood: { double: "earth", boost: "water", why: "木の根が土を割る", secondary: "木が水を吸う" },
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
