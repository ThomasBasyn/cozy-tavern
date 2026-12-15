/**
 * Tools the DM (LLM) can call. Every roll happens here, in code, with real dice.
 * The LLM only decides WHEN a roll is needed and narrates the result.
 */
import { z } from "zod";
import { randomUUID } from "node:crypto";
import {
  cryptoRng, d20Test, attackRoll, rollDamage, roll, applyDamage, heal, deathSave, shortRest, longRest,
  type HpState, type Advantage,
} from "@cozytavern/rules";
import type { ToolDef } from "../ai/openrouter.js";
import { creatorOptions } from "./creator-options.js";
import type { monsters } from "@cozytavern/srd";
import { findMonster } from "./combat/stats.js";
import type { Build, Sheet } from "./character.js";
import type { HeroState } from "./hero.js";

const ADV = { type: "string", enum: ["none", "advantage", "disadvantage"], description: "Only if a rule or situation clearly grants it." };
const SKILLS = ["acrobatics", "animal-handling", "arcana", "athletics", "deception", "history", "insight", "intimidation", "investigation", "medicine", "nature", "perception", "performance", "persuasion", "religion", "sleight-of-hand", "stealth", "survival"];
const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];

const fn = (name: string, description: string, properties: Record<string, unknown>, required: string[]): ToolDef =>
  ({ type: "function", function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } } });

