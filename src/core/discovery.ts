import type { ContentCatalog } from "./content";
import type { Monster } from "./adventure";
import type { ItemProperties, InventoryItem, EntityInstance } from "./types";
import type { SerializableGameState } from "./gameProtocol";
import { createRandomState, deriveSeed, drawRandomInt } from "./seededRandom";

/** The editor, effects, inspection and book reader share the same choice keys. */
import { ELEMENTS, type Element, matchup, relations } from "./elements";
export { ELEMENTS, type Element } from "./elements";
export const VFX = {
  scan: "探知の波紋",
  atlas: "星の地図",
  bolt: "稲妻",
  nova: "光の爆発",
  ember: "火の粉",
  frost: "氷の結晶",
  breeze: "つむじ風",
  sleep: "眠りの月",
  haste: "加速の矢印",
  slow: "砂時計",
  confusion: "惑いの渦",
  seal: "封印の鎖",
  quake: "地割れ",
  tide: "押し波",
  heal: "回復の光",
  blessing: "祝福の柱",
  warp: "転移の門",
  sight: "鑑定の瞳",
} as const;
export type Visual = keyof typeof VFX;
export const BAGS = {
  keep: "保存",
  identify: "識別",
  change: "変化",
  heal: "回復",
  arrows: "矢の補充",
  sort: "自動整理",
  forge: "鍛錬",
  recharge: "魔力充填",
  copy: "複製",
  meal: "糧食",
  master: "大鍛錬",
} as const;
export type BagPower = keyof typeof BAGS;
export const BAG_DETAILS: Record<BagPower, string> = {
  keep: "道具をそのまま保管する。",
  identify: "入れた未識別品の正体を明かす。同じ種類も判明する。",
  change: "入れた道具が別の道具に変わる。元には戻せない。鍵と袋は対象外。",
  heal: "道具を入れるとHPを30回復する。HP満タンなら回数は減らない。",
  arrows: "矢や投具の束に5本足す。最大99本。",
  sort: "同種の矢をまとめ、中身を種類と強さで整理する。",
  forge: "入れた武器か盾を強化する（＋1）。",
  recharge: "回数のある杖の残りを2回増やす。最大99回。",
  copy: "空きが2枠以上なら草・薬・巻物・食料のいずれかをもう1個作る。",
  meal: "道具を入れると満腹度を20回復する。満腹なら回数は減らない。",
  master: "入れた武器か盾を強化する（＋2）。",
};
export function needsFuel(power?: BagPower) {
  return !!power && power !== "keep" && power !== "sort" && power !== "identify";
}

export function affinity(element?: Element, monster?: Pick<Monster, "weak" | "resist" | "element">, shield?: Element) {
  if (!element) return 1;
  if (monster?.resist === element) return .5;
  if (monster?.weak === element) return 1.5;
  if (monster?.weak || monster?.resist) return 1;
  return matchup(element, monster?.element ?? shield);
}
export const elementalDamage = (amount: number, ratio: number) => (amount > 0 ? Math.max(1, Math.floor(amount * ratio)) : 0);

export function holyWater(item: ItemProperties) {
  return item.category === "herb" && item.purify === true && item.effect?.type === "heal";
}

export function monsterTraits(m?: Pick<Monster, "element" | "weak" | "resist" | "undead">) {
  return [
    m?.undead && "アンデッド（聖水で浄化）",
    m?.element && ELEMENTS[m.element] + "属性" + (m.weak || m.resist ? "" : " " + relations(m.element,true)),
    m?.weak && "弱点 " + ELEMENTS[m.weak],
    m?.resist && "耐性 " + ELEMENTS[m.resist],
  ]
    .filter(Boolean)
    .join(" ・ ");
}

interface Appearance {
  name: string;
  artKey: string;
}
type Physical = InventoryItem | EntityInstance;

