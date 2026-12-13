import type { Rng } from "./rng.js";

/** XP needed to reach each level (index 0 = level 1). */
export const XP_THRESHOLDS = [
  0, 300, 900, 2700, 6500, 14000, 23000, 34000, 48000, 64000,
  85000, 100000, 120000, 140000, 165000, 195000, 225000, 265000, 305000, 355000,
] as const;

export function levelForXp(xp: number): number {
  let level = 1;
  for (let i = 0; i < XP_THRESHOLDS.length; i++) if (xp >= XP_THRESHOLDS[i]!) level = i + 1;
  return level;
}

export function xpForNextLevel(level: number): number | null {
  return level >= 20 ? null : XP_THRESHOLDS[level]!;
}

/** HP at level 1: max hit die + CON modifier (minimum 1). */
export function hpAtFirstLevel(hitDie: number, conMod: number): number {
  return Math.max(1, hitDie + conMod);
}

/**
 * HP gained on level-up: fixed value (die/2 + 1) or a roll, + CON modifier, minimum 1.
 */
export function hpGainOnLevelUp(hitDie: number, conMod: number, method: "fixed" | "roll", rng?: Rng): { roll?: number; gain: number } {
  if (method === "fixed") return { gain: Math.max(1, hitDie / 2 + 1 + conMod) };
  if (!rng) throw new Error("rng required for rolled HP");
  const r = rng.die(hitDie);
  return { roll: r, gain: Math.max(1, r + conMod) };
}

/** SRD 5.2 XP budget per character for an encounter: [low, moderate, high]. */
export const ENCOUNTER_XP_BUDGET: Record<number, [number, number, number]> = {
  1: [50, 75, 100], 2: [100, 150, 200], 3: [150, 225, 400], 4: [250, 375, 500],
  5: [500, 750, 1100], 6: [600, 1000, 1400], 7: [750, 1300, 1700], 8: [1000, 1700, 2100],
  9: [1300, 2000, 2600], 10: [1600, 2300, 3100], 11: [1900, 2900, 4100], 12: [2200, 3700, 4700],
  13: [2600, 4200, 5400], 14: [2900, 4900, 6200], 15: [3300, 5400, 7800], 16: [3800, 6100, 9800],
  17: [4500, 7200, 11700], 18: [5000, 8700, 14200], 19: [5500, 10700, 17200], 20: [6400, 13200, 22000],
};

export type Difficulty = "low" | "moderate" | "high";

/** Total XP budget for a party (sum per character). */
export function encounterBudget(partyLevels: number[], difficulty: Difficulty): number {
  const idx = ({ low: 0, moderate: 1, high: 2 } as const)[difficulty];
  return partyLevels.reduce((sum, lvl) => {
    const row = ENCOUNTER_XP_BUDGET[lvl];
    if (!row) throw new Error(`Level must be 1-20, got ${lvl}`);
    return sum + row[idx];
  }, 0);
}
