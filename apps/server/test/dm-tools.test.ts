import { describe, it, expect } from "vitest";
import { autoComplete } from "../src/game/autocomplete.js";
import { deriveSheet } from "../src/game/character.js";
import { initialState, deriveHeroSheet } from "../src/game/hero.js";
import { runTool, finishSchema, srdItemIndex, type ToolContext, type Foe } from "../src/game/dm-tools.js";

function ctxFor(className: string, level = 1) {
  const build = autoComplete({ name: "Tess", className, species: "human", level, background: "soldier" } as never);
  const state = initialState(build, deriveSheet(build));
  const events: [string, unknown][] = [];
  const foes: Foe[] = [];
  const ctx: ToolContext = {
    foes, build, sheet: deriveHeroSheet(build, state), state, rolls: [], emit: (e, d) => events.push([e, d]),
    enterLocation: async () => "entered",
  };
  return { ctx, events };
}

describe("DM tools (rules in code)", () => {
  it("roll_check uses the hero's real skill modifier and reports success/failure", async () => {
    const { ctx } = ctxFor("fighter");
    const out = await runTool("roll_check", JSON.stringify({ skill: "athletics", dc: 10, reason: "climb" }), ctx);
    const mod = ctx.sheet.skills.find((s) => s.index === "athletics")!.mod;
    expect(out).toMatch(/SUCCESS|FAILURE/);
    expect(ctx.rolls).toHaveLength(1);
    expect(ctx.rolls[0]!.modifier).toBe(mod);
    expect(ctx.rolls[0]!.total).toBe(ctx.rolls[0]!.dice[0]! + mod);
  });

  it("rejects unknown skills and weapons instead of inventing them", async () => {
    const { ctx } = ctxFor("fighter");
    expect(await runTool("roll_check", JSON.stringify({ skill: "flying", dc: 10, reason: "x" }), ctx)).toMatch(/^ERROR/);
    expect(await runTool("hero_attack", JSON.stringify({ weapon: "Laser Sword", target: "x", target_ac: 10 }), ctx)).toMatch(/^ERROR: no attack named/);
    expect(await runTool("roll_check", "{not json", ctx)).toMatch(/^ERROR/);
  });

  it("tracks SRD foes and applies hero damage to them", async () => {
    const { ctx } = ctxFor("fighter");
    const added = await runTool("add_foes", JSON.stringify({ foes: [{ monster: "Goblin Warrior", name: "Goblin", count: 2 }] }), ctx);
    expect(added).toContain("Goblin 1");
    expect(ctx.foes).toHaveLength(2);
    expect(ctx.foes[0]!.ac).toBe(15);
    const hp = ctx.foes[0]!.hpMax;
    const out = await runTool("damage_foe", JSON.stringify({ target: "Goblin 1", amount: hp }), ctx);
    expect(out).toContain("DEFEATED");
    expect(ctx.foes[0]!.down).toBe(true);
    for (let i = 0; i < 30; i++) await runTool("hero_attack", JSON.stringify({ weapon: ctx.sheet.attacks[0]!.name, target: "Goblin 2", target_ac: 15 }), ctx);
    expect(ctx.foes[1]!.hp).toBeLessThan(ctx.foes[1]!.hpMax);
    await runTool("end_fight", "{}", ctx);
    expect(ctx.foes).toHaveLength(0);
  });

  it("enemy attacks hurt the hero, drop them to 0 and death saves follow the rules", async () => {
    const { ctx } = ctxFor("wizard");
    for (let i = 0; i < 40 && ctx.state.hp > 0; i++) {
      await runTool("enemy_attack", JSON.stringify({ attacker: "Ogre", attack_bonus: 20, damage: "2d8+4", damage_type: "bludgeoning" }), ctx);
    }
    expect(ctx.state.hp).toBe(0);
    if (!ctx.state.dead) {
      const out = await runTool("death_save", "{}", ctx);
      expect(out).toMatch(/Death save/);
    }
    // healing at 0 HP brings them back unless dead
    if (!ctx.state.dead) {
      await runTool("heal_hero", JSON.stringify({ healing: "1d4+2", reason: "potion" }), ctx);
      expect(ctx.state.hp).toBeGreaterThan(0);
    }
  });

  it("spell slots are spent and restored by a long rest", async () => {
    const { ctx } = ctxFor("wizard", 3);
    const max = ctx.sheet.spellcasting!.slots["1"]!;
    for (let i = 0; i < max; i++) expect(await runTool("cast_spell", JSON.stringify({ spell: "Magic Missile", slot_level: 1 }), ctx)).toMatch(/^Cast/);
    expect(await runTool("cast_spell", JSON.stringify({ spell: "Magic Missile", slot_level: 1 }), ctx)).toMatch(/^NOT CAST/);
    expect(await runTool("cast_spell", JSON.stringify({ spell: "Fireball", slot_level: 3 }), ctx)).toMatch(/^ERROR/);
    await runTool("rest", JSON.stringify({ kind: "long" }), ctx);
    expect(ctx.state.slotsUsed).toEqual({});
    expect(ctx.state.hp).toBe(ctx.sheet.hp.max);
  });

  it("lookup_monster returns real SRD numbers", async () => {
    const { ctx } = ctxFor("fighter");
    const out = await runTool("lookup_monster", JSON.stringify({ name: "wolf" }), ctx);
    expect(out).toMatch(/Wolf .*AC \d+, HP \d+/);
    expect(out).toMatch(/Bite: \+\d+ to hit/);
    expect(await runTool("lookup_monster", JSON.stringify({ name: "Glorbnak the Unknowable" }), ctx)).toMatch(/No SRD creature/);
  });

  it("finish_turn payload has safe defaults and SRD item matching works", () => {
    const f = finishSchema.parse({ mood: "calm", summary: "x" });
    expect(f.world_events).toEqual([]);
    expect(f.coins_delta_cp).toBe(0);
    expect(srdItemIndex("Torch")).toBe("torch");
    expect(srdItemIndex("torches")).toBeDefined();
    expect(srdItemIndex("Glowing Moon Shard")).toBeUndefined();
  });
});