/** Shuffle each family separately. Discovery must not advance floor, combat or drop randomness. */
export class Discoveries {
  private looks = new Map<string, Appearance>();
  constructor(
    private catalog: ContentCatalog,
    seed: number,
    enabled?: boolean,
  ) {
    if (!enabled) return;
    const pools = new Map<string, { id: string; look: Appearance }[]>();
    for (const row of catalog.pack.entities) {
      if (!row.item?.alias) continue;
      const kind = row.item.group ?? row.item.category;
      const pool = pools.get(kind) ?? [];
      pool.push({ id: row.id, look: { name: row.item.alias, artKey: row.artKey } });
      pools.set(kind, pool);
    }
    for (const [group, pool] of pools) {
      let salt = 9001;
      for (const ch of group) salt = (salt * 31 + ch.charCodeAt(0)) >>> 0;
      let stream = createRandomState(deriveSeed(seed, salt));
      const names = new Set<string>();
      const looks = pool.map(({ look }) => {
        let name = look.name;
        for (let i = 2; names.has(name); i++) name = look.name + "・" + i;
        names.add(name);
        return { ...look, name: "？" + name };
      });
      for (let i = looks.length - 1; i > 0; i--) {
        const { state, value } = drawRandomInt(stream, i + 1);
        stream = state;
        [looks[i], looks[value]] = [looks[value], looks[i]];
      }
      pool.forEach(({ id }, i) => this.looks.set(id, looks[i]));
    }
  }

  appearance(state: SerializableGameState, id: string) {
    if (!this.looks.has(id) || state.identified?.includes(id)) return;
    const look = this.looks.get(id)!;
    const name = state.nicknames?.[id];
    return name ? { ...look, name: "？" + name } : look;
  }

  private updateCopies(state: SerializableGameState, id: string, look: Appearance) {
    const update = (item: Physical) => {
      if (item.definitionId === id) Object.assign(item, look);
      const props = "position" in item ? item.item : item;
      props?.contents?.forEach(update);
    };
    state.entities.forEach(update);
    state.inventory.forEach(update);
    if (state.journey?.stolen) update(state.journey.stolen.item);
    if (state.journey?.hand) update(state.journey.hand);
  }

  private forgetName(state: SerializableGameState, id: string) {
    if (!state.nicknames) return;
    delete state.nicknames[id];
    if (!Object.keys(state.nicknames).length) delete state.nicknames;
  }

  nameItem(state: SerializableGameState, id: string, name: string) {
    if (!this.appearance(state,id) || (state.nicknames?.[id] ?? "") === name) return false;
    if (name) (state.nicknames ??= {})[id] = name;
    else this.forgetName(state,id);
    this.updateCopies(state,id,this.appearance(state,id)!);
    return true;
  }

  /** Keep the spell and price on the authoritative item. A snapshot contains only usable hints. */
  mask(state: SerializableGameState, item: Physical) {
    const onFloor = "position" in item;
    const data = onFloor ? item.item : item;
    if (!data) return;
    const appearance = this.appearance(state, item.definitionId);
    if (appearance) {
      Object.assign(item, appearance);
      const masked: ItemProperties = { category: data.category, group: data.group, unknown: true, price: data.price };
      if (state.nicknames?.[item.definitionId]) masked.alias = this.looks.get(item.definitionId)?.name;
      if (onFloor) item.item = masked;
      else {
        const { id, definitionId, plus } = item;
        for (const key of Object.keys(item)) Reflect.deleteProperty(item, key);
        Object.assign(item, { id, definitionId, plus, ...appearance, ...masked });
      }
    } else for (const held of data.contents ?? []) this.mask(state, held);
  }

  /** Names and art are also used by messages, including theft, storage and drops. */
  learn(state: SerializableGameState, id: string) {
    const alias = this.appearance(state, id);
    const row = this.catalog.entities.get(id);
    if (!alias || !row?.item) return;
    (state.identified ??= []).push(id);
    this.updateCopies(state,id,{name:row.name,artKey:row.artKey});
    this.forgetName(state,id);
    return { from: alias.name, to: row.name, artKey: row.artKey };
  }
}
