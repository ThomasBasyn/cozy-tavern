import type { Rng } from "./rng.js";
import { rollD20, type Advantage } from "./dice.js";

/** SRD typical DCs. */
export const DC = {
  VERY_EASY: 5, EASY: 10, MEDIUM: 15, HARD: 20, VERY_HARD: 25, NEARLY_IMPOSSIBLE: 30,
} as const;

export interface D20TestInput {
  /** Ability modifier (e.g. +3). */
  abilityMod: number;
  /** Character's proficiency bonus (+2..+6). */
  proficiencyBonus?: number;
  proficient?: boolean;
  /** Expertise doubles the proficiency bonus (ability checks only). */
  expertise?: boolean;
  /** Other flat bonuses (Bless, magic items, ...). */
  bonus?: number;
  advantage?: Advantage;
  /** Exhaustion level 0-6. Each level: -2 to every D20 Test (SRD 5.2). */
  exhaustion?: number;
  dc?: number;
}

export interface D20TestResult {
  rolls: number[];
  natural: number;
  modifier: number;
  total: number;
  dc?: number;
  success?: boolean;
  advantage: Advantage;
}

export function d20TestModifier(i: D20TestInput): number {
  const prof = i.proficient ? (i.proficiencyBonus ?? 0) * (i.expertise ? 2 : 1) : 0;
  return i.abilityMod + prof + (i.bonus ?? 0) - 2 * (i.exhaustion ?? 0);
}

/**
 * Ability check or saving throw. In SRD 5.2 a natural 20 or 1 has no special
 * effect on checks and saves: only the total vs. the DC counts.
 */
export function d20Test(i: D20TestInput, rng: Rng): D20TestResult {
  const d = rollD20(rng, i.advantage ?? "none");
  const modifier = d20TestModifier(i);
  const total = d.natural + modifier;
  const result: D20TestResult = { rolls: d.rolls, natural: d.natural, modifier, total, advantage: d.advantage };
  if (i.dc !== undefined) {
    result.dc = i.dc;
    result.success = total >= i.dc;
  }
  return result;
}

export const abilityCheck = d20Test;
export const savingThrow = (i: Omit<D20TestInput, "expertise">, rng: Rng) => d20Test(i, rng);

/** Passive score: 10 + modifiers, +5 advantage / -5 disadvantage. */
export function passiveScore(i: Omit<D20TestInput, "dc">): number {
  const adv = i.advantage === "advantage" ? 5 : i.advantage === "disadvantage" ? -5 : 0;
  return 10 + d20TestModifier(i) + adv;
}

/** Spell save DC = 8 + proficiency bonus + spellcasting ability modifier. */
export function spellSaveDc(proficiencyBonus: number, abilityMod: number): number {
  return 8 + proficiencyBonus + abilityMod;
}
