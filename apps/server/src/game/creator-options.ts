/**
 * Everything the character creator can choose from, built once from the SRD 5.2 data.
 * The same object is used by the UI (sent as JSON) and by the server-side validator.
 */
import * as srd from "@cozytavern/srd";

/* ---------------------------------------------------------------- types */

export interface Opt { index: string; name: string }
export interface ChoiceGroup { key: string; desc: string; choose: number; options: Opt[] }

export interface EquipItem {
  name: string;
  qty: number;
  index?: string;          // equipment index (absent for category picks)
  pickCategory?: string;   // "choose one from this category"
  pickKey?: string;        // key in build.equipmentPicks
}
export interface EquipOption { label: string; items: EquipItem[]; gold: number }

export interface SpeciesOpt {
  index: string; name: string; size: string | null; sizeOptions: string[]; speed: number;
  traits: { index: string; name: string; description: string }[];
  lineages: { index: string; name: string; description: string }[];
  lineageLabel: string | null;
  lineageNeedsAbility: boolean;           // elf / gnome / tiefling: pick INT/WIS/CHA
  skillChoice: ChoiceGroup | null;        // elf keen senses, human skillful
  originFeat: boolean;                    // human versatile
  extraHpPerLevel: number;                // dwarven toughness
}

export interface ClassLevelOpt {
  level: number;
  profBonus: number;
  features: { index: string; name: string; description: string }[];
  subclassFeatures: Record<string, { index: string; name: string; description: string }[]>;
  cantrips: number;
  prepared: number;
  slots: Record<string, number>;
  weaponMasteries: number;
  invocations: number;
  asi: boolean;            // ASI / feat slot gained at this level
  expertise: number;       // expertise picks gained at this level
  fightingStyle: boolean;  // fighting style gained at this level
  classSpecific: Record<string, unknown>;
}

export interface ClassOpt {
  index: string; name: string; hitDie: number; primaryAbilities: string[];
  saves: string[];
  proficiencies: Opt[];
  choices: ChoiceGroup[];
  equipment: EquipOption[];
  spellcastingAbility: string | null;
  subclasses: { index: string; name: string; description: string }[];
  subclassLevel: number;
  levels: ClassLevelOpt[];
  order: { key: string; label: string; options: { index: string; name: string; description: string }[] } | null;
  spellbook: boolean;
}

export interface BackgroundOpt {
  index: string; name: string; abilities: string[];
  feat: { index: string; name: string; note?: string };
  skills: string[]; tools: Opt[];
  choices: ChoiceGroup[];
  equipment: EquipOption[];
}

export interface CreatorOptions {
  species: SpeciesOpt[];
  classes: ClassOpt[];
  backgrounds: BackgroundOpt[];
  feats: { index: string; name: string; type: string; description: string }[];
  skills: { index: string; name: string; ability: string }[];
  languages: { index: string; name: string; rare: boolean }[];
  tools: Opt[];
  spells: {
    index: string; name: string; level: number; school: string; classes: string[]; castingTime: string;
    range: string; components: string[]; duration: string; concentration: boolean; ritual: boolean; description: string;
  }[];
  items: {
    index: string; name: string; categories: string[]; costCp: number; weight: number | null;
    /** Items sold in bundles (20 arrows, 50 ball bearings…): costCp buys this many. */
    bundle: number;
    /** Equipment packs: what's inside (unpacked when a hero is created). */
    contents?: { index: string; qty: number }[];
    description?: string;
    /** Tools: ability used, what you can do with it, what you can craft. */
    tool?: { ability: string | null; utilize: { name: string; dc: number | null; ability: string | null }[]; craft: string[] };
    armor?: { base: number; dexBonus: boolean; maxBonus: number | null; stealthDisadvantage: boolean; strMin: number; don: string | null; doff: string | null };
    weapon?: { damage: string | null; damageType: string | null; twoHanded: string | null; properties: string[]; mastery: string | null; range: { normal: number; long?: number } | null };
  }[];
  invocations: { index: string; name: string; minLevel: number; description: string }[];
  weaponProperties: { index: string; name: string; description: string }[];
  masteries: { index: string; name: string; description: string }[];
  alignments: string[];
  abilities: string[];
}

