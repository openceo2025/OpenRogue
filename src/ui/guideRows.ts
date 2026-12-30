import { monsterTraits, VFX } from "../core/discovery";
import { ABILITIES, GROUPS, HAZARDS, ROLES, TRAITS, promotionLevel } from "../core/adventure";
import { idOf, resolveName } from "../core/expedition";
import { rarity, percentage } from "../core/rarity";
import { describeItem, itemCategoryLabel } from "../core/itemText";
import type { ContentCatalog } from "../core/content";
import type { Score } from "../core/score";
import type { ArtRole } from "./art";

export const SHELVES = {
  item: "道具",
  enemy: "魔物",
  player: "冒険者・友人",
  trap: "罠",
  scenario: "物語",
  map: "地図",
  tile: "タイル",
  music: "楽曲",
  sound: "効果音",
};
export type Shelf = keyof typeof SHELVES;

export interface GuideEntry {
  no: string;
  name: string;
  group: string;
  facts: string[];
  sources?: string[];
  role?: ArtRole;
  artKey?: string;
  score?: Score;
}

const slot = (row: { id: string }) => row.id.slice(-3);
const waveNames = { sine: "正弦波", triangle: "三角波", square: "矩形波", sawtooth: "のこぎり波" };

/** Show a real alternative when an item has no weighted ground spawn. A shop or
 * cache is an opportunity, while the named enemy still has to roll its drop. */
function itemSources(c:ContentCatalog, scenarioId:string) {
  const sources=new Map<string,Map<string,string>>();
  function add(id:string|undefined, source:string, hint:string) {
    if (!id) return;
    const row=sources.get(id) ?? new Map<string,string>();
    if (!row.has(source)) row.set(source,hint);
    sources.set(id,row);
  }
  for (const actor of c.entities.values()) {
    if (actor.person?.role !== "hero" || actor.person.rank!==1) continue;
    const initial="初期装備 · "+(actor.person.job ?? actor.name);
    add(actor.weaponId,"start",initial);
    add(actor.armorId,"start",initial);
    if (actor.person.gift) add(idOf("item",actor.person.gift),"start","持参 · "+(actor.person.job ?? actor.name));
  }
  c.scenarios.get(scenarioId)?.floors.forEach((f,i)=>{
    const floor=(i+1)+"F";
    if (f.shop) {
      const seller=c.entities.get(idOf("player",f.shop))?.person;
      const stock=f.wares ?? [...seller?.stock??[],...(seller?.special?[seller.special]:[])];
      for (const no of stock) add(idOf("item",no),"shop",floor+" 店");
    }
    if (f.prize) add(idOf("item",f.prize),"reward",floor+(f.vault?" 宝物庫":" 宝箱"));
    const foes=new Set<string>();
    if (f.enemies || f.spawnTurns) for (const e of f.enemySpawns) foes.add(e.definitionId);
    if (f.boss) foes.add(idOf("enemy",f.boss));
    const map=c.maps.get(f.mapId);
    if (map?.kind==="fixed") for (const obj of map.placements) {
      if (obj.definitionId.startsWith("item-")) add(obj.definitionId,"fixed",floor+" 固定");
      if (!f.peace && obj.definitionId.startsWith("enemy-")) foes.add(obj.definitionId);
    }
    for (const id of foes) {
      const foe=c.entities.get(id);
      if (foe?.drop && (f.dropRate ?? foe.drop.chance)>0) add(foe.drop.itemId,"enemy",foe.name+"の戦利品");
    }
  });
  return (id:string) => ["shop","reward","start","fixed","enemy"]
    .map(k=>sources.get(id)?.get(k)).filter((entry):entry is string=>!!entry);
}

