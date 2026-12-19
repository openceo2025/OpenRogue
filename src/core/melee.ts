/** Inclusive non-critical damage, shared by the engine and previews. Looking never draws a random number. */
export function strikeRange(attack: number, defense: number): { min: number; max: number } {
  const base = Math.max(1, attack - defense);
  const spread = Math.floor(base / 4);
  return { min: base - spread, max: base + spread };
}

export function criticalDamage(damage: number): number {
  return Math.ceil(damage * 1.5);
}

/** Chance in percent that an enemy's attack lands on the player: its `accuracy`, or 100 when the cell is empty. */
export function enemyHitChance(enemy: { accuracy?: number } | undefined): number {
  return enemy?.accuracy ?? 100;
}

/** Chance in percent that the player's attack lands on an enemy: 100 minus its `evasion`, or 100 when the cell is empty. */
export function playerHitChance(enemy: { evasion?: number } | undefined): number {
  return 100 - (enemy?.evasion ?? 0);
}
