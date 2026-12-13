import { describe, it, expect } from "vitest";
import { d20Test, passiveScore, spellSaveDc, fixedRng } from "../src/index.js";

describe("ability checks and saves", () => {
  it("adds ability + proficiency + bonus", () => {
    const r = d20Test({ abilityMod: 3, proficiencyBonus: 2, proficient: true, bonus: 1, dc: 15 }, fixedRng([9]));
    expect(r.total).toBe(15);
    expect(r.success).toBe(true);
  });
  it("expertise doubles proficiency", () => {
    expect(d20Test({ abilityMod: 0, proficiencyBonus: 3, proficient: true, expertise: true }, fixedRng([10])).total).toBe(16);
  });
  it("natural 20 does NOT auto-succeed a check (SRD 5.2)", () => {
    expect(d20Test({ abilityMod: -1, dc: 25 }, fixedRng([20])).success).toBe(false);
  });
  it("natural 1 does NOT auto-fail a check", () => {
    expect(d20Test({ abilityMod: 10, dc: 10 }, fixedRng([1])).success).toBe(true);
  });
  it("exhaustion: -2 per level", () => {
    expect(d20Test({ abilityMod: 0, exhaustion: 2 }, fixedRng([10])).total).toBe(6);
  });
  it("passive perception and spell DC", () => {
    expect(passiveScore({ abilityMod: 2, proficiencyBonus: 2, proficient: true })).toBe(14);
    expect(passiveScore({ abilityMod: 2, advantage: "advantage" })).toBe(17);
    expect(spellSaveDc(3, 4)).toBe(15);
  });
});
