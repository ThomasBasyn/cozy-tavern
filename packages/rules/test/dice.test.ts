import { describe, it, expect } from "vitest";
import { parseFormula, roll, rollD20, resolveAdvantage, averageOf, fixedRng, seededRng, cryptoRng } from "../src/index.js";

describe("parseFormula", () => {
  it("parses common formulas", () => {
    expect(parseFormula("1d20+5")).toEqual([
      { kind: "dice", sign: 1, count: 1, sides: 20 },
      { kind: "const", sign: 1, value: 5 },
    ]);
    expect(parseFormula("d20")[0]).toMatchObject({ count: 1, sides: 20 });
    expect(parseFormula("2d6 + 1d4 - 1")).toHaveLength(3);
    expect(parseFormula("4d6kh3")[0]).toMatchObject({ count: 4, sides: 6, keep: { mode: "h", n: 3 } });
  });
  it("rejects garbage", () => {
    for (const bad of ["", "abc", "2d7", "1d20++5", "1d20 5", "0d6", "101d6", "4d6kh5"]) {
      expect(() => parseFormula(bad), bad).toThrow();
    }
  });
});

describe("roll", () => {
  it("sums dice and modifiers", () => {
    const r = roll("2d6+3", fixedRng([4, 5]));
    expect(r.total).toBe(12);
    expect(r.dice).toEqual([4, 5]);
    expect(r.modifier).toBe(3);
  });
  it("subtracts negative terms", () => {
    expect(roll("1d8-2", fixedRng([1])).total).toBe(-1);
  });
  it("critical doubles dice, not modifiers", () => {
    const r = roll("1d8+3", fixedRng([6, 7]), { critical: true });
    expect(r.dice).toEqual([6, 7]);
    expect(r.total).toBe(16);
  });
  it("keep highest drops the lowest die", () => {
    const r = roll("4d6kh3", fixedRng([1, 6, 3, 5]));
    expect(r.total).toBe(14);
    expect(r.terms[0]!.rolls).toEqual([1, 6, 3, 5]);
  });
});

describe("d20", () => {
  it("advantage takes the higher, disadvantage the lower", () => {
    expect(rollD20(fixedRng([4, 17]), "advantage").natural).toBe(17);
    expect(rollD20(fixedRng([4, 17]), "disadvantage").natural).toBe(4);
  });
  it("advantage and disadvantage cancel regardless of count", () => {
    expect(resolveAdvantage({ advantage: 3, disadvantage: 1 })).toBe("none");
    expect(resolveAdvantage({ advantage: 1 })).toBe("advantage");
    expect(resolveAdvantage({ disadvantage: 2 })).toBe("disadvantage");
    expect(resolveAdvantage({})).toBe("none");
  });
  it("crypto d20 is uniform (10,000 rolls, chi-square)", () => {
    const n = 10_000;
    const counts = new Array(21).fill(0);
    for (let i = 0; i < n; i++) counts[cryptoRng.die(20)]++;
    expect(counts[0]).toBe(0);
    const expected = n / 20;
    const chi = counts.slice(1).reduce((s, c) => s + (c - expected) ** 2 / expected, 0);
    // 19 degrees of freedom, p=0.001 critical value is 43.82
    expect(chi).toBeLessThan(43.82);
  });
  it("seeded rng is reproducible", () => {
    const a = Array.from({ length: 5 }, () => seededRng(42).die(20));
    const r1 = seededRng(7), r2 = seededRng(7);
    expect(Array.from({ length: 10 }, () => r1.die(20))).toEqual(Array.from({ length: 10 }, () => r2.die(20)));
    expect(new Set(a).size).toBe(1);
  });
});

describe("averageOf", () => {
  it("matches monster HP conventions", () => {
    expect(Math.floor(averageOf("2d6"))).toBe(7);
    expect(Math.floor(averageOf("20d10+40"))).toBe(150);
  });
});
