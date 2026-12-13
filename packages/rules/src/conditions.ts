/** SRD 5.2 conditions. */
export const CONDITIONS = [
  "blinded", "charmed", "deafened", "exhaustion", "frightened", "grappled", "incapacitated",
  "invisible", "paralyzed", "petrified", "poisoned", "prone", "restrained", "stunned", "unconscious",
] as const;
export type Condition = (typeof CONDITIONS)[number];

export function isCondition(x: string): x is Condition {
  return (CONDITIONS as readonly string[]).includes(x);
}

/** Exhaustion (SRD 5.2): -2 per level to D20 Tests, -5 ft speed per level, death at 6. */
export function exhaustionEffects(level: number): { d20Penalty: number; speedPenaltyFt: number; dead: boolean } {
  const l = Math.max(0, Math.min(6, level));
  return { d20Penalty: 2 * l, speedPenaltyFt: 5 * l, dead: l >= 6 };
}

/** Conditions that impose disadvantage on the creature's own attack rolls. */
export function attackerHasDisadvantage(conditions: string[]): boolean {
  return conditions.some((c) => ["blinded", "frightened", "poisoned", "prone", "restrained"].includes(c));
}

/** Conditions on the TARGET that give attackers advantage (melee within 5 ft for prone). */
export function targetGrantsAdvantage(conditions: string[], attackerWithin5Ft: boolean): boolean {
  if (conditions.some((c) => ["blinded", "paralyzed", "petrified", "restrained", "stunned", "unconscious"].includes(c))) return true;
  return conditions.includes("prone") && attackerWithin5Ft;
}

/** Hits from within 5 ft against a paralyzed or unconscious target are critical hits. */
export function autoCritWithin5Ft(conditions: string[]): boolean {
  return conditions.some((c) => ["paralyzed", "unconscious"].includes(c));
}

/** Incapacitated-type conditions: no actions or reactions. */
export function isIncapacitated(conditions: string[]): boolean {
  return conditions.some((c) => ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious"].includes(c));
}