export const DM_TOOLS: ToolDef[] = [
  fn("roll_check", "Ability check for the hero when the outcome is uncertain AND failure has a consequence. Pick a fair DC (5 very easy, 10 easy, 15 medium, 20 hard, 25 very hard).", {
    skill: { type: "string", enum: [...SKILLS, ...ABILITIES], description: "Skill, or a raw ability for checks without a skill." },
    dc: { type: "integer", minimum: 5, maximum: 30 }, reason: { type: "string" }, advantage: ADV,
  }, ["skill", "dc", "reason"]),
  fn("roll_save", "Saving throw for the hero against an effect.", {
    ability: { type: "string", enum: ABILITIES }, dc: { type: "integer", minimum: 5, maximum: 30 }, reason: { type: "string" }, advantage: ADV,
  }, ["ability", "dc", "reason"]),
  fn("hero_attack", "The hero attacks with a weapon from their sheet (or 'Unarmed Strike'). Rolls to hit against the target's AC and, on a hit, rolls damage (applied automatically to a tracked foe).", {
    weapon: { type: "string", description: "Exact attack name from the hero's attack list." },
    target: { type: "string" }, target_ac: { type: "integer", minimum: 5, maximum: 30 }, advantage: ADV,
  }, ["weapon", "target", "target_ac"]),
  fn("enemy_attack", "A creature attacks the hero. Rolls to hit against the hero's AC; on a hit, damage is applied to the hero automatically.", {
    attacker: { type: "string" }, attack_bonus: { type: "integer", minimum: -5, maximum: 20 },
    damage: { type: "string", description: "Dice formula like 1d6+2" }, damage_type: { type: "string" }, advantage: ADV,
  }, ["attacker", "attack_bonus", "damage", "damage_type"]),
  fn("damage_hero", "Damage from a non-attack source (trap, fall, failed save effect). Applied to the hero automatically.", {
    damage: { type: "string", description: "Dice formula like 2d6" }, damage_type: { type: "string" }, reason: { type: "string" },
    half_on_success: { type: "boolean", description: "Set true only if a save just succeeded and the effect deals half damage." },
  }, ["damage", "damage_type", "reason"]),
  fn("heal_hero", "Healing (potion, spell, rest-free healing). Applied automatically.", {
    healing: { type: "string", description: "Dice formula like 2d4+2" }, reason: { type: "string" },
  }, ["healing", "reason"]),
  fn("cast_spell", "The hero casts a spell that uses a slot. Checks and spends the slot. Cantrips don't need this.", {
    spell: { type: "string" }, slot_level: { type: "integer", minimum: 1, maximum: 9 },
  }, ["spell", "slot_level"]),
  fn("death_save", "Roll a death saving throw when the hero starts their turn at 0 HP.", {}, []),
  fn("rest", "The hero takes a short or long rest (only when the fiction allows it).", {
    kind: { type: "string", enum: ["short", "long"] }, hit_dice: { type: "integer", minimum: 0, maximum: 20, description: "Short rest only: hit dice to spend." },
  }, ["kind"]),
  fn("lookup_monster", "Get the SRD stat block summary of a creature (AC, HP, attacks with bonuses and damage). Use it before running a fight with a standard creature.", {
    name: { type: "string", description: "Creature name, e.g. 'Goblin Warrior', 'Wolf', 'Bandit'." },
  }, ["name"]),
  fn("add_foes", "START A FIGHT (or add enemies to the running one). The fight is then played on the battle map: initiative, movement, attacks and enemy turns are all handled by the rules engine. Call it the moment a fight breaks out. For people already in the scene who turn hostile, use their exact name. Uses SRD stats when 'monster' matches.", {
    foes: { type: "array", items: { type: "object", properties: {
      monster: { type: "string", description: "SRD creature name if it is one (e.g. 'Bandit', 'Goblin Warrior', 'Wolf', 'Guard')." }, name: { type: "string", description: "Display name, e.g. 'Goblin lookout', or the exact name of an NPC who attacks." },
      count: { type: "integer", minimum: 1, maximum: 8 }, ac: { type: "integer", description: "Only for non-SRD foes." }, hp: { type: "integer", description: "Only for non-SRD foes." } },
      required: ["name"], additionalProperties: false } },
    surprise: { type: "string", enum: ["none", "hero", "foes"], description: "Who is caught off guard (they roll initiative with disadvantage): 'hero' in an ambush, 'foes' when the hero strikes first unseen." },
  }, ["foes"]),
  fn("damage_foe", "Damage to a tracked foe from something other than hero_attack (spell, trap, ally). hero_attack already applies its damage.", {
    target: { type: "string" }, amount: { type: "integer", minimum: 0 },
  }, ["target", "amount"]),
  fn("end_fight", "End the fight when it stops through the story: enemies surrender, a truce is agreed, or everyone flees for good. (A fight won or lost on the map ends by itself.)", {}, []),
  fn("roll_dice", "Any other roll (random encounter, loot amount, NPC check). Not for the hero's own checks.", {
    formula: { type: "string" }, reason: { type: "string" },
  }, ["formula", "reason"]),
  fn("enter_location", "Call BEFORE describing a different place the hero moves to. Use exit_label for a known exit; otherwise describe the new place. Returns the canon for that place.", {
    exit_label: { type: "string", description: "Exact label of an exit of the current location." },
    new_place: { type: "object", properties: { name: { type: "string" }, kind: { type: "string" }, hint: { type: "string", description: "What this place should be, based on the story." } }, required: ["hint"], additionalProperties: false },
  }, []),
  fn("move_hero", "Move the hero's token on the map when they walk somewhere in the scene (to a person, an exit or a thing). In a fight they can't go further than their speed.", {
    target: { type: "string", description: "Name of a person, exit label, point of interest or object (e.g. 'the bar', 'Marta Quill', 'Front door')." },
  }, ["target"]),
  fn("move_npc", "Move someone else's token on the map when they walk somewhere in the scene: comes over to the hero, goes to the bar, heads for a door. (When they leave the place for good, also set npc_updates status 'left'.)", {
    name: { type: "string", description: "Exact name of the person." },
    target: { type: "string", description: "'the hero', a person's name, an exit label, a point of interest, a building or a thing (e.g. 'the bar', 'Front door', 'The Rusty Anvil')." },
  }, ["name", "target"]),
  fn("finish_turn", "ALWAYS call this exactly once, at the very end of every turn, after your narration. Records what changed. Leave arrays empty when nothing changed.", {
    mood: { type: "string", enum: ["calm", "tavern", "exploration", "tense", "combat", "dungeon", "boss", "sad", "triumphant", "mystery"] },
    summary: { type: "string", description: "One sentence: what happened this turn (for memory)." },
    world_events: { type: "array", items: { type: "object", properties: {
      target: { type: "string", enum: ["location", "exit", "npc"] }, name: { type: "string", description: "Exit label or NPC name; omit for the current location." },
      change: { type: "string" }, reason: { type: "string" } }, required: ["target", "change", "reason"], additionalProperties: false } },
    new_npcs: { type: "array", items: { type: "object", properties: {
      name: { type: "string" }, role: { type: "string" }, appearance: { type: "string", description: "One sentence that starts with who they are: 'A stout old woman with…', 'A wiry young man in…'." }, personality: { type: "string" }, attitude: { type: "integer" },
      at: { type: "string", description: "Where on the map they are right now: a building, door, point of interest or thing by its name (e.g. 'Ferrymen's Guildhall', 'the wharf'), or 'with the hero'." },
      voice: { type: "object", description: "How they sound (used to give them their own voice).", properties: {
        gender: { type: "string", enum: ["male", "female"] }, age: { type: "string", enum: ["young", "adult", "old"] },
        accent: { type: "string", enum: ["american", "british"] }, timbre: { type: "string", enum: ["deep", "warm", "bright", "rough", "soft"] } },
        additionalProperties: false } },
      required: ["name", "appearance", "personality"], additionalProperties: false } },
    dialogue: { type: "array", description: "Who spoke each quoted line in your narration, in order (for character voices).", items: { type: "object", properties: {
      speaker: { type: "string", description: "NPC name" }, first_words: { type: "string", description: "First 3-6 words of their quoted line" } },
      required: ["speaker", "first_words"], additionalProperties: false } },
    npc_updates: { type: "array", items: { type: "object", properties: {
      name: { type: "string" }, attitude_delta: { type: "integer" }, remembers: { type: "string" },
      status: { type: "string", enum: ["here", "left", "dead", "joined_party", "left_party"] } }, required: ["name"], additionalProperties: false } },
    quest_updates: { type: "array", items: { type: "object", properties: {
      title: { type: "string" }, status: { type: "string", enum: ["active", "completed", "failed"] }, note: { type: "string" }, current_objective: { type: "boolean" } },
      required: ["title", "status", "note"], additionalProperties: false } },
    facts: { type: "array", items: { type: "object", properties: {
      kind: { type: "string", enum: ["decision", "promise", "debt", "secret", "relationship", "lore", "lead"] }, text: { type: "string" } },
      required: ["kind", "text"], additionalProperties: false } },
    items_gained: { type: "array", items: { type: "object", properties: { name: { type: "string" }, qty: { type: "integer", minimum: 1 } }, required: ["name"], additionalProperties: false } },
    items_lost: { type: "array", items: { type: "object", properties: { name: { type: "string" }, qty: { type: "integer", minimum: 1 } }, required: ["name"], additionalProperties: false } },
    coins_delta_cp: { type: "integer", description: "Coins gained (+) or spent (-) in copper pieces: 1 gp = 100 cp." },
    xp: { type: "integer", minimum: 0, description: "XP earned this turn (0 if none)." },
    milestone: { type: "boolean", description: "Milestone campaigns only: true when the hero just achieved something big enough in the story to level up." },
    illustrate: { type: "string", description: "RARELY (a few times per session): only for a truly big visual moment (a reveal, a dragon appears, a victory). 25-50 words describing the one picture to paint: who, what they do, where, the light. Leave empty otherwise." },
    minutes_passed: { type: "integer", minimum: 0 },
  }, ["mood", "summary"]),
];

