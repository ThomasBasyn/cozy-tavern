export interface Roll {
  id: string; kind: string; label: string; formula: string; dice: number[]; modifier: number; total: number;
  dc?: number | null; success?: boolean | null; advantage?: string; detail?: string;
}
export interface Turn {
  id: string; kind: "player" | "dm" | "system" | "ooc"; content: string; mood: string | null; at: string;
  ooc: boolean; oocAnswer: boolean; changes: string[]; rolls: Roll[];
  blocks: Block[];
  /** a painted picture of this moment */
  image?: string | null; imagePending?: boolean;
}
export interface Block {
  speaker: { id: string; name: string; portrait: string | null } | null;
  unknown: boolean;
  parts: { kind: "n" | "q"; text: string }[];
}
export interface Foe { id: string; name: string; ac: number; hp: number; hpMax: number; down: boolean }
export interface Exit { label: string; direction: string | null; kind: string | null; leadsTo: string | null; blocked: string | null }
export interface CampaignView {
  id: string; name: string; status: "active" | "paused" | "finished"; settingPrompt: string; tone: string; contentRating: string;
  xpMode: string; session: number; inGameTime: { day: number; minute: number }; started: boolean; busy: boolean;
  persona: { id: string; name: string; portrait: string | null; portraitPending: boolean } | null; costUsd: number;
  hero: null | {
    id: string; name: string;
    levelUp: { canLevel: boolean; nextLevel: number; reason: string; xp: number; xpNext: number | null; pending: number };
    portrait: string | null; portraitPending: boolean;
    build: { name: string; className: string; level: number; pronouns: string };
    state: { hp: number; tempHp: number; coinsCp: number; xp?: number; dead?: boolean; stable?: boolean; deathSaves?: { successes: number; failures: number }; slotsUsed?: Record<string, number>; hitDiceUsed?: number; conditions?: string[]; exhaustion?: number; inventory: { id: string; name: string; qty: number; slot: string | null }[] };
    sheet: {
      summary: string; level: number; hp: { max: number }; ac: { value: number }; speed: number; initiative: number; passivePerception: number; profBonus: number;
      hitDice: { die: number; count: number }; mods: Record<string, number>; scores: Record<string, number>;
      saves: { ability: string; mod: number; proficient: boolean }[];
      skills: { index: string; name: string; mod: number; proficient: boolean }[];
      attacks: { name: string; toHit: number; damage: string; type: string }[];
      spellcasting: null | { saveDc: number; attack: number; slots: Record<string, number>; cantrips: string[]; prepared: string[] };
      features: { name: string; source: string; description: string }[];
    };
  };
  location: null | {
    id: string; name: string; kind: string; description: string; ambience: string; pointsOfInterest: { name: string; description: string }[]; exits: Exit[];
    npcs: { id: string; name: string; appearance: string; attitude: number; portrait: string | null; portraitPending: boolean }[];
    changes: { change: string; reason: string; session: number }[];
    image: string | null; imagePending: boolean;
  };
  foes: Foe[];
  /** status "available": a side job offered somewhere (not taken yet) */
  quests: { id: string; title: string; description: string; status: string; current: boolean; giver: string | null; reward: string | null; placeId: string | null; place: string | null }[];
  facts: { id: string; kind: string; text: string }[];
  journal: { id: string; kind: string; session: number; text: string; at: string }[];
  npcs: { id: string; name: string; appearance: string; attitude: number; alive: boolean; companion: boolean; here: boolean; voice: string | null; portrait: string | null }[];
  /** heardOf: known from rumours, not visited yet */
  places: { id: string; name: string; kind: string; heardOf: boolean; where: string; rumour: string; big: boolean }[];
  /** ids of the place the hero is in and the places around it */
  around: string[];
  houseRules: { id: string; text: string; active: boolean }[];
  steering: { id: string; text: string }[];
}

export const MOODS: Record<string, string> = {
  calm: "#7fa86b", tavern: "#d8b46a", exploration: "#86b0c9", tense: "#d99a3a", combat: "#c4553f", dungeon: "#8a7c66",
  boss: "#b0303a", sad: "#7a86a8", triumphant: "#f0d68a", mystery: "#a58ad0",
};

export const coins = (cp: number) => {
  const gp = Math.floor(cp / 100), sp = Math.floor((cp % 100) / 10), c = cp % 10;
  return [gp && `${gp} gp`, sp && `${sp} sp`, c && `${c} cp`].filter(Boolean).join(" ") || "0 cp";
};

export const clock = (t: { day: number; minute: number }) =>
  `Day ${t.day}, ${String(Math.floor(t.minute / 60)).padStart(2, "0")}:${String(t.minute % 60).padStart(2, "0")}`;

/** Light markdown for one line of text (no paragraphs). */
export function inline(text: string): string {
  const esc = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return esc.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, "$1<em>$2</em>").replace(/\n/g, "<br>");
}

/** Light markdown for narration: escape everything, then **bold** and *italic*. */
export function prose(text: string): string[] {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return text.split(/\n{2,}/).map((p) => esc(p.trim())
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/\n/g, "<br>")).filter(Boolean);
}
