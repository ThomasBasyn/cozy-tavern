/**
 * A fight on the board. Everything here is plain JSON so it can live in campaigns.scene.encounter
 * and be sent to the browser as is.
 */
import type { RollEvent } from "../dm-tools.js";

export type Ab = "str" | "dex" | "con" | "int" | "wis" | "cha";
export const ABILITIES: Ab[] = ["str", "dex", "con", "int", "wis", "cha"];
export type Side = "party" | "foe";

export interface DamagePart { dice: string; type: string; advOnly?: boolean }

/** One way to attack (a weapon, a claw, a spell attack of a monster). */
export interface CAttack {
  name: string;
  melee: boolean;
  ranged: boolean;
  bonus: number;
  reachFt: number;
  range: { normal: number; long: number } | null;
  damage: DamagePart[];
  /** weapon properties (hero weapons) */
  finesse?: boolean;
  light?: boolean;
  /** STR-based (for Rage damage) */
  strBased?: boolean;
  /** on a hit the target falls prone / is grappled (escape DC) */
  prone?: boolean;
  grappleDc?: number;
  /** monster actions that force a save instead of an attack roll */
  save?: { ab: Ab; dc: number; half: boolean; condition?: string; untilStartOfNext?: boolean };
  /** recharge 5-6 -> 5 */
  recharge?: number;
  /** item index (hero weapons) */
  item?: string;
}

export interface CondEntry {
  name: string;
  /** who caused it (combatant id) */
  by?: string;
  /** rounds left, counted down at the end of the affected creature's turn */
  rounds?: number;
  /** repeat this save at the end of each of the creature's turns to end it */
  save?: { ab: Ab; dc: number };
  /** ends when the caster's concentration on this spell ends */
  conc?: string;
  /** ends at the start of this creature's next turn */
  untilStartOf?: string;
  /** grappled: escape DC */
  escapeDc?: number;
  /** extra damage on hits by `by` (Hunter's Mark, Hex) */
  extra?: DamagePart;
}

export interface Combatant {
  id: string;
  name: string;
  side: Side;
  kind: "hero" | "ally" | "foe";
  npcId?: string | null;
  monster?: string | null;
  /** SRD creature type (undead, beast…) */
  type?: string;
  x: number;
  y: number;
  ac: number;
  hp: number;
  hpMax: number;
  tempHp: number;
  speed: number;
  init: number;
  initRoll: number;
  mods: Record<Ab, number>;
  saves: Record<Ab, number>;
  perception: number;
  stealth: number;
  darkvisionFt: number;
  attacks: CAttack[];
  /** attacks per Attack action: a fixed sequence, or any combination of `count` */
  multi: { count: number; fixed?: string[] } | null;
  resist: string[];
  immune: string[];
  vulnerable: string[];
  condImmune: string[];
  traits: string[];
  conditions: CondEntry[];
  reaction: boolean;
  down: boolean;
  dead: boolean;
  fled: boolean;
  fleeing?: boolean;
  dodging?: boolean;
  disengaged?: boolean;
  /** hidden: the Stealth total enemies must beat to find them */
  hiddenDc?: number | null;
  /** recharge abilities already used (name -> false when spent) */
  charged?: Record<string, boolean>;
  xp: number;
  deathSaves?: { successes: number; failures: number };
  stable?: boolean;
  /** the hero's own light (torch/lantern), feet */
  lightFt?: number;
}

export interface TurnBudget {
  speedFt: number;
  movedFt: number;
  action: boolean;
  bonus: boolean;
  /** attacks left from the current Attack action (Extra Attack) */
  attacksLeft: number;
  /** took the Attack action this turn (for off-hand and Martial Arts) */
  attacked: boolean;
  /** used a light melee weapon in the Attack action (two-weapon fighting) */
  lightAttack: boolean;
  sneakUsed: boolean;
  /** cast a spell with a slot this turn as an action / any bonus-action spell */
  slotSpell: boolean;
  bonusSpell: boolean;
  stood?: boolean;
}

export interface LogEntry {
  round: number;
  actor: string;
  side: Side | "info";
  text: string;
  rolls: RollEvent[];
}

export interface Encounter {
  id: string;
  locationId: string;
  round: number;
  order: string[];
  /** index into order of whose turn it is */
  turn: number;
  cs: Record<string, Combatant>;
  budget: TurnBudget;
  log: LogEntry[];
  /** log entries up to this index have been narrated */
  narratedTo: number;
  /** what the hero did since the last narration (for the story) */
  heroDid: string[];
  status: "active" | "won" | "lost" | "fled" | "ended";
  /** the hero's concentration spell */
  conc?: { spell: string; name: string } | null;
  /** turn key for once-per-turn effects (Sneak Attack) on other creatures' turns */
  sneakKey?: string;
  xpAwarded?: number;
}

export interface Ctx {
  /** extra squares nobody can enter (neutral NPC tokens) */
  blockers: Set<number>;
}
