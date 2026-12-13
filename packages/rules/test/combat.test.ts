import { describe, it, expect } from "vitest";
import {
  attackRoll, rollDamage, adjustDamage, applyDamage, heal, grantTempHp, deathSave, rollInitiative,
  fixedRng, seededRng, type HpState,
} from "../src/index.js";

const hero = (o: Partial<HpState> = {}): HpState => ({
  hp: 20, hpMax: 20, tempHp: 0, deathSaves: { successes: 0, failures: 0 }, stable: false, dead: false, ...o,
});

describe("attacks", () => {
  it("hits when total >= AC", () => {
    expect(attackRoll({ attackBonus: 5, targetAc: 15 }, fixedRng([10])).hit).toBe(true);
    expect(attackRoll({ attackBonus: 5, targetAc: 16 }, fixedRng([10])).hit).toBe(false);
  });
  it("natural 20 always hits and crits, natural 1 always misses", () => {
    expect(attackRoll({ attackBonus: -5, targetAc: 30 }, fixedRng([20]))).toMatchObject({ hit: true, critical: true });
    expect(attackRoll({ attackBonus: 20, targetAc: 5 }, fixedRng([1])).hit).toBe(false);
  });
  it("crit range 19", () => {
    expect(attackRoll({ attackBonus: 0, targetAc: 25, critRange: 19 }, fixedRng([19])).critical).toBe(true);
  });
});

describe("damage", () => {
  it("resistance halves (round down), vulnerability doubles, immunity zeroes", () => {
    expect(adjustDamage(9, "fire", { resistances: ["fire"] }).final).toBe(4);
    expect(adjustDamage(9, "Fire", { vulnerabilities: ["fire"] }).final).toBe(18);
    expect(adjustDamage(9, "poison", { immunities: ["poison"] }).final).toBe(0);
    expect(adjustDamage(9, "cold", { resistances: ["fire"] }).final).toBe(9);
  });
  it("rolled damage is never negative", () => {
    expect(rollDamage("1d4-5", "piercing", fixedRng([1])).final).toBe(0);
  });
  it("critical damage doubles dice", () => {
    expect(rollDamage("1d6+2", "slashing", fixedRng([3, 4]), { critical: true }).final).toBe(9);
  });
});

describe("hit points", () => {
  it("temp HP absorbs first", () => {
    const o = applyDamage(hero({ tempHp: 5 }), 8);
    expect(o.absorbedByTemp).toBe(5);
    expect(o.state).toMatchObject({ hp: 17, tempHp: 0 });
  });
  it("drops to 0 and starts dying", () => {
    const o = applyDamage(hero({ hp: 5 }), 10);
    expect(o).toMatchObject({ droppedToZero: true, died: false });
    expect(o.state.hp).toBe(0);
  });
  it("massive damage kills instantly", () => {
    const o = applyDamage(hero({ hp: 5 }), 25); // 20 leftover >= max 20
    expect(o).toMatchObject({ died: true, instantDeath: true });
  });
  it("damage at 0 HP = death save failure, crit = 2", () => {
    let s = applyDamage(hero({ hp: 0 }), 3).state;
    expect(s.deathSaves.failures).toBe(1);
    s = applyDamage(s, 3, { critical: true }).state;
    expect(s.deathSaves.failures).toBe(3);
    expect(s.dead).toBe(true);
  });
  it("monsters die at 0", () => {
    expect(applyDamage(hero({ hp: 4 }), 4, { diesAtZero: true }).died).toBe(true);
  });
  it("healing from 0 resets death saves and caps at max", () => {
    const s = heal(hero({ hp: 0, deathSaves: { successes: 1, failures: 2 } }), 50);
    expect(s).toMatchObject({ hp: 20, deathSaves: { successes: 0, failures: 0 } });
    expect(heal(hero({ dead: true, hp: 0 }), 10).hp).toBe(0);
  });
  it("temp HP don't stack", () => {
    expect(grantTempHp(hero({ tempHp: 8 }), 5).tempHp).toBe(8);
    expect(grantTempHp(hero({ tempHp: 3 }), 5).tempHp).toBe(5);
  });
});

describe("death saves", () => {
  const dying = hero({ hp: 0 });
  it("10+ success, below 10 failure", () => {
    expect(deathSave(dying, fixedRng([10])).outcome).toBe("success");
    expect(deathSave(dying, fixedRng([9])).outcome).toBe("failure");
  });
  it("nat 20 revives with 1 HP, nat 1 counts double", () => {
    expect(deathSave(dying, fixedRng([20])).state.hp).toBe(1);
    expect(deathSave(dying, fixedRng([1])).state.deathSaves.failures).toBe(2);
  });
  it("3 successes = stable, 3 failures = dead", () => {
    let s = dying;
    for (const r of [12, 15, 18]) s = deathSave(s, fixedRng([r])).state;
    expect(s.stable).toBe(true);
    s = dying;
    for (const r of [2, 3, 4]) s = deathSave(s, fixedRng([r])).state;
    expect(s.dead).toBe(true);
  });
  it("can't roll when not dying", () => {
    expect(() => deathSave(hero(), fixedRng([10]))).toThrow();
  });
});

describe("initiative", () => {
  it("sorts high to low with DEX tie-break", () => {
    const order = rollInitiative(
      [{ id: "a", dexMod: 1 }, { id: "b", dexMod: 3 }, { id: "c", dexMod: 0 }],
      fixedRng([12, 50, 10, 50, 18, 50]), // per creature: d20, then d100 tie-breaker
    );
    // a=13, b=13, c=18 -> c, then b (higher dex), then a
    expect(order.map((o) => o.id)).toEqual(["c", "b", "a"]);
  });
  it("works with seeded rng", () => {
    expect(rollInitiative([{ id: "x", dexMod: 2 }], seededRng(3))).toHaveLength(1);
  });
});
