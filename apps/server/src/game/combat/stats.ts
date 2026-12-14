/**
 * Stat blocks for the board: SRD monsters, NPCs (mapped to a fitting SRD stat block by their
 * role) and the hero (from their sheet and what they actually carry).
 */
import { randomUUID } from "node:crypto";
import { abilityModifier } from "@cozytavern/rules";
import { monsters, type SrdMonster } from "@cozytavern/srd";
import { creatorOptions } from "../creator-options.js";
import type { Build, Sheet } from "../character.js";
import type { HeroState } from "../hero.js";
import { ABILITIES, type Ab, type CAttack, type Combatant, type DamagePart, type Side } from "./types.js";

/* -------------------------------------------------------------- monsters */

export function findMonster(name: string): SrdMonster | undefined {
  const n = name.trim().toLowerCase();
  if (!n) return undefined;
  const all = monsters();
  return all.find((m) => m.name.toLowerCase() === n || m.index === n.replace(/\s+/g, "-"))
    ?? all.find((m) => m.name.toLowerCase() === `${n} warrior`)
    ?? all.find((m) => n.length > 3 && m.name.toLowerCase().startsWith(n))
    ?? all.find((m) => n.length > 3 && n.endsWith(m.name.toLowerCase()));
}

const AB_NAME: Record<string, Ab> = { strength: "str", dexterity: "dex", constitution: "con", intelligence: "int", wisdom: "wis", charisma: "cha", str: "str", dex: "dex", con: "con", int: "int", wis: "wis", cha: "cha" };

interface SrdAction {
  name: string; desc: string; attack_bonus?: number;
  damage?: { damage_dice?: string; damage_type?: { name: string } }[];
  dc?: { dc_type: { index: string }; dc_value: number; success_type?: string };
  usage?: { type: string; min_value?: number };
  multiattack_type?: string;
  actions?: { action_name: string; count: number | string; type?: string }[];
  action_options?: { choose: number; from?: { options?: { action_name?: string; count?: number | string; type?: string }[] } };
}

/** Parse one SRD action into an attack (or a save-based action). null when it's neither. */
export function parseAction(a: SrdAction): CAttack | null {
  const d = a.desc ?? "";
  const dmg: DamagePart[] = (a.damage ?? []).filter((x) => x.damage_dice).map((x, i) => ({
    dice: String(x.damage_dice).replace(/\s+/g, ""), type: x.damage_type?.name ?? "damage",
    ...(i > 0 && /if the attack roll had Advantage/i.test(d) ? { advOnly: true } : {}),
  }));
  const reach = d.match(/reach (\d+) ft/i);
  const range = d.match(/range (\d+)(?:\/(\d+))? ft/i);
  const melee = /Melee (?:or Ranged )?(?:Weapon |Spell )?Attack/i.test(d);
  const ranged = /(?:Ranged|or Ranged) (?:Weapon |Spell )?Attack/i.test(d);
  const rider = {
    ...(/has the Prone condition|knocked Prone/i.test(d) ? { prone: true } : {}),
    ...(/Grappled condition \(escape DC (\d+)\)/i.test(d) ? { grappleDc: Number(d.match(/Grappled condition \(escape DC (\d+)\)/i)![1]) } : {}),
  };
  if (a.attack_bonus !== undefined && (melee || ranged)) {
    return {
      name: a.name, melee, ranged, bonus: a.attack_bonus,
      reachFt: reach ? Number(reach[1]) : 5,
      range: ranged && range ? { normal: Number(range[1]), long: Number(range[2] ?? range[1]) } : null,
      damage: dmg, ...rider,
    };
  }
  // "Dexterity Saving Throw: DC 13, one creature the spider can see within 60 feet. Failure: …"
  const sv = d.match(/(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) Saving Throw: DC (\d+), one creature[^.]*?within (\d+) feet/i);
  if (sv) {
    const cond = d.match(/Failure:[^]*?has the (\w+) condition/i)?.[1]?.toLowerCase();
    const recharge = a.usage?.type === "recharge on roll" ? a.usage.min_value ?? 6 : undefined;
    if (!dmg.length && !cond) return null;
    return {
      name: a.name, melee: false, ranged: true, bonus: 0, reachFt: 5,
      range: { normal: Number(sv[3]), long: Number(sv[3]) }, damage: dmg,
      save: { ab: AB_NAME[sv[1]!.toLowerCase()]!, dc: Number(sv[2]), half: /Success: Half damage/i.test(d), condition: cond, untilStartOfNext: /until the start of [^.]*next turn/i.test(d) },
      ...(recharge ? { recharge } : {}),
    };
  }
  return null;
}