/* -------------------------------------------------------------- helpers */

const strip = (s: string) => s.replace(/^(Skill|Tool|Saving Throw): /, "");
const cleanText = (s: string) => s.replace(/â€™/g, "’").replace(/â€™/g, "’");

function flattenOptions(from: any): Opt[] {
  const out: Opt[] = [];
  for (const o of from?.options ?? []) {
    if (o.option_type === "reference" && o.item) out.push({ index: o.item.index, name: strip(o.item.name) });
    else if (o.option_type === "choice" && o.choice) out.push(...flattenOptions(o.choice.from));
  }
  return out;
}

function choiceGroups(groups: any[] | undefined, prefix: string): ChoiceGroup[] {
  return (groups ?? []).map((g, i) => ({
    key: `${prefix}-${i}`,
    desc: cleanText(g.desc ?? ""),
    choose: g.choose ?? 1,
    options: flattenOptions(g.from),
  }));
}

function costInCp(cost: any): number {
  if (!cost) return 0;
  const mult: Record<string, number> = { cp: 1, sp: 10, ep: 50, gp: 100, pp: 1000 };
  return Math.round((cost.quantity ?? 0) * (mult[cost.unit] ?? 100));
}

function equipOptions(groups: any[] | undefined, prefix: string): EquipOption[] {
  const g = groups?.[0];
  if (!g) return [];
  const letters = "ABCDEFG";
  return (g.from?.options ?? []).map((opt: any, oi: number) => {
    const raw = opt.option_type === "multiple" ? opt.items : [opt];
    const items: EquipItem[] = [];
    let gold = 0;
    raw.forEach((it: any, ii: number) => {
      if (it.option_type === "money") { gold += it.count; return; }
      if (it.option_type === "counted_reference") {
        const isCategory = String(it.of?.url ?? "").includes("equipment-categories");
        items.push(isCategory
          ? { name: `${it.of.name} (your choice)`, qty: it.count, pickCategory: it.of.index, pickKey: `${prefix}-${oi}-${ii}` }
          : { name: it.of.name, qty: it.count, index: it.of.index });
        return;
      }
      if (it.option_type === "choice") {
        const cat = it.choice?.from?.equipment_category;
        if (cat) items.push({ name: `${cat.name.replace(/s$/, "")} (your choice)`, qty: it.choice.choose ?? 1, pickCategory: cat.index, pickKey: `${prefix}-${oi}-${ii}` });
      }
    });
    return { label: letters[oi] ?? String(oi + 1), items, gold };
  });
}