/* ---------------------------------------------------------------- types */

export interface RollEvent {
  id: string; kind: string; label: string; formula: string; dice: number[]; modifier: number; total: number;
  dc?: number | null; success?: boolean | null; advantage?: Advantage; detail?: string;
}

export interface Foe { id: string; name: string; monster?: string; ac: number; hp: number; hpMax: number; down: boolean }

export interface ToolContext {
  foes: Foe[];
  build: Build;
  sheet: Sheet;
  state: HeroState;
  rolls: RollEvent[];
  emit: (event: string, data: unknown) => void;
  enterLocation: (args: { exit_label?: string; new_place?: { name?: string; kind?: string; hint: string } }) => Promise<string>;
  moveHero?: (target: string) => Promise<string>;
  moveNpc?: (name: string, target: string) => Promise<string>;
  /** fights on the board: returns null when there's no map (then foes are only tracked) */
  combat?: {
    addFoes: (foes: { monster?: string; name: string; count?: number; ac?: number; hp?: number }[], surprise: "party" | "foes" | null) => Promise<string | null>;
    end: () => Promise<string | null>;
  };
}

const hpOf = (s: HeroState, max: number): HpState => ({
  hp: s.hp, hpMax: max, tempHp: s.tempHp, deathSaves: s.deathSaves ?? { successes: 0, failures: 0 }, stable: !!s.stable, dead: !!s.dead,
});
const setHp = (s: HeroState, h: HpState) => { s.hp = h.hp; s.tempHp = h.tempHp; s.deathSaves = h.deathSaves; s.stable = h.stable; s.dead = h.dead; };
const adv = (a: unknown): Advantage => (a === "advantage" || a === "disadvantage" ? a : "none");

