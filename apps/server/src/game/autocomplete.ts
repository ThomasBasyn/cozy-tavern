/**
 * Fill every missing or invalid choice of a build with a sensible default,
 * while keeping every valid choice the player (or the AI) already made.
 */
import { cryptoRng, roll } from "@cozytavern/rules";
import { creatorOptions } from "./creator-options.js";
import {
  buildSchema, counts, proficiencies, backgroundFeatInfo, backgroundAbilities, inventory, featChoiceSchema,
  type Build, type Ab, type FeatChoice,
} from "./character.js";

const PRIORITY: Record<string, Ab[]> = {
  barbarian: ["str", "con", "dex", "wis", "cha", "int"], bard: ["cha", "dex", "con", "wis", "int", "str"],
  cleric: ["wis", "con", "str", "dex", "cha", "int"], druid: ["wis", "con", "dex", "int", "cha", "str"],
  fighter: ["str", "con", "dex", "wis", "cha", "int"], monk: ["dex", "wis", "con", "str", "int", "cha"],
  paladin: ["str", "cha", "con", "wis", "dex", "int"], ranger: ["dex", "wis", "con", "str", "int", "cha"],
  rogue: ["dex", "con", "int", "wis", "cha", "str"], sorcerer: ["cha", "con", "dex", "wis", "int", "str"],
  warlock: ["cha", "con", "dex", "wis", "int", "str"], wizard: ["int", "con", "dex", "wis", "cha", "str"],
};
const BG_FOR: Record<string, string> = { wizard: "sage", cleric: "acolyte", druid: "sage", rogue: "criminal", bard: "criminal", warlock: "sage", sorcerer: "sage", monk: "acolyte" };
const LIST_ABILITY: Record<string, Ab> = { cleric: "wis", druid: "wis", wizard: "int" };
const SPECIES_LANG: Record<string, string[]> = {
  dwarf: ["dwarvish", "giant"], elf: ["elvish", "sylvan"], gnome: ["gnomish", "dwarvish"], halfling: ["halfling", "elvish"],
  orc: ["orc", "giant"], goliath: ["giant", "dwarvish"], dragonborn: ["draconic", "dwarvish"], tiefling: ["infernal", "elvish"], human: ["elvish", "dwarvish"],
};

function fillUnique(current: string[], valid: string[], n: number, prefer: string[] = [], avoid: Set<string> = new Set()): string[] {
  const out = [...new Set(current.filter((x) => valid.includes(x)))].slice(0, n);
  for (const pool of [prefer.filter((x) => valid.includes(x)), valid]) {
    for (const x of pool) {
      if (out.length >= n) break;
      if (!out.includes(x) && !avoid.has(x)) out.push(x);
    }
  }
  for (const x of valid) { if (out.length >= n) break; if (!out.includes(x)) out.push(x); }
  return out.slice(0, n);
}

function fixFeat(fc: FeatChoice | null, featIndex: string, defaultList: string | null, taken: Set<string>): FeatChoice {
  const o = creatorOptions();
  const f = featChoiceSchema.parse({ ...(fc ?? {}), feat: featIndex });
  if (featIndex === "magic-initiate") {
    const list = (f.spellList ?? defaultList ?? "wizard") as "cleric" | "druid" | "wizard";
    f.spellList = defaultList ? (defaultList as typeof list) : list;
    f.spellAbility ??= LIST_ABILITY[f.spellList] as "int" | "wis" | "cha";
    const pool = o.spells.filter((s) => s.classes.includes(f.spellList!));
    f.cantrips = fillUnique(f.cantrips, pool.filter((s) => s.level === 0).map((s) => s.index), 2, ["guidance", "light", "fire-bolt", "sacred-flame", "prestidigitation"]);
    if (!f.spell || !pool.some((s) => s.index === f.spell && s.level === 1)) f.spell = pool.find((s) => s.level === 1 && ["cure-wounds", "shield", "healing-word", "magic-missile"].includes(s.index))?.index ?? pool.find((s) => s.level === 1)?.index ?? null;
  }
  if (featIndex === "skilled") {
    f.proficiencies = fillUnique(f.proficiencies, [...o.skills.map((s) => s.index), ...o.tools.map((t) => t.index)], 3, ["perception", "insight", "survival", "persuasion", "athletics"], taken);
  }
  if (featIndex === "grappler") {
    const v = Object.entries(f.bonuses).filter(([k, x]) => x && (k === "str" || k === "dex"));
    f.bonuses = v.length === 1 && v[0]![1] === 1 ? { [v[0]![0]]: 1 } : { str: 1 };
  }
  if (o.feats.find((x) => x.index === featIndex)?.type === "epic-boon") {
    const v = Object.entries(f.bonuses).filter(([, x]) => x);
    f.bonuses = v.length === 1 && v[0]![1] === 1 ? { [v[0]![0]]: 1 } : { con: 1 };
  }
  return f;
}

