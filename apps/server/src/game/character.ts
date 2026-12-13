/**
 * Character builds: schema, validation and the derived character sheet.
 * The "build" holds every choice the player made; everything else (HP, AC, saves,
 * skills, attacks, spell slots, features) is derived here with the rules engine.
 */
import { z } from "zod";
import { abilityModifier, proficiencyBonus, validatePointBuy, validateStandardArray, averageOf } from "@cozytavern/rules";
import { creatorOptions, type ClassOpt, type EquipItem } from "./creator-options.js";

const ABIL = ["str", "dex", "con", "int", "wis", "cha"] as const;
export type Ab = (typeof ABIL)[number];
const abilityEnum = z.enum(ABIL);
const scores = z.object({ str: z.number().int(), dex: z.number().int(), con: z.number().int(), int: z.number().int(), wis: z.number().int(), cha: z.number().int() });
const text = (max: number) => z.string().max(max).default("");

/* ---------------------------------------------------------------- schema */

export const featChoiceSchema = z.object({
  feat: z.string(),
  spellList: z.enum(["cleric", "druid", "wizard"]).nullable().default(null),   // Magic Initiate
  spellAbility: z.enum(["int", "wis", "cha"]).nullable().default(null),       // Magic Initiate
  cantrips: z.array(z.string()).default([]),                                   // Magic Initiate (2)
  spell: z.string().nullable().default(null),                                  // Magic Initiate (1 level 1)
  proficiencies: z.array(z.string()).default([]),                             // Skilled (3 skills/tools)
  bonuses: z.partialRecord(abilityEnum, z.number().int()).default({}),               // general feats with +1
});
export type FeatChoice = z.infer<typeof featChoiceSchema>;

export const buildSchema = z.object({
  name: z.string().trim().max(60).default(""),
  pronouns: text(30),
  level: z.number().int().min(1).max(20).default(1),
  hpMethod: z.enum(["fixed", "roll"]).default("fixed"),
  hpRolls: z.array(z.number().int().min(1).max(12)).default([]),

  species: z.string().default(""),
  lineage: z.string().nullable().default(null),
  size: z.string().nullable().default(null),
  lineageAbility: z.enum(["int", "wis", "cha"]).nullable().default(null),
  speciesSkills: z.array(z.string()).default([]),
  speciesFeat: featChoiceSchema.nullable().default(null),

  className: z.string().default(""),
  subclass: z.string().nullable().default(null),
  classChoices: z.record(z.string(), z.array(z.string())).default({}),   // key -> picked option indexes
  order: z.string().nullable().default(null),
  fightingStyles: z.array(z.string()).default([]),
  weaponMasteries: z.array(z.string()).default([]),
  invocations: z.array(z.string()).default([]),
  expertise: z.array(z.string()).default([]),

  background: z.string().default(""),
  customBackground: z.object({
    name: z.string().trim().max(60).default("Custom Background"),
    description: text(1000),
    abilities: z.array(abilityEnum).default([]),
    skills: z.array(z.string()).default([]),
    tool: z.string().nullable().default(null),
    feat: z.string().nullable().default(null),
  }).nullable().default(null),
  backgroundChoices: z.record(z.string(), z.array(z.string())).default({}),
  backgroundFeat: featChoiceSchema.nullable().default(null),

  abilityMethod: z.enum(["point-buy", "standard-array", "roll", "manual"]).default("point-buy"),
  baseScores: scores.default({ str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 }),
  rolledScores: z.array(z.number().int()).default([]),
  backgroundBonus: z.partialRecord(abilityEnum, z.number().int()).default({}),
  asi: z.array(z.object({
    level: z.number().int(),
    kind: z.enum(["asi", "feat"]),
    bonuses: z.partialRecord(abilityEnum, z.number().int()).default({}),
    feat: featChoiceSchema.nullable().default(null),
  })).default([]),

  cantrips: z.array(z.string()).default([]),
  spells: z.array(z.string()).default([]),
  spellbook: z.array(z.string()).default([]),
  languages: z.array(z.string()).default([]),

  equipment: z.object({
    classOption: z.string().nullable().default(null),
    backgroundOption: z.string().nullable().default(null),
    picks: z.record(z.string(), z.string()).default({}),
    purchases: z.array(z.object({ index: z.string(), qty: z.number().int().min(1).max(99) })).default([]),
    armor: z.string().nullable().default(null),   // null = best available
    shield: z.boolean().default(true),
  }).default({ classOption: null, backgroundOption: null, picks: {}, purchases: [], armor: null, shield: true }),

  alignment: text(30),
  faith: text(120),
  personality: z.object({
    traits: text(500), ideals: text(500), bonds: text(500), flaws: text(500),
    mannerisms: text(300), voice: text(300), fears: text(300), goals: text(300), quirks: text(300),
  }).default({ traits: "", ideals: "", bonds: "", flaws: "", mannerisms: "", voice: "", fears: "", goals: "", quirks: "" }),
  appearance: z.object({
    age: text(40), height: text(40), weight: text(40), eyes: text(60), hair: text(80), skin: text(80),
    build: text(80), distinguishing: text(400), attire: text(400),
  }).default({ age: "", height: "", weight: "", eyes: "", hair: "", skin: "", build: "", distinguishing: "", attire: "" }),
  backstory: text(6000),
  trinket: text(300),
  portraitPrompt: text(1000),
});
export type Build = z.infer<typeof buildSchema>;

