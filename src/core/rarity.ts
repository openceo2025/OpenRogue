import type { FloorDefinition, ScenarioDefinition } from "./types";

/** Expected share of a single random floor-item draw over the whole itinerary.
 * Fixed placements, enemy loot, sales and optional rewards use separate rules.
 * Do not give never-drawn items the highest rarity just because their numerator is zero. */
const memo = new WeakMap<ScenarioDefinition, Map<string, number>>();
export function shares(s: ScenarioDefinition) {
  const cached = memo.get(s);
  if (cached) return cached;
  let total = 0;
  const counts = new Map<string, number>();
  for (const f of s.floors) {
    const weight = f.itemSpawns.reduce((n, x) => n + x.weight, 0);
    if (!weight || !f.items) continue;
    total += f.items;
    for (const x of f.itemSpawns) {
      counts.set(x.definitionId, (counts.get(x.definitionId) ?? 0) + (f.items * x.weight) / weight);
    }
  }
  for (const [id, n] of counts) counts.set(id, (n * 100) / total);
  memo.set(s, counts);
  return counts;
}
export function localShare(f: FloorDefinition, id: string) {
  if (!f.items) return 0;
  let total = 0,
    weight = 0;
  for (const e of f.itemSpawns) {
    total += e.weight;
    if (e.definitionId === id) weight += e.weight;
  }
  return total ? (weight * 100) / total : 0;
}
export const rankFor = (percent: number) =>
  percent <= 0 ? 0 : percent <= 0.08 ? 5 : percent <= 0.2 ? 4 : percent <= 0.4 ? 3 : percent <= 1 ? 2 : 1;
export const percentage = (percent: number) =>
  percent > 0 && percent < 0.001 ? "0.001%未満" : Number(percent.toFixed(3)) + "%";
export function rarity(s: ScenarioDefinition, id: string) {
  const percent = shares(s).get(id) ?? 0;
  const rank = rankFor(percent);
  const label = ["通常抽選なし", "普通", "少なめ", "珍品", "希少", "極稀"][rank];
  return { percent, rank, label: rank ? "★" + rank + " " + label : label };
}
