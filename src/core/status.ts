import type { EntityInstance, StatusType } from "./types";

export const STATUS = {
  sleep: { mark: "Zz", start: "は眠ってしまった。", end: "は目を覚ました。", rule: "攻撃を受けても目を覚まさない。" },
  paralyze: { mark: "×", start: "はかなしばりにあった。", end: "のかなしばりがとけた。", rule: "動けなくなる。攻撃でダメージを受けると解ける。" },
  confuse: { mark: "？", start: "は混乱した。", end: "の混乱がとけた。", rule: "移動・攻撃・投げる方向がでたらめになる。" },
  slow: { mark: "▽", start: "の動きが遅くなった。", end: "の動きが元に戻った。", rule: "行動が一段遅くなる。通常なら2ターンに1回。" },
  haste: { mark: "△", start: "の動きが速くなった。", end: "の動きが元に戻った。", rule: "行動が一段速くなる。最大で1ターンに2回。" },
} satisfies Record<StatusType, { mark: string; start: string; end: string; rule: string }>;

export const STATUS_TYPES = Object.keys(STATUS) as StatusType[];
export const isStatus = (key: string): key is StatusType => Object.hasOwn(STATUS, key);

export function active(actor: EntityInstance, key: StatusType, turn: number): boolean {
  return (actor.statuses?.[key] ?? 0) >= turn;
}

export function incapacitated(actor: EntityInstance, turn: number): "sleep" | "paralyze" | undefined {
  if (!actor.statuses) return;
  if (active(actor, "sleep", turn)) return "sleep";
  if (active(actor, "paralyze", turn)) return "paralyze";
}

/** Determine once at the start of the actor's turn. Fast and slow cancel before clamping. */
export function actionCount(actor: EntityInstance, turn: number): number {
  const base = actor.speed ?? 1;
  if (!actor.statuses) return base;
  if (incapacitated(actor, turn)) return 0;
  const speed = base + Number(active(actor, "haste", turn)) - Number(active(actor, "slow", turn));
  return speed < 1 ? Number(turn % 2 === 0) : Math.min(2, speed);
}

/** The player's current command has already happened. Enemies have yet to act. */
export function deadline(actor: EntityInstance, status: StatusType, duration: number, turn: number): number | undefined {
  if ((status === "sleep" || status === "paralyze") && incapacitated(actor, turn)) return;
  const until = turn + duration - (actor.kind === "player" ? 0 : 1);
  if (until > (actor.statuses?.[status] ?? 0)) return until;
}