export function autoComplete(input: Partial<Build> & Record<string, unknown>): Build {
  const o = creatorOptions();
  const b = buildSchema.parse({ ...input, name: typeof input.name === "string" ? input.name.trim() : "" });

  /* class first (drives many defaults) */
  let c = o.classes.find((x) => x.index === b.className);
  if (!c) { b.className = "fighter"; c = o.classes.find((x) => x.index === "fighter")!; }
  const pri = PRIORITY[c.index] ?? PRIORITY.fighter!;

  /* species */
  let sp = o.species.find((x) => x.index === b.species);
  if (!sp) { b.species = "human"; sp = o.species.find((x) => x.index === "human")!; }
  if (sp.lineages.length && !sp.lineages.some((l) => l.index === b.lineage)) b.lineage = sp.lineages[0]!.index;
  if (!sp.lineages.length) b.lineage = null;
  if (sp.lineageNeedsAbility) b.lineageAbility ??= (["int", "wis", "cha"].includes(c.spellcastingAbility ?? "") ? c.spellcastingAbility : "wis") as "int" | "wis" | "cha";
  else b.lineageAbility = null;
  if (sp.sizeOptions.length) { if (!sp.sizeOptions.includes(b.size ?? "")) b.size = sp.sizeOptions.includes("Medium") ? "Medium" : sp.sizeOptions[0]!; }
  else b.size = null;

  /* subclass */
  const n0 = counts(b)!;
  if (n0.needsSubclass) { if (!c.subclasses.some((s) => s.index === b.subclass)) b.subclass = c.subclasses[0]?.index ?? null; }
  else b.subclass = null;
  if (c.order) { if (!c.order.options.some((x) => x.index === b.order)) b.order = ["str", "con"].includes(pri[0]!) ? c.order.options.find((x) => /protector|warden/.test(x.index))!.index : c.order.options.find((x) => /thaum|magician/.test(x.index))!.index; }
  else b.order = null;

  /* background */
  if (b.background !== "custom" && !o.backgrounds.some((x) => x.index === b.background)) b.background = BG_FOR[c.index] ?? "soldier";
  if (b.background === "custom") {
    const cb = b.customBackground ?? { name: "Custom Background", description: "", abilities: [], skills: [], tool: null, feat: null };
    cb.abilities = fillUnique(cb.abilities, ["str", "dex", "con", "int", "wis", "cha"], 3, pri) as Ab[];
    cb.skills = fillUnique(cb.skills, o.skills.map((s) => s.index), 2, ["perception", "survival"]);
    if (!cb.tool || !o.tools.some((t) => t.index === cb.tool)) cb.tool = o.tools[0]!.index;
    if (!cb.feat || o.feats.find((f) => f.index === cb.feat)?.type !== "origin") cb.feat = "alert";
    b.customBackground = cb;
  } else {
    b.customBackground = null;
    const x = o.backgrounds.find((y) => y.index === b.background)!;
    const next: Record<string, string[]> = {};
    for (const g of x.choices) next[g.key] = fillUnique(b.backgroundChoices[g.key] ?? [], g.options.map((p) => p.index), g.choose);
    b.backgroundChoices = next;
  }

  /* class skill / tool choices (avoid skills you already get elsewhere) */
  const bgSkills = new Set(b.background === "custom" ? b.customBackground!.skills : o.backgrounds.find((y) => y.index === b.background)!.skills);
  const classChoices: Record<string, string[]> = {};
  for (const g of c.choices) classChoices[g.key] = fillUnique(b.classChoices[g.key] ?? [], g.options.map((p) => p.index), g.choose, ["perception", "stealth", "athletics", "insight", "arcana", "persuasion"], bgSkills);
  b.classChoices = classChoices;

  /* species skill + feat */
  const taken = new Set([...bgSkills, ...Object.values(classChoices).flat()]);
  if (sp.skillChoice) b.speciesSkills = fillUnique(b.speciesSkills, sp.skillChoice.options.map((x) => x.index), sp.skillChoice.choose, ["perception", "insight"], taken);
  else b.speciesSkills = [];
  if (sp.originFeat) {
    const featIdx = b.speciesFeat && o.feats.find((f) => f.index === b.speciesFeat!.feat)?.type === "origin" ? b.speciesFeat.feat : "skilled";
    b.speciesFeat = fixFeat(b.speciesFeat, featIdx, null, new Set([...taken, ...b.speciesSkills]));
  } else b.speciesFeat = null;

  /* background feat */
  const bfi = backgroundFeatInfo(b);
  b.backgroundFeat = bfi.feat ? fixFeat(b.backgroundFeat, bfi.feat, bfi.list, taken) : null;

  /* abilities */
  const methodOk = (() => {
    const s = b.baseScores;
    const vals = Object.values(s);
    if (b.abilityMethod === "manual") return vals.every((v) => v >= 3 && v <= 18);
    if (b.abilityMethod === "roll") return b.rolledScores.length === 6 && [...vals].sort().join() === [...b.rolledScores].sort().join();
    if (b.abilityMethod === "standard-array") return [...vals].sort((x, y) => y - x).join() === "15,14,13,12,10,8";
    const cost: Record<number, number> = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9 };
    const spent = vals.reduce((a, v) => a + (cost[v] ?? 99), 0);
    return spent <= 27 && vals.some((v) => v > 8);
  })();
  if (!methodOk) {
    if (b.abilityMethod === "roll" && b.rolledScores.length !== 6) {
      b.rolledScores = Array.from({ length: 6 }, () => roll("4d6kh3", cryptoRng).total);
    }
    const values = b.abilityMethod === "roll" ? [...b.rolledScores].sort((x, y) => y - x) : [15, 14, 13, 12, 10, 8];
    if (b.abilityMethod !== "roll") b.abilityMethod = b.abilityMethod === "point-buy" ? "point-buy" : "standard-array";
    if (b.abilityMethod === "point-buy") { /* 15,14,13,12,10,8 costs exactly 27 */ }
    const scores = { str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 } as Record<Ab, number>;
    pri.forEach((a, i) => { scores[a] = values[i]!; });
    b.baseScores = scores;
  }
  const allowed = backgroundAbilities(b) as Ab[];
  const bonusEntries = Object.entries(b.backgroundBonus).filter(([, v]) => v) as [Ab, number][];
  const vals = bonusEntries.map(([, v]) => v).sort((x, y) => y - x);
  const bonusOk = ((vals.length === 2 && vals[0] === 2 && vals[1] === 1) || (vals.length === 3 && vals.every((v) => v === 1))) && bonusEntries.every(([k]) => allowed.includes(k));
  if (!bonusOk && allowed.length) {
    const ranked = [...allowed].sort((x, y) => pri.indexOf(x) - pri.indexOf(y));
    b.backgroundBonus = { [ranked[0]!]: 2, [ranked[1]!]: 1 };
  }

  /* hp */
  if (b.hpMethod === "roll") {
    const rolls = b.hpRolls.filter((r) => r >= 1 && r <= c!.hitDie).slice(0, b.level - 1);
    while (rolls.length < b.level - 1) rolls.push(cryptoRng.die(c.hitDie));
    b.hpRolls = rolls;
  } else b.hpRolls = [];

  /* level-based choices */
  const n = counts(b)!;
  const prof = proficiencies(b);
  const styles = o.feats.filter((f) => f.type === "fighting-style").map((f) => f.index);
  b.fightingStyles = fillUnique(b.fightingStyles, styles, n.fightingStyles, pri[0] === "dex" ? ["archery", "defense"] : ["defense", "great-weapon-fighting"]);

  b.equipment.classOption = c.equipment.some((e) => e.label === b.equipment.classOption) ? b.equipment.classOption : c.equipment[0]?.label ?? null;
  if (b.background !== "custom") {
    const x = o.backgrounds.find((y) => y.index === b.background)!;
    b.equipment.backgroundOption = x.equipment.some((e) => e.label === b.equipment.backgroundOption) ? b.equipment.backgroundOption : x.equipment[0]?.label ?? null;
  } else b.equipment.backgroundOption = null;
  const pickItems = [
    ...(c.equipment.find((e) => e.label === b.equipment.classOption)?.items ?? []),
    ...(b.background !== "custom" ? o.backgrounds.find((y) => y.index === b.background)!.equipment.find((e) => e.label === b.equipment.backgroundOption)?.items ?? [] : []),
  ].filter((i) => i.pickCategory);
  const picks: Record<string, string> = {};
  for (const it of pickItems) {
    const cur = o.items.find((x) => x.index === b.equipment.picks[it.pickKey!]);
    picks[it.pickKey!] = cur && cur.categories.includes(it.pickCategory!) ? cur.index : o.items.find((x) => x.categories.includes(it.pickCategory!))!.index;
  }
  b.equipment.picks = picks;
  b.equipment.purchases = b.equipment.purchases.filter((p) => o.items.some((i) => i.index === p.index));
  while (b.equipment.purchases.length && inventory(b).goldCp < 0) b.equipment.purchases.pop();

  const inv = inventory(b).items.map((i) => i.index).filter(Boolean) as string[];
  const masteryPool = o.items.filter((i) => i.weapon?.mastery && (
    prof.armorWeapons.has("martial-weapons") || (i.categories.includes("simple-weapons") && prof.armorWeapons.has("simple-weapons")) ||
    (["rogue", "bard"].includes(c!.index) && i.categories.includes("martial-weapons") && i.weapon.properties.some((p) => p === "finesse" || p === "light")) ||
    (c!.index === "monk" && i.categories.includes("martial-melee-weapons") && i.weapon.properties.includes("light"))
  )).map((i) => i.index);
  b.weaponMasteries = fillUnique(b.weaponMasteries, masteryPool, n.weaponMasteries, inv);
  b.invocations = fillUnique(b.invocations, o.invocations.filter((x) => x.minLevel <= b.level).map((x) => x.index), n.invocations, ["agonizing-blast", "armor-of-shadows", "devils-sight", "eldritch-mind", "pact-of-the-tome", "repelling-blast"]);
  const expertisePool = [...prof.skills, ...(c.index === "rogue" && prof.tools.has("tool-thieves-tools") ? ["tool-thieves-tools"] : [])];
  b.expertise = fillUnique(b.expertise, expertisePool, n.expertise, ["stealth", "perception", "persuasion", "athletics"]);

  /* spells */
  const list = o.spells.filter((s) => s.classes.includes(c!.index));
  b.cantrips = fillUnique(b.cantrips, list.filter((s) => s.level === 0).map((s) => s.index), n.cantrips,
    ["fire-bolt", "eldritch-blast", "sacred-flame", "vicious-mockery", "produce-flame", "mage-hand", "guidance", "light", "prestidigitation"]);
  const castable = list.filter((s) => s.level >= 1 && s.level <= n.maxSpellLevel).sort((x, y) => y.level - x.level).map((s) => s.index);
  const preferred = ["shield", "magic-missile", "cure-wounds", "healing-word", "bless", "hunters-mark", "hex", "detect-magic", "sleep", "thunderwave", "faerie-fire", "misty-step", "fireball", "counterspell", "spiritual-weapon"];
  if (c.spellbook) {
    b.spellbook = fillUnique(b.spellbook, castable, n.spellbook, preferred);
    b.spells = fillUnique(b.spells.filter((x) => b.spellbook.includes(x)), b.spellbook, n.prepared, preferred);
  } else {
    b.spellbook = [];
    b.spells = fillUnique(b.spells, castable, n.prepared, preferred);
  }

  /* ASI / feats */
  const asi = [];
  for (const lvl of n.asiLevels) {
    const cur = b.asi.find((a) => a.level === lvl);
    if (cur?.kind === "feat" && cur.feat && o.feats.some((f) => f.index === cur.feat!.feat && ["general", "epic-boon"].includes(f.type))) {
      asi.push({ ...cur, feat: fixFeat(cur.feat, cur.feat.feat, null, new Set()) });
      continue;
    }
    const v = Object.entries(cur?.bonuses ?? {}).filter(([, x]) => x).map(([, x]) => x);
    if (cur?.kind === "asi" && ((v.length === 1 && v[0] === 2) || (v.length === 2 && v.every((x) => x === 1)))) { asi.push(cur); continue; }
    // default: +2 to the highest-priority ability still below 19, else +1/+1
    const tmp = { ...b.baseScores } as Record<Ab, number>;
    for (const [k, val] of Object.entries(b.backgroundBonus)) tmp[k as Ab] += val ?? 0;
    for (const a of asi) for (const [k, val] of Object.entries(a.bonuses)) tmp[k as Ab] += Number(val ?? 0);
    const target = pri.find((a) => tmp[a] <= 18);
    asi.push(target ? { level: lvl, kind: "asi" as const, bonuses: { [target]: 2 }, feat: null }
      : { level: lvl, kind: "asi" as const, bonuses: { [pri[1]!]: 1, [pri[2]!]: 1 }, feat: null });
  }
  b.asi = asi;

  /* languages */
  const std = o.languages.filter((l) => !["druidic", "thieves-cant", "common"].includes(l.index)).map((l) => l.index);
  b.languages = fillUnique(b.languages, std, 2, SPECIES_LANG[b.species] ?? []);

  return b;
}
