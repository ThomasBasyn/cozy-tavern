/**
 * Levelling a hero up during play.
 *
 * The new build is assembled on the server: everything chosen before stays exactly as it was,
 * only the choices that a new level opens up are taken from the player (subclass, new ASI/feat,
 * new spells and cantrips, invocations, masteries, fighting styles, expertise, new class choices).
 * Hit points are rolled here, never by the client.
 */
import { cryptoRng, levelForXp, roll, xpForNextLevel } from "@cozytavern/rules";
import { buildSchema, deriveSheet, validateBuild, type Build } from "./character.js";
import { creatorOptions } from "./creator-options.js";
import type { HeroState } from "./hero.js";

export interface LevelUpStatus {
  canLevel: boolean;
  nextLevel: number;
  reason: string;
  xp: number;
  xpNext: number | null;
  pending: number;
}

export function levelUpStatus(build: Build, state: HeroState, xpMode: "xp" | "milestone" | null): LevelUpStatus {
  const xp = state.xp ?? 0;
  const pending = state.levelUps ?? 0;
  const nextLevel = build.level + 1;
  const xpNext = xpForNextLevel(build.level);
  const base = { nextLevel, xp, xpNext, pending };
  if (build.level >= 20) return { ...base, canLevel: false, reason: "Already level 20." };
  if (state.dead) return { ...base, canLevel: false, reason: "Fallen heroes don't grow stronger." };
  if (pending > 0) return { ...base, canLevel: true, reason: pending > 1 ? `${pending} level-ups waiting.` : "A milestone has been reached." };
  if (xpMode !== "milestone" && levelForXp(xp) > build.level) return { ...base, canLevel: true, reason: `${xp} XP: enough for level ${nextLevel}.` };
  return {
    ...base, canLevel: false,
    reason: xpMode === "milestone" ? "You level up when the DM marks a story milestone." : `${xp} / ${xpNext ?? "?"} XP for level ${nextLevel}.`,
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Old build + only the new-level choices of the player's draft. */
export function mergeLevelUp(old: Build, draftRaw: unknown, hpRoll?: number): { build: Build; locked: string[] } {
  const draft = buildSchema.parse({ ...old, ...(draftRaw as object) });
  const newLevel = old.level + 1;
  const locked: string[] = [];
  const cls = creatorOptions().classes.find((c) => c.index === old.className);

  const classChoices = { ...old.classChoices };
  for (const [k, v] of Object.entries(draft.classChoices)) {
    if (!(k in old.classChoices)) classChoices[k] = v;
    else if (!same(old.classChoices[k], v)) locked.push("earlier class choices");
  }
  if (old.subclass && draft.subclass !== old.subclass) locked.push("your subclass");
  const oldAsi = old.asi.filter((a) => a.level <= old.level);
  if (!same(oldAsi, draft.asi.filter((a) => a.level <= old.level))) locked.push("earlier ability score improvements and feats");
  for (const s of old.expertise) if (!draft.expertise.includes(s)) locked.push("earlier expertise");

  const build: Build = {
    ...old,
    level: newLevel,
    subclass: old.subclass ?? draft.subclass,
    classChoices,
    order: old.order ?? draft.order,
    fightingStyles: draft.fightingStyles,
    weaponMasteries: draft.weaponMasteries,
    invocations: draft.invocations,
    expertise: [...new Set([...old.expertise, ...draft.expertise])],
    asi: [...oldAsi, ...draft.asi.filter((a) => a.level === newLevel)],
    cantrips: draft.cantrips,
    spells: draft.spells,
    // a spellbook only grows
    spellbook: [...new Set([...old.spellbook, ...draft.spellbook])],
    hpRolls: old.hpMethod === "roll"
      ? [...old.hpRolls.slice(0, old.level - 1), hpRoll ?? Math.max(1, roll(`1d${cls?.hitDie ?? 8}`, cryptoRng).total)]
      : old.hpRolls,
  };
  return { build, locked: [...new Set(locked)] };
}

/** Issues that matter for a level-up (gear and story don't). */
export function levelUpIssues(build: Build): { step: string; message: string }[] {
  return validateBuild(build).filter((i) => !["equipment", "story", "concept"].includes(i.step));
}

export function previewLevelUp(old: Build, draft: unknown) {
  const { build, locked } = mergeLevelUp(old, draft, old.hpMethod === "roll" ? 1 : undefined);
  const sheet = deriveSheet(build);
  const before = deriveSheet(old);
  return {
    build,
    sheet: { ...sheet, issues: levelUpIssues(build), complete: levelUpIssues(build).length === 0 },
    locked,
    hpGain: old.hpMethod === "roll" ? null : sheet.hp.max - before.hp.max,
  };
}
