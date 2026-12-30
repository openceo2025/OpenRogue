import { PATTERNS, SEALS, quarry, seals, techniques, weaponReach, type Seal } from "../core/armory";
import { BAGS, type BagPower } from "../core/discovery";
import { EFFECT_RULES } from "../core/itemRules";
import { ELEMENTS } from "../core/elements";
import { VERBS, type Verb } from "../core/adventure";
import type { ItemProperties } from "../core/types";
import { escapeHtml as h } from "./html";

// The same tiny emblems travel from the recipe to the finished item and the shop.
const marks: Record<Seal,string> = {
  reach:"M10 18V2m-4 5 4-5 4 5M4 13l6-5 6 5",
  sweep:"M2 12Q10 1 18 12M14 11l4 1-1-5M10 18V8",
  drain:"M10 2Q16 10 16 13a6 6 0 1 1-12 0Q4 10 10 2ZM7 13q0 2 2 2",
  butcher:"M8 11 5 14q-4-1-3 2 0 1 2 1 1 4 3 0l3-4M7 10C4 3 15-1 18 6s-4 13-11 4Z",
  undead:"M5 12C-1 1 21-2 16 12l-2 1v4H7v-4ZM7 9h1m4 0h1M10 17v-2",
  excavate:"M2 9Q9-3 18 10L10 6 2 9ZM10 6 5 18",
  reflect:"M3 16h14M3 5l7 9 7-9m-5 0h5v5",
  ward:"M10 2 3 5q0 10 7 13 7-3 7-13ZM7 10l2 2 4-5",
  sturdy:"M2 9h4l3-6 3 14 2-8h4",
  shelter:"M2 10a8 8 0 0 1 16 0ZM10 3v13q-1 4-4 0",
  quick:"m4 4 6 6-6 6m6-12 6 6-6 6",
  true:"M10 2v4m0 8v4M2 10h4m8 0h4M10 4a6 6 0 1 0 .01 0M10 10h.1",
  harvest:"M2 11v6h16v-6m-4 2V5m-4 4 4-4 4 4M4 6l3 4",
  quiet:"M2 8h4l5-5v14l-5-5H2ZM14 8l4 4m0-4-4 4",
  hunger:"M5 16C-1 3 12 7 17 2c-1 12-3 16-12 14ZM3 18 12 10",
  seek:"M3 8a6 6 0 1 0 12 0 6 6 0 1 0-12 0m10 5 5 5",
  thrower:"M2 13Q7 0 17 9l-4 1m4-1-1-5M5 17h10",
  venom:"M7 2h6M8 3v5L3 16q0 2 2 2h10q3 0 2-2l-5-8V3M6 12h8",
  guard:"M10 2 3 5q0 10 7 13 7-3 7-13ZM10 3v14",
  clarity:"M2 10Q10-2 18 10 10 22 2 10ZM7 10a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
  anchor:"M10 7V18M6 9h8M3 12q7 12 14 0M7 4a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
  thorns:"M3 17l1-9 3 2 3-8 3 8 3-2 1 9Z",
  lucky:"M10 9Q1 3 8 2l2 2 2-2q7 1-2 7ZM9 10q-6-9-7-2l2 2-2 2q1 7 7-2Zm2 0q6-9 7-2l-2 2 2 2q-1 7-7-2ZM10 10v8",
  flight:"M3 17Q3 6 18 3l-3 6-6 1 4 2-7 4Z",
  force:"M4 3l13 14M3 7l5-5m4 16 6-6M2 5l3-3m10 16 3-3",
  sustain:"M7 3h6v4h4v6h-4v4H7v-4H3V7h4Z",
  aim:"M4 3q20 4 0 14L8 10ZM3 10h15",
};
const spells: Record<Verb,string> = {
  damage:marks.thorns, heal:marks.sustain, haste:marks.quick, sleep:"M3 4h9l-9 9h9m0-4h6l-6 7h6",
  slow:"M4 3h12Q16 8 10 10q6 2 6 7H4q0-5 6-7Q4 8 4 3ZM7 6h6",
  confuse:"M4 16Q-2 3 10 3a7 7 0 1 1-6 9C2 6 13 4 13 10q0 4-5 1",
  paralyze:"M11 2 4 11h6l-1 7 7-10h-6Z", push:marks.thrower, pull:marks.harvest, detect:marks.seek,
  siphon:marks.drain, butcher:marks.butcher, dig:marks.excavate, blind:marks.clarity, silence:marks.quiet,
  dismiss:marks.ward, shape:marks.undead, curse:marks.undead, slayer:marks.true, cleanse:marks.sustain,
  unlock:"M3 17l8-8M5 15l3 3m0-6 2 2M10 6a4 4 0 1 0 8 0 4 4 0 1 0-8 0",
  swap:"M2 6h15l-4-4m5 12H3l4 4",
  warp:"M8 2h4v5m5 0 1 4-5 4M7 18q-9-4-2-12m4 8c8 1 5-9 0-5q-2 2 1 3",
  lure:"M8 13V5l9-3v10M8 5l9-3M8 14a3 3 0 1 1-3-3h3ZM17 12a3 3 0 1 1-3-3h3Z",
  trap:"M2 9l4 7h8l4-7M6 16V5L3 8m3-3 3 3m5 8V5l-3 3m3-3 3 3",
  reveal:"M2 5l5-2 6 2 5-2v12l-5 2-6-2-5 2ZM7 3v12m6-10v12",
  eat:"M4 7q2-3 6-1 4-2 6 1c4 4-1 13-6 10C5 20 0 11 4 7ZM10 6l3-4",
  dread:"M3 17V9a7 7 0 1 1 14 0v8l-4-2-3 3-3-3ZM7 8v2m6-2v2",
  morph:"M4 5q6-6 12 0l1-3v5h-5M16 15q-6 6-12 0l-1 3v-5h5",
  banish:"M2 10a8 8 0 1 1 16 0 8 8 0 1 1-16 0M4 4l12 12",
  findFood: marks.hunger, sense:marks.clarity,
  alarm:"M3 14l2-3V8a5 5 0 0 1 10 0v3l2 3ZM8 17h4M2 7l1-3m15 3-1-3",
  summon:"M2 10a8 8 0 1 0 16 0 8 8 0 1 0-16 0M10 5l4 9H6Z",
  sober:"M2 12l6-6 3 3-6 6Zm7 3 6-6 3 3-6 6ZM10 2v2m6 0-2 2",
  confuseTouch:marks.force, proof:marks.ward,
  recharge:"M4 5h12v12H4ZM8 2h4M7 11h6m-3-3v6",
  enchant:"M3 17l4-4m-3-3 6 6m-4-4L14 3l4-1-1 4-9 8",
  fortify:marks.guard, dispel:marks.sweep,
  light:"M6 10a4 4 0 1 0 8 0 4 4 0 1 0-8 0m4-6V1m0 15v3M1 10h3m12 0h3M4 4l1 1m10 10 1 1M4 16l1-1m10-10 1-1",
  amnesia:"M3 5l4-2 6 2 4-2v12l-4 2-6-2-4 2ZM2 2l16 16",
  sanctuary:"M2 17h16M4 16v-6a6 6 0 0 1 12 0v6m-6-8v6m-2-4h4",
  blank:"M4 2h9l3 3v13H4ZM12 2v4h4", findMagic:marks.seek,
  weaken:"M10 2v14m-5-5 5 5 5-5", grow:"M10 18V4M5 9l5-5 5 5",
};
const containers: Record<BagPower,string> = {
  keep:"M2 6l8-4 8 4v8l-8 4-8-4ZM2 6l8 4 8-4m-8 4v8",
  identify:marks.seek, change:spells.morph, heal:marks.sustain, arrows:marks.aim,
  sort:"M4 3v14l-2-3m2 3 3-3M9 5h8m-8 5h6m-6 5h4",
  forge:spells.enchant, recharge:spells.recharge,
  copy:"M7 7h10v10H7ZM4 13H2V2h10v2", meal:spells.eat, master:marks.force,
};
const effects = {
  attackUp:marks.force, weaponUp:spells.enchant, defenseUp:marks.guard, armorUp:spells.fortify,
  maxHpUp:spells.recharge, blast:marks.thorns, teleport:spells.warp, food:spells.eat, identify:marks.seek,
  fuse:"M3 17l7-7 7 7M10 10V2M6 6l4-4 4 4", heal:spells.heal, sleep:spells.sleep, reveal:spells.reveal,
  confuse:spells.confuse, paralyze:spells.paralyze, haste:spells.haste, slow:spells.slow,
};
const shapes = {
  fan:marks.sweep, spear:marks.reach,
  twin:"M10 2v16M6 6l4-4 4 4m-8 8 4 4 4-4",
  circle:"M10 2a8 8 0 1 0 8 8m-7-8-3 3m3-3L8 1M10 9v2",
};
const star = "M10 2l2.4 5.3 5.6.6-4.2 4.1 1.1 5.5L10 15l-5 2.5 1-5.5-4-4.1 5.6-.6Z";
function icon(d: string) {
  return `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${d}"/></svg>`;
}