/** SRD 5.2 Eldritch Invocations (short summaries) with the minimum Warlock level. */
const INVOCATIONS = [
  { index: "armor-of-shadows", name: "Armor of Shadows", minLevel: 1, description: "Cast Mage Armor on yourself without expending a spell slot." },
  { index: "eldritch-mind", name: "Eldritch Mind", minLevel: 1, description: "Advantage on Constitution saves to maintain Concentration." },
  { index: "pact-of-the-blade", name: "Pact of the Blade", minLevel: 1, description: "Conjure or bond a pact weapon; use Charisma for its attack and damage rolls." },
  { index: "pact-of-the-chain", name: "Pact of the Chain", minLevel: 1, description: "Learn Find Familiar and cast it without a slot; your familiar can take special forms." },
  { index: "pact-of-the-tome", name: "Pact of the Tome", minLevel: 1, description: "A Book of Shadows grants three cantrips and two level 1 ritual spells from any class." },
  { index: "agonizing-blast", name: "Agonizing Blast", minLevel: 2, description: "Add your Charisma modifier to the damage of one chosen Warlock damage cantrip." },
  { index: "devils-sight", name: "Devil's Sight", minLevel: 2, description: "See normally in Dim Light and Darkness, magical or not, within 120 feet." },
  { index: "eldritch-spear", name: "Eldritch Spear", minLevel: 2, description: "One chosen damage cantrip gains a much longer range." },
  { index: "fiendish-vigor", name: "Fiendish Vigor", minLevel: 2, description: "Cast False Life on yourself without a slot, with maximized temporary hit points." },
  { index: "lessons-of-the-first-ones", name: "Lessons of the First Ones", minLevel: 2, description: "Gain one Origin feat of your choice." },
  { index: "mask-of-many-faces", name: "Mask of Many Faces", minLevel: 2, description: "Cast Disguise Self without expending a spell slot." },
  { index: "misty-visions", name: "Misty Visions", minLevel: 2, description: "Cast Silent Image without expending a spell slot." },
  { index: "otherworldly-leap", name: "Otherworldly Leap", minLevel: 2, description: "Cast Jump on yourself without expending a spell slot." },
  { index: "repelling-blast", name: "Repelling Blast", minLevel: 2, description: "A chosen damage cantrip can push a Large or smaller creature 10 feet away." },
  { index: "ascendant-step", name: "Ascendant Step", minLevel: 5, description: "Cast Levitate on yourself without expending a spell slot." },
  { index: "eldritch-smite", name: "Eldritch Smite", minLevel: 5, description: "Expend a Pact Magic slot on a pact weapon hit for extra Force damage and knock the target Prone." },
  { index: "gaze-of-two-minds", name: "Gaze of Two Minds", minLevel: 5, description: "Touch a willing creature to perceive through its senses." },
  { index: "gift-of-the-depths", name: "Gift of the Depths", minLevel: 5, description: "Breathe underwater, gain a Swim Speed, and cast Water Breathing once without a slot." },
  { index: "investment-of-the-chain-master", name: "Investment of the Chain Master", minLevel: 5, description: "Your familiar gains flying or swimming speed and stronger attacks." },
  { index: "master-of-myriad-forms", name: "Master of Myriad Forms", minLevel: 5, description: "Cast Alter Self without expending a spell slot." },
  { index: "one-with-shadows", name: "One with Shadows", minLevel: 5, description: "While in Dim Light or Darkness, cast Invisibility on yourself without a slot." },
  { index: "thirsting-blade", name: "Thirsting Blade", minLevel: 5, description: "Attack twice with your pact weapon when you take the Attack action." },
  { index: "whispers-of-the-grave", name: "Whispers of the Grave", minLevel: 7, description: "Cast Speak with Dead without expending a spell slot." },
  { index: "gift-of-the-protectors", name: "Gift of the Protectors", minLevel: 9, description: "Creatures whose names are in your Book of Shadows can stay at 1 HP instead of dropping to 0." },
  { index: "lifedrinker", name: "Lifedrinker", minLevel: 9, description: "Pact weapon hits deal extra damage, and you can heal by spending a Hit Point Die." },
  { index: "visions-of-distant-realms", name: "Visions of Distant Realms", minLevel: 9, description: "Cast Arcane Eye without expending a spell slot." },
  { index: "devouring-blade", name: "Devouring Blade", minLevel: 12, description: "Thirsting Blade grants an additional attack." },
  { index: "witch-sight", name: "Witch Sight", minLevel: 15, description: "Truesight out to 30 feet." },
];

const ORDERS: Record<string, ClassOpt["order"]> = {
  cleric: { key: "divineOrder", label: "Divine Order", options: [
    { index: "protector", name: "Protector", description: "Proficiency with Martial weapons and training with Heavy armor." },
    { index: "thaumaturge", name: "Thaumaturge", description: "One extra Cleric cantrip, and add your Wisdom modifier (min +1) to Intelligence (Arcana or Religion) checks." },
  ] },
  druid: { key: "primalOrder", label: "Primal Order", options: [
    { index: "magician", name: "Magician", description: "One extra Druid cantrip, and add your Wisdom modifier (min +1) to Intelligence (Arcana or Nature) checks." },
    { index: "warden", name: "Warden", description: "Proficiency with Martial weapons and training with Medium armor." },
  ] },
};

