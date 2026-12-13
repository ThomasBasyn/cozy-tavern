import { describe, it, expect } from "vitest";
import {
  shortRest, longRest, spendSpellSlot, levelForXp, xpForNextLevel, hpAtFirstLevel,
  hpGainOnLevelUp, encounterBudget, distanceFt, rangeCheck, exhaustionEffects,
  targetGrantsAdvantage, attackerHasDisadvantage, fixedRng, type RestState,
} from "../src/index.js";

const tired = (): RestState => ({
  hp: 5, hpMax: 30, tempHp: 4,
  hitDice: { die: 10, max: 3, used: 1 },
  spellSlots: { "1": { max: 4, used: 3 }, "2": { max: 2, used: 2 } },
  pactSlots: { level: 1, max: 1, used: 1 },
  resources: { secondWind: { max: 1, used: 1, recharge: "short" }, actionSurge: { max: 1, used: 1, recharge: "long" } },
  exhaustion: 2,
  deathSaves: { successes: 0, failures: 0 },
});

describe("rests", () => {
  it("short rest spends hit dice and recharges short resources", () => {
    const r = shortRest(tired(), 2, 2, fixedRng([6, 8]));
    expect(r.healed).toBe(18);
    expect(r.state.hp).toBe(23);
    expect(r.state.hitDice.used).toBe(3);
    expect(r.state.resources.secondWind!.used).toBe(0);
    expect(r.state.resources.actionSurge!.used).toBe(1);
    expect(r.state.pactSlots!.used).toBe(0);
  });
  it("short rest can't spend more dice than available", () => {
    expect(shortRest(tired(), 10, 0, fixedRng([5, 5])).hitDieRolls).toHaveLength(2);
  });
  it("hit die never heals negative", () => {
    expect(shortRest(tired(), 1, -3, fixedRng([1])).healed).toBe(0);
  });
  it("long rest restores everything and removes 1 exhaustion", () => {
    const s = longRest(tired());
    expect(s).toMatchObject({ hp: 30, tempHp: 0, exhaustion: 1 });
    expect(s.hitDice.used).toBe(0);
    expect(s.spellSlots["1"]!.used).toBe(0);
    expect(s.resources.actionSurge!.used).toBe(0);
  });
  it("spell slots", () => {
    const slots = spendSpellSlot(tired().spellSlots, 1);
    expect(slots["1"]!.used).toBe(4);
    expect(() => spendSpellSlot(slots, 1)).toThrow();
    expect(() => spendSpellSlot(slots, 3)).toThrow();
  });
});

describe("leveling", () => {
  it("xp thresholds", () => {
    expect(levelForXp(0)).toBe(1);
    expect(levelForXp(299)).toBe(1);
    expect(levelForXp(300)).toBe(2);
    expect(levelForXp(6500)).toBe(5);
    expect(levelForXp(999999)).toBe(20);
    expect(xpForNextLevel(1)).toBe(300);
    expect(xpForNextLevel(20)).toBeNull();
  });
  it("hit points", () => {
    expect(hpAtFirstLevel(10, 2)).toBe(12);
    expect(hpAtFirstLevel(6, -3)).toBe(3);
    expect(hpGainOnLevelUp(8, 1, "fixed").gain).toBe(6);
    expect(hpGainOnLevelUp(6, -4, "roll", fixedRng([1])).gain).toBe(1);
  });
  it("encounter budget", () => {
    expect(encounterBudget([3, 3, 3, 3], "moderate")).toBe(900);
    expect(() => encounterBudget([0], "low")).toThrow();
  });
});

describe("grid and conditions", () => {
  it("diagonals cost 5 ft", () => {
    expect(distanceFt({ x: 0, y: 0 }, { x: 3, y: 3 })).toBe(15);
    expect(rangeCheck({ x: 0, y: 0 }, { x: 1, y: 1 }, { normal: 5 })).toBe("in_range");
    expect(rangeCheck({ x: 0, y: 0 }, { x: 20, y: 0 }, { normal: 80, long: 320 })).toBe("long_range");
    expect(rangeCheck({ x: 0, y: 0 }, { x: 2, y: 0 }, { normal: 5 })).toBe("out_of_range");
  });
  it("exhaustion and condition effects", () => {
    expect(exhaustionEffects(3)).toEqual({ d20Penalty: 6, speedPenaltyFt: 15, dead: false });
    expect(exhaustionEffects(6).dead).toBe(true);
    expect(targetGrantsAdvantage(["prone"], true)).toBe(true);
    expect(targetGrantsAdvantage(["prone"], false)).toBe(false);
    expect(attackerHasDisadvantage(["poisoned"])).toBe(true);
  });
});
