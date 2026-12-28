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
export type EnemyRows = ReadonlyMap<string, { accuracy?: number; evasion?: number }>;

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
  const inLine = visibleFlight(snapshot, player.facing).target?.id;
  for (const enemy of snapshot.entities) {
    if (enemy.kind !== "enemy" || !enemy.stats || snapshot.visible[enemy.position.y]?.[enemy.position.x] !== "1") continue;
    const direction = directionToward(player.position, enemy.position);
    if (!direction) continue;
    const distance = chebyshevDistance(player.position, enemy.position);
    const reachable = enemy.blocks && distance === 1 && clearStep(player.position, enemy.position, open);
    const incoming = strikeRange(enemy.stats.attack, combat.defense);
    const row = enemies.get(enemy.definitionId);
    const actions = actionCount(enemy, snapshot.turn);
    result.push({
      enemy, distance, direction, reachable,
      targeted: reachable && direction === player.facing,
      inLine: enemy.id === inLine,
      outgoing: strikeRange(combat.attack, enemy.stats.defense),
      incoming,
      outgoingChance: playerHitChance(row),
      incomingChance: enemyHitChance(row),
      actions,
      danger: reachable && criticalDamage(incoming.max) * actions >= (player.stats?.hp ?? Infinity),
    });
  }
  return result.sort((a, b) =>
    Number(b.reachable) - Number(a.reachable) || a.distance - b.distance ||
    a.enemy.position.y - b.enemy.position.y || a.enemy.position.x - b.enemy.position.x,
  );
}

/** The attack always stays a separate command. Facing a different reachable enemy is a free Turn. */
export function nextTarget(visible: Contact[]): Contact | undefined {
  const nearby = visible.filter((entry) => entry.reachable);
  if (nearby.length === 0 || (nearby.length === 1 && nearby[0].targeted)) return undefined;
  return nearby[(nearby.findIndex((entry) => entry.targeted) + 1) % nearby.length];
}
