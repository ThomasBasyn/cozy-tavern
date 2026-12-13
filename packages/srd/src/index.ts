/**
 * SRD 5.2 (2024) data loader. Files are read lazily and cached in memory.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data");
const cache = new Map<string, unknown[]>();

function load<T>(name: string): T[] {
  let rows = cache.get(name);
  if (!rows) {
    rows = JSON.parse(fs.readFileSync(path.join(dataDir, `5e-SRD-${name}.json`), "utf8")) as unknown[];
    cache.set(name, rows);
  }
  return rows as T[];
}

/* ---------------------------------------------------------------- types */

export interface Ref { index: string; name: string; url?: string }

export interface SrdMonster {
  index: string;
  name: string;
  size: string;
  type: string;
  alignment: string;
  armor_class: { value: number; type?: string }[];
  hit_points: number;
  hit_dice: string;
  hit_points_roll?: string;
  speed: Record<string, string>;
  strength: number; dexterity: number; constitution: number;
  intelligence: number; wisdom: number; charisma: number;
  challenge_rating: number;
  proficiency_bonus?: number;
  xp: number;
  damage_resistances: string[];
  damage_vulnerabilities: string[];
  damage_immunities: string[];
  condition_immunities: Ref[];
  senses: Record<string, string | number>;
  languages: string;
  special_abilities?: unknown[];
  actions?: unknown[];
  legendary_actions?: unknown[];
  [key: string]: unknown;
}

export interface SrdClass {
  index: string;
  name: string;
  hit_die: number;
  saving_throws: Ref[];
  proficiencies: Ref[];
  proficiency_choices: unknown[];
  subclasses: Ref[];
  [key: string]: unknown;
}

export interface SrdClassLevel {
  index: string;
  level: number;
  prof_bonus: number;
  features: Ref[];
  spellcasting?: Record<string, number>;
  class_specific?: Record<string, unknown>;
  class: Ref;
  subclass?: Ref;
}

export interface SrdSpell {
  index: string;
  name: string;
  level: number;
  school: Ref;
  classes: Ref[];
  [key: string]: unknown;
}

/* ------------------------------------------------------------- getters */

export const monsters = () => load<SrdMonster>("Monsters");
export const classes = () => load<SrdClass>("Classes");
export const classLevels = () => load<SrdClassLevel>("Levels");
export const subclasses = () => load<Ref & Record<string, unknown>>("Subclasses");
export const species = () => load<Ref & Record<string, unknown>>("Species");
export const subspecies = () => load<Ref & Record<string, unknown>>("Subspecies");
export const backgrounds = () => load<Ref & Record<string, unknown>>("Backgrounds");
export const spells = () => load<SrdSpell>("Spells");
export const equipment = () => load<Ref & Record<string, unknown>>("Equipment");
export const magicItems = () => load<Ref & Record<string, unknown>>("Magic-Items");
export const conditions = () => load<Ref & Record<string, unknown>>("Conditions");
export const skills = () => load<Ref & { ability_score: Ref } & Record<string, unknown>>("Skills");
export const feats = () => load<Ref & Record<string, unknown>>("Feats");
export const traits = () => load<Ref & Record<string, unknown>>("Traits");
export const features = () => load<Ref & Record<string, unknown>>("Features");
export const proficiencies = () => load<Ref & { type: string } & Record<string, unknown>>("Proficiencies");
export const weaponProperties = () => load<Ref & { description?: string }>("Weapon-Properties");
export const weaponMasteries = () => load<Ref & { description?: string }>("Weapon-Mastery-Properties");
export const languages = () => load<Ref & { is_rare?: boolean } & Record<string, unknown>>("Languages");

export function getMonster(index: string): SrdMonster | undefined {
  return monsters().find((m) => m.index === index);
}

export function getClass(index: string): SrdClass | undefined {
  return classes().find((c) => c.index === index);
}

/** Base class level row (without subclass-specific rows). */
export function getClassLevel(classIndex: string, level: number): SrdClassLevel | undefined {
  return classLevels().find((l) => l.class.index === classIndex && l.level === level && !l.subclass);
}

/** Spell slots per spell level for a single-class character, e.g. { "1": 4, "2": 3, "3": 2 }. */
export function spellSlotsFor(classIndex: string, level: number): Record<string, number> {
  const sc = getClassLevel(classIndex, level)?.spellcasting;
  const slots: Record<string, number> = {};
  if (!sc) return slots;
  for (let lvl = 1; lvl <= 9; lvl++) {
    const n = sc[`spell_slots_level_${lvl}`] ?? 0;
    if (n > 0) slots[String(lvl)] = n;
  }
  return slots;
}

/** Ability used by a skill, e.g. "stealth" -> "dex". */
export function skillAbility(skillIndex: string): string | undefined {
  return skills().find((s) => s.index === skillIndex)?.ability_score.index;
}