function pushRoll(ctx: ToolContext, r: Omit<RollEvent, "id">): RollEvent {
  const ev = { id: randomUUID(), ...r };
  ctx.rolls.push(ev);
  ctx.emit("roll", ev);
  return ev;
}

function hpLine(ctx: ToolContext) {
  const s = ctx.state;
  return `Hero HP ${s.hp}/${ctx.sheet.hp.max}${s.tempHp ? ` (+${s.tempHp} temp)` : ""}${s.dead ? " - DEAD" : s.hp === 0 ? (s.stable ? " - unconscious but stable" : ` - DYING (death saves ${s.deathSaves?.successes ?? 0} successes / ${s.deathSaves?.failures ?? 0} failures)`) : ""}`;
}

/* ------------------------------------------------------------- executor */

export async function runTool(name: string, rawArgs: string, ctx: ToolContext): Promise<string> {
  let args: Record<string, any> = {};
  try { args = rawArgs ? JSON.parse(rawArgs) : {}; } catch { return "ERROR: arguments were not valid JSON. Call the tool again."; }
  const { sheet, state } = ctx;
  const exhaustion = state.exhaustion ?? 0;

  switch (name) {
    case "roll_check": {
      const sk = sheet.skills.find((x) => x.index === args.skill);
      const ab = ABILITIES.includes(args.skill) ? args.skill as keyof Sheet["mods"] : null;
      if (!sk && !ab) return `ERROR: unknown skill "${args.skill}".`;
      const mod = sk ? sk.mod : sheet.mods[ab!];
      const r = d20Test({ abilityMod: mod, dc: Number(args.dc), advantage: adv(args.advantage), exhaustion }, cryptoRng);
      const label = `${sk?.name ?? ab!.toUpperCase()} check`;
      pushRoll(ctx, { kind: "check", label, formula: `1d20${mod >= 0 ? "+" : ""}${mod}`, dice: r.rolls, modifier: r.modifier, total: r.total, dc: r.dc, success: r.success, advantage: r.advantage, detail: String(args.reason ?? "") });
      return `${label}: rolled ${r.natural}${r.rolls.length > 1 ? ` (dice ${r.rolls.join(", ")})` : ""} ${r.modifier >= 0 ? "+" : ""}${r.modifier} = ${r.total} vs DC ${args.dc} -> ${r.success ? "SUCCESS" : "FAILURE"}.`;
    }
    case "roll_save": {
      const sv = sheet.saves.find((x) => x.ability === args.ability);
      if (!sv) return `ERROR: unknown ability "${args.ability}".`;
      const r = d20Test({ abilityMod: sv.mod, dc: Number(args.dc), advantage: adv(args.advantage), exhaustion }, cryptoRng);
      const label = `${String(args.ability).toUpperCase()} save`;
      pushRoll(ctx, { kind: "save", label, formula: `1d20${sv.mod >= 0 ? "+" : ""}${sv.mod}`, dice: r.rolls, modifier: r.modifier, total: r.total, dc: r.dc, success: r.success, advantage: r.advantage, detail: String(args.reason ?? "") });
      return `${label}: ${r.total} vs DC ${args.dc} -> ${r.success ? "SUCCESS" : "FAILURE"}.`;
    }
    case "hero_attack": {
      if (state.hp <= 0) return "ERROR: the hero is at 0 HP and can't attack.";
      const want = String(args.weapon ?? "").toLowerCase();
      const at = sheet.attacks.find((a) => a.name.toLowerCase() === want) ?? sheet.attacks.find((a) => a.name.toLowerCase().includes(want) && want.length > 2);
      if (!at || at.damage === "by spell") return `ERROR: no attack named "${args.weapon}". Available: ${sheet.attacks.filter((a) => a.damage !== "by spell").map((a) => a.name).join(", ")}.`;
      const r = attackRoll({ attackBonus: at.toHit, targetAc: Number(args.target_ac), advantage: adv(args.advantage), exhaustion }, cryptoRng);
      pushRoll(ctx, { kind: "attack", label: `${at.name} vs ${args.target}`, formula: `1d20${at.toHit >= 0 ? "+" : ""}${at.toHit}`, dice: r.rolls, modifier: at.toHit, total: r.total, dc: Number(args.target_ac), success: r.hit, advantage: r.advantage, detail: r.critical ? "Critical hit!" : r.natural === 1 ? "Natural 1" : "" });
      let out = `${at.name} attack: ${r.total} vs AC ${args.target_ac} -> ${r.critical ? "CRITICAL HIT" : r.hit ? "HIT" : "MISS"}.`;
      if (r.hit && /\d/.test(at.damage)) {
        const dmg = rollDamage(at.damage, at.type || "damage", cryptoRng, { critical: r.critical });
        pushRoll(ctx, { kind: "damage", label: `${at.name} damage`, formula: at.damage + (r.critical ? " (crit)" : ""), dice: dmg.roll.dice, modifier: dmg.roll.modifier, total: dmg.final, detail: at.type });
        out += ` Damage: ${dmg.final} ${at.type.toLowerCase()}.`;
        const foe = findFoe(ctx, String(args.target));
        if (foe) out += " " + hurtFoe(ctx, foe, dmg.final);
      }
      return out;
    }
    case "enemy_attack": {
      const r = attackRoll({ attackBonus: Number(args.attack_bonus), targetAc: sheet.ac.value, advantage: adv(args.advantage) }, cryptoRng);
      pushRoll(ctx, { kind: "enemy-attack", label: `${args.attacker} attacks`, formula: `1d20${Number(args.attack_bonus) >= 0 ? "+" : ""}${args.attack_bonus}`, dice: r.rolls, modifier: Number(args.attack_bonus), total: r.total, dc: sheet.ac.value, success: r.hit, advantage: r.advantage, detail: r.critical ? "Critical hit!" : "" });
      if (!r.hit) return `${args.attacker}: ${r.total} vs AC ${sheet.ac.value} -> MISS. ${hpLine(ctx)}.`;
      let dmgRes;
      try { dmgRes = rollDamage(String(args.damage), String(args.damage_type), cryptoRng, { critical: r.critical }); } catch (e) { return `ERROR: ${(e as Error).message}`; }
      pushRoll(ctx, { kind: "damage-taken", label: `${args.attacker} damage`, formula: String(args.damage) + (r.critical ? " (crit)" : ""), dice: dmgRes.roll.dice, modifier: dmgRes.roll.modifier, total: dmgRes.final, detail: String(args.damage_type) });
      const o = applyDamage(hpOf(state, sheet.hp.max), dmgRes.final, { critical: r.critical });
      setHp(state, o.state);
      ctx.emit("hero", { hp: state.hp, hpMax: sheet.hp.max, tempHp: state.tempHp, dead: state.dead });
      return `${args.attacker}: ${r.total} vs AC ${sheet.ac.value} -> ${r.critical ? "CRITICAL HIT" : "HIT"} for ${dmgRes.final} ${args.damage_type}. ${o.died ? "The hero DIES." : o.droppedToZero ? "The hero drops to 0 HP and falls unconscious." : ""} ${hpLine(ctx)}.`;
    }
    case "damage_hero": {
      let dmg;
      try { dmg = rollDamage(String(args.damage), String(args.damage_type), cryptoRng); } catch (e) { return `ERROR: ${(e as Error).message}`; }
      const amount = args.half_on_success ? Math.floor(dmg.final / 2) : dmg.final;
      pushRoll(ctx, { kind: "damage-taken", label: String(args.reason ?? "Damage"), formula: String(args.damage), dice: dmg.roll.dice, modifier: dmg.roll.modifier, total: amount, detail: String(args.damage_type) });
      const o = applyDamage(hpOf(state, sheet.hp.max), amount);
      setHp(state, o.state);
      ctx.emit("hero", { hp: state.hp, hpMax: sheet.hp.max, tempHp: state.tempHp, dead: state.dead });
      return `The hero takes ${amount} ${args.damage_type} damage. ${o.died ? "The hero DIES." : o.droppedToZero ? "The hero drops to 0 HP." : ""} ${hpLine(ctx)}.`;
    }
    case "heal_hero": {
      let r;
      try { r = roll(String(args.healing), cryptoRng); } catch (e) { return `ERROR: ${(e as Error).message}`; }
      if (state.dead) return "The hero is dead; healing has no effect.";
      setHp(state, heal(hpOf(state, sheet.hp.max), Math.max(0, r.total)));
      pushRoll(ctx, { kind: "heal", label: String(args.reason ?? "Healing"), formula: String(args.healing), dice: r.dice, modifier: r.modifier, total: r.total });
      ctx.emit("hero", { hp: state.hp, hpMax: sheet.hp.max, tempHp: state.tempHp, dead: state.dead });
      return `Healed ${r.total}. ${hpLine(ctx)}.`;
    }
    case "cast_spell": {
      const lvl = String(args.slot_level);
      const pact = ctx.build.className === "warlock";
      const slots = sheet.spellcasting?.slots ?? {};
      const max = slots[lvl] ?? 0;
      const used = state.slotsUsed?.[lvl] ?? 0;
      if (!max) return `ERROR: the hero has no level ${lvl} spell slots${pact ? " (Pact Magic slots are all one level)" : ""}. Available: ${Object.entries(slots).map(([l, n]) => `${n - (state.slotsUsed?.[l] ?? 0)}/${n} at level ${l}`).join(", ") || "none"}.`;
      if (used >= max) return `NOT CAST: no level ${lvl} slots left (${used}/${max} used). The hero needs a ${pact ? "short or long" : "long"} rest.`;
      state.slotsUsed = { ...(state.slotsUsed ?? {}), [lvl]: used + 1 };
      ctx.emit("hero", { slotsUsed: state.slotsUsed });
      return `Cast ${args.spell} using a level ${lvl} slot (${max - used - 1}/${max} left). Use roll_save / hero_attack / damage tools for its effects; spell attack bonus ${sheet.spellcasting?.attack ?? 0}, save DC ${sheet.spellcasting?.saveDc ?? 0}.`;
    }
    case "death_save": {
      if (state.hp > 0 || state.dead || state.stable) return "No death save needed right now.";
      const r = deathSave(hpOf(state, sheet.hp.max), cryptoRng);
      setHp(state, r.state);
      pushRoll(ctx, { kind: "death-save", label: "Death save", formula: "1d20", dice: [r.natural], modifier: 0, total: r.natural, dc: 10, success: r.outcome === "success" || r.outcome === "revived" || r.outcome === "stable", detail: r.outcome });
      ctx.emit("hero", { hp: state.hp, hpMax: sheet.hp.max, dead: state.dead });
      return `Death save: ${r.natural} -> ${r.outcome.toUpperCase()}. ${hpLine(ctx)}.`;
    }
    case "rest": {
      const base = {
        hp: state.hp, hpMax: sheet.hp.max, tempHp: state.tempHp,
        hitDice: { die: sheet.hitDice.die, max: sheet.hitDice.count, used: state.hitDiceUsed ?? 0 },
        spellSlots: Object.fromEntries(Object.entries(sheet.spellcasting?.slots ?? {}).map(([l, n]) => [l, { max: n, used: state.slotsUsed?.[l] ?? 0 }])),
        resources: {}, exhaustion: state.exhaustion ?? 0, deathSaves: state.deathSaves ?? { successes: 0, failures: 0 },
      };
      if (args.kind === "long") {
        const r = longRest(base);
        state.hp = r.hp; state.tempHp = 0; state.hitDiceUsed = 0; state.slotsUsed = {}; state.exhaustion = r.exhaustion; state.featureUses = {};
        state.deathSaves = { successes: 0, failures: 0 }; state.stable = false;
        ctx.emit("hero", { hp: state.hp, hpMax: sheet.hp.max, slotsUsed: {} });
        return `Long rest complete: HP ${state.hp}/${sheet.hp.max}, all spell slots and hit dice restored${r.exhaustion < base.exhaustion ? ", 1 level of exhaustion removed" : ""}.`;
      }
      const r = shortRest(base, Number(args.hit_dice ?? 0), sheet.mods.con, cryptoRng);
      state.hp = r.state.hp; state.hitDiceUsed = r.state.hitDice.used;
      if (ctx.build.className === "warlock") state.slotsUsed = {};
      // short rest: Action Surge comes back, one use of Second Wind and of Rage
      if (state.featureUses) {
        const u = { ...state.featureUses };
        delete u["action-surge"];
        for (const k of ["second-wind", "rage"]) if (u[k]) u[k] = Math.max(0, u[k]! - 1);
        state.featureUses = u;
      }
      for (const h of r.hitDieRolls) pushRoll(ctx, { kind: "heal", label: "Hit die", formula: `1d${sheet.hitDice.die}${sheet.mods.con >= 0 ? "+" : ""}${sheet.mods.con}`, dice: [h.roll], modifier: sheet.mods.con, total: h.healed });
      ctx.emit("hero", { hp: state.hp, hpMax: sheet.hp.max });
      return `Short rest: healed ${r.healed} with ${r.hitDieRolls.length} hit dice (${sheet.hitDice.count - (state.hitDiceUsed ?? 0)} left).${ctx.build.className === "warlock" ? " Pact Magic slots restored." : ""} ${hpLine(ctx)}.`;
    }
    case "lookup_monster": {
      const m = findMonster(String(args.name));
      if (!m) return `No SRD creature called "${args.name}". Improvise fair stats (a CR 1/4 foe: AC 12-13, ~10 HP, +4 to hit, 1d6+2 damage).`;
      return monsterSummary(m);
    }
    case "add_foes": {
      if (ctx.combat) {
        const surprise = args.surprise === "hero" ? "party" : args.surprise === "foes" ? "foes" : null;
        const r = await ctx.combat.addFoes((args.foes ?? []) as never, surprise);
        if (r) return r;
      }
      const added: string[] = [];
      for (const f of (args.foes ?? []) as { monster?: string; name: string; count?: number; ac?: number; hp?: number }[]) {
        const m = f.monster ? findMonster(f.monster) : findMonster(f.name);
        const n = Math.min(8, Math.max(1, f.count ?? 1));
        for (let i = 0; i < n; i++) {
          const hp = m ? Number(m.hit_points) : Math.max(1, f.hp ?? 10);
          const name = n > 1 ? `${f.name} ${i + 1}` : f.name;
          ctx.foes.push({ id: randomUUID(), name, monster: m?.index, ac: m ? Number(m.armor_class?.[0]?.value ?? 10) : (f.ac ?? 12), hp, hpMax: hp, down: false });
          added.push(name);
        }
      }
      ctx.emit("foes", ctx.foes);
      return `Tracked foes: ${foesLine(ctx)}.`;
    }
    case "damage_foe": {
      const foe = findFoe(ctx, String(args.target));
      if (!foe) return `No tracked foe called "${args.target}". Tracked: ${foesLine(ctx) || "none"}.`;
      return hurtFoe(ctx, foe, Math.max(0, Number(args.amount) || 0));
    }
    case "end_fight": {
      if (ctx.combat) {
        const r = await ctx.combat.end();
        if (r) return r;
      }
      ctx.foes.splice(0, ctx.foes.length);
      ctx.emit("foes", ctx.foes);
      return "Fight over; foes cleared.";
    }
    case "roll_dice": {
      try {
        const r = roll(String(args.formula), cryptoRng);
        pushRoll(ctx, { kind: "dice", label: String(args.reason ?? "Roll"), formula: String(args.formula), dice: r.dice, modifier: r.modifier, total: r.total });
        return `${args.formula} = ${r.total} (dice ${r.dice.join(", ")}).`;
      } catch (e) { return `ERROR: ${(e as Error).message}`; }
    }
    case "enter_location":
      return ctx.enterLocation(args as never);
    case "move_hero":
      return ctx.moveHero ? ctx.moveHero(String(args.target ?? "")) : "No map.";
    case "move_npc":
      return ctx.moveNpc ? ctx.moveNpc(String(args.name ?? ""), String(args.target ?? "")) : "No map.";
    case "finish_turn":
      return "Turn recorded.";
    default:
      return `ERROR: unknown tool ${name}.`;
  }
}

