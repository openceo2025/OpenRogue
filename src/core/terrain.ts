import type { FloorDefinition, GameSnapshot, Position, TileDefinition } from "./types";

export const TERRAIN = {
  stairs: "階段", pit: "落とし穴", warp: "転移陣",
  water: "水路", abyss: "奈落", spikes: "とげ床", magma: "マグマ", poison: "毒沼",
};
export const CARRY = { allow: "制限なし", free: "手荷物なし", empty: "手荷物・バッグとも空" };
export type Terrain = keyof typeof TERRAIN;
export type Carry = keyof typeof CARRY;
export type Feature = { tileId: string; at?: Position };
export type Link = { kind: "stairs" | "pit" | "warp"; to: string; carry: Carry };
export interface TileRules {
  blocksThrow?: boolean;
  terrain?: Terrain;
  power?: number;
  toFloor?: string;
  carry?: Carry;
}

export const portals = ["stairs", "pit", "warp"];
export const hazards = ["spikes", "magma", "poison"];
export const isPortal = (kind?: Terrain) => !!kind && portals.includes(kind);
export const isHazard = (kind?: Terrain) => !!kind && hazards.includes(kind);
export const blocksFlight = (tile?: TileDefinition) => tile?.blocksThrow ?? tile?.blocks ?? true;
export const isExit = (tile: TileDefinition | undefined, goal: string) => tile?.id === goal || isPortal(tile?.terrain);

export function linkOf(tile: TileDefinition | undefined, goal: string): Link | undefined {
  if (!tile || !isExit(tile, goal)) return;
  const kind = tile.terrain === "warp" || tile.terrain === "pit" ? tile.terrain : "stairs";
  return {kind, to: tile.toFloor ?? "+1", carry: tile.carry ?? (kind === "stairs" ? "free" : "allow")};
}

/** "by +2" and "to 5" stay literal even in a spreadsheet which converts +2 into a number. */
export function destination(text: string): string | undefined {
  const command = text.trim().toLowerCase();
  if (command === "exit") return command;
  const relative = /^(?:by\s+)?([+-][1-9]\d{0,2})$/.exec(command);
  if (relative && Math.abs(+relative[1]) <= 254) return relative[1];
  const absolute = /^(?:to\s+|=)([1-9]\d{0,2})$/.exec(command);
  if (absolute && +absolute[1] <= 255) return "to " + absolute[1];
}
export const destinationText = (to: string) => /^[+-]/.test(to) ? "by " + to : to;

/** Zero is a deliberate scenario exit. Invalid destinations are never clamped to another floor. */
export function travelTo(to: string, from: number, total: number): number | undefined {
  if (to === "exit" || (to === "+1" && from === total)) return 0;
  const next = to.startsWith("to ") ? +to.slice(3) : from + Number(to);
  if (Number.isInteger(next) && next !== from && next >= 1 && next <= total) return next;
}

export function crossingBlock(link: Link, hand: boolean, bag: number): string | undefined {
  if (link.carry !== "allow" && hand) return "手荷物を置くか、バッグに入れてから進もう。";
  if (link.carry === "empty" && bag) return "ここを通るにはバッグも空にしよう。";
}
export function exitIds(snapshot: Pick<GameSnapshot, "tiles">, goal: string): Set<string> {
  return new Set([goal, ...snapshot.tiles.filter(t => isPortal(t.terrain)).map(t => t.id)]);
}
export function destinationLabel(from: number, to: number): string {
  return !to ? "脱出する" : to < from ? to + "階へ上る" : to === from + 1 ? "降りる" : to + "階へ進む";
}

export function readFeatures(source: string): Feature[] {
  const values = source.split(";").map(v => v.trim());
  if (values.length > 16) throw new Error("追加のタイルは1階につき16マスまでです。");
  return values.map(v => {
    const m = /^([1-9]\d{0,2})(?:@(\d{1,3}),(\d{1,3}))?$/.exec(v);
    if (!m || +m[1] > 255) throw new Error("「246@3,5; 248@6,2」のように番号と座標を書きます。自動生成の部屋には番号だけを書いてください。");
    return {tileId: "tile-" + m[1].padStart(3, "0"), ...(m[2] && {at: {x: +m[2], y: +m[3]}})};
  });
}
export function featureText(list: FloorDefinition["features"]): string {
  return (list ?? []).map(({tileId,at}) => Number(tileId.slice(-3)) + (at ? "@" + at.x + "," + at.y : "")).join("; ");
}
