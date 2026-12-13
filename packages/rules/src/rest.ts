import type { Rng } from "./rng.js";
import type { DeathSaves } from "./combat.js";

export interface Resource { max: number; used: number; recharge?: "short" | "long" }

export interface RestState {
  hp: number;
  hpMax: number;
  tempHp: number;
  hitDice: { die: number; max: number; used: number };
  spellSlots: Record<string, { max: number; used: number }>;
  /** Warlock Pact Magic slots recharge on a short rest. */
  pactSlots?: { level: number; max: number; used: number };
  resources: Record<string, Resource>;
  exhaustion: number;
  deathSaves: DeathSaves;
}

export interface ShortRestResult {
  state: RestState;
  hitDieRolls: { roll: number; healed: number }[];
  healed: number;
}

/**
 * Short rest: spend Hit Point Dice (each: die roll + CON modifier, never negative),
 * Pact Magic slots and short-rest resources recharge.
 */
export function shortRest(s: RestState, hitDiceToSpend: number, conMod: number, rng: Rng): ShortRestResult {
  const state: RestState = structuredClone(s);
  const available = state.hitDice.max - state.hitDice.used;
  const spend = Math.max(0, Math.min(hitDiceToSpend, available));
  const hitDieRolls: ShortRestResult["hitDieRolls"] = [];
  let healed = 0;
  for (let i = 0; i < spend && state.hp < state.hpMax; i++) {
    const r = rng.die(state.hitDice.die);
    const gain = Math.min(Math.max(0, r + conMod), state.hpMax - state.hp);
    state.hp += gain;
    state.hitDice.used += 1;
    healed += gain;
    hitDieRolls.push({ roll: r, healed: gain });
  }
  if (state.pactSlots) state.pactSlots.used = 0;
  for (const r of Object.values(state.resources)) if (r.recharge === "short") r.used = 0;
  return { state, hitDieRolls, healed };
}

/**
 * Long rest (SRD 5.2): all HP, all spent Hit Point Dice, all spell slots,
 * Exhaustion -1, temporary HP end, all short/long resources recharge.
 */
export function longRest(s: RestState): RestState {
  const state: RestState = structuredClone(s);
  state.hp = state.hpMax;
  state.tempHp = 0;
  state.hitDice.used = 0;
  for (const slot of Object.values(state.spellSlots)) slot.used = 0;
  if (state.pactSlots) state.pactSlots.used = 0;
  for (const r of Object.values(state.resources)) if (r.recharge) r.used = 0;
  state.exhaustion = Math.max(0, state.exhaustion - 1);
  state.deathSaves = { successes: 0, failures: 0 };
  return state;
}

/** Spend a spell slot of at least the given level. Returns the new slots or throws. */
export function spendSpellSlot(slots: RestState["spellSlots"], level: number): RestState["spellSlots"] {
  const s = slots[String(level)];
  if (!s || s.used >= s.max) throw new Error(`No level ${level} spell slot available`);
  return { ...slots, [String(level)]: { ...s, used: s.used + 1 } };
}
