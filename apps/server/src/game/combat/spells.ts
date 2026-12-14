/**
 * Spells on the board: reads the SRD spell text once and turns it into something the
 * engine can resolve (attack, save, area, healing, buff…). What can't be resolved in code
 * is still cast (slot and action spent) and left to the DM to describe.
 */
import { spells as srdSpells } from "@cozytavern/srd";
import type { AreaSpec, AreaShape } from "@cozytavern/board";
import type { Sheet } from "../character.js";
import type { Ab } from "./types.js";

export interface SpellPlan {
  index: string;
  name: string;
  level: number;
  time: "action" | "bonus" | "reaction" | "other";
  /** 0 = self, 5 = touch */
  rangeFt: number;
  kind: "attack" | "save" | "heal" | "missile" | "buff" | "mark" | "smite" | "utility";
  attack?: "melee" | "ranged";
  save?: Ab;
  half?: boolean;
  damage?: string;
  dmgType?: string;
  /** add the spellcasting modifier to the damage/healing */
  addMod?: boolean;
  upcast?: { dice: string; above: number };
  /** extra rays/beams per slot level (Scorching Ray) or by hero level (Eldritch Blast) */
  rays?: { base: number; perSlot?: number; byLevel?: boolean };
  area?: AreaSpec;
  /** "each creature of your choice": the caster's friends are left out */
  selective?: boolean;
  condition?: string;
  repeatSave?: boolean;
  /** condition lasts until the end of the target's next turn (then ends) */
  shortCondition?: boolean;
  concentration: boolean;
  rounds: number;
  maxTargets: number;
  summary: string;
  /** a buff: +2 AC (shield-of-faith), +1d4 (bless) */
  buff?: "bless" | "ac2";
}

const AB: Record<string, Ab> = { strength: "str", dexterity: "dex", constitution: "con", intelligence: "int", wisdom: "wis", charisma: "cha" };

interface SrdSpell {
  index: string; name: string; level: number; casting_time: string; range: string; duration: string; concentration: boolean;
  description: string; higher_level?: string; attack_type?: string;
  damage?: { damage_type?: { name: string }; damage_at_slot_level?: Record<string, string>; damage_at_character_level?: Record<string, string> };
}

const cache = new Map<string, SpellPlan | null>();

function rounds(duration: string): number {
  const d = duration.toLowerCase();
  const n = Number(d.match(/(\d+)/)?.[1] ?? 1);
  if (d.includes("round")) return n;
  if (d.includes("minute")) return n * 10;
  if (d.includes("hour")) return n * 600;
  if (d.includes("instant")) return 0;
  return 10;
}

