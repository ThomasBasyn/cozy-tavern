/**
 * "Quick character": the AI turns one sentence into creator choices + flavor,
 * then autoComplete() makes the build rules-valid. The player can edit everything after.
 */
import { chat } from "../ai/openrouter.js";
import { creatorOptions } from "./creator-options.js";
import { autoComplete } from "./autocomplete.js";
import type { Build } from "./character.js";

function catalog(): string {
  const o = creatorOptions();
  const lines = [
    `species: ${o.species.map((s) => s.lineages.length ? `${s.index} [lineage: ${s.lineages.map((l) => l.index).join(", ")}]` : s.index).join("; ")}`,
    `classes: ${o.classes.map((c) => `${c.index} [subclass at ${c.subclassLevel}: ${c.subclasses.map((s) => s.index).join(", ")}]`).join("; ")}`,
    `backgrounds: ${o.backgrounds.map((b) => `${b.index} (${b.abilities.join("/")}, feat ${b.feat.index})`).join("; ")}; or "custom"`,
    `origin feats (for custom background): ${o.feats.filter((f) => f.type === "origin").map((f) => f.index).join(", ")}`,
    `skills: ${o.skills.map((s) => s.index).join(", ")}`,
    `alignments: ${o.alignments.join(", ")}`,
  ];
  return lines.join("\n");
}

const SYSTEM = `You design player characters for a D&D 5e (SRD 5.2) solo campaign.
Turn the player's idea into a vivid, original character. Use ONLY index values from the catalog for mechanical fields.
Return ONE JSON object with these keys (all strings unless noted):
name, pronouns, species, lineage (or null), className, subclass (or null; only if level >= subclass level), background,
customBackground (only if background is "custom": {name, description, abilities: [3 of str,dex,con,int,wis,cha], skills: [2 skill indexes], feat: origin feat index}),
abilityPriority (array of the 6 abilities, most important first),
preferredSkills (array of skill indexes that fit the concept),
alignment, faith,
personality: {traits, ideals, bonds, flaws, mannerisms, voice, fears, goals, quirks},
appearance: {age, height, weight, eyes, hair, skin, build, distinguishing, attire},
backstory (150-300 words, second person avoided, grounded, with one unresolved hook),
trinket, portraitPrompt (one paragraph describing face, clothing and pose for a painted portrait).
Make it specific and unusual: avoid generic chosen-one tropes, give concrete names of places and people.`;

export async function quickBuild(prompt: string, level: number): Promise<{ build: Build; costUsd: number; model: string }> {
  const res = await chat({
    task: "dm",
    json: true,
    maxTokens: 2200,
    temperature: 0.95,
    messages: [
      { role: "system", content: `${SYSTEM}\n\nCATALOG\n${catalog()}` },
      { role: "user", content: `Character level: ${level}\nIdea: ${prompt.trim() || "Surprise me with something memorable."}` },
    ],
  });

  let ai: any = {};
  try {
    const raw = res.content.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "");
    ai = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
  } catch {
    ai = {};
  }

  const str = (v: unknown, max = 500) => (typeof v === "string" ? v.slice(0, max) : "");
  const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
  const p = obj(ai.personality), a = obj(ai.appearance), cb = obj(ai.customBackground);
  const o = creatorOptions();

  // ability priority -> standard array
  const prio = Array.isArray(ai.abilityPriority) ? ai.abilityPriority.filter((x: unknown) => ["str", "dex", "con", "int", "wis", "cha"].includes(String(x))) : [];
  const baseScores = prio.length === 6
    ? Object.fromEntries(prio.map((ab: string, i: number) => [ab, [15, 14, 13, 12, 10, 8][i]]))
    : undefined;

  const cls = o.classes.find((c) => c.index === ai.className);
  const preferred: string[] = Array.isArray(ai.preferredSkills) ? ai.preferredSkills.map(String) : [];
  const classChoices: Record<string, string[]> = {};
  for (const g of cls?.choices ?? []) {
    classChoices[g.key] = preferred.filter((s) => g.options.some((x) => x.index === s)).slice(0, g.choose);
  }

  const draft: Record<string, unknown> = {
    name: str(ai.name, 60) || "Unnamed",
    pronouns: str(ai.pronouns, 30),
    level,
    species: str(ai.species, 40),
    lineage: typeof ai.lineage === "string" ? ai.lineage : null,
    className: str(ai.className, 40),
    subclass: typeof ai.subclass === "string" ? ai.subclass : null,
    background: str(ai.background, 40),
    customBackground: ai.background === "custom" ? {
      name: str(cb.name, 60) || "Custom Background", description: str(cb.description, 1000),
      abilities: Array.isArray(cb.abilities) ? cb.abilities : [], skills: Array.isArray(cb.skills) ? cb.skills : [],
      tool: null, feat: typeof cb.feat === "string" ? cb.feat : null,
    } : null,
    classChoices,
    abilityMethod: "standard-array",
    ...(baseScores ? { baseScores } : {}),
    alignment: str(ai.alignment, 30),
    faith: str(ai.faith, 120),
    personality: {
      traits: str(p.traits), ideals: str(p.ideals), bonds: str(p.bonds), flaws: str(p.flaws),
      mannerisms: str(p.mannerisms, 300), voice: str(p.voice, 300), fears: str(p.fears, 300), goals: str(p.goals, 300), quirks: str(p.quirks, 300),
    },
    appearance: {
      age: str(a.age, 40), height: str(a.height, 40), weight: str(a.weight, 40), eyes: str(a.eyes, 60), hair: str(a.hair, 80),
      skin: str(a.skin, 80), build: str(a.build, 80), distinguishing: str(a.distinguishing, 400), attire: str(a.attire, 400),
    },
    backstory: str(ai.backstory, 6000),
    trinket: str(ai.trinket, 300),
    portraitPrompt: str(ai.portraitPrompt, 1000),
  };

  return { build: autoComplete(draft as Partial<Build>), costUsd: res.costUsd, model: res.model };
}