function multiOf(actions: SrdAction[]): Combatant["multi"] {
  const m = actions.find((a) => a.multiattack_type);
  if (!m) return null;
  if (m.multiattack_type === "actions" && m.actions?.length) {
    const fixed: string[] = [];
    for (const x of m.actions) for (let i = 0; i < (Number(x.count) || 1); i++) fixed.push(x.action_name);
    // "It can replace one attack with…": extra options add more attacks of the first usable kind
    const extra = m.action_options?.choose ?? 0;
    const opt = m.action_options?.from?.options?.find((o) => o.type === "melee" || o.type === "ranged");
    for (let i = 0; i < extra; i++) if (opt?.action_name) fixed.push(opt.action_name);
    return { count: fixed.length, fixed };
  }
  const words: Record<string, number> = { two: 2, three: 3, four: 4 };
  const w = m.desc.match(/makes (two|three|four)/i)?.[1]?.toLowerCase();
  const choose = m.action_options?.choose ?? (w ? words[w] : 2);
  return { count: choose || 2 };
}

export function fromMonster(m: SrdMonster, opts: { id?: string; name?: string; side: Side; npcId?: string | null }): Combatant {
  const mods = {
    str: abilityModifier(m.strength), dex: abilityModifier(m.dexterity), con: abilityModifier(m.constitution),
    int: abilityModifier(m.intelligence), wis: abilityModifier(m.wisdom), cha: abilityModifier(m.charisma),
  } satisfies Record<Ab, number>;
  const saves = { ...mods };
  const profs = ((m.proficiencies as { value: number; proficiency: { index: string } }[] | undefined) ?? []);
  let stealth = mods.dex;
  for (const p of profs) {
    const sv = p.proficiency.index.match(/^saving-throw-(\w+)$/);
    if (sv && (ABILITIES as string[]).includes(sv[1]!)) saves[sv[1] as Ab] = p.value;
    if (p.proficiency.index === "skill-stealth") stealth = p.value;
  }
  const actions = ((m.actions ?? []) as SrdAction[]);
  const attacks = actions.map(parseAction).filter((a): a is CAttack => !!a);
  const special = ((m.special_abilities ?? []) as { name: string }[]).map((s) => s.name.toLowerCase());
  const bonus = ((m.bonus_actions as { name: string }[] | undefined) ?? []).map((s) => s.name.toLowerCase());
  const traits = [
    special.some((s) => s.startsWith("pack tactics")) && "pack-tactics",
    special.some((s) => s.startsWith("undead fortitude")) && "undead-fortitude",
    bonus.some((s) => s.startsWith("nimble escape")) && "nimble-escape",
  ].filter(Boolean) as string[];
  const speed = Number(String(m.speed.walk ?? "30").match(/\d+/)?.[0] ?? 30);
  const dv = Number(String(m.senses?.darkvision ?? "0").match(/\d+/)?.[0] ?? 0);
  const pp = Number(m.senses?.passive_perception ?? 10 + mods.wis);
  return {
    id: opts.id ?? randomUUID(), name: opts.name ?? m.name, side: opts.side, kind: opts.side === "foe" ? "foe" : "ally",
    npcId: opts.npcId ?? null, monster: m.index, type: m.type,
    x: 0, y: 0, ac: Number(m.armor_class?.[0]?.value ?? 10), hp: m.hit_points, hpMax: m.hit_points, tempHp: 0,
    speed, init: 0, initRoll: 0, mods, saves, perception: pp - 10, stealth, darkvisionFt: dv,
    attacks: attacks.length ? attacks : [{ name: "Strike", melee: true, ranged: false, bonus: Math.max(2, mods.str + 2), reachFt: 5, range: null, damage: [{ dice: `1d4${mods.str > 0 ? `+${mods.str}` : ""}`, type: "Bludgeoning" }] }],
    multi: multiOf(actions),
    resist: (m.damage_resistances ?? []).map((x) => String(x).toLowerCase()),
    immune: (m.damage_immunities ?? []).map((x) => String(x).toLowerCase()),
    vulnerable: (m.damage_vulnerabilities ?? []).map((x) => String(x).toLowerCase()),
    condImmune: (m.condition_immunities ?? []).map((c) => c.index),
    traits, conditions: [], reaction: true, down: false, dead: false, fled: false, xp: m.xp ?? 0,
    charged: Object.fromEntries(attacks.filter((a) => a.recharge).map((a) => [a.name, true])),
  };
}

