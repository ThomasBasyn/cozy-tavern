import type { Rng } from "./rng.js";
import { roll } from "./dice.js";

export const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"] as const;
export type Ability = (typeof ABILITIES)[number];
export type AbilityScores = Record<Ability, number>;

/** Ability modifier: 10-11 -> 0, 8-9 -> -1, 18-19 -> +4. */
export function abilityModifier(score: number): number {
  return Math.floor((score - 10) / 2);
}

/** Proficiency bonus by total character level (+2 at 1-4 ... +6 at 17-20). */
export function proficiencyBonus(level: number): number {
  if (level < 1 || level > 20) throw new Error(`Level must be 1-20, got ${level}`);
  return 2 + Math.floor((level - 1) / 4);
}

export const STANDARD_ARRAY = [15, 14, 13, 12, 10, 8] as const;

export const POINT_BUY_BUDGET = 27;
const POINT_BUY_COST: Record<number, number> = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9 };

export interface PointBuyResult { valid: boolean; spent: number; remaining: number; errors: string[] }

/** Validate base scores (before background bonuses) for point buy. */
export function validatePointBuy(scores: AbilityScores): PointBuyResult {
  const errors: string[] = [];
  let spent = 0;
  for (const a of ABILITIES) {
    const cost = POINT_BUY_COST[scores[a]];
    if (cost === undefined) errors.push(`${a.toUpperCase()} must be between 8 and 15`);
    else spent += cost;
  }
  if (spent > POINT_BUY_BUDGET) errors.push(`Spent ${spent} points, budget is ${POINT_BUY_BUDGET}`);
  return { valid: errors.length === 0, spent, remaining: POINT_BUY_BUDGET - spent, errors };
}

/** Check that scores are exactly a permutation of the standard array. */
export function validateStandardArray(scores: AbilityScores): boolean {
  const given = ABILITIES.map((a) => scores[a]).sort((x, y) => y - x);
  return given.every((v, i) => v === STANDARD_ARRAY[i]);
}

/** Roll 4d6, drop the lowest, six times. Returns the six results (not yet assigned). */
export function rollAbilityScores(rng: Rng): { scores: number[]; rolls: number[][] } {
  const rolls: number[][] = [];
  const scores: number[] = [];
  for (let i = 0; i < 6; i++) {
    const r = roll("4d6kh3", rng);
    rolls.push(r.terms[0]!.rolls);
    scores.push(r.total);
  }
  return { scores, rolls };
}

/**
 * SRD 5.2 backgrounds: +2/+1 to two of the three listed abilities, or +1/+1/+1 to all three.
 * Scores cannot go above 20.
 */
export function applyBackgroundBonus(
  base: AbilityScores,
  allowed: Ability[],
  bonus: Partial<Record<Ability, number>>,
): AbilityScores {
  const entries = Object.entries(bonus).filter(([, v]) => (v ?? 0) !== 0) as [Ability, number][];
  for (const [a] of entries) {
    if (!allowed.includes(a)) throw new Error(`${a.toUpperCase()} is not allowed by this background`);
  }
  const values = entries.map(([, v]) => v).sort((x, y) => y - x);
  const ok = (values.length === 2 && values[0] === 2 && values[1] === 1)
    || (values.length === 3 && values.every((v) => v === 1));
  if (!ok) throw new Error("Background bonus must be +2/+1 or +1/+1/+1");
  const result = { ...base };
  for (const [a, v] of entries) result[a] = Math.min(20, result[a] + v);
  return result;
}
