import type { Element } from "./elements";
import type { ContentPack } from "./types";

// Only the 0.20 portion of a saved adventure uses this retired order and vocabulary.
const ring = ["fire", "grass", "earth", "storm", "water"];
export const roomsName = (e:string) => "火草土雷水"[ring.indexOf(e)];
export function roomsRatio(a?:string, b?:string) {
  if (!a || !b) return 1;
  return [1, 2, 2/3, 1.5, 0.5][(ring.indexOf(b)-ring.indexOf(a)+5)%5];
}

export function beforePhases(pack: ContentPack): ContentPack {
  const previous = (key: Element) => (key==="wood" ? "grass" : key==="metal" ? "storm" : key) as Element;
  const entities = pack.entities.map(e => {
    if (e.monster?.element) return {...e, monster:{...e.monster,element:previous(e.monster.element)}};
    if (!e.item?.element) return e;
    const item = {...e.item,element:previous(e.item.element)};
    if (e.id==="item-243") item.description="大樹の根元で芽吹いた、若葉の香りがする石。 高値で売るか、砕いて草の力を放つ。";
    if (e.id==="item-246") item.description="稲妻の枝を封じた、かすかに鳴る結晶。 高値で売るか、砕いて雷の力を放つ。";
    return {...e, name:e.id==="item-246" ? "雷鳴の黄玉" : e.name, item};
  });
  return {...pack,entities};
}
