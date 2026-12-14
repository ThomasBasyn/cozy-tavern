import { api } from "../api.ts";

/* Loose mirrors of the server types (apps/server/src/game/*). */
export type Ab = "str" | "dex" | "con" | "int" | "wis" | "cha";
export interface Opt { index: string; name: string }
export interface ChoiceGroup { key: string; desc: string; choose: number; options: Opt[] }
export interface EquipItem { name: string; qty: number; index?: string; pickCategory?: string; pickKey?: string }
export interface EquipOption { label: string; items: EquipItem[]; gold: number }
export interface Described { index: string; name: string; description: string }
export interface Options {
  species: { index: string; name: string; size: string | null; sizeOptions: string[]; speed: number; traits: Described[]; lineages: Described[]; lineageLabel: string | null; lineageNeedsAbility: boolean; skillChoice: ChoiceGroup | null; originFeat: boolean; extraHpPerLevel: number }[];
  classes: {
    index: string; name: string; hitDie: number; primaryAbilities: string[]; saves: string[]; proficiencies: Opt[]; choices: ChoiceGroup[];
    equipment: EquipOption[]; spellcastingAbility: string | null; subclasses: Described[]; subclassLevel: number; spellbook: boolean;
    order: { key: string; label: string; options: Described[] } | null;
    levels: { level: number; features: Described[]; subclassFeatures: Record<string, Described[]>; cantrips: number; prepared: number; slots: Record<string, number>; weaponMasteries: number; invocations: number; asi: boolean; expertise: number; fightingStyle: boolean }[];
  }[];
  backgrounds: { index: string; name: string; abilities: string[]; feat: { index: string; name: string; note?: string }; skills: string[]; tools: Opt[]; choices: ChoiceGroup[]; equipment: EquipOption[] }[];
  feats: { index: string; name: string; type: string; description: string }[];
  skills: { index: string; name: string; ability: string }[];
  languages: { index: string; name: string; rare: boolean }[];
  tools: Opt[];
  spells: { index: string; name: string; level: number; school: string; classes: string[]; castingTime: string; range: string; components: string[]; duration: string; concentration: boolean; ritual: boolean; description: string }[];
  items: {
    index: string; name: string; categories: string[]; costCp: number; weight: number | null; bundle: number;
    armor?: { base: number; dexBonus: boolean; maxBonus: number | null; stealthDisadvantage: boolean; strMin: number; don: string | null; doff: string | null };
    weapon?: { damage: string | null; damageType: string | null; twoHanded: string | null; properties: string[]; mastery: string | null; range: { normal: number; long?: number } | null };
    contents?: { index: string; qty: number }[]; description?: string;
    tool?: { ability: string | null; utilize: { name: string; dc: number | null; ability: string | null }[]; craft: string[] };
  }[];
  weaponProperties: { index: string; name: string; description: string }[];
  masteries: { index: string; name: string; description: string }[];
  invocations: { index: string; name: string; minLevel: number; description: string }[];
  alignments: string[];
  abilities: Ab[];
}
export interface FeatChoice { feat: string; spellList: "cleric" | "druid" | "wizard" | null; spellAbility: "int" | "wis" | "cha" | null; cantrips: string[]; spell: string | null; proficiencies: string[]; bonuses: Partial<Record<Ab, number>> }
export interface Issue { step: string; message: string }
export interface Sheet {
  complete: boolean; issues: Issue[]; level: number; profBonus: number; scores: Record<Ab, number>; mods: Record<Ab, number>;
  hp: { max: number; perLevel: number[] }; hitDice: { die: number; count: number }; ac: { value: number; source: string };
  initiative: number; speed: number; size: string; passivePerception: number;
  saves: { ability: Ab; mod: number; proficient: boolean }[];
  skills: { index: string; name: string; ability: string; mod: number; proficient: boolean; expertise: boolean }[];
  proficiencies: { armorWeapons: string[]; tools: string[]; languages: string[] };
  spellcasting: null | { ability: string; saveDc: number; attack: number; slots: Record<string, number>; cantrips: string[]; prepared: string[]; spellbook: string[]; extra: { source: string; spells: string[]; ability: string }[] };
  attacks: { name: string; toHit: number; damage: string; type: string; notes: string }[];
  features: { source: string; name: string; description: string }[];
  feats: { name: string; source: string }[];
  weaponMasteries: string[]; inventory: { name: string; qty: number }[]; gold: { gp: number; sp: number; cp: number }; summary: string;
}
// The build is kept loose on purpose: the server validates everything.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Build = Record<string, any>;

export function emptyBuild(): Build {
  return {
    name: "", pronouns: "", level: 1, hpMethod: "fixed", hpRolls: [],
    species: "", lineage: null, size: null, lineageAbility: null, speciesSkills: [], speciesFeat: null,
    className: "", subclass: null, classChoices: {}, order: null, fightingStyles: [], weaponMasteries: [], invocations: [], expertise: [],
    background: "", customBackground: null, backgroundChoices: {}, backgroundFeat: null,
    abilityMethod: "point-buy", baseScores: { str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 }, rolledScores: [], backgroundBonus: {}, asi: [],
    cantrips: [], spells: [], spellbook: [], languages: [],
    equipment: { classOption: null, backgroundOption: null, picks: {}, purchases: [], armor: null, shield: true },
    alignment: "", faith: "",
    personality: { traits: "", ideals: "", bonds: "", flaws: "", mannerisms: "", voice: "", fears: "", goals: "", quirks: "" },
    appearance: { age: "", height: "", weight: "", eyes: "", hair: "", skin: "", build: "", distinguishing: "", attire: "" },
    backstory: "", trinket: "", portraitPrompt: "",
  };
}