export function findSpell(key: string): SrdSpell | undefined {
  const k = key.trim().toLowerCase();
  const all = srdSpells() as unknown as SrdSpell[];
  return all.find((s) => s.index === k || s.name.toLowerCase() === k) ?? all.find((s) => s.index === k.replace(/\s+/g, "-").replace(/'/g, ""));
}

export function spellPlan(key: string): SpellPlan | null {
  if (cache.has(key)) return cache.get(key)!;
  const s = findSpell(key);
  if (!s) { cache.set(key, null); return null; }
  const text = `${s.description} ${s.higher_level ?? ""}`;
  const ct = s.casting_time.toLowerCase();
  const time: SpellPlan["time"] = ct.startsWith("bonus") ? "bonus" : ct.startsWith("reaction") ? "reaction" : ct.startsWith("action") ? "action" : "other";
  const range = s.range.toLowerCase();
  const rangeFt = range.startsWith("touch") ? 5 : range.startsWith("self") ? 0 : Number(range.match(/(\d+)\s*f(ee)?t/)?.[1] ?? 30);

  const dmgAt = s.damage?.damage_at_slot_level ?? s.damage?.damage_at_character_level;
  let damage = dmgAt ? dmgAt[String(s.level)] ?? Object.values(dmgAt)[0] : undefined;
  let dmgType = s.damage?.damage_type?.name;
  if (!damage) {
    const m = s.description.match(/takes? (\d+d\d+)(?: plus your spellcasting ability modifier)? (\w+)? ?damage/i);
    if (m) { damage = m[1]; dmgType ??= m[2] && !/damage/i.test(m[2]) ? m[2] : undefined; }
  }
  const addMod = /(damage|Hit Points) equal to \d+d\d+ plus your spellcasting ability modifier/i.test(s.description) && !!damage;
  const up = text.match(/increases by (\d+d\d+) for (?:each|every) (?:spell )?slot level above (\d)/i);
  const upcast = up ? { dice: up[1]!, above: Number(up[2]) } : undefined;

  // area
  let area: AreaSpec | undefined;
  const line = s.description.match(/(\d+)-foot-long, (\d+)-foot-wide Line|Line (\d+) feet long and (\d+) feet wide/i);
  const shape = s.description.match(/(\d+)-foot(?:-radius)?[- ](Sphere|Cone|Cube|Emanation|Cylinder)/i);
  const radius = s.description.match(/(\d+)-foot-radius/i);
  if (line) area = { shape: "line", sizeFt: Number(line[1] ?? line[3]), widthFt: Number(line[2] ?? line[4]), fromSelf: true };
  else if (shape) area = { shape: shape[2]!.toLowerCase() as AreaShape, sizeFt: Number(shape[1]), fromSelf: rangeFt === 0 };
  else if (radius) area = { shape: "sphere", sizeFt: Number(radius[1]), fromSelf: rangeFt === 0 };
  if (area && (area.shape === "cone" || area.shape === "line" || area.shape === "emanation")) area.fromSelf = true;

  const saveM = s.description.match(/(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) saving throw/i);
  const save = saveM ? AB[saveM[1]!.toLowerCase()] : undefined;
  const half = /half as much damage|half damage/i.test(s.description);
  const condM = s.description.match(/(?:has|have) the (\w+) condition/i);
  const condition = condM?.[1]?.toLowerCase();
  const heal = s.description.match(/regains? (?:a number of )?Hit Points equal to (\d+d\d+)( plus your spellcasting ability modifier)?/i);
  const maxT = Number({ one: 1, two: 2, three: 3, four: 4 }[(s.description.match(/up to (one|two|three|four) creatures/i)?.[1] ?? "one").toLowerCase() as "one"] ?? 1);

  const base: Omit<SpellPlan, "kind"> = {
    index: s.index, name: s.name, level: s.level, time, rangeFt,
    concentration: s.concentration, rounds: rounds(s.duration), maxTargets: maxT,
    summary: s.description.replace(/\s+/g, " ").slice(0, 220),
  };

  let plan: SpellPlan;
  if (s.index === "magic-missile") {
    plan = { ...base, kind: "missile", damage: "1d4+1", dmgType: "Force", rangeFt: rangeFt || 120 };
  } else if (s.index === "divine-smite") {
    plan = { ...base, kind: "smite", damage: damage ?? "2d8", dmgType: "Radiant", upcast: upcast ?? { dice: "1d8", above: 1 } };
  } else if (s.index === "bless" || s.index === "shield-of-faith") {
    plan = { ...base, kind: "buff", buff: s.index === "bless" ? "bless" : "ac2", maxTargets: s.index === "bless" ? 3 : 1 };
  } else if (s.index === "hunters-mark" || s.index === "hex") {
    plan = { ...base, kind: "mark", damage: "1d6", dmgType: s.index === "hex" ? "Necrotic" : "Force" };
  } else if (heal) {
    plan = { ...base, kind: "heal", damage: heal[1], addMod: !!heal[2], upcast };
  } else if (s.attack_type && damage) {
    plan = {
      ...base, kind: "attack", attack: s.attack_type === "melee" ? "melee" : "ranged", damage, dmgType: dmgType ?? "Force", addMod, upcast,
      ...(s.index === "eldritch-blast" ? { rays: { base: 1, byLevel: true } } : s.index === "scorching-ray" ? { rays: { base: 3, perSlot: 1 } } : {}),
    };
  } else if (save && (damage || condition)) {
    plan = {
      ...base, kind: "save", save, half: half && !!damage, damage, dmgType: dmgType ?? "Force", addMod, upcast, area,
      selective: /each creature of your choice|creatures of your choice/i.test(s.description),
      condition,
      repeatSave: /repeats? the save/i.test(s.description) && !/fails the second save/i.test(s.description),
      shortCondition: /until the end of (its|their|the target's) next turn/i.test(s.description),
      maxTargets: area ? 99 : maxT,
    };
  } else {
    plan = { ...base, kind: "utility", area };
  }
  cache.set(key, plan);
  return plan;
}

/** Damage dice of a spell cast at a slot level (cantrips scale with the hero's level). */
export function damageAt(p: SpellPlan, slot: number, heroLevel: number, dice = p.damage ?? "0"): string {
  if (p.level === 0) {
    if (p.rays?.byLevel) return dice;
    const mult = 1 + (heroLevel >= 5 ? 1 : 0) + (heroLevel >= 11 ? 1 : 0) + (heroLevel >= 17 ? 1 : 0);
    return dice.replace(/^(\d+)d(\d+)/, (_, n, d) => `${Number(n) * mult}d${d}`);
  }
  if (!p.upcast || slot <= p.upcast.above) return dice;
  const extra = slot - Math.max(p.level, p.upcast.above);
  const [, en, ed] = p.upcast.dice.match(/(\d+)d(\d+)/)!;
  const m = dice.match(/^(\d+)d(\d+)(.*)$/);
  if (m && m[2] === ed) return `${Number(m[1]) + Number(en) * extra}d${m[2]}${m[3]}`;
  return `${dice}+${Number(en) * extra}d${ed}`;
}

export function raysAt(p: SpellPlan, slot: number, heroLevel: number): number {
  if (!p.rays) return 1;
  if (p.rays.byLevel) return 1 + (heroLevel >= 5 ? 1 : 0) + (heroLevel >= 11 ? 1 : 0) + (heroLevel >= 17 ? 1 : 0);
  return p.rays.base + (p.rays.perSlot ?? 0) * Math.max(0, slot - p.level);
}

/** Spells the hero can cast right now (cantrips, prepared, and spells from feats/species). */
export function heroSpellList(sheet: Sheet): { plan: SpellPlan; mod: number; attack: number; dc: number }[] {
  const sc = sheet.spellcasting;
  if (!sc) return [];
  const out: { plan: SpellPlan; mod: number; attack: number; dc: number }[] = [];
  const seen = new Set<string>();
  const abMod = (ab: string) => sheet.mods[(ab.slice(0, 3).toLowerCase() as Ab)] ?? 0;
  const mainMod = sc.ability ? abMod(sc.ability) : 0;
  const add = (key: string, ability?: string) => {
    const p = spellPlan(key);
    if (!p || seen.has(p.index)) return;
    seen.add(p.index);
    const mod = ability ? abMod(ability) : mainMod;
    const attack = ability ? sheet.profBonus + mod : sc.attack;
    const dc = ability ? 8 + sheet.profBonus + mod : sc.saveDc;
    out.push({ plan: p, mod, attack, dc });
  };
  for (const k of sc.cantrips) add(k);
  for (const k of sc.prepared) add(k);
  for (const e of sc.extra) for (const k of e.spells) add(k, e.ability);
  return out.sort((a, b) => a.plan.level - b.plan.level || a.plan.name.localeCompare(b.plan.name));
}
