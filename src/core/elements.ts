// The legacy key "wind" describes the airborne element. All spreadsheet keys stay stable.
export const ELEMENTS = {
  fire: "火",
  grass: "草",
  water: "水",
  earth: "土",
  storm: "雷",
  wind: "飛",
  holy: "聖",
  shadow: "闇",
  ice: "氷",
} as const;
export type Element = keyof typeof ELEMENTS;
export const ELEMENT_KEYS = Object.keys(ELEMENTS) as Element[];

/** Every element has one ordinary advantage, one decisive one and the exact reverse on defense. */
export const EDGES: Record<Element, { double: Element; quad: Element; why: string; decisive: string }> = {
  fire: { double: "grass", quad: "ice", why: "火が草を焼く", decisive: "火が氷を溶かす" },
  grass: { double: "water", quad: "holy", why: "草が水を吸う", decisive: "草が聖なる光を養分に変える" },
  water: { double: "fire", quad: "earth", why: "水が火を消す", decisive: "水が大地を削る" },
  earth: { double: "holy", quad: "storm", why: "土煙が光を遮る", decisive: "大地に雷が逃げる" },
  storm: { double: "shadow", quad: "wind", why: "閃光が闇を裂く", decisive: "雷が空の獲物を撃ち落とす" },
  wind: { double: "earth", quad: "grass", why: "飛べば地割れを越えられる", decisive: "翼の風が草をなぎ倒す" },
  holy: { double: "ice", quad: "shadow", why: "陽光で氷が解ける", decisive: "聖なる光が闇を払う" },
  shadow: { double: "wind", quad: "fire", why: "闇が飛行の目印を隠す", decisive: "深い闇が火を呑み込む" },
  ice: { double: "storm", quad: "water", why: "氷の膜が電気を通しにくくする", decisive: "氷が水の流れを凍らせる" },
};

export function matchup(attack?: Element, defense?: Element): number {
  if (!attack || !defense) return 1;
  if (attack === defense) return 0.5;
  if (EDGES[attack].quad === defense) return 4;
  if (EDGES[defense].quad === attack) return 0.25;
  if (EDGES[attack].double === defense) return 2;
  if (EDGES[defense].double === attack) return 0.5;
  return 1;
}
export const factor = (n: number) => (n === 0.25 ? "¼" : n === 0.5 ? "½" : String(n));
export function relations(element: Element, defense = false) {
  const label = (n: number) =>
    ELEMENT_KEYS.filter((b) => b !== element && matchup(element, b) === n)
      .map((k) => ELEMENTS[k])
      .join("・");
  return defense
    ? "被ダメージ　" +
        label(4) +
        "¼倍、" +
        label(2) +
        "と同属性は半減。" +
        label(0.5) +
        "2倍、" +
        label(0.25) +
        "4倍に注意。"
    : "攻撃　" + label(4) + "4倍、" + label(2) + "2倍。" + label(0.5) + "と同属性は半減、" + label(0.25) + "¼倍。";
}