/** Steps shown while levelling up (the rest of the character is fixed). */
export const LEVELUP_STEPS = ["class", "abilities", "skills", "spells", "review"];

export const STEPS = [
  { key: "concept", label: "Concept" },
  { key: "species", label: "Species" },
  { key: "class", label: "Class" },
  { key: "background", label: "Background" },
  { key: "abilities", label: "Abilities" },
  { key: "skills", label: "Skills" },
  { key: "spells", label: "Spells" },
  { key: "equipment", label: "Gear" },
  { key: "story", label: "Story & looks" },
  { key: "review", label: "Review" },
] as const;

export function emptyFeat(feat: string): FeatChoice {
  return { feat, spellList: null, spellAbility: null, cantrips: [], spell: null, proficiencies: [], bonuses: {} };
}

class CreatorState {
  /** "template" = the normal creator; "levelup" = a hero gaining a level (only new choices). */
  mode = $state<"template" | "levelup">("template");
  heroId = $state<string | null>(null);
  locked = $state<string[]>([]);
  options = $state<Options | null>(null);
  build = $state<Build>(emptyBuild());
  sheet = $state<Sheet | null>(null);
  id = $state<string | null>(null);
  step = $state<string>("concept");
  busy = $state(false);
  error = $state("");
  dirty = $state(false);
  #timer: ReturnType<typeof setTimeout> | null = null;
  #seq = 0;

  async loadOptions() {
    if (!this.options) this.options = await api<Options>("/api/creator/options");
  }

  reset(build?: Build, id: string | null = null) {
    this.mode = "template";
    this.heroId = null;
    this.locked = [];
    this.build = { ...emptyBuild(), ...(build ?? {}) };
    this.id = id;
    this.step = "concept";
    this.sheet = null;
    this.dirty = false;
    this.error = "";
    this.refresh(0);
  }

  /** Start levelling a hero up: the draft is their build at the next level. */
  startLevelUp(heroId: string, draft: Build, sheet: Sheet) {
    this.mode = "levelup";
    this.heroId = heroId;
    this.locked = [];
    this.build = { ...emptyBuild(), ...draft };
    this.id = null;
    this.sheet = sheet;
    this.step = "class";
    this.dirty = false;
    this.error = "";
  }

  /** Debounced live preview from the server. */
  refresh(delay = 250) {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = setTimeout(async () => {
      const seq = ++this.#seq;
      try {
        if (this.mode === "levelup") {
          const r = await api<{ sheet: Sheet; locked: string[] }>(`/api/heroes/${this.heroId}/level-up/preview`, { method: "POST", json: { build: $state.snapshot(this.build) } });
          if (seq === this.#seq) { this.sheet = r.sheet; this.locked = r.locked; this.error = ""; }
          return;
        }
        const r = await api<{ sheet: Sheet }>("/api/characters/preview", { method: "POST", json: { build: $state.snapshot(this.build) } });
        if (seq === this.#seq) { this.sheet = r.sheet; this.error = ""; }
      } catch (e) {
        if (seq === this.#seq) this.error = (e as Error).message;
      }
    }, delay);
  }

  touch() { this.dirty = true; this.refresh(); }

  get cls() { return this.options?.classes.find((c) => c.index === this.build.className) ?? null; }
  get species() { return this.options?.species.find((s) => s.index === this.build.species) ?? null; }
  get background() { return this.options?.backgrounds.find((b) => b.index === this.build.background) ?? null; }
  issuesFor(step: string) { return (this.sheet?.issues ?? []).filter((i) => i.step === step || (step === "class" && i.step === "class")); }

  async autocomplete() {
    this.busy = true;
    try {
      const r = await api<{ build: Build; sheet: Sheet }>("/api/characters/autocomplete", { method: "POST", json: { build: $state.snapshot(this.build) } });
      this.build = r.build; this.sheet = r.sheet; this.dirty = true;
      if (this.mode === "levelup") this.refresh(0);
    } catch (e) { this.error = (e as Error).message; } finally { this.busy = false; }
  }

  async quick(prompt: string) {
    this.busy = true; this.error = "";
    try {
      const r = await api<{ build: Build; sheet: Sheet; costUsd: number }>("/api/characters/quick", { method: "POST", json: { prompt, level: this.build.level } });
      this.build = r.build; this.sheet = r.sheet; this.dirty = true;
      return r.costUsd;
    } catch (e) { this.error = (e as Error).message; return null; } finally { this.busy = false; }
  }

  async save(): Promise<string | null> {
    this.busy = true; this.error = "";
    try {
      const body = { method: this.id ? "PUT" : "POST", json: { build: $state.snapshot(this.build) } };
      const r = await api<{ id: string; sheet: Sheet }>(this.id ? `/api/characters/${this.id}` : "/api/characters", body);
      this.id = r.id; this.sheet = r.sheet; this.dirty = false;
      return r.id;
    } catch (e) { this.error = (e as Error).message; return null; } finally { this.busy = false; }
  }
}

export const creator = new CreatorState();

/** 12590 -> "125 gp, 9 sp" ; 5 -> "5 cp" */
export function coins(cp: number): string {
  const v = Math.max(0, Math.round(cp));
  const gp = Math.floor(v / 100), sp = Math.floor((v % 100) / 10), c = v % 10;
  const parts = [gp ? `${gp} gp` : "", sp ? `${sp} sp` : "", c ? `${c} cp` : ""].filter(Boolean);
  return parts.length ? parts.join(", ") : "0 gp";
}

export const fmtMod = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
export const AB_NAMES: Record<Ab, string> = { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" };
export const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)]!;