/** A creature that isn't in the SRD: fair stats from AC/HP (a CR 1/4-ish brute). */
export function improvised(name: string, side: Side, ac = 12, hp = 11): Combatant {
  const base = fromMonster(findMonster("Bandit")!, { name, side });
  const toHit = Math.max(3, Math.round((ac - 8) / 2) + 2);
  return {
    ...base, monster: null, type: "humanoid", ac, hp, hpMax: hp, xp: Math.max(10, Math.round(hp * 4)),
    attacks: [{ name: "Attack", melee: true, ranged: false, bonus: toHit, reachFt: 5, range: null, damage: [{ dice: hp > 25 ? "2d6+2" : "1d6+2", type: "Slashing" }] }],
    multi: null,
  };
}

/** Which SRD stat block fits an NPC, from their role and description. */
export function npcStatBlock(text: string): string {
  const t = text.toLowerCase();
  const pick: [RegExp, string][] = [
    [/\b(captain|commander|knight|paladin)\b/, "Knight"],
    [/\b(veteran|mercenary|sellsword|champion|warlord)\b/, "Warrior Veteran"],
    [/\b(guard|soldier|watch(man)?|sentry|militia|guardsman)\b/, "Guard"],
    [/\b(assassin)\b/, "Assassin"],
    [/\b(spy|informant|agent)\b/, "Spy"],
    [/\b(bandit|thief|brigand|cutpurse|robber|outlaw|smuggler)\b/, "Bandit"],
    [/\b(pirate|sailor|corsair)\b/, "Pirate"],
    [/\b(thug|bruiser|bouncer|enforcer|brute|tough|smith|blacksmith)\b/, "Tough"],
    [/\b(berserker|barbarian|raider)\b/, "Berserker"],
    [/\b(priest(ess)?|cleric|acolyte|monk|nun|templar)\b/, "Priest Acolyte"],
    [/\b(mage|wizard|sorcer(er|ess)|warlock|witch|arcanist)\b/, "Mage"],
    [/\b(druid|hermit of the woods)\b/, "Druid"],
    [/\b(scout|hunter|ranger|tracker|poacher|trapper)\b/, "Scout"],
    [/\b(cultist|zealot)\b/, "Cultist"],
    [/\b(noble|lord|lady|baron|merchant prince)\b/, "Noble"],
  ];
  return pick.find(([re]) => re.test(t))?.[1] ?? "Commoner";
}

/* ------------------------------------------------------------------- hero */

const THROWN: Record<string, number[]> = {
  dagger: [20, 60], handaxe: [20, 60], javelin: [30, 120], "light-hammer": [20, 60], spear: [20, 60], trident: [20, 60], dart: [20, 60],
};