export interface Issue { step: string; message: string }

/* --------------------------------------------------------------- helpers */

const opts = () => creatorOptions();
const uniq = <T>(a: T[]) => [...new Set(a)];
const dupes = (a: string[]) => a.length !== new Set(a).size;

function cls(b: Build) { return opts().classes.find((c) => c.index === b.className); }
function species(b: Build) { return opts().species.find((s) => s.index === b.species); }
function bg(b: Build) { return opts().backgrounds.find((x) => x.index === b.background); }

function levelRows(c: ClassOpt, level: number) { return c.levels.filter((l) => l.level <= level); }
function rowAt(c: ClassOpt, level: number) { return c.levels.find((l) => l.level === level)!; }

export function backgroundAbilities(b: Build): string[] {
  if (b.background === "custom") return b.customBackground?.abilities ?? [];
  return bg(b)?.abilities ?? [];
}

/** Which feat the background grants (and Magic Initiate's default list). */
export function backgroundFeatInfo(b: Build): { feat: string | null; list: "cleric" | "druid" | "wizard" | null } {
  if (b.background === "custom") return { feat: b.customBackground?.feat ?? null, list: null };
  const x = bg(b);
  if (!x) return { feat: null, list: null };
  const note = (x.feat.note ?? (x.index === "sage" ? "Wizard" : "")).toLowerCase();
  const list = note.includes("cleric") ? "cleric" : note.includes("druid") ? "druid" : note.includes("wizard") ? "wizard" : null;
  return { feat: x.feat.index, list };
}

/** Number of feats/ASIs available, with the level each one comes from. */
export function asiLevels(b: Build): number[] {
  const c = cls(b);
  return c ? levelRows(c, b.level).filter((l) => l.asi).map((l) => l.level) : [];
}

export function counts(b: Build) {
  const c = cls(b);
  if (!c) return null;
  const row = rowAt(c, b.level);
  const rows = levelRows(c, b.level);
  const orderBonusCantrip = (b.order === "thaumaturge" || b.order === "magician") ? 1 : 0;
  const champion7 = b.subclass === "champion" && b.level >= 7 ? 1 : 0;
  const maxSpellLevel = Math.max(0, ...Object.keys(row.slots).map(Number));
  return {
    cantrips: row.cantrips + (row.cantrips > 0 ? orderBonusCantrip : 0),
    prepared: row.prepared,
    maxSpellLevel,
    spellbook: c.spellbook ? 6 + 2 * (b.level - 1) : 0,
    weaponMasteries: row.weaponMasteries,
    invocations: row.invocations,
    expertise: rows.reduce((s, l) => s + l.expertise, 0),
    fightingStyles: rows.filter((l) => l.fightingStyle).length + champion7,
    asiLevels: rows.filter((l) => l.asi).map((l) => l.level),
    needsSubclass: b.level >= c.subclassLevel,
  };
}

function featChoiceIssues(step: string, fc: FeatChoice | null, allowedTypes: string[], defaultList: string | null): Issue[] {
  const issues: Issue[] = [];
  if (!fc) return [{ step, message: "Choose a feat" }];
  const feat = opts().feats.find((f) => f.index === fc.feat);
  if (!feat) return [{ step, message: "Unknown feat" }];
  if (!allowedTypes.includes(feat.type)) issues.push({ step, message: `${feat.name} can't be taken here` });
  if (feat.index === "magic-initiate") {
    const list = fc.spellList ?? defaultList;
    if (!list) issues.push({ step, message: "Magic Initiate: choose Cleric, Druid or Wizard spells" });
    if (!fc.spellAbility) issues.push({ step, message: "Magic Initiate: choose the spellcasting ability" });
    const pool = opts().spells.filter((s) => list && s.classes.includes(list));
    if (fc.cantrips.length !== 2 || fc.cantrips.some((x) => !pool.find((s) => s.index === x && s.level === 0)) || dupes(fc.cantrips))
      issues.push({ step, message: "Magic Initiate: pick 2 different cantrips from that list" });
    if (!fc.spell || !pool.find((s) => s.index === fc.spell && s.level === 1))
      issues.push({ step, message: "Magic Initiate: pick 1 level 1 spell from that list" });
  }
  if (feat.index === "skilled") {
    const valid = new Set([...opts().skills.map((s) => s.index), ...opts().tools.map((t) => t.index)]);
    if (fc.proficiencies.length !== 3 || dupes(fc.proficiencies) || fc.proficiencies.some((p) => !valid.has(p)))
      issues.push({ step, message: "Skilled: pick 3 different skills or tools" });
  }
  if (feat.index === "grappler") {
    const pts = Object.values(fc.bonuses).reduce((a, v) => a + (v ?? 0), 0);
    if (pts !== 1 || !Object.keys(fc.bonuses).every((k) => k === "str" || k === "dex"))
      issues.push({ step, message: "Grappler: +1 to Strength or Dexterity" });
  }
  if (feat.type === "epic-boon") {
    const pts = Object.values(fc.bonuses).reduce((a, v) => a + (v ?? 0), 0);
    if (pts !== 1) issues.push({ step, message: `${feat.name}: +1 to one ability score` });
  }
  return issues;
}

