import type { Rng } from "./rng.js";
import { roll, rollD20, type Advantage, type RollResult } from "./dice.js";

/* ------------------------------------------------------------- attacks */

export interface AttackInput {
  attackBonus: number;
  targetAc: number;
  advantage?: Advantage;
  exhaustion?: number;
  /** Lowest natural roll that crits (20 normally, 19 for e.g. Improved Critical). */
  critRange?: number;
}

export interface AttackResult {
  rolls: number[];
  natural: number;
  total: number;
  targetAc: number;
  hit: boolean;
  critical: boolean;
  advantage: Advantage;
}

/** Natural 20 (or crit range) always hits and crits; natural 1 always misses. */
export function attackRoll(i: AttackInput, rng: Rng): AttackResult {
  const d = rollD20(rng, i.advantage ?? "none");
  const total = d.natural + i.attackBonus - 2 * (i.exhaustion ?? 0);
  const critical = d.natural >= (i.critRange ?? 20);
  const hit = critical || (d.natural !== 1 && total >= i.targetAc);
  return { rolls: d.rolls, natural: d.natural, total, targetAc: i.targetAc, hit, critical, advantage: d.advantage };
}

/* -------------------------------------------------------------- damage */

export interface Defenses {
  resistances?: string[];
  vulnerabilities?: string[];
  immunities?: string[];
}

export interface DamageResult {
  roll: RollResult;
  type: string;
  raw: number;
  final: number;
  modifiedBy?: "resistance" | "vulnerability" | "immunity";
}

/** Order (SRD): modifiers first, then resistance (halve, round down), then vulnerability (double). */
export function adjustDamage(amount: number, type: string, d: Defenses = {}): { final: number; modifiedBy?: DamageResult["modifiedBy"] } {
  const t = type.toLowerCase();
  const has = (list?: string[]) => (list ?? []).some((x) => x.toLowerCase() === t);
  if (has(d.immunities)) return { final: 0, modifiedBy: "immunity" };
  let final = Math.max(0, amount);
  let modifiedBy: DamageResult["modifiedBy"];
  const res = has(d.resistances);
  const vul = has(d.vulnerabilities);
  if (res) { final = Math.floor(final / 2); modifiedBy = "resistance"; }
  if (vul) { final = final * 2; modifiedBy = res ? undefined : "vulnerability"; }
  return { final, modifiedBy };
}

export function rollDamage(formula: string, type: string, rng: Rng, opts: { critical?: boolean; defenses?: Defenses } = {}): DamageResult {
  const r = roll(formula, rng, { critical: opts.critical });
  const raw = Math.max(0, r.total);
  const adj = adjustDamage(raw, type, opts.defenses);
  return { roll: r, type, raw, final: adj.final, modifiedBy: adj.modifiedBy };
}

/* ------------------------------------------------------- hit points */

export interface DeathSaves { successes: number; failures: number }

export interface HpState {
  hp: number;
  hpMax: number;
  tempHp: number;
  deathSaves: DeathSaves;
  stable: boolean;
  dead: boolean;
}

export interface DamageOutcome {
  state: HpState;
  absorbedByTemp: number;
  hpLost: number;
  droppedToZero: boolean;
  instantDeath: boolean;
  died: boolean;
}

/**
 * Apply damage to a creature.
 * - Temporary HP absorbs damage first.
 * - Dropping to 0 with leftover damage >= HP max: instant death.
 * - Damage while at 0 HP: 1 death save failure (2 on a critical hit),
 *   or death if the damage >= HP max.
 * - diesAtZero: most monsters simply die at 0 HP.
 */