/** The hero's attacks: weapons they carry (equipped first), Unarmed Strike. */
export function heroAttacks(build: Build, sheet: Sheet, state: HeroState): CAttack[] {
  const o = creatorOptions();
  const out: CAttack[] = [];
  const seen = new Set<string>();
  const offhand = state.inventory.find((i) => i.slot === "offHand");
  const carried = [...state.inventory].sort((a, b) => Number(!!b.slot) - Number(!!a.slot));
  const pb = sheet.profBonus;
  for (const it of carried) {
    const def = it.index ? o.items.find((x) => x.index === it.index) : undefined;
    const w = def?.weapon;
    if (!w?.damage || seen.has(it.name)) continue;
    seen.add(it.name);
    const ranged = def!.categories.includes("ranged-weapons");
    const finesse = w.properties.includes("finesse");
    const thrown = w.properties.includes("thrown");
    const fromSheet = sheet.attacks.find((a) => a.name === it.name);
    const ab = ranged ? sheet.mods.dex : finesse ? Math.max(sheet.mods.str, sheet.mods.dex) : sheet.mods.str;
    const bonus = fromSheet?.toHit ?? ab + pb;
    // versatile: two hands when the other hand is free
    const twoHands = w.twoHanded && w.properties.includes("versatile") && (!offhand || offhand.id === it.id) ? w.twoHanded : null;
    const die = twoHands ?? w.damage;
    const dmgMod = fromSheet ? Number(fromSheet.damage.match(/[+-]\d+$/)?.[0] ?? 0) : ab;
    const t = THROWN[it.index ?? ""];
    out.push({
      name: it.name, item: it.index, melee: !ranged, ranged: ranged || thrown, bonus,
      reachFt: w.properties.includes("reach") ? 10 : 5,
      range: ranged && w.range ? { normal: w.range.normal, long: w.range.long ?? w.range.normal } : thrown && t ? { normal: t[0]!, long: t[1]! } : null,
      damage: [{ dice: `${die}${dmgMod ? (dmgMod > 0 ? `+${dmgMod}` : `${dmgMod}`) : ""}`, type: w.damageType ?? "Bludgeoning" }],
      finesse, light: w.properties.includes("light"),
      strBased: !ranged && (!finesse || sheet.mods.str >= sheet.mods.dex),
    });
  }
  const un = sheet.attacks.find((a) => a.name === "Unarmed Strike");
  if (un) {
    out.push({
      name: "Unarmed Strike", melee: true, ranged: false, bonus: un.toHit, reachFt: 5, range: null,
      damage: [{ dice: un.damage.replace(/\s+/g, "") || "1", type: "Bludgeoning" }], strBased: true,
    });
  }
  return out;
}

export function heroCombatant(build: Build, sheet: Sheet, state: HeroState, light: { darkvisionFt: number; carriedLightFt: number }): Combatant {
  const saves = Object.fromEntries(sheet.saves.map((s) => [s.ability, s.mod])) as Record<Ab, number>;
  const skill = (k: string) => sheet.skills.find((s) => s.index === k)?.mod ?? 0;
  return {
    id: "hero", name: build.name || "Hero", side: "party", kind: "hero", x: 0, y: 0,
    ac: sheet.ac.value, hp: state.hp, hpMax: sheet.hp.max, tempHp: state.tempHp ?? 0,
    speed: sheet.speed, init: 0, initRoll: 0, mods: sheet.mods as Record<Ab, number>, saves,
    perception: skill("perception"), stealth: skill("stealth"), darkvisionFt: light.darkvisionFt, lightFt: light.carriedLightFt,
    attacks: heroAttacks(build, sheet, state), multi: null,
    resist: [], immune: [], vulnerable: [], condImmune: [], traits: [],
    conditions: (state.conditions ?? []).filter((n) => state.hp <= 0 || !["unconscious", "prone"].includes(n)).map((name) => ({ name })),
    reaction: true, down: state.hp <= 0, dead: !!state.dead, fled: false, xp: 0,
    deathSaves: state.deathSaves ?? { successes: 0, failures: 0 }, stable: !!state.stable,
  };
}

/** Feature-based numbers for the hero. */
export function heroNumbers(build: Build, sheet: Sheet) {
  const has = (n: string) => sheet.features.some((f) => f.name.toLowerCase() === n.toLowerCase());
  const lvl = build.level;
  const attacks = has("Three Extra Attacks") ? 4 : has("Two Extra Attacks") ? 3 : has("Extra Attack") ? 2 : 1;
  return {
    attacksPerAction: attacks,
    sneakDice: has("Sneak Attack") ? Math.ceil(lvl / 2) : 0,
    cunning: has("Cunning Action"),
    secondWind: has("Second Wind") ? (lvl >= 10 ? 4 : lvl >= 4 ? 3 : 2) : 0,
    actionSurge: has("Action Surge") ? (lvl >= 17 ? 2 : 1) : 0,
    rage: has("Rage") ? (lvl >= 17 ? 6 : lvl >= 12 ? 5 : lvl >= 6 ? 4 : lvl >= 3 ? 3 : 2) : 0,
    rageDamage: lvl >= 16 ? 4 : lvl >= 9 ? 3 : 2,
    martialArts: has("Martial Arts"),
    twoWeaponStyle: build.fightingStyles.includes("two-weapon-fighting"),
    level: lvl,
  };
}