/* ------------------------------------------------------------ abilities */

export function finalScores(b: Build): Record<Ab, number> {
  const s = { ...b.baseScores } as Record<Ab, number>;
  for (const [k, v] of Object.entries(b.backgroundBonus)) s[k as Ab] += v ?? 0;
  for (const a of b.asi.filter((x) => x.level <= b.level)) {
    const bon = a.kind === "asi" ? a.bonuses : (a.feat?.bonuses ?? {});
    for (const [k, v] of Object.entries(bon)) s[k as Ab] += Number(v ?? 0);
  }
  for (const k of ABIL) s[k] = Math.min(b.asi.some((a) => a.feat && opts().feats.find((f) => f.index === a.feat!.feat)?.type === "epic-boon") ? 30 : 20, s[k]);
  return s;
}

/* ----------------------------------------------------------- equipment */

export function inventory(b: Build): { items: { name: string; qty: number; index?: string }[]; goldCp: number } {
  const items: { name: string; qty: number; index?: string }[] = [];
  let gold = 0;
  const add = (it: EquipItem) => {
    if (it.pickCategory) {
      const picked = b.equipment.picks[it.pickKey!];
      const item = opts().items.find((x) => x.index === picked);
      items.push(item ? { name: item.name, qty: it.qty, index: item.index } : { name: it.name, qty: it.qty });
    } else items.push({ name: it.name, qty: it.qty, index: it.index });
  };
  const c = cls(b);
  const co = c?.equipment.find((e) => e.label === b.equipment.classOption);
  if (co) { co.items.forEach(add); gold += co.gold * 100; }
  if (b.background === "custom") gold += 50 * 100;
  else {
    const bo = bg(b)?.equipment.find((e) => e.label === b.equipment.backgroundOption);
    if (bo) { bo.items.forEach(add); gold += bo.gold * 100; }
  }
  // purchases are counted in bundles: 1× Arrows = 20 arrows for 1 gp
  for (const p of b.equipment.purchases) {
    const item = opts().items.find((x) => x.index === p.index);
    if (!item) continue;
    items.push({ name: item.name, qty: p.qty * item.bundle, index: item.index });
    gold -= item.costCp * p.qty;
  }
  // merge duplicates
  const merged = new Map<string, { name: string; qty: number; index?: string }>();
  for (const it of items) {
    const k = it.index ?? it.name;
    const cur = merged.get(k);
    if (cur) cur.qty += it.qty; else merged.set(k, { ...it });
  }
  return { items: [...merged.values()], goldCp: gold };
}

/* ---------------------------------------------------------- proficiency */

export function proficiencies(b: Build) {
  const c = cls(b);
  const skills = new Set<string>();
  const tools = new Set<string>();
  const armorWeapons = new Set<string>((c?.proficiencies ?? []).map((p) => p.index));
  // class choices (skills + tools/instruments)
  for (const g of c?.choices ?? []) {
    for (const pick of b.classChoices[g.key] ?? []) {
      if (opts().skills.some((s) => s.index === pick)) skills.add(pick); else tools.add(pick);
    }
  }
  // background
  if (b.background === "custom") {
    b.customBackground?.skills.forEach((s) => skills.add(s));
    if (b.customBackground?.tool) tools.add(b.customBackground.tool);
  } else {
    const x = bg(b);
    x?.skills.forEach((s) => skills.add(s));
    x?.tools.forEach((t) => tools.add(t.index));
    for (const g of x?.choices ?? []) for (const pick of b.backgroundChoices[g.key] ?? []) tools.add(pick);
  }
  b.speciesSkills.forEach((s) => skills.add(s));
  // feats: Skilled
  for (const fc of allFeatChoices(b)) {
    if (fc.feat === "skilled") for (const p of fc.proficiencies) {
      if (opts().skills.some((s) => s.index === p)) skills.add(p); else tools.add(p);
    }
  }
  if (b.order === "protector" || b.order === "warden") armorWeapons.add("martial-weapons");
  if (b.order === "protector") armorWeapons.add("heavy-armor");
  if (b.order === "warden") armorWeapons.add("medium-armor");
  return { skills, tools, armorWeapons };
}

export function allFeatChoices(b: Build): FeatChoice[] {
  const out: FeatChoice[] = [];
  const bf = backgroundFeatInfo(b);
  if (bf.feat) out.push({ ...(b.backgroundFeat ?? featChoiceSchema.parse({ feat: bf.feat })), feat: bf.feat });
  if (species(b)?.originFeat && b.speciesFeat) out.push(b.speciesFeat);
  for (const a of b.asi) if (a.kind === "feat" && a.feat && a.level <= b.level) out.push(a.feat);
  return out;
}

