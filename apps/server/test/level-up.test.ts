import { describe, it, expect } from "vitest";
process.env.DATABASE_URL ??= "postgres://x@localhost/x";
import { creatorOptions } from "../src/game/creator-options.js";
import { autoComplete } from "../src/game/autocomplete.js";
import { deriveSheet } from "../src/game/character.js";
import { levelUpIssues, levelUpStatus, mergeLevelUp } from "../src/game/level-up.js";

const o = creatorOptions();

describe("level up", () => {
  it("every class can level 1 -> 20 one step at a time, keeping earlier choices", () => {
    for (const c of o.classes) {
      let b = autoComplete({ name: "Lev", className: c.index, species: "human", level: 1, background: "soldier", hpMethod: c.index === "barbarian" ? "roll" : "fixed" } as never);
      for (let lvl = 1; lvl < 20; lvl++) {
        const draft = autoComplete({ ...b, level: lvl + 1 } as never);
        const { build, locked } = mergeLevelUp(b, draft);
        expect(locked, `${c.index} ${lvl}`).toEqual([]);
        expect(levelUpIssues(build), `${c.index} -> ${lvl + 1}`).toEqual([]);
        expect(build.species).toBe(b.species);
        expect(build.asi.filter((a) => a.level <= lvl)).toEqual(b.asi);
        expect(deriveSheet(build).hp.max).toBeGreaterThan(deriveSheet(b).hp.max);
        if (b.hpMethod === "roll") expect(build.hpRolls).toHaveLength(lvl);
        b = build;
      }
    }
  });

  it("ignores attempts to change locked choices", () => {
    const b = autoComplete({ name: "Lev", className: "fighter", species: "dwarf", level: 4, background: "soldier" } as never);
    const { build, locked } = mergeLevelUp(b, { ...b, species: "elf", baseScores: { str: 20, dex: 20, con: 20, int: 20, wis: 20, cha: 20 }, asi: [], level: 9 });
    expect(build.species).toBe("dwarf");
    expect(build.baseScores).toEqual(b.baseScores);
    expect(build.level).toBe(5);
    expect(build.asi.filter((a) => a.level === 4)).toEqual(b.asi.filter((a) => a.level === 4));
    expect(locked).toContain("earlier ability score improvements and feats");
  });

  it("knows when a level-up is allowed", () => {
    const b = autoComplete({ name: "Lev", className: "rogue", species: "human", level: 1, background: "criminal" } as never);
    const st = { hp: 8, tempHp: 0, inventory: [], coinsCp: 0, deeds: [] };
    expect(levelUpStatus(b, { ...st, xp: 0 }, "xp").canLevel).toBe(false);
    expect(levelUpStatus(b, { ...st, xp: 300 }, "xp").canLevel).toBe(true);
    expect(levelUpStatus(b, { ...st, xp: 300 }, "milestone").canLevel).toBe(false);
    expect(levelUpStatus(b, { ...st, levelUps: 1 }, "milestone").canLevel).toBe(true);
    expect(levelUpStatus(b, { ...st, levelUps: 1, dead: true }, "milestone").canLevel).toBe(false);
  });
});
