/** Inclusive non-critical damage, shared by the engine and previews. Looking never draws a random number. */
export function strikeRange(attack: number, defense: number): { min: number; max: number } {
  const base = Math.max(1, attack - defense);
  const spread = Math.floor(base / 4);
  return { min: base - spread, max: base + spread };
}

export function criticalDamage(damage: number): number {
  return Math.ceil(damage * 1.5);
}