export function applyDamage(s: HpState, amount: number, opts: { critical?: boolean; diesAtZero?: boolean } = {}): DamageOutcome {
  const state: HpState = { ...s, deathSaves: { ...s.deathSaves } };
  const out: DamageOutcome = { state, absorbedByTemp: 0, hpLost: 0, droppedToZero: false, instantDeath: false, died: false };
  if (state.dead || amount <= 0) return out;

  let remaining = amount;
  if (state.tempHp > 0) {
    out.absorbedByTemp = Math.min(state.tempHp, remaining);
    state.tempHp -= out.absorbedByTemp;
    remaining -= out.absorbedByTemp;
  }
  if (remaining <= 0) return out;

  if (state.hp > 0) {
    const overflow = remaining - state.hp;
    out.hpLost = Math.min(state.hp, remaining);
    state.hp = Math.max(0, state.hp - remaining);
    if (state.hp === 0) {
      out.droppedToZero = true;
      state.deathSaves = { successes: 0, failures: 0 };
      state.stable = false;
      if (opts.diesAtZero || overflow >= state.hpMax) {
        state.dead = true;
        out.died = true;
        out.instantDeath = !opts.diesAtZero;
      }
    }
    return out;
  }

  // Already at 0 HP
  state.stable = false;
  if (remaining >= state.hpMax) {
    state.dead = true; out.died = true; out.instantDeath = true;
    return out;
  }
  state.deathSaves.failures += opts.critical ? 2 : 1;
  if (state.deathSaves.failures >= 3) { state.dead = true; out.died = true; }
  return out;
}

export function heal(s: HpState, amount: number): HpState {
  if (s.dead || amount <= 0) return s;
  const wasDown = s.hp === 0;
  return {
    ...s,
    hp: Math.min(s.hpMax, s.hp + amount),
    deathSaves: wasDown ? { successes: 0, failures: 0 } : s.deathSaves,
    stable: wasDown ? false : s.stable,
  };
}

/** Temporary HP don't stack: keep the higher value. */
export function grantTempHp(s: HpState, amount: number): HpState {
  return { ...s, tempHp: Math.max(s.tempHp, amount) };
}

/* -------------------------------------------------------- death saves */

export interface DeathSaveResult {
  natural: number;
  state: HpState;
  outcome: "success" | "failure" | "revived" | "stable" | "dead";
}

/** DC 10. Nat 20: regain 1 HP. Nat 1: two failures. 3 successes: stable. 3 failures: dead. */
export function deathSave(s: HpState, rng: Rng, opts: { advantage?: Advantage; bonus?: number } = {}): DeathSaveResult {
  if (s.dead || s.hp > 0 || s.stable) throw new Error("Death saves are only rolled while dying");
  const d = rollD20(rng, opts.advantage ?? "none");
  const state: HpState = { ...s, deathSaves: { ...s.deathSaves } };
  if (d.natural === 20) {
    state.hp = 1;
    state.deathSaves = { successes: 0, failures: 0 };
    return { natural: 20, state, outcome: "revived" };
  }
  if (d.natural === 1) state.deathSaves.failures += 2;
  else if (d.natural + (opts.bonus ?? 0) >= 10) state.deathSaves.successes += 1;
  else state.deathSaves.failures += 1;

  if (state.deathSaves.failures >= 3) {
    state.dead = true;
    return { natural: d.natural, state, outcome: "dead" };
  }
  if (state.deathSaves.successes >= 3) {
    state.stable = true;
    state.deathSaves = { successes: 0, failures: 0 };
    return { natural: d.natural, state, outcome: "stable" };
  }
  const success = d.natural !== 1 && d.natural + (opts.bonus ?? 0) >= 10;
  return { natural: d.natural, state, outcome: success ? "success" : "failure" };
}

/* ---------------------------------------------------------- initiative */

export interface InitiativeEntry { id: string; dexMod: number; bonus?: number; advantage?: Advantage }
export interface InitiativeResult { id: string; natural: number; total: number; dexMod: number }

/** Roll initiative for everyone and sort high to low (ties: higher DEX, then random). */
export function rollInitiative(entries: InitiativeEntry[], rng: Rng): InitiativeResult[] {
  return entries
    .map((e) => {
      const d = rollD20(rng, e.advantage ?? "none");
      return { id: e.id, natural: d.natural, total: d.natural + e.dexMod + (e.bonus ?? 0), dexMod: e.dexMod, tie: rng.die(100) };
    })
    .sort((a, b) => b.total - a.total || b.dexMod - a.dexMod || b.tie - a.tie)
    .map(({ tie: _tie, ...r }) => r);
}