export function stars(rank: number): string {
  return rank ? `<span class="star-run rank-${rank}" aria-label="レア度 星${rank}">${icon(star).repeat(rank)}</span>`
    : `<span class="star-run rank-0" title="通常抽選なし" aria-label="通常抽選なし">${icon(star)}</span>`;
}

export function sigils(item: ItemProperties): string {
  if (item.unknown) return "";
  const parts: string[] = [];
  const add = (label:string, d:string, kind = "seal") => parts.push(
    `<span class="sigil ${kind}" role="img" title="${h(label)}" aria-label="${h(label)}">${icon(d)}</span>`);
  if (item.element) {
    const name = ELEMENTS[item.element];
    parts.push(`<span class="sigil element ${item.element}" title="${name}属性" aria-label="${name}属性">${name}</span>`);
  }
  if (item.category==="weapon") {
    for (const shape of weaponReach(item)) if (shape!=="point") add(PATTERNS[shape], shapes[shape], "shape");
    if (item.critical) add("会心＋"+item.critical+"%", star, "crit");
    for (const id of quarry(item)) add("種族特効 "+id, marks.true, "crit");
  }
  for (const seal of seals(item)) {
    if (item.category==="weapon" && (seal==="reach" || seal==="sweep")) continue;
    add(SEALS[seal],marks[seal]);
  }
  if (item.imprint) add(SEALS[item.imprint],marks[item.imprint]);
  const effect = item.effect?.type;
  if (effect === "store") {
    const power = item.storage ?? "keep";
    add(BAGS[power],containers[power]);
  } else if (effect && effect !== "invoke" && !item.imprint) {
    add(EFFECT_RULES[effect].label, effects[effect]);
  }
  for (const clause of techniques(item)) {
    add(VERBS[clause.verb]+" "+clause.chance+"%", spells[clause.verb], "magic");
  }
  if (item.cursed) add("呪い",marks.undead,"cursed");
  return parts.length ? '<span class="sigils">' + parts.join("") + '</span>' : "";
}