/* ------------------------------------------------------------ validate */

export function validateBuild(b: Build): Issue[] {
  const o = opts();
  const issues: Issue[] = [];
  const push = (step: string, message: string) => issues.push({ step, message });

  if (!b.name) push("concept", "Give your character a name");

  /* species */
  const sp = species(b);
  if (!sp) push("species", "Choose a species");
  else {
    if (sp.lineages.length && !sp.lineages.some((l) => l.index === b.lineage)) push("species", `Choose a ${sp.lineageLabel ?? "lineage"}`);
    if (sp.lineageNeedsAbility && !b.lineageAbility) push("species", "Choose the spellcasting ability for your lineage");
    if (sp.sizeOptions.length && !sp.sizeOptions.includes(b.size ?? "")) push("species", "Choose your size");
    if (sp.skillChoice) {
      if (b.speciesSkills.length !== sp.skillChoice.choose || b.speciesSkills.some((s) => !sp.skillChoice!.options.some((x) => x.index === s)))
        push("species", `${sp.name}: ${sp.skillChoice.desc}`);
    } else if (b.speciesSkills.length) push("species", "This species doesn't grant a skill choice");
    if (sp.originFeat) issues.push(...featChoiceIssues("species", b.speciesFeat, ["origin"], null));
  }

  /* class */
  const c = cls(b);
  const n = counts(b);
  if (!c || !n) push("class", "Choose a class");
  else {
    if (n.needsSubclass && !c.subclasses.some((s) => s.index === b.subclass)) push("class", `Choose a subclass (from level ${c.subclassLevel})`);
    if (!n.needsSubclass && b.subclass) push("class", `Subclasses start at level ${c.subclassLevel}`);
    for (const g of c.choices) {
      const picks = b.classChoices[g.key] ?? [];
      if (picks.length !== g.choose || dupes(picks) || picks.some((p) => !g.options.some((x) => x.index === p)))
        push("skills", `${c.name}: ${g.desc}`);
    }
    if (c.order && !c.order.options.some((x) => x.index === b.order)) push("class", `Choose your ${c.order.label}`);
    const styles = o.feats.filter((f) => f.type === "fighting-style").map((f) => f.index);
    if (b.fightingStyles.length !== n.fightingStyles || dupes(b.fightingStyles) || b.fightingStyles.some((f) => !styles.includes(f)))
      push("class", n.fightingStyles ? `Choose ${n.fightingStyles} Fighting Style${n.fightingStyles > 1 ? "s" : ""}` : "This class has no Fighting Style at this level");
    const prof = proficiencies(b);
    const masteryWeapons = o.items.filter((i) => i.weapon?.mastery && weaponProficient(i.categories, i.weapon.properties, prof.armorWeapons, b.className));
    if (b.weaponMasteries.length !== n.weaponMasteries || dupes(b.weaponMasteries) || b.weaponMasteries.some((w) => !masteryWeapons.some((m) => m.index === w)))
      push("class", n.weaponMasteries ? `Choose ${n.weaponMasteries} weapons for Weapon Mastery` : "No Weapon Mastery for this class");
    if (b.invocations.length !== n.invocations || dupes(b.invocations) || b.invocations.some((i) => !o.invocations.some((x) => x.index === i && x.minLevel <= b.level)))
      push("class", n.invocations ? `Choose ${n.invocations} Eldritch Invocation${n.invocations > 1 ? "s" : ""} (level ${b.level} or lower)` : "No Eldritch Invocations at this level");
    const expertisePool = [...prof.skills, ...(b.className === "rogue" && prof.tools.has("tool-thieves-tools") ? ["tool-thieves-tools"] : [])];
    if (b.expertise.length !== n.expertise || dupes(b.expertise) || b.expertise.some((e) => !expertisePool.includes(e)))
      push("skills", n.expertise ? `Choose ${n.expertise} proficient skills for Expertise` : "No Expertise at this level");

    /* spells */
    const list = o.spells.filter((s) => s.classes.includes(c.index));
    if (b.cantrips.length !== n.cantrips || dupes(b.cantrips) || b.cantrips.some((x) => !list.some((s) => s.index === x && s.level === 0)))
      push("spells", n.cantrips ? `Choose ${n.cantrips} ${c.name} cantrips` : "This class has no cantrips at this level");
    const castable = (x: string) => list.some((s) => s.index === x && s.level >= 1 && s.level <= n.maxSpellLevel);
    if (c.spellbook) {
      if (b.spellbook.length !== n.spellbook || dupes(b.spellbook) || b.spellbook.some((x) => !castable(x)))
        push("spells", `Your spellbook holds ${n.spellbook} Wizard spells (level ${n.maxSpellLevel} or lower)`);
      if (b.spells.length !== n.prepared || b.spells.some((x) => !b.spellbook.includes(x)) || dupes(b.spells))
        push("spells", `Prepare ${n.prepared} spells from your spellbook`);
    } else if (b.spells.length !== n.prepared || dupes(b.spells) || b.spells.some((x) => !castable(x))) {
      push("spells", n.prepared ? `Prepare ${n.prepared} ${c.name} spells (level ${n.maxSpellLevel} or lower)` : "This class has no spells at this level");
    }

    /* ASI / feats */
    for (const lvl of n.asiLevels) {
      const a = b.asi.find((x) => x.level === lvl);
      if (!a) { push("abilities", `Level ${lvl}: choose an Ability Score Improvement or a feat`); continue; }
      if (a.kind === "asi") {
        const vals = Object.values(a.bonuses).filter((v) => v);
        const ok = (vals.length === 1 && vals[0] === 2) || (vals.length === 2 && vals.every((v) => v === 1));
        if (!ok) push("abilities", `Level ${lvl}: +2 to one ability or +1 to two`);
      } else {
        const allowed = lvl >= 19 && c.levels.find((l) => l.level === lvl)?.features.some((f) => f.index.endsWith("epic-boon")) ? ["epic-boon", "general"] : ["general"];
        issues.push(...featChoiceIssues("abilities", a.feat, allowed, null).map((i) => ({ ...i, message: `Level ${lvl}: ${i.message}` })));
      }
    }
    if (b.asi.some((a) => !n.asiLevels.includes(a.level))) push("abilities", "Remove feat/ASI choices above your level");

    /* hp */
    if (b.hpMethod === "roll" && b.hpRolls.length < b.level - 1) push("class", "Roll hit points for every level above 1");
    if (b.hpRolls.some((r) => r > c.hitDie)) push("class", `Hit point rolls can't exceed d${c.hitDie}`);
  }

  /* background */
  if (b.background === "custom") {
    const cb = b.customBackground;
    if (!cb) push("background", "Fill in your custom background");
    else {
      if (cb.abilities.length !== 3 || dupes(cb.abilities)) push("background", "Custom background: choose 3 different abilities");
      if (cb.skills.length !== 2 || dupes(cb.skills) || cb.skills.some((s) => !o.skills.some((x) => x.index === s))) push("background", "Custom background: choose 2 skills");
      if (!cb.tool || !o.tools.some((t) => t.index === cb.tool)) push("background", "Custom background: choose a tool");
      if (!cb.feat || o.feats.find((f) => f.index === cb.feat)?.type !== "origin") push("background", "Custom background: choose an Origin feat");
    }
  } else {
    const x = bg(b);
    if (!x) push("background", "Choose a background");
    else for (const g of x.choices) {
      const picks = b.backgroundChoices[g.key] ?? [];
      if (picks.length !== g.choose || picks.some((p) => !g.options.some((y) => y.index === p))) push("background", `${x.name}: ${g.desc}`);
    }
  }
  const bfi = backgroundFeatInfo(b);
  if (bfi.feat) {
    const fc = { ...(b.backgroundFeat ?? featChoiceSchema.parse({ feat: bfi.feat })), feat: bfi.feat };
    issues.push(...featChoiceIssues("background", fc, ["origin"], bfi.list));
  }

  /* abilities */
  const allowedBonus = backgroundAbilities(b);
  const bonusEntries = Object.entries(b.backgroundBonus).filter(([, v]) => v);
  const bonusVals = bonusEntries.map(([, v]) => v).sort((x, y) => (y ?? 0) - (x ?? 0));
  const bonusOk = ((bonusVals.length === 2 && bonusVals[0] === 2 && bonusVals[1] === 1) || (bonusVals.length === 3 && bonusVals.every((v) => v === 1)))
    && bonusEntries.every(([k]) => allowedBonus.includes(k));
  if (!bonusOk) push("abilities", `Background bonus: +2/+1 or +1/+1/+1 among ${allowedBonus.map((a) => a.toUpperCase()).join(", ") || "your background's abilities"}`);
  const base = b.baseScores;
  if (b.abilityMethod === "point-buy") {
    const pb = validatePointBuy(base);
    if (!pb.valid) pb.errors.forEach((e) => push("abilities", e));
  } else if (b.abilityMethod === "standard-array") {
    if (!validateStandardArray(base)) push("abilities", "Assign 15, 14, 13, 12, 10 and 8 once each");
  } else if (b.abilityMethod === "roll") {
    const given = ABIL.map((a) => base[a]).sort((x, y) => x - y).join(",");
    const rolled = [...b.rolledScores].sort((x, y) => x - y).join(",");
    if (b.rolledScores.length !== 6 || given !== rolled) push("abilities", "Assign each rolled score once");
  } else if (ABIL.some((a) => base[a] < 3 || base[a] > 18)) push("abilities", "Manual scores must be between 3 and 18");

  /* languages */
  const std = o.languages.filter((l) => !["druidic", "thieves-cant"].includes(l.index)).map((l) => l.index);
  if (b.languages.length !== 2 || dupes(b.languages) || b.languages.some((l) => !std.includes(l) || l === "common"))
    push("languages", "Choose 2 languages besides Common");

  /* equipment */
  if (c && !c.equipment.some((e) => e.label === b.equipment.classOption)) push("equipment", "Choose your class starting equipment");
  if (b.background !== "custom" && bg(b) && !bg(b)!.equipment.some((e) => e.label === b.equipment.backgroundOption))
    push("equipment", "Choose your background starting equipment");
  const pickItems = [
    ...(c?.equipment.find((e) => e.label === b.equipment.classOption)?.items ?? []),
    ...(b.background !== "custom" ? bg(b)?.equipment.find((e) => e.label === b.equipment.backgroundOption)?.items ?? [] : []),
  ].filter((i) => i.pickCategory);
  for (const it of pickItems) {
    const picked = o.items.find((x) => x.index === b.equipment.picks[it.pickKey!]);
    if (!picked || !picked.categories.includes(it.pickCategory!)) push("equipment", `Pick: ${it.name}`);
  }
  if (b.equipment.purchases.some((p) => !o.items.some((i) => i.index === p.index))) push("equipment", "Unknown item in purchases");
  if (inventory(b).goldCp < 0) push("equipment", "You can't afford all purchases");

  return issues;
}