/** Rebuild just one shelf from the same effective records the engine is playing. */
export function guideRows(c: ContentCatalog, kind: Shelf): GuideEntry[] {
  const { pack } = c;
  const main=c.scenarios.get("scenario-004") ?? c.scenarios.get(pack.entryScenarioId);
  const origins=kind==="item" && main ? itemSources(c,main.id) : undefined;
  const nameOf = (id: string) => c.entities.get(id)?.name ?? id;
  const rows = (): GuideEntry[] => {
    switch (kind) {
      case "map":
        return pack.maps.map((m) => ({
          no: slot(m),
          name: m.name,
          group: m.kind === "fixed" ? "固定マップ" : "自動生成",
          facts: [
            m.width + " × " + m.height + " マス",
            m.kind === "rooms" ? "部屋数の目標　" + m.rooms : "初期配置　" + m.placements.length + "件",
          ],
        }));
      case "tile":
        return pack.tiles.map((t) => ({
          no: slot(t),
          name: t.name,
          group: t.blocks ? "通行不可" : "通行可",
          artKey: t.artKey,
          role: "tile",
          facts: [t.blocks ? "視線と移動を遮ります。" : "この地形の上を歩けます。"],
        }));
      case "scenario":
        return pack.scenarios.map((s) => ({
          no: slot(s),
          name: s.name,
          group: s.listed || s.id === pack.entryScenarioId ? "おすすめ" : "短編・ほか",
          facts: [
            s.floors.length + "階　" + (s.floors[0]?.court ? "職業を選択" : nameOf(s.playerDefinitionId)),
            s.objective,
          ],
        }));
      case "trap":
        return (pack.traps ?? []).map((t) => ({
          no: slot(t),
          name: t.name,
          group: HAZARDS[t.hazard],
          facts: ["効果量　" + t.amount + (t.sound ? "　効果音 #" + String(t.sound).padStart(3, "0") : "")],
        }));
      case "sound":
        return (pack.sounds ?? []).map((t) => ({
          no: slot(t),
          name: t.name,
          group: waveNames[t.wave],
          facts: [t.from + " Hz → " + t.to + " Hz　" + t.ms + " ミリ秒"],
        }));
      case "music":
        return (pack.music ?? []).map((t) => ({
          no: slot(t),
          name: t.name,
          group: t.score.bpm < 100 ? "ゆったり" : t.score.bpm < 140 ? "中速" : "速い",
          facts: [t.score.bpm + " BPM　" + t.score.bars + " 小節"],
          score: t.score,
        }));
      default:
        return pack.entities
          .filter((e) => e.kind === kind)
          .map((e) => {
            const { stats, person: p, monster: m, item: i } = e;
            const facts: string[] = [];
            let group: string = SHELVES[kind];
            let name = e.name;
            if (i) {
              group = i.group ? GROUPS[i.group] : itemCategoryLabel(i.category);
              name = resolveName(c, e);
              if (i.price) facts.push(i.price + " G" + (i.charges ? "　使用 " + i.charges + "回" : ""));
              if(i.group==="treasure" && i.price)facts.push("売値 "+Math.floor(i.price/2)+" G");
              if(main) {
                const r=rarity(main,e.id);
                facts.push(r.label+"　"+percentage(r.percent)+"　"+main.name+"の床抽選1個あたり。固定配置・店・宝箱・戦利品を除く。");
              }
              facts.push(...describeItem({ ...i, name }));
              if (i.alias) facts.push("未識別の冒険では仮名で登場");
              if (i.visual) facts.push("演出　"+VFX[i.visual]);
              if (e.name.includes("{enemy}")) facts.push("元の魔物の番号を道具ごとに記憶します。");
            }
            if (stats)
              facts.push((m ? "基本 " : "") + "HP " + stats.maxHp + "　攻 " + stats.attack + "　守 " + stats.defense);
            if (p) {
              group = ROLES[p.role];
              const sex = p.sex ? (p.sex === "female" ? "女" : "男") : "";
              facts.unshift([p.job, sex, "段階 " + p.rank].filter(Boolean).join("　"));
              if (p.trait) facts.push(TRAITS[p.trait] + " ＋" + (p.bonus ?? 1));
              if (p.lockpick) facts.push("解錠　宝箱も宝物庫の扉も鍵を使わず開けられます。");
              if (p.next) facts.push("Lv." + promotionLevel(p) + " → " + nameOf(idOf("player", p.next)));
              if (p.speech) facts.push(p.speech);
            }
            if (m) {
              group = { line: "系統種", single: "独立種", unique: "固有種" }[m.type];
              facts.unshift(m.family + (m.type === "line" ? "　段階 " + m.rank : "") + "　経験値 " + (e.exp ?? 0));
              const attributes=monsterTraits(m);
              if (attributes) facts.push(attributes);
              if (m.ability) facts.push("特技　" + ABILITIES[m.ability] + "　効果量 " + m.power);
              if (e.drop) facts.push("戦利品　" + nameOf(e.drop.itemId).replaceAll("{enemy}", () => e.name));
            }
            const sources=origins?.(e.id);
            if (sources?.length) facts.push("入手先の例　"+sources.join(" ／ "));
            return { no: slot(e), name, group, facts, artKey: e.artKey, role: e.kind, ...(sources && {sources}) };
          });
    }
  };
  return rows()
    .filter((row) => /^\d{3}$/.test(row.no))
    .sort((a, b) => Number(a.no) - Number(b.no));
}

export function matchesEntry(entry: GuideEntry, term: string) {
  const q = term.trim().normalize("NFKC").toLowerCase();
  if (/^#?\d+$/.test(q)) return Number(entry.no) === Number(q.replace("#", ""));
  return [entry.name, entry.group, ...entry.facts].join(" ").normalize("NFKC").toLowerCase().includes(q);
}