/* ---------------------------------------------------------------- foes */

export function monsterSummary(m: ReturnType<typeof monsters>[number]): string {
  const actions = ((m as unknown as { actions?: { name: string; desc: string; attack_bonus?: number; damage?: { damage_dice?: string; damage_type?: { name: string } }[] }[] }).actions ?? [])
    .map((a) => a.attack_bonus !== undefined
      ? `${a.name}: +${a.attack_bonus} to hit, ${(a.damage ?? []).filter((d) => d.damage_dice).map((d) => `${d.damage_dice} ${d.damage_type?.name ?? ""}`).join(" + ")}`
      : `${a.name}: ${a.desc.slice(0, 160)}`);
  const specials = ((m as unknown as { special_abilities?: { name: string }[] }).special_abilities ?? []).map((a) => a.name);
  return `${m.name} (${m.size} ${m.type}, CR ${m.challenge_rating}, ${m.xp} XP): AC ${m.armor_class?.[0]?.value}, HP ${m.hit_points}, speed ${Object.entries(m.speed).map(([k, v]) => `${k} ${v}`).join(", ")}. `
    + `STR ${m.strength} DEX ${m.dexterity} CON ${m.constitution} INT ${m.intelligence} WIS ${m.wisdom} CHA ${m.charisma}. `
    + `Actions: ${actions.join("; ")}.${specials.length ? ` Traits: ${specials.join(", ")}.` : ""}`
    + (m.damage_resistances?.length ? ` Resists ${m.damage_resistances.join(", ")}.` : "")
    + (m.damage_immunities?.length ? ` Immune ${m.damage_immunities.join(", ")}.` : "");
}

