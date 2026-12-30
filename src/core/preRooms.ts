import type { ContentPack, ItemProperties } from "./types";
import type { Element } from "./elements";
import type { Monster } from "./adventure";

/** Read-only 0.19 compatibility. These retired identifiers are confined to the
 * historical replay interval. No editor, current save or override accepts them. */
const oldNames: Record<string, string> = {
  fire: "火",
  grass: "草",
  water: "水",
  earth: "土",
  storm: "雷",
  wind: "飛",
  holy: "聖",
  shadow: "闇",
  ice: "氷",
};
const edges: Record<string, [string, string]> = {
  fire: ["grass", "ice"],
  grass: ["water", "holy"],
  water: ["fire", "earth"],
  earth: ["holy", "storm"],
  storm: ["shadow", "wind"],
  wind: ["earth", "grass"],
  holy: ["ice", "shadow"],
  shadow: ["wind", "fire"],
  ice: ["storm", "water"],
};
export function previousAffinity(
  attack: string | undefined,
  defender: Monster | undefined,
  shield: string | undefined,
  beforeMarket: boolean,
) {
  if (!attack) return 1;
  if (defender?.resist === attack || (beforeMarket && shield === attack)) return 0.5;
  if (defender?.weak === attack) return 1.5;
  if (beforeMarket || defender?.weak || defender?.resist) return 1;
  const defense = defender?.element ?? shield;
  if (!defense) return 1;
  if (attack === defense) return 0.5;
  if (edges[attack][1] === defense) return 4;
  if (edges[defense][1] === attack) return 0.25;
  if (edges[attack][0] === defense) return 2;
  return edges[defense][0] === attack ? 0.5 : 1;
}

export function previousLabel(attack: string, ratio: number, beforeMarket: boolean) {
  if (beforeMarket)
    return (
      (attack === "fire" ? "炎" : attack === "wind" ? "風" : oldNames[attack]) +
      (ratio === 1 ? "" : ratio > 1 ? "・弱点" : "・軽減")
    );
  return (
    oldNames[attack] +
    (ratio === 1 ? "" : (ratio > 1 ? "・弱点" : "・軽減") + "×" + (ratio === 0.25 ? "¼" : ratio === 0.5 ? "½" : ratio))
  );
}

export const previousWater = (item: ItemProperties) =>
  item.category === "herb" && String(item.element) === "holy" && item.effect?.type === "heal";

const previousMonsters = {
  none: [2, 5, 18, 19, 30, 31, 32, 33, 38, 39, 40, 41, 106, 107, 108, 109, 130, 131, 132, 133, 198, 209, 233, 242, 249],
  wind: [
    3, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 86, 87, 88, 89, 138, 139, 140, 141, 190, 191,
    192, 193, 197, 207, 227, 229, 235, 241,
  ],
  shadow: [
    6, 7, 10, 14, 21, 22, 23, 26, 62, 63, 64, 65, 102, 103, 104, 105, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123,
    124, 125, 150, 151, 152, 153, 154, 155, 156, 157, 158, 159, 160, 161, 201, 204, 213, 217, 219, 223, 226, 230, 234,
    239, 251, 252, 253, 255,
  ],
  ice: [13, 25, 29, 70, 71, 72, 73, 196, 218, 221, 247, 250],
  holy: [162, 163, 164, 165, 174, 175, 176, 177, 200, 206, 238, 240],
};
const previousItems = {
  holy: [19, 22, 28, 41, 47, 55, 70, 75, 83, 91, 146, 170, 248],
  wind: [39, 52, 71, 78, 86, 134, 157, 192, 247],
  none: [43, 50, 58, 59, 67, 173, 185],
  shadow: [48, 54, 62, 73, 77, 144, 161, 249],
  ice: [49, 65, 88, 137, 152, 177, 250],
  water: [131, 132, 151],
};
const oldDetails: Record<number, Partial<ItemProperties>> = {
  91: { description: "アンデッドに投げれば命中時に一撃で浄化する。飲めば傷薬。" },
  134: { description: "読むと術が発動する。一度きり。" },
  137: { program: "use/room/sleep/7", description: "読むと術が発動する。一度きり。" },
  146: { description: "読むと術が発動する。一度きり。" },
  247: {
    program: "use/room/damage/60",
    description: "羽根のように軽く、石の中で雲が流れる。 高値で売るか、砕いて飛の力を放つ。",
  },
  248: {
    program: "use/room/damage/60",
    description: "王冠に嵌めると暁を告げる鐘の音がする。 高値で売るか、砕いて聖の力を放つ。",
  },
  249: {
    program: "use/room/damage/60",
    description: "夜の色が揺らぎ、明かりを吸い取る。 高値で売るか、砕いて闇の力を放つ。",
  },
  250: {
    program: "use/room/damage/60",
    description: "雪解けの春が来ても決して溶けない。 高値で売るか、砕いて氷の力を放つ。",
  },
};

export const revisedSpell = (id: string) => Object.hasOwn(oldDetails, Number(id.slice(-3)));

function changeBack(data: { element?: Element }, no: number, groups: Record<string, number[]>) {
  for (const [element, numbers] of Object.entries(groups))
    if (numbers.includes(no)) {
      if (element === "none") delete data.element;
      else data.element = element as Element;
      return;
    }
}

/** Reverse only the fields changed between the two signed-off distributions.
 * priorCatalog checks the exact fingerprint of the result before using it. */
export function beforeRooms(pack: ContentPack): ContentPack {
  const entities = pack.entities.map((entity) => {
    const no = Number(entity.id.slice(-3));
    if (entity.monster) {
      const monster = { ...entity.monster };
      changeBack(monster, no, previousMonsters);
      return { ...entity, monster };
    }
    if (!entity.item) return entity;
    const item = { ...entity.item, ...oldDetails[no] };
    delete item.purify;
    changeBack(item, no, previousItems);
    return { ...entity, item };
  });
  return { ...pack, entities };
}
