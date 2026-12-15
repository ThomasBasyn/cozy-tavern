import type { AreaSpec, Board, Scale, Senses } from "@cozytavern/board";
import type { Roll } from "#lib/campaign/types.ts";

export interface Token {
  id: string; kind: "hero" | "npc" | "foe"; name: string; x: number; y: number; hp?: number; hpMax?: number;
  /** in a fight */
  side?: "party" | "foe" | "neutral"; down?: boolean; current?: boolean; ally?: boolean; conditions?: string[];
  portrait?: string | null;
}

export interface CombatLog { i: number; round: number; actor: string; side: string; text: string; rolls: Roll[] }

export interface CombatSpell {
  index: string; name: string; level: number; time: "action" | "bonus" | "reaction" | "other";
  kind: "attack" | "save" | "heal" | "missile" | "buff" | "mark" | "smite" | "utility";
  rangeFt: number; area: AreaSpec | null; concentration: boolean; summary: string; dc: number; attack: number;
  selective: boolean; maxTargets: number;
}

export interface CombatView {
  id: string; round: number; status: "active" | "won" | "lost" | "fled" | "ended"; turnOf: string | null; yourTurn: boolean;
  order: { id: string; name: string; side: "party" | "foe"; kind: "hero" | "ally" | "foe"; init: number; hp: number; hpMax: number; down: boolean; dead: boolean; fled: boolean; current: boolean; hidden: boolean; conditions: string[]; dodging: boolean }[];
  budget: { speedFt: number; movedFt: number; action: boolean; bonus: boolean; attacksLeft: number; attacked: boolean; lightAttack: boolean; slotSpell: boolean; bonusSpell: boolean };
  hero: { speed: number; prone: boolean; grappled: boolean; hidden: boolean; down: boolean };
  attacks: { name: string; melee: boolean; ranged: boolean; reachFt: number; range: { normal: number; long: number } | null; light: boolean; bonus: number; damage: string }[];
  spells: CombatSpell[];
  slots: Record<string, number>;
  smite: boolean;
  features: { key: "second-wind" | "rage" | "action-surge" | "martial-arts"; name: string; left: number | null; time: string }[];
  cunning: boolean;
  attacksPerAction: number;
  items: { id: string; name: string; qty: number }[];
  conc: string | null;
  log: CombatLog[];
  narratedTo: number;
}

export interface BoardPayload {
  status: "ready";
  location: { id: string; name: string; kind: string; scale: Scale };
  current: { id: string; onPath: string[] };
  board: Board;
  version: number;
  explored: string | null;
  senses: Senses;
  heroHere: boolean;
  tokens: Token[];
  parent: { id: string; name: string } | null;
  canZoomOut: boolean;
  links: { id: string; name: string }[];
  /** free: outside fights you walk where you like */
  movement: { speedFt: number; usedFt: number; inFight: boolean; free?: boolean };
  combat: CombatView | null;
  busy: boolean;
}

/** What the player is aiming at on the map. */
export type Targeting =
  | { mode: "attack"; attack: string; smite?: number; offhand?: boolean; valid: Map<string, { ok: boolean; reason: string; why?: string; advantage?: string; ac?: number; toHit?: number }> }
  | { mode: "spell"; spell: CombatSpell; slot: number; picked: string[]; point: { x: number; y: number } | null }
  | { mode: "help" }
  | { mode: "martial-arts" };

export const SCALE_LABEL: Record<Scale, string> = {
  interior: "Inside", site: "Area", town: "Town", region: "Region", world: "World",
};

/** Small symbols for conditions on tokens and in the turn order. */
export const COND_ICON: Record<string, string> = {
  blinded: "🙈", charmed: "💗", deafened: "🔇", frightened: "😱", grappled: "🪢", incapacitated: "💤", invisible: "👻",
  paralyzed: "⚡", petrified: "🗿", poisoned: "🤢", prone: "⤵", restrained: "⛓", stunned: "💫", unconscious: "💤",
  raging: "🔥", blessed: "✨", "shield-of-faith": "🛡", marked: "🎯", helped: "🤝", dodging: "🌀", hidden: "👁",
};