function findFoe(ctx: ToolContext, name: string): Foe | undefined {
  const n = name.trim().toLowerCase();
  const alive = ctx.foes.filter((f) => !f.down);
  return alive.find((f) => f.name.toLowerCase() === n) ?? alive.find((f) => f.name.toLowerCase().startsWith(n) || n.startsWith(f.name.toLowerCase()))
    ?? alive.find((f) => n.includes(f.name.toLowerCase().replace(/ \d+$/, "")));
}

function hurtFoe(ctx: ToolContext, foe: Foe, amount: number): string {
  foe.hp = Math.max(0, foe.hp - amount);
  if (foe.hp === 0) foe.down = true;
  ctx.emit("foes", ctx.foes);
  const left = ctx.foes.filter((f) => !f.down);
  return `${foe.name}: ${foe.down ? "DEFEATED (0 HP)" : `${foe.hp}/${foe.hpMax} HP`}.${left.length ? ` Still standing: ${foesLine(ctx)}.` : " No foes left standing: call end_fight once the fight is over."}`;
}

export function foesLine(ctx: { foes: Foe[] }): string {
  return ctx.foes.filter((f) => !f.down).map((f) => `${f.name} (AC ${f.ac}, ${f.hp}/${f.hpMax} HP)`).join(", ");
}