/* ----------------------------------------------------------- derive */

function weaponProficient(categories: string[], properties: string[], profs: Set<string>, className: string): boolean {
  if (profs.has("martial-weapons")) return true;
  if (categories.includes("simple-weapons") && profs.has("simple-weapons")) return true;
  // Rogue / Monk / Bard: martial weapons with Finesse or Light
  if (["rogue", "bard"].includes(className) && categories.includes("martial-weapons") && properties.some((p) => p === "finesse" || p === "light")) return true;
  if (className === "monk" && categories.includes("martial-melee-weapons") && properties.includes("light")) return true;
  return false;
}

export interface Sheet {
  complete: boolean;
  issues: Issue[];
  level: number;
  profBonus: number;
  scores: Record<Ab, number>;
  mods: Record<Ab, number>;
  hp: { max: number; perLevel: number[] };
  hitDice: { die: number; count: number };
  ac: { value: number; source: string };
  initiative: number;
  speed: number;
  size: string;
  passivePerception: number;
  saves: { ability: Ab; mod: number; proficient: boolean }[];
  skills: { index: string; name: string; ability: string; mod: number; proficient: boolean; expertise: boolean }[];
  proficiencies: { armorWeapons: string[]; tools: string[]; languages: string[] };
  spellcasting: null | { ability: string; saveDc: number; attack: number; slots: Record<string, number>; cantrips: string[]; prepared: string[]; spellbook: string[]; extra: { source: string; spells: string[]; ability: string }[] };
  attacks: { name: string; toHit: number; damage: string; type: string; notes: string }[];
  features: { source: string; name: string; description: string }[];
  feats: { name: string; source: string }[];
  weaponMasteries: string[];
  inventory: { name: string; qty: number }[];
  gold: { gp: number; sp: number; cp: number };
  summary: string;
}

