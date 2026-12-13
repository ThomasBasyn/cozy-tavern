import { describe, it, expect } from "vitest";
import {
  abilityModifier, proficiencyBonus, validatePointBuy, validateStandardArray,
  rollAbilityScores, applyBackgroundBonus, seededRng, type AbilityScores,
} from "../src/index.js";

const s = (str: number, dex: number, con: number, int: number, wis: number, cha: number): AbilityScores =>
  ({ str, dex, con, int, wis, cha });

describe("abilities", () => {
  it("modifiers", () => {
    expect([1, 3, 8, 9, 10, 11, 12, 15, 18, 20, 30].map(abilityModifier)).toEqual([-5, -4, -1, -1, 0, 0, 1, 2, 4, 5, 10]);
  });
  it("proficiency bonus", () => {
    expect([1, 4, 5, 8, 9, 12, 13, 16, 17, 20].map(proficiencyBonus)).toEqual([2, 2, 3, 3, 4, 4, 5, 5, 6, 6]);
    expect(() => proficiencyBonus(0)).toThrow();
  });
  it("point buy: 27 points", () => {
    expect(validatePointBuy(s(15, 15, 15, 8, 8, 8))).toMatchObject({ valid: true, spent: 27, remaining: 0 });
    expect(validatePointBuy(s(15, 15, 15, 9, 8, 8)).valid).toBe(false);
    expect(validatePointBuy(s(16, 8, 8, 8, 8, 8)).valid).toBe(false);
    expect(validatePointBuy(s(7, 8, 8, 8, 8, 8)).valid).toBe(false);
  });
  it("standard array", () => {
    expect(validateStandardArray(s(8, 15, 14, 10, 13, 12))).toBe(true);
    expect(validateStandardArray(s(15, 15, 14, 10, 13, 12))).toBe(false);
  });
  it("4d6 drop lowest stays within 3-18", () => {
    const rng = seededRng(1);
    for (let i = 0; i < 200; i++) {
      for (const v of rollAbilityScores(rng).scores) { expect(v).toBeGreaterThanOrEqual(3); expect(v).toBeLessThanOrEqual(18); }
    }
  });
  it("background bonus +2/+1 or +1/+1/+1, capped at 20", () => {
    const base = s(15, 14, 13, 12, 10, 8);
    expect(applyBackgroundBonus(base, ["str", "dex", "con"], { str: 2, con: 1 })).toMatchObject({ str: 17, con: 14 });
    expect(applyBackgroundBonus(base, ["int", "wis", "cha"], { int: 1, wis: 1, cha: 1 })).toMatchObject({ int: 13, wis: 11, cha: 9 });
    expect(applyBackgroundBonus(s(20, 8, 8, 8, 8, 8), ["str", "dex", "con"], { str: 2, dex: 1 }).str).toBe(20);
    expect(() => applyBackgroundBonus(base, ["str", "dex", "con"], { cha: 2, str: 1 })).toThrow();
    expect(() => applyBackgroundBonus(base, ["str", "dex", "con"], { str: 2, dex: 2 })).toThrow();
  });
});