/* ------------------------------------------------- finish_turn payload */

export const finishSchema = z.object({
  mood: z.string().default("exploration"),
  summary: z.string().default(""),
  world_events: z.array(z.object({ target: z.enum(["location", "exit", "npc"]), name: z.string().optional(), change: z.string(), reason: z.string() })).default([]),
  new_npcs: z.array(z.object({
    name: z.string(), role: z.string().optional(), appearance: z.string(), personality: z.string(), attitude: z.number().int().optional(), at: z.string().optional(),
    voice: z.object({ gender: z.string().optional(), age: z.string().optional(), accent: z.string().optional(), timbre: z.string().optional() }).optional(),
  })).default([]),
  dialogue: z.array(z.object({ speaker: z.string(), first_words: z.string() })).default([]),
  npc_updates: z.array(z.object({ name: z.string(), attitude_delta: z.number().int().optional(), remembers: z.string().optional(), status: z.enum(["here", "left", "dead", "joined_party", "left_party"]).optional() })).default([]),
  quest_updates: z.array(z.object({ title: z.string(), status: z.enum(["active", "completed", "failed"]), note: z.string(), current_objective: z.boolean().optional() })).default([]),
  facts: z.array(z.object({ kind: z.enum(["decision", "promise", "debt", "secret", "relationship", "lore", "lead"]), text: z.string() })).default([]),
  items_gained: z.array(z.object({ name: z.string(), qty: z.number().int().min(1).default(1) })).default([]),
  items_lost: z.array(z.object({ name: z.string(), qty: z.number().int().min(1).default(1) })).default([]),
  coins_delta_cp: z.number().int().default(0),
  xp: z.number().int().min(0).default(0),
  milestone: z.boolean().default(false),
  illustrate: z.string().max(600).optional(),
  minutes_passed: z.number().int().min(0).default(0),
});
export type FinishPayload = z.infer<typeof finishSchema>;

/** Match an item name to the SRD list (for icons, slots and stats). */
export function srdItemIndex(name: string): string | undefined {
  const full = name.trim().toLowerCase();
  const singular = (x: string) => [x, x.replace(/es$/, ""), x.replace(/s$/, "")];
  const items = creatorOptions().items;
  const wanted = new Set(singular(full));
  return (items.find((i) => i.name.toLowerCase() === full) ?? items.find((i) => singular(i.name.toLowerCase()).some((v) => wanted.has(v))))?.index;
}
