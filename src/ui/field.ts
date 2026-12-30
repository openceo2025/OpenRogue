import { affinity, elementalDamage } from "../core/discovery";
import type { Monster } from "../core/adventure";
import { actionCount } from "../core/status";
import { chebyshevDistance, clearStep, directionToward } from "../core/geometry";
import { criticalDamage, enemyHitChance, playerHitChance, strikeRange } from "../core/melee";
import { visibleFlight } from "../core/throwing";
import type { Direction, EntityInstance, GameSnapshot, Position } from "../core/types";

export const ARROWS: Record<Direction, string> = {
  north: "↑", northeast: "↗", east: "→", southeast: "↘",
  south: "↓", southwest: "↙", west: "←", northwest: "↖",
};

export interface Contact {
  enemy: EntityInstance;
  distance: number;
  direction: Direction;
  reachable: boolean;
  targeted: boolean;
  /** The first enemy in the current throw direction, if the line is visible. */
  inLine: boolean;
  /** With ammunition ready, a free turn could line up a shot on this enemy. */
  aimable: boolean;
  outgoing: ReturnType<typeof strikeRange>;
  incoming: ReturnType<typeof strikeRange>;
  /** Percent chance that the player's attack lands on this enemy, from its `evasion`. */
  outgoingChance: number;
  /** Percent chance that this enemy's attack lands on the player, from its `accuracy`. */
  incomingChance: number;
  /** Worst case from this enemy alone, when already adjacent and every strike is critical. */
  danger: boolean;
  actions: number;
}

/** Enemy rows by definition id, for the hit chances the snapshot does not carry. */
export type EnemyRows = ReadonlyMap<string, { accuracy?: number; evasion?: number; monster?: { ability?:string; power:number } & Pick<Monster,"element"|"weak"|"resist"|"undead"> }>;

/**
 * Never inspect an enemy outside current sight or use its hidden AI target. Pass the enemy rows wherever hit chances
 * are shown; without them every attack counts as certain.
 */
export function contacts(snapshot: GameSnapshot, enemies: EnemyRows = new Map()): Contact[] {
  const { player, combat } = snapshot;
  const openTiles = new Set(snapshot.tiles.filter((tile) => !tile.blocks).map((tile) => tile.id));
  const open = ({ x, y }: Position) =>
    snapshot.visible[y]?.[x] === "1" && openTiles.has(snapshot.map.cells[y][x]);
  const result: Contact[] = [];
  const form = snapshot.journey?.form;
  const transformed = form ? enemies.get("enemy-"+String(form).padStart(3,"0"))?.monster : undefined;
  const range = (raw: ReturnType<typeof strikeRange>, ratio:number) =>
    ({min:elementalDamage(raw.min,ratio), max:elementalDamage(raw.max,ratio)});
  const hasAmmo = !form && !player.statuses?.confuse && snapshot.inventory.some(item => item.category === "ammo");
  const lines = new Map<Direction, string | undefined>();
  const firstOnLine = (direction: Direction) => {
    if (!lines.has(direction)) lines.set(direction, visibleFlight(snapshot, direction).target?.id);
    return lines.get(direction);
  };
  for (const enemy of snapshot.entities) {
    if (enemy.kind !== "enemy" || !enemy.stats || snapshot.visible[enemy.position.y]?.[enemy.position.x] !== "1") continue;
    const direction = directionToward(player.position, enemy.position);
    if (!direction) continue;
    const distance = chebyshevDistance(player.position, enemy.position);
    const reachable = enemy.blocks && distance === 1 && clearStep(player.position, enemy.position, open);
    const row = enemies.get(enemy.definitionId);
    const incomingRatio = affinity(row?.monster?.element,transformed,snapshot.equipment.armor?.element);
    const raw = strikeRange(enemy.stats.attack, combat.defense);
    const incoming = range(raw,incomingRatio);
    const outgoingRatio = affinity(transformed?.element ?? snapshot.equipment.weapon?.element,row?.monster);
    const actions = actionCount(enemy, snapshot.turn);
    result.push({
      enemy, distance, direction, reachable,
      targeted: reachable && direction === player.facing,
      inLine: enemy.id === firstOnLine(player.facing),
      aimable: hasAmmo && enemy.id === firstOnLine(direction),
      outgoing: range(strikeRange(combat.attack, enemy.stats.defense+(snapshot.journey && row?.monster?.ability==="guard"?row.monster.power:0)),outgoingRatio),
      incoming,
      outgoingChance: playerHitChance(row),
      incomingChance: Math.max(0,enemyHitChance(row)-(snapshot.journey?.trait==="dance" ? snapshot.journey.bonus??1 : 0)),
      actions,
      danger: reachable && elementalDamage(criticalDamage(raw.max),incomingRatio) * actions >= (player.stats?.hp ?? Infinity),
    });
  }
  return result.sort((a, b) =>
    Number(b.reachable) - Number(a.reachable) || a.distance - b.distance ||
    a.enemy.position.y - b.enemy.position.y || a.enemy.position.x - b.enemy.position.x,
  );
}

/** Always prioritize adjacent enemies. Turning to aim never attacks or fires. */
export function nextTarget(visible: Contact[]): Contact | undefined {
  const nearby = visible.filter(entry => entry.reachable);
  const options = nearby.length ? nearby : visible.filter(entry => entry.aimable);
  if (!options.length) return;
  const current = options.findIndex(entry => nearby.length ? entry.targeted : entry.inLine);
  if (options.length === 1 && current === 0) return;
  return options[(current + 1) % options.length];
}