/**
 * Price fixes: the upstream 5e-database 2024 data has a few wrong costs.
 * Values below are the SRD 5.2 prices, in copper pieces.
 */
const PRICE_FIXES_CP: Record<string, number> = {
  javelin: 50,          // 5 sp (data: 5 gp)
  spear: 100,           // 1 gp (data: 5 gp)
  dart: 5,              // 5 cp (data: 5 gp)
  "hand-crossbow": 7500, // 75 gp (data: 25 gp)
  longbow: 5000,        // 50 gp (data: 5 gp)
};

/* Weapon mastery count for classes whose level table doesn't list it. */
const FIXED_MASTERY: Record<string, number> = { paladin: 2, ranger: 2, rogue: 2 };

/* ---------------------------------------------------------------- build */

let cached: CreatorOptions | null = null;

export function creatorOptions(): CreatorOptions {
  if (cached) return cached;

  const traitsByIndex = new Map(srd.traits().map((t: any) => [t.index, t]));
  const featureByIndex = new Map(srd.features().map((f: any) => [f.index, f]));
  const feature = (idx: string) => {
    const f: any = featureByIndex.get(idx);
    return { index: idx, name: f?.name ?? idx, description: cleanText(f?.description ?? "") };
  };

  /* species */
  const subspecies = srd.subspecies() as any[];
  const species: SpeciesOpt[] = (srd.species() as any[]).map((s) => {
    const traits = (s.traits ?? []).map((t: any) => {
      const full: any = traitsByIndex.get(t.index);
      return { index: t.index, name: t.name, description: cleanText(full?.description ?? "") };
    });
    const lineages = subspecies.filter((x) => x.species?.index === s.index).map((x) => ({
      index: x.index,
      name: x.name.replace(/^(Draconic Ancestor|Elven Lineage|Gnomish Lineage|Giant Ancestry|Fiendish Legacy): /, ""),
      description: (x.traits ?? []).map((t: any) => {
        const full: any = traitsByIndex.get(t.index);
        return full?.description ? `${t.name}: ${cleanText(full.description)}` : t.name;
      }).join("\n") || (x.damage_type ? `Damage type: ${x.damage_type.name}` : ""),
    }));
    const lineageTrait = (s.traits ?? []).find((t: any) => /ancestry|lineage|legacy/.test(t.index));
    const skillTrait: any = (s.traits ?? []).map((t: any) => traitsByIndex.get(t.index)).find((t: any) => t?.proficiency_choices);
    const sizeOptions = (s.size_options?.from?.options ?? []).map((o: any) => o.size);
    return {
      index: s.index, name: s.name, size: s.size ?? null, sizeOptions, speed: s.speed,
      traits, lineages,
      lineageLabel: lineageTrait?.name ?? null,
      lineageNeedsAbility: ["elf", "gnome", "tiefling"].includes(s.index),
      skillChoice: skillTrait ? {
        key: `species-${s.index}-skill`, desc: skillTrait.proficiency_choices.desc, choose: skillTrait.proficiency_choices.choose ?? 1,
        options: flattenOptions(skillTrait.proficiency_choices.from).map((o) => ({ index: o.index.replace(/^skill-/, ""), name: o.name })),
      } : null,
      originFeat: (s.traits ?? []).some((t: any) => t.index === "versatile"),
      extraHpPerLevel: (s.traits ?? []).some((t: any) => t.index === "dwarven-toughness") ? 1 : 0,
    };
  });

  /* classes */
  const allLevels = srd.classLevels() as any[];
  const subclassesAll = srd.subclasses() as any[];
  const classes: ClassOpt[] = (srd.classes() as any[]).map((c) => {
    const base = allLevels.filter((l) => l.class.index === c.index && !l.subclass).sort((a, b) => a.level - b.level);
    const subRows = allLevels.filter((l) => l.class.index === c.index && l.subclass);
    let lastMastery = FIXED_MASTERY[c.index] ?? 0;
    const levels: ClassLevelOpt[] = base.map((l) => {
      const featIdx: string[] = (l.features ?? []).map((f: any) => f.index);
      const cs = l.class_specific ?? {};
      if (typeof cs.weapon_mastery === "number") lastMastery = cs.weapon_mastery;
      const sc = l.spellcasting ?? {};
      const slots: Record<string, number> = {};
      for (let i = 1; i <= 9; i++) if ((sc[`spell_slots_level_${i}`] ?? 0) > 0) slots[String(i)] = sc[`spell_slots_level_${i}`];
      const subclassFeatures: ClassLevelOpt["subclassFeatures"] = {};
      for (const r of subRows.filter((r) => r.level === l.level)) {
        subclassFeatures[r.subclass.index] = (r.features ?? []).map((f: any) => feature(f.index));
      }
      return {
        level: l.level,
        profBonus: l.prof_bonus,
        features: featIdx.filter((i) => !i.endsWith("-subclass-feature")).map(feature),
        subclassFeatures,
        cantrips: sc.cantrips_known ?? 0,
        prepared: sc.prepared_spells ?? 0,
        slots,
        weaponMasteries: featIdx.some((i) => i.endsWith("weapon-mastery")) || lastMastery ? lastMastery : 0,
        invocations: Number(cs.eldritch_invocations ?? 0),
        asi: featIdx.some((i) => i.endsWith("ability-score-improvement") || i.endsWith("epic-boon")),
        expertise: featIdx.filter((i) => i.endsWith("-expertise")).length * 2,
        fightingStyle: featIdx.some((i) => i.endsWith("fighting-style")),
        classSpecific: cs,
      };
    });
    const sub = (c.subclasses ?? []).map((s: any) => {
      const full = subclassesAll.find((x) => x.index === s.index);
      return { index: s.index, name: s.name, description: cleanText(full?.description ?? full?.subclass_flavor ?? "") };
    });
    const subclassLevel = base.find((l) => (l.features ?? []).some((f: any) => f.index.endsWith("-subclass")))?.level ?? 3;
    const skillGroups = choiceGroups(c.proficiency_choices, `class-${c.index}`).map((g) => ({
      ...g,
      options: g.options.map((o) => ({ index: o.index.replace(/^skill-/, ""), name: o.name })),
    }));
    return {
      index: c.index, name: c.name, hitDie: c.hit_die,
      primaryAbilities: (c.primary_ability?.ability_scores ?? []).map((a: any) => a.index),
      saves: (c.saving_throws ?? []).map((s: any) => s.index),
      proficiencies: (c.proficiencies ?? []).filter((p: any) => !p.index.startsWith("saving-throw")).flatMap((p: any) =>
        p.index === "all-armor"
          ? [{ index: "light-armor", name: "Light Armor" }, { index: "medium-armor", name: "Medium Armor" }, { index: "heavy-armor", name: "Heavy Armor" }]
          : [{ index: p.index, name: strip(p.name) }]),
      choices: skillGroups,
      equipment: equipOptions(c.starting_equipment_options, `class-${c.index}`),
      spellcastingAbility: c.spellcasting?.spellcasting_ability?.index ?? null,
      subclasses: sub,
      subclassLevel,
      levels,
      order: ORDERS[c.index] ?? null,
      spellbook: c.index === "wizard",
    };
  });

  /* backgrounds */
  const backgrounds: BackgroundOpt[] = (srd.backgrounds() as any[]).map((b) => {
    const profs = (b.proficiencies ?? []) as Opt[];
    return {
      index: b.index, name: b.name,
      abilities: (b.ability_scores ?? []).map((a: any) => a.index),
      feat: { index: b.feat.index, name: b.feat.name, note: b.feat.note },
      skills: profs.filter((p) => p.index.startsWith("skill-")).map((p) => p.index.replace(/^skill-/, "")),
      tools: profs.filter((p) => !p.index.startsWith("skill-")).map((p) => ({ index: p.index, name: strip(p.name) })),
      choices: choiceGroups(b.proficiency_choices, `bg-${b.index}`),
      equipment: equipOptions(b.equipment_options, `bg-${b.index}`),
    };
  });

  /* tools (for custom backgrounds, Skilled feat, monk) */
  const tools = (srd.proficiencies() as any[])
    .filter((p) => ["Tools", "Artisan's Tools", "Musical Instruments"].includes(p.type))
    .map((p) => ({ index: p.index, name: strip(p.name) }))
    .sort((a, b) => a.name.localeCompare(b.name));

  /* items */
  const items = (srd.equipment() as any[]).map((e) => {
    const cats = (e.equipment_categories ?? []).map((c: any) => c.index);
    const item: CreatorOptions["items"][number] = {
      index: e.index, name: e.name, categories: cats, costCp: PRICE_FIXES_CP[e.index] ?? costInCp(e.cost), weight: e.weight ?? null,
      bundle: typeof e.quantity === "number" && e.quantity > 1 ? e.quantity : 1,
    };
    if (Array.isArray(e.contents)) item.contents = e.contents.map((c: any) => ({ index: c.item.index, qty: c.quantity ?? 1 }));
    if (e.description) item.description = cleanText(Array.isArray(e.description) ? e.description.join("\n") : String(e.description));
    if (e.ability || e.utilize || e.craft) {
      item.tool = {
        ability: e.ability?.index ?? null,
        utilize: (e.utilize ?? []).map((u: any) => ({ name: u.name, dc: u.dc?.dc_value ?? null, ability: u.dc?.dc_type?.index ?? null })),
        craft: (e.craft ?? []).map((c: any) => c.name),
      };
    }
    if (e.armor_class) {
      item.armor = {
        base: e.armor_class.base, dexBonus: !!e.armor_class.dex_bonus, maxBonus: e.armor_class.max_bonus ?? null,
        stealthDisadvantage: !!e.stealth_disadvantage, strMin: e.str_minimum ?? 0,
        don: e.don_time ?? null, doff: e.doff_time ?? null,
      };
    }
    if (e.damage || cats.includes("weapons")) {
      item.weapon = {
        damage: e.damage?.damage_dice ?? null,
        damageType: e.damage?.damage_type?.name ?? null,
        twoHanded: e.two_handed_damage?.damage_dice ?? null,
        properties: (e.properties ?? []).map((p: any) => p.index),
        mastery: e.mastery?.name ?? null,
        range: e.range ? { normal: e.range.normal, long: e.range.long } : null,
      };
    }
    return item;
  });

  cached = {
    species,
    classes,
    backgrounds,
    feats: (srd.feats() as any[]).map((f) => ({ index: f.index, name: f.name, type: f.type, description: cleanText(f.description ?? "") })),
    skills: (srd.skills() as any[]).map((s) => ({ index: s.index, name: s.name, ability: s.ability_score.index })),
    languages: (srd.languages() as any[]).map((l) => ({ index: l.index, name: l.name, rare: !!l.is_rare })),
    tools,
    spells: (srd.spells() as any[]).map((s) => ({
      index: s.index, name: s.name, level: s.level, school: s.school?.name ?? "",
      classes: (s.classes ?? []).map((c: any) => c.index),
      castingTime: s.casting_time ?? "", range: s.range ?? "", components: s.components ?? [],
      duration: s.duration ?? "", concentration: !!s.concentration, ritual: !!s.ritual,
      description: cleanText(Array.isArray(s.description) ? s.description.join("\n") : (s.description ?? "")),
    })).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name)),
    items,
    invocations: INVOCATIONS,
    weaponProperties: (srd.weaponProperties() as any[]).map((p) => ({ index: p.index, name: p.name, description: cleanText(p.description ?? "") })),
    masteries: (srd.weaponMasteries() as any[]).map((p) => ({ index: p.index, name: p.name, description: cleanText(p.description ?? "") })),
    alignments: ["Lawful Good", "Neutral Good", "Chaotic Good", "Lawful Neutral", "True Neutral", "Chaotic Neutral", "Lawful Evil", "Neutral Evil", "Chaotic Evil", "Unaligned"],
    abilities: ["str", "dex", "con", "int", "wis", "cha"],
  };
  return cached;
}
