import { describe, it, expect } from "vitest";
import { creatorOptions } from "../src/game/creator-options.js";
import { autoComplete } from "../src/game/autocomplete.js";
import { deriveSheet, validateBuild, buildSchema } from "../src/game/character.js";

// env.ts is imported indirectly by nothing here, but keep required vars set for safety
process.env.DATABASE_URL ??= "postgres://x@localhost/x";

const o = creatorOptions();

describe("creator options", () => {
  it("covers the SRD 5.2 content", () => {
    expect(o.species).toHaveLength(9);
    expect(o.classes).toHaveLength(12);
    expect(o.backgrounds.length).toBeGreaterThanOrEqual(4);
    expect(o.spells.length).toBeGreaterThan(300);
    expect(o.invocations.length).toBeGreaterThan(10);
  });
});

describe("every class × species × level × background can be built", () => {
  for (const c of o.classes) {
    it(c.name, () => {
      for (const sp of o.species) for (const level of [1, 2, 3, 5, 10, 19, 20]) for (const bg of [...o.backgrounds.map((b) => b.index), "custom"]) {
        const b = autoComplete({ name: "Test", className: c.index, species: sp.index, level, background: bg, hpMethod: level % 2 ? "roll" : "fixed" } as never);
        expect(validateBuild(b), `${c.index}/${sp.index}/${level}/${bg}`).toEqual([]);
      }
    });
  }
});

describe("derived sheet", () => {
  it("dwarf fighter in chain mail", () => {
    const s = deriveSheet(autoComplete({ name: "Brakka", className: "fighter", species: "dwarf", level: 1, background: "soldier" } as never));
    expect(s.complete).toBe(true);
    expect(s.hp.max).toBe(10 + 2 + 1); // d10 + CON +2 + dwarven toughness
    expect(s.ac.value).toBe(17);       // chain mail 16 + Defense
    expect(s.attacks.find((a) => a.name === "Greatsword")?.toHit).toBe(5);
  });
  it("monk unarmored defense and barbarian fast movement", () => {
    const monk = deriveSheet(autoComplete({ name: "M", className: "monk", species: "human", level: 1 } as never));
    expect(monk.ac.source).toContain("Unarmored Defense");
    const barb = deriveSheet(autoComplete({ name: "B", className: "barbarian", species: "goliath", level: 5 } as never));
    expect(barb.speed).toBe(45);
  });
  it("wizard spell DC and spellbook size", () => {
    const w = deriveSheet(autoComplete({ name: "W", className: "wizard", species: "elf", level: 5, background: "sage" } as never));
    expect(w.spellcasting?.saveDc).toBe(8 + 3 + w.mods.int);
    expect(w.spellcasting?.spellbook).toHaveLength(6 + 2 * 4);
  });
  it("an empty draft gives a sheet with to-dos instead of crashing", () => {
    const empty = buildSchema.parse({});
    const s = deriveSheet(empty);
    expect(s.complete).toBe(false);
    expect(validateBuild(empty).map((i) => i.step)).toEqual(expect.arrayContaining(["concept", "species", "class", "background"]));
  });
});

describe("gear and gold", () => {
  it("fixes wrong upstream prices", () => {
    const price = (i: string) => o.items.find((x) => x.index === i)!.costCp;
    expect(price("longbow")).toBe(5000);
    expect(price("javelin")).toBe(50);
    expect(price("spear")).toBe(100);
    expect(price("dart")).toBe(5);
    expect(price("hand-crossbow")).toBe(7500);
  });
  it("buys bundles and keeps gold exact", () => {
    const b = autoComplete({ name: "G", className: "ranger", species: "dwarf", background: "custom",
      equipment: { classOption: "B", backgroundOption: null, picks: {}, purchases: [], armor: null, shield: true } } as never);
    b.equipment.purchases = [{ index: "arrows", qty: 1 }, { index: "longbow", qty: 1 }, { index: "dice", qty: 1 }];
    const s = deriveSheet(b);
    // 150 gp (ranger B) + 50 gp (custom background) - 1 gp - 50 gp - 1 sp = 148 gp 9 sp
    expect(s.gold).toEqual({ gp: 148, sp: 9, cp: 0 });
    expect(s.inventory.find((i) => i.name === "Arrows")?.qty).toBe(20);
  });
});