const fmt = (n: number) => (n >= 0 ? `+${n}` : `${n}`);

export function deriveSheet(b: Build): Sheet {
  const o = opts();
  const issues = validateBuild(b);
  const c = cls(b);
  const sp = species(b);
  const level = b.level;
  const pb = proficiencyBonus(level);
  const scoresF = finalScores(b);
  const mods = Object.fromEntries(ABIL.map((a) => [a, abilityModifier(scoresF[a])])) as Record<Ab, number>;
  const prof = proficiencies(b);
  const feats = allFeatChoices(b);
  const featNames = (idx: string) => o.feats.find((f) => f.index === idx)?.name ?? idx;

  /* HP */
  const perLevel: number[] = [];
  if (c) {
    for (let l = 1; l <= level; l++) {
      const die = l === 1 ? c.hitDie : b.hpMethod === "roll" ? (b.hpRolls[l - 2] ?? averageOf(`1d${c.hitDie}`)) : c.hitDie / 2 + 1;
      perLevel.push(Math.max(1, Math.floor(die) + mods.con) + (sp?.extraHpPerLevel ?? 0));
    }
  }
  const hpMax = perLevel.reduce((a, v) => a + v, 0);

  /* inventory + AC */
  const inv = inventory(b);
  const invItems = inv.items.map((i) => ({ ...i, def: o.items.find((x) => x.index === i.index) }));
  const armors = invItems.filter((i) => i.def?.armor && !i.def.categories.includes("shields"));
  const hasShield = invItems.some((i) => i.def?.categories.includes("shields")) && prof.armorWeapons.has("shields") && b.equipment.shield;
  const canWear = (cats: string[]) =>
    (cats.includes("light-armor") && prof.armorWeapons.has("light-armor")) ||
    (cats.includes("medium-armor") && prof.armorWeapons.has("medium-armor")) ||
    (cats.includes("heavy-armor") && prof.armorWeapons.has("heavy-armor"));
  const armorAc = (a: NonNullable<(typeof o.items)[number]["armor"]>) =>
    a.base + (a.dexBonus ? (a.maxBonus === null ? mods.dex : Math.min(a.maxBonus, mods.dex)) : 0);
  const unarmored = () => {
    if (b.className === "barbarian") return { value: 10 + mods.dex + mods.con, source: "Unarmored Defense (DEX + CON)" };
    if (b.className === "monk" && !hasShield) return { value: 10 + mods.dex + mods.wis, source: "Unarmored Defense (DEX + WIS)" };
    if (b.subclass === "draconic-sorcery" && level >= 3) return { value: 10 + mods.dex + mods.cha, source: "Draconic Resilience (DEX + CHA)" };
    return { value: 10 + mods.dex, source: "Unarmored (10 + DEX)" };
  };
  let ac = unarmored();
  const wearable = armors.filter((a) => canWear(a.def!.categories));
  const chosen = b.equipment.armor === "none" ? null
    : wearable.find((a) => a.index === b.equipment.armor) ?? (b.equipment.armor ? null : wearable.sort((x, y) => armorAc(y.def!.armor!) - armorAc(x.def!.armor!))[0]);
  if (chosen && armorAc(chosen.def!.armor!) >= ac.value) ac = { value: armorAc(chosen.def!.armor!), source: chosen.name };
  if (hasShield) ac = { value: ac.value + 2, source: `${ac.source} + Shield` };
  if (b.fightingStyles.includes("defense") && chosen) ac = { value: ac.value + 1, source: `${ac.source} + Defense` };

  /* speed */
  let speed = sp?.speed ?? 30;
  const unarmoredMove = c?.index === "monk" && !chosen && !hasShield ? Number(rowAt(c, level)?.classSpecific.unarmored_movement_bonus ?? 0) : 0;
  speed += unarmoredMove;
  if (c?.index === "barbarian" && level >= 5 && !chosen?.def?.categories.includes("heavy-armor")) speed += 10;

  /* skills & saves */
  const skills = o.skills.map((s) => {
    const proficient = prof.skills.has(s.index);
    const expertise = b.expertise.includes(s.index);
    return { index: s.index, name: s.name, ability: s.ability, proficient, expertise,
      mod: mods[s.ability as Ab] + (proficient ? pb * (expertise ? 2 : 1) : 0) };
  });
  const saves = ABIL.map((a) => ({ ability: a, proficient: !!c?.saves.includes(a), mod: mods[a] + (c?.saves.includes(a) ? pb : 0) }));
  const perception = skills.find((s) => s.index === "perception")!.mod;

  /* spellcasting */
  let spellcasting: Sheet["spellcasting"] = null;
  const extra: { source: string; spells: string[]; ability: string }[] = [];
  for (const fc of feats) if (fc.feat === "magic-initiate") {
    extra.push({ source: `Magic Initiate (${fc.spellList ?? backgroundFeatInfo(b).list ?? "?"})`, spells: [...fc.cantrips, ...(fc.spell ? [fc.spell] : [])], ability: fc.spellAbility ?? "" });
  }
  if (sp?.lineageNeedsAbility && b.lineage) extra.push({ source: sp.lineages.find((l) => l.index === b.lineage)?.name ?? "Lineage", spells: [], ability: b.lineageAbility ?? "" });
  if (c?.spellcastingAbility) {
    const ab = c.spellcastingAbility as Ab;
    spellcasting = {
      ability: ab, saveDc: 8 + pb + mods[ab], attack: pb + mods[ab],
      slots: rowAt(c, level).slots, cantrips: b.cantrips, prepared: b.spells, spellbook: b.spellbook, extra,
    };
  } else if (extra.length) {
    spellcasting = { ability: "", saveDc: 0, attack: 0, slots: {}, cantrips: [], prepared: [], spellbook: [], extra };
  }

  /* attacks */
  const attacks: Sheet["attacks"] = [];
  for (const it of invItems) {
    const w = it.def?.weapon;
    if (!w?.damage) continue;
    const ranged = it.def!.categories.includes("ranged-weapons");
    const finesse = w.properties.includes("finesse");
    const monkWeapon = c?.index === "monk" && (it.def!.categories.includes("simple-melee-weapons") || (it.def!.categories.includes("martial-melee-weapons") && w.properties.includes("light")));
    const abMod = ranged ? mods.dex : (finesse || monkWeapon) ? Math.max(mods.str, mods.dex) : mods.str;
    const isProf = weaponProficient(it.def!.categories, w.properties, prof.armorWeapons, b.className);
    const archery = b.fightingStyles.includes("archery") && ranged ? 2 : 0;
    const notes = [
      w.properties.map((p) => p.replace(/-/g, " ")).join(", "),
      w.range && ranged ? `range ${w.range.normal}/${w.range.long ?? w.range.normal} ft` : "",
      b.weaponMasteries.includes(it.index!) && w.mastery ? `Mastery: ${w.mastery}` : "",
      isProf ? "" : "not proficient",
    ].filter(Boolean).join(" · ");
    attacks.push({ name: it.name, toHit: abMod + (isProf ? pb : 0) + archery, damage: `${w.damage}${fmt(abMod)}`.replace("+0", ""), type: w.damageType ?? "", notes });
  }
  const martialDie = c?.index === "monk" ? String(rowAt(c, level)?.classSpecific.martial_arts_die ?? "1d6") : null;
  const unarmedMod = martialDie ? Math.max(mods.str, mods.dex) : mods.str;
  attacks.push({ name: "Unarmed Strike", toHit: unarmedMod + pb, damage: martialDie ? `${martialDie}${fmt(unarmedMod)}` : `${Math.max(0, 1 + mods.str)}`, type: "Bludgeoning", notes: martialDie ? "Martial Arts" : "" });
  if (spellcasting && c?.spellcastingAbility) attacks.push({ name: "Spell attack", toHit: spellcasting.attack, damage: "by spell", type: "", notes: `Save DC ${spellcasting.saveDc}` });

  /* features */
  const features: Sheet["features"] = [];
  for (const t of sp?.traits ?? []) features.push({ source: sp!.name, name: t.name, description: t.description });
  const lin = sp?.lineages.find((l) => l.index === b.lineage);
  if (lin) features.push({ source: sp!.name, name: lin.name, description: lin.description });
  if (c) {
    for (const row of levelRows(c, level)) {
      for (const f of row.features) {
        if (/ability-score-improvement|-subclass$|epic-boon/.test(f.index)) continue;
        features.push({ source: `${c.name} ${row.level}`, name: f.name, description: f.description });
      }
      if (b.subclass) for (const f of row.subclassFeatures[b.subclass] ?? []) {
        features.push({ source: `${c.subclasses.find((s) => s.index === b.subclass)?.name ?? "Subclass"} ${row.level}`, name: f.name, description: f.description });
      }
    }
    if (c.order && b.order) {
      const ord = c.order.options.find((x) => x.index === b.order);
      if (ord) features.push({ source: c.name, name: `${c.order.label}: ${ord.name}`, description: ord.description });
    }
  }
  for (const inv2 of b.invocations) {
    const x = o.invocations.find((i) => i.index === inv2);
    if (x) features.push({ source: "Eldritch Invocation", name: x.name, description: x.description });
  }
  for (const fs of b.fightingStyles) {
    const f = o.feats.find((x) => x.index === fs);
    if (f) features.push({ source: "Fighting Style", name: f.name, description: f.description });
  }
  const featList = feats.map((fc) => {
    const f = o.feats.find((x) => x.index === fc.feat);
    if (f) features.push({ source: "Feat", name: f.name, description: f.description });
    return { name: featNames(fc.feat), source: fc === b.speciesFeat ? sp?.name ?? "Species" : b.asi.some((a) => a.feat === fc) ? "Level feat" : "Background" };
  });

  /* languages */
  const langs = ["Common", ...b.languages.map((l) => o.languages.find((x) => x.index === l)?.name ?? l)];
  if (b.className === "rogue") langs.push("Thieves' Cant");
  if (b.className === "druid") langs.push("Druidic");

  const nameOf = (idx: string) => o.tools.find((t) => t.index === idx)?.name ?? idx.replace(/^tool-/, "").replace(/-/g, " ");
  const bgName = b.background === "custom" ? b.customBackground?.name ?? "Custom" : bg(b)?.name ?? "";
  const lineageName = lin ? ` (${lin.name})` : "";
  const subName = b.subclass ? ` (${c?.subclasses.find((s) => s.index === b.subclass)?.name})` : "";

  return {
    complete: issues.length === 0,
    issues,
    level, profBonus: pb, scores: scoresF, mods,
    hp: { max: hpMax, perLevel },
    hitDice: { die: c?.hitDie ?? 8, count: level },
    ac, initiative: mods.dex + (feats.some((f) => f.feat === "alert") ? pb : 0),
    speed, size: b.size ?? sp?.size ?? "Medium",
    passivePerception: 10 + perception,
    saves, skills,
    proficiencies: {
      armorWeapons: [...prof.armorWeapons].map((p) => p.replace(/-/g, " ")),
      tools: [...prof.tools].map(nameOf),
      languages: langs,
    },
    spellcasting, attacks, features, feats: featList,
    weaponMasteries: b.weaponMasteries.map((w) => o.items.find((i) => i.index === w)?.name ?? w),
    inventory: inv.items.map(({ name, qty }) => ({ name, qty })),
    gold: { gp: Math.floor(Math.max(0, inv.goldCp) / 100), sp: Math.floor((Math.max(0, inv.goldCp) % 100) / 10), cp: Math.max(0, inv.goldCp) % 10 },
    summary: [b.name || "Unnamed", [sp ? `${sp.name}${lineageName}` : "", c ? `${c.name}${subName}` : "", c || sp ? String(level) : ""].filter(Boolean).join(" ") || "No species or class yet", bgName].filter(Boolean).join(" · "),
  };
}

export { uniq };
