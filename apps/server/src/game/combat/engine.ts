/**
 * The fight engine. Runs a fight on the board by the SRD 5.2 rules, entirely in code:
 * initiative, movement with opportunity attacks, the action economy, attack rolls with
 * advantage/disadvantage and cover, damage with resistances, saves, conditions, spells
 * with areas, death saves, and the tactics of enemies and allies. The DM only narrates.
 */
import { randomUUID } from "node:crypto";
import {
  applyDamage, attackRoll, d20Test, deathSave, heal, isIncapacitated, resolveAdvantage, roll, rollDamage, rollInitiative,
  type Advantage, type HpState, type Rng,
} from "@cozytavern/rules";
import {
  areaSquares, clearLine, coverBetween, gridDist, idx, inside, lightSources, lineOfSight, reach,
  type Board, type Cell, type Reach, type Spot,
} from "@cozytavern/board";
import type { Build, Sheet } from "../character.js";
import type { HeroState } from "../hero.js";
import type { RollEvent } from "../dm-tools.js";
import { heroAttacks, heroNumbers } from "./stats.js";
import { damageAt, heroSpellList, raysAt, type SpellPlan } from "./spells.js";
import type { Ab, CAttack, Combatant, CondEntry, DamagePart, Encounter, TurnBudget } from "./types.js";

export interface Env {
  board: Board;
  cl: Cell[];
  rng: Rng;
  hero: { build: Build; sheet: Sheet; state: HeroState };
  /** squares nobody can enter (neutral NPCs standing around) */
  blockers: Set<number>;
  /** squares lit by light sources (dark maps only) */
  lit: Set<number> | null;
  /** called after each enemy/ally turn (for live updates) */
  onStep?: (enc: Encounter) => void;
}

export function makeEnv(board: Board, cl: Cell[], rng: Rng, hero: Env["hero"], blockers: Set<number>): Env {
  let lit: Set<number> | null = null;
  if (board.light === "dark") {
    lit = new Set<number>();
    for (const l of lightSources(board)) for (const i of lineOfSight(board, l, Math.ceil(l.ft / board.ftPerTile))) lit.add(i);
  }
  return { board, cl, rng, hero, blockers, lit };
}

/* ------------------------------------------------------------- helpers */

const P = (c: { x: number; y: number }): Spot => ({ x: c.x, y: c.y });
export const all = (e: Encounter) => Object.values(e.cs);
export const alive = (c: Combatant) => !c.dead && !c.fled;
export const up = (c: Combatant) => alive(c) && !c.down;
export const hasC = (c: Combatant, n: string) => c.conditions.some((k) => k.name === n);
const condNames = (c: Combatant) => c.conditions.map((k) => k.name);
export const cantAct = (c: Combatant) => !up(c) || isIncapacitated(condNames(c));
const sign = (n: number) => (n >= 0 ? `+${n}` : `${n}`);

function addCond(c: Combatant, e: CondEntry): boolean {
  if (c.condImmune.includes(e.name)) return false;
  c.conditions = c.conditions.filter((k) => !(k.name === e.name && k.by === e.by));
  c.conditions.push(e);
  return true;
}
function dropCond(c: Combatant, pred: (k: CondEntry) => boolean) { c.conditions = c.conditions.filter((k) => !pred(k)); }

function ev(kind: string, label: string, formula: string, dice: number[], modifier: number, total: number, extra: Partial<RollEvent> = {}): RollEvent {
  return { id: randomUUID(), kind, label: label.slice(0, 190), formula, dice, modifier, total, ...extra };
}

export function say(enc: Encounter, actor: Combatant | null, text: string, rolls: RollEvent[] = []) {
  enc.log.push({ round: enc.round, actor: actor?.name ?? "", side: actor ? actor.side : "info", text, rolls });
}

function litAt(env: Env, s: Spot) {
  return env.board.light !== "dark" || !!env.lit?.has(idx(env.board, s.x, s.y));
}

/** Can `a` see `t` (line of sight, light, darkvision, hiding, invisibility)? */
export function sees(env: Env, a: Combatant, t: Combatant, ignoreHidden = false): boolean {
  if (a.id === t.id) return true;
  if (hasC(a, "blinded")) return false;
  if (!ignoreHidden && t.hiddenDc != null && a.side !== t.side) return false;
  if (hasC(t, "invisible") && a.side !== t.side) return false;
  if (!clearLine(env.board, P(a), P(t), env.cl)) return false;
  const d = gridDist(a, t) * env.board.ftPerTile;
  if (litAt(env, t) || (t.lightFt ?? 0) > 0) return true;
  return a.darkvisionFt >= d || (a.lightFt ?? 0) >= d;
}

function others(enc: Encounter, c: Combatant) { return all(enc).filter((o) => o.id !== c.id); }
export function enemiesOf(enc: Encounter, c: Combatant) { return all(enc).filter((o) => o.side !== c.side && up(o)); }

/** Squares a creature can't move into or through. */
function occupied(env: Env, enc: Encounter, except: string, passAllies?: Combatant): Set<number> {
  const s = new Set(env.blockers);
  for (const c of all(enc)) {
    if (c.id === except || c.fled || (c.dead && c.kind === "foe")) continue;
    if (passAllies && c.side === passAllies.side) continue;
    s.add(idx(env.board, c.x, c.y));
  }
  return s;
}
function standingOn(env: Env, enc: Encounter, s: Spot, except: string) {
  const i = idx(env.board, s.x, s.y);
  if (env.blockers.has(i)) return true;
  return all(enc).some((c) => c.id !== except && !c.fled && !(c.dead && c.kind === "foe") && c.x === s.x && c.y === s.y);
}

function pathFrom(b: Board, r: Reach, from: Spot, to: Spot): Spot[] {
  const path: Spot[] = [];
  const start = idx(b, from.x, from.y);
  let cur = idx(b, to.x, to.y);
  for (let n = 0; cur !== start && n < 4000; n++) {
    path.unshift({ x: cur % b.w, y: Math.floor(cur / b.w) });
    const p = r.prev.get(cur);
    if (p === undefined) return [];
    cur = p;
  }
  return path;
}

function avgDice(f: string): number {
  let sum = 0;
  for (const m of f.matchAll(/([+-]?)(\d*)d(\d+)|([+-]?\d+)/g)) {
    if (m[3]) sum += (m[1] === "-" ? -1 : 1) * Number(m[2] || 1) * (Number(m[3]) + 1) / 2;
    else if (m[4]) sum += Number(m[4]);
  }
  return sum;
}
const avgAttack = (a: CAttack) => a.damage.filter((d) => !d.advOnly).reduce((s, d) => s + avgDice(d.dice), 0) * (0.5 + a.bonus * 0.03);

/* --------------------------------------------------------- the hero */

/** Copy the hero's live state (HP, gear) into their combatant. */
export function syncHeroIn(enc: Encounter, build: Build, sheet: Sheet, state: HeroState) {
  const h = enc.cs.hero;
  if (!h) return;
  h.hp = state.hp; h.tempHp = state.tempHp ?? 0; h.hpMax = sheet.hp.max;
  h.ac = sheet.ac.value; h.speed = sheet.speed;
  h.deathSaves = state.deathSaves ?? { successes: 0, failures: 0 }; h.stable = !!state.stable; h.dead = !!state.dead;
  h.down = state.hp <= 0;
  h.attacks = heroAttacks(build, sheet, state);
  h.mods = sheet.mods as Record<Ab, number>;
  h.saves = Object.fromEntries(sheet.saves.map((s) => [s.ability, s.mod])) as Record<Ab, number>;
}

/** Write the hero's combat results back into their state. */
export function syncHeroOut(enc: Encounter, state: HeroState) {
  const h = enc.cs.hero;
  if (!h) return;
  state.hp = h.hp; state.tempHp = h.tempHp;
  state.deathSaves = h.deathSaves ?? { successes: 0, failures: 0 };
  state.stable = !!h.stable; state.dead = !!h.dead;
  const shown = ["blinded", "charmed", "deafened", "frightened", "grappled", "incapacitated", "invisible", "paralyzed", "petrified", "poisoned", "prone", "restrained", "stunned", "unconscious"];
  state.conditions = [...new Set(h.conditions.map((k) => k.name).filter((n) => shown.includes(n)))];
}

function heroHp(h: Combatant): HpState {
  return { hp: h.hp, hpMax: h.hpMax, tempHp: h.tempHp, deathSaves: h.deathSaves ?? { successes: 0, failures: 0 }, stable: !!h.stable, dead: h.dead };
}
function setHeroHp(h: Combatant, s: HpState) {
  h.hp = s.hp; h.tempHp = s.tempHp; h.deathSaves = s.deathSaves; h.stable = s.stable; h.dead = s.dead;
  h.down = s.hp <= 0 || s.dead;
}

/* ------------------------------------------------------------ encounter */

export function freshBudget(env: Env, c: Combatant): TurnBudget {
  let speed = c.speed;
  if (c.kind === "hero") speed = Math.max(0, speed - 5 * (env.hero.state.exhaustion ?? 0));
  if (hasC(c, "grappled") || hasC(c, "restrained")) speed = 0;
  if (hasC(c, "slowed")) speed = Math.max(0, speed - 10);
  return { speedFt: speed, movedFt: 0, action: true, bonus: true, attacksLeft: 0, attacked: false, lightAttack: false, sneakUsed: false, slotSpell: false, bonusSpell: false };
}

/** Roll initiative for everyone and set up round 1. */
export function startEncounter(env: Env, locationId: string, cs: Combatant[], surprised: "party" | "foes" | null): Encounter {
  const enc: Encounter = {
    id: randomUUID(), locationId, round: 1, order: [], turn: -1, cs: {}, budget: freshBudget(env, cs[0]!),
    log: [], narratedTo: 0, heroDid: [], status: "active", conc: null,
  };
  for (const c of cs) enc.cs[c.id] = c;
  rollInit(env, enc, cs, surprised);
  return enc;
}

function rollInit(env: Env, enc: Encounter, cs: Combatant[], surprised: "party" | "foes" | null) {
  const heroInit = env.hero.sheet.initiative;
  const res = rollInitiative(cs.map((c) => ({
    id: c.id, dexMod: c.kind === "hero" ? heroInit : c.mods.dex,
    advantage: (surprised === "party" && c.side === "party") || (surprised === "foes" && c.side === "foe") ? "disadvantage" as Advantage : "none" as Advantage,
  })), env.rng);
  const rolls: RollEvent[] = [];
  for (const r of res) {
    const c = enc.cs[r.id]!;
    c.init = r.total; c.initRoll = r.natural;
    if (c.kind === "hero") rolls.push(ev("dice", "Initiative", `1d20${sign(heroInit)}`, [r.natural], heroInit, r.total));
  }
  // merge into the existing order (sorted high to low), keeping whose turn it is
  const current = enc.turn >= 0 ? enc.order[enc.turn] : null;
  const ids = [...new Set([...enc.order, ...res.map((r) => r.id)])];
  ids.sort((a, b) => enc.cs[b]!.init - enc.cs[a]!.init || enc.cs[b]!.mods.dex - enc.cs[a]!.mods.dex);
  enc.order = ids;
  if (current) enc.turn = ids.indexOf(current);
  say(enc, null, `Initiative: ${res.map((r) => `${enc.cs[r.id]!.name} ${r.total}`).join(", ")}${surprised ? ` (${surprised === "party" ? "you were" : "they were"} caught off guard)` : ""}.`, rolls);
}

/** More creatures join a running fight. */
export function joinEncounter(env: Env, enc: Encounter, cs: Combatant[], surprised: "party" | "foes" | null = null) {
  for (const c of cs) enc.cs[c.id] = c;
  rollInit(env, enc, cs, surprised);
}

export const current = (enc: Encounter): Combatant | null => (enc.turn >= 0 ? enc.cs[enc.order[enc.turn] ?? ""] ?? null : null);
export const heroTurn = (enc: Encounter) => enc.status === "active" && current(enc)?.kind === "hero" && up(enc.cs.hero!);

/** Whether the fight is over (sets status). */
export function checkEnd(enc: Encounter): boolean {
  if (enc.status !== "active") return true;
  const hero = enc.cs.hero!;
  if (!all(enc).some((c) => c.side === "foe" && up(c))) { enc.status = "won"; return true; }
  if (hero.dead || !all(enc).some((c) => c.side === "party" && up(c))) { enc.status = "lost"; return true; }
  if (enc.round > 60) { enc.status = "ended"; return true; }
  return false;
}

/** Play turns until it's the hero's turn (and they can act) or the fight ends. */
export function advance(env: Env, enc: Encounter) {
  for (let guard = 0; guard < 600; guard++) {
    if (checkEnd(enc)) return;
    enc.turn++;
    if (enc.turn >= enc.order.length) { enc.turn = 0; enc.round++; say(enc, null, `Round ${enc.round}.`); }
    const c = enc.cs[enc.order[enc.turn]!];
    if (!c || !alive(c)) continue;
    startTurn(env, enc, c);
    if (c.kind === "hero") {
      if (c.down) {
        if (!c.stable && !c.dead) heroDeathSave(env, enc, c);
        if (c.down) { endTurn(env, enc, c); continue; }
      }
      return;
    }
    if (c.down) continue;
    aiTurn(env, enc, c);
    endTurn(env, enc, c);
    env.onStep?.(enc);
  }
  enc.status = "ended";
}

function startTurn(env: Env, enc: Encounter, c: Combatant) {
  c.reaction = true; c.dodging = false; c.disengaged = false;
  for (const o of all(enc)) dropCond(o, (k) => k.untilStartOf === c.id || (k.name === "helped" && k.by === c.id));
  if (c.charged) {
    for (const a of c.attacks) {
      if (a.recharge && c.charged[a.name] === false) {
        const r = env.rng.die(6);
        if (r >= a.recharge) c.charged[a.name] = true;
      }
    }
  }
  if (c.kind === "hero") enc.budget = freshBudget(env, c);
}

function endTurn(env: Env, enc: Encounter, c: Combatant) {
  for (const k of [...c.conditions]) {
    if (k.save && up(c)) {
      const s = saveRoll(env, c, k.save.ab, k.save.dc);
      if (s.ok) { dropCond(c, (x) => x === k); say(enc, c, `${c.name} shakes off ${k.name} (${k.save.ab.toUpperCase()} save ${s.total} vs DC ${k.save.dc}).`, [s.ev]); continue; }
      say(enc, c, `${c.name} is still ${k.name} (${k.save.ab.toUpperCase()} save ${s.total} vs DC ${k.save.dc}).`, [s.ev]);
    }
    if (k.rounds !== undefined) {
      k.rounds -= 1;
      if (k.rounds <= 0) {
        dropCond(c, (x) => x === k);
        if (k.name === "raging") say(enc, c, `${c.name}'s rage fades.`);
      }
    }
  }
}

function heroDeathSave(env: Env, enc: Encounter, h: Combatant) {
  const r = deathSave(heroHp(h), env.rng);
  setHeroHp(h, r.state);
  const e = ev("death-save", "Death save", "1d20", [r.natural], 0, r.natural, { dc: 10, success: r.outcome !== "failure" && r.outcome !== "dead", detail: r.outcome });
  if (r.outcome === "revived") { h.down = false; dropCond(h, (k) => k.name === "unconscious"); }
  const words: Record<string, string> = {
    success: "a success", failure: "a failure", stable: "three successes: stable", dead: "the third failure. Death", revived: "a natural 20! Back on their feet with 1 HP",
  };
  say(enc, h, `${h.name} rolls a death save: ${r.natural}, ${words[r.outcome]} (${h.deathSaves?.successes ?? 0} successes, ${h.deathSaves?.failures ?? 0} failures).`, [e]);
}

/* --------------------------------------------------------------- saves */

export function saveRoll(env: Env, t: Combatant, ab: Ab, dc: number): { ok: boolean; total: number; ev: RollEvent } {
  const names = condNames(t);
  let advS = 0, disS = 0;
  if (ab === "dex" && t.dodging) advS++;
  if (ab === "dex" && names.includes("restrained")) disS++;
  const bless = hasC(t, "blessed") ? env.rng.die(4) : 0;
  const autoFail = (ab === "str" || ab === "dex") && (t.down || names.some((n) => ["paralyzed", "stunned", "unconscious", "petrified"].includes(n)));
  const r = d20Test({ abilityMod: t.saves[ab] ?? t.mods[ab] ?? 0, bonus: bless, advantage: resolveAdvantage({ advantage: advS, disadvantage: disS }), exhaustion: t.kind === "hero" ? env.hero.state.exhaustion ?? 0 : 0, dc }, env.rng);
  const ok = !autoFail && !!r.success;
  return { ok, total: r.total, ev: ev("save", `${t.name}: ${ab.toUpperCase()} save`, `1d20${sign(r.modifier)}`, r.rolls, r.modifier, r.total, { dc, success: ok, advantage: r.advantage, detail: autoFail ? "automatic failure" : bless ? `Bless +${bless}` : "" }) };
}

/* -------------------------------------------------------------- damage */

/** Apply damage to anyone; returns a short description ("drops to 0 HP", "is defeated"). */
function hurt(env: Env, enc: Encounter, t: Combatant, amount: number, type: string, crit: boolean, rolls: RollEvent[]): string {
  if (amount <= 0 || !alive(t)) return "";
  if (t.kind === "hero") {
    const wasUp = t.hp > 0;
    const o = applyDamage(heroHp(t), amount, { critical: crit });
    setHeroHp(t, o.state);
    if (o.died) { endConc(enc, "the hero died"); return o.instantDeath ? " The blow kills them outright." : " That is the third failure: they die."; }
    if (o.droppedToZero) { addCond(t, { name: "prone" }); endConc(enc, "dropped to 0 HP"); return " They drop to 0 HP and fall unconscious."; }
    if (!wasUp) return ` A death save failure (${t.deathSaves?.failures ?? 0}/3).`;
    // concentration
    if (enc.conc) {
      const dc = Math.max(10, Math.floor(amount / 2));
      const s = saveRoll(env, t, "con", dc);
      rolls.push({ ...s.ev, label: `Concentration (${enc.conc.name})` });
      if (!s.ok) { const name = enc.conc.name; endConc(enc, "lost concentration"); return ` Concentration on ${name} breaks.`; }
    }
    return "";
  }
  // sleep and the like end on damage
  dropCond(t, (k) => k.conc === "sleep");
  let left = amount;
  if (t.tempHp > 0) { const a = Math.min(t.tempHp, left); t.tempHp -= a; left -= a; }
  const overflow = left - t.hp;
  t.hp = Math.max(0, t.hp - left);
  if (t.hp > 0) return "";
  if (t.kind === "foe") {
    if (t.traits.includes("undead-fortitude") && type.toLowerCase() !== "radiant" && !crit) {
      const s = saveRoll(env, t, "con", 5 + amount);
      rolls.push({ ...s.ev, label: `${t.name}: Undead Fortitude` });
      if (s.ok) { t.hp = 1; return " It should fall, but it lurches on with 1 HP (Undead Fortitude)."; }
    }
    t.down = true; t.dead = true;
    dropCond(t, () => true);
    return " It falls.";
  }
  // allies: unconscious, or dead from massive damage
  t.down = true;
  addCond(t, { name: "prone" });
  if (overflow >= t.hpMax) { t.dead = true; return " The blow kills them."; }
  return " They go down, unconscious.";
}

function healUp(t: Combatant, amount: number): string {
  if (!alive(t) || t.dead) return "";
  if (t.kind === "hero") {
    const was = t.hp;
    setHeroHp(t, heal(heroHp(t), amount));
    if (was === 0 && t.hp > 0) { t.down = false; dropCond(t, (k) => k.name === "unconscious"); return ` ${t.name} comes back to their senses.`; }
    return "";
  }
  const was = t.hp;
  t.hp = Math.min(t.hpMax, t.hp + amount);
  if (was === 0 && t.hp > 0) { t.down = false; return ` ${t.name} is back up.`; }
  return "";
}

/** End the hero's concentration and everything that hangs on it. */
export function endConc(enc: Encounter, why = "") {
  if (!enc.conc) return;
  const spell = enc.conc.spell;
  for (const c of all(enc)) dropCond(c, (k) => k.conc === spell);
  enc.conc = null;
  void why;
}

/* -------------------------------------------------------------- attacks */

interface AttackOpts { oa?: boolean; spell?: boolean; label?: string }

/** Reason an attack can't be made right now, or null. */
export function attackBlocked(env: Env, enc: Encounter, a: Combatant, t: Combatant, atk: CAttack): string | null {
  if (!up(t) && !(t.down && !t.dead)) return `${t.name} is out of the fight.`;
  const d = gridDist(a, t) * env.board.ftPerTile;
  const inReach = atk.melee && d <= atk.reachFt;
  const inRange = atk.ranged && atk.range && d <= atk.range.long;
  if (!inReach && !inRange) return atk.ranged && atk.range ? `Out of range (${d} ft, max ${atk.range.long} ft).` : `Too far for ${atk.name} (${d} ft, reach ${atk.reachFt} ft).`;
  if (!clearLine(env.board, P(a), P(t), env.cl)) return "Something solid is in the way.";
  if (t.hiddenDc != null && a.side !== t.side) return `You don't know where ${t.name} is.`;
  return null;
}

/** Advantage, disadvantage and cover for an attack (also used for previews). */
export function attackOdds(env: Env, enc: Encounter, a: Combatant, t: Combatant, atk: CAttack) {
  const ft = env.board.ftPerTile;
  const d = gridDist(a, t) * ft;
  const melee = atk.melee && d <= atk.reachFt;
  const adv: string[] = [], dis: string[] = [];
  const tn = condNames(t), an = condNames(a);
  if (!sees(env, t, a)) adv.push(a.hiddenDc != null ? "hidden" : "unseen");
  if (!sees(env, a, t)) dis.push("can't see them");
  if (t.down) adv.push("down");
  for (const n of ["paralyzed", "stunned", "unconscious", "petrified", "restrained", "blinded"]) if (tn.includes(n)) adv.push(n);
  if (tn.includes("prone")) (melee && d <= 5 ? adv : dis).push("prone");
  for (const n of ["frightened", "poisoned", "prone", "restrained"]) if (an.includes(n)) dis.push(`you're ${n}`.replace("you're", a.kind === "hero" ? "you're" : "it's"));
  if (t.dodging && sees(env, t, a)) dis.push("dodging");
  if (!melee) {
    if (all(enc).some((e) => e.side !== a.side && up(e) && !cantAct(e) && gridDist(e, a) === 1)) dis.push("enemy next to you");
    if (atk.range && d > atk.range.normal) dis.push("long range");
  }
  if (a.traits.includes("pack-tactics") && all(enc).some((o) => o.side === a.side && o.id !== a.id && up(o) && !cantAct(o) && gridDist(o, t) === 1)) adv.push("pack tactics");
  if (t.conditions.some((k) => k.name === "helped" && enc.cs[k.by ?? ""]?.side === a.side)) adv.push("helped");
  const creatures = all(enc).filter((c) => c.id !== a.id && c.id !== t.id && up(c)).map(P);
  const cover = coverBetween(env.board, P(a), P(t), creatures, env.cl);
  const advantage = resolveAdvantage({ advantage: adv.length, disadvantage: dis.length });
  return { melee, d, adv, dis, advantage, cover };
}

function doAttack(env: Env, enc: Encounter, a: Combatant, t: Combatant, atk: CAttack, opts: AttackOpts = {}): { hit: boolean; text: string } {
  const odds = attackOdds(env, enc, a, t, atk);
  const rolls: RollEvent[] = [];
  const bless = hasC(a, "blessed") ? env.rng.die(4) : 0;
  const faith = t.conditions.some((k) => k.name === "shield-of-faith") ? 2 : 0;
  const ac = t.ac + odds.cover.bonus + faith;
  const r = attackRoll({ attackBonus: atk.bonus + bless, targetAc: ac, advantage: odds.advantage, exhaustion: a.kind === "hero" ? env.hero.state.exhaustion ?? 0 : 0 }, env.rng);
  const autoCrit = r.hit && odds.d <= 5 && (t.down || hasC(t, "paralyzed") || hasC(t, "unconscious"));
  const crit = r.critical || autoCrit;
  const party = a.side === "party";
  const why = [...odds.adv.map((x) => `+${x}`), ...odds.dis.map((x) => `-${x}`)].join(", ");
  rolls.push(ev(party ? "attack" : "enemy-attack", `${a.name}: ${opts.label ?? atk.name} vs ${t.name}`, `1d20${sign(atk.bonus + bless)}`, r.rolls, atk.bonus + bless, r.total, {
    dc: ac, success: r.hit, advantage: r.advantage,
    detail: [crit ? "Critical hit!" : r.natural === 1 ? "Natural 1" : "", odds.cover.bonus ? `${odds.cover.level} cover +${odds.cover.bonus} AC` : "", why, bless ? `Bless +${bless}` : ""].filter(Boolean).join(" · "),
  }));
  // helping and hiding are used up by the attack
  dropCond(t, (k) => k.name === "helped" && enc.cs[k.by ?? ""]?.side === a.side);
  a.hiddenDc = null;
  const head = `${opts.oa ? "Opportunity attack! " : ""}${a.name} ${opts.spell ? `casts ${opts.label ?? atk.name} at ${t.name}` : `attacks ${t.name} with ${opts.label ?? atk.name}`}${why ? ` (${why})` : ""}: ${r.total} vs AC ${ac}`;
  if (!r.hit) {
    say(enc, a, `${head}, a miss.`, rolls);
    return { hit: false, text: "miss" };
  }

  // damage
  const defs = {
    resistances: [...t.resist, ...(hasC(t, "raging") ? ["bludgeoning", "piercing", "slashing"] : [])],
    immunities: t.immune, vulnerabilities: t.vulnerable,
  };
  let total = 0;
  const parts: DamagePart[] = atk.damage.filter((p) => !p.advOnly || r.advantage === "advantage");
  const extra: DamagePart[] = [];
  if (a.kind === "hero") {
    const nums = heroNumbers(env.hero.build, env.hero.sheet);
    const turnKey = `${enc.round}:${enc.turn}`;
    const sneakFree = current(enc)?.kind === "hero" ? !enc.budget.sneakUsed : enc.sneakKey !== turnKey;
    const allyNear = all(enc).some((o) => o.side === a.side && o.id !== a.id && up(o) && !cantAct(o) && gridDist(o, t) === 1);
    if (nums.sneakDice && !opts.spell && (atk.finesse || !odds.melee) && sneakFree && (r.advantage === "advantage" || (allyNear && r.advantage !== "disadvantage"))) {
      extra.push({ dice: `${nums.sneakDice}d6`, type: parts[0]?.type ?? "Piercing" });
      if (current(enc)?.kind === "hero") enc.budget.sneakUsed = true; else enc.sneakKey = turnKey;
    }
    if (hasC(a, "raging") && odds.melee && atk.strBased && !opts.spell) {
      const p0 = parts[0];
      if (p0) parts[0] = { ...p0, dice: `${p0.dice}+${nums.rageDamage}` };
    }
  }
  for (const k of t.conditions) if (k.extra && k.by === a.id) extra.push(k.extra);
  const notes: string[] = [];
  for (const p of [...parts, ...extra]) {
    const d = rollDamage(p.dice, p.type, env.rng, { critical: crit, defenses: defs });
    total += d.final;
    if (d.modifiedBy) notes.push(`${d.modifiedBy} to ${p.type.toLowerCase()}`);
    rolls.push(ev(party ? "damage" : "damage-taken", `${opts.label ?? atk.name} damage${p.type ? ` (${p.type.toLowerCase()})` : ""}`, p.dice + (crit ? " (crit)" : ""), d.roll.dice, d.roll.modifier, d.final, { detail: d.modifiedBy ?? "" }));
  }
  const type = parts[0]?.type ?? "damage";
  const outcome = hurt(env, enc, t, total, type, crit, rolls);
  let rider = "";
  if (up(t) && atk.prone && !hasC(t, "prone") && addCond(t, { name: "prone" })) rider += ` ${t.name} is knocked prone.`;
  if (up(t) && atk.grappleDc && addCond(t, { name: "grappled", by: a.id, escapeDc: atk.grappleDc })) rider += ` ${t.name} is grappled (escape DC ${atk.grappleDc}).`;
  const hpNote = t.kind === "hero" ? ` (${t.hp}/${t.hpMax} HP)` : "";
  say(enc, a, `${head}, ${crit ? "a CRITICAL hit" : "a hit"} for ${total} ${type.toLowerCase()} damage${notes.length ? ` (${notes.join(", ")})` : ""}${hpNote}.${outcome}${rider}`, rolls);
  return { hit: true, text: "hit" };
}

/* ------------------------------------------------------------- movement */

function bestMelee(c: Combatant): CAttack | null {
  return c.attacks.filter((a) => a.melee && !a.save).sort((x, y) => avgAttack(y) - avgAttack(x))[0] ?? null;
}

/**
 * Walk along a path one square at a time. Leaving an enemy's reach provokes an opportunity
 * attack (unless Disengaged). Returns the feet actually walked.
 */
function walk(env: Env, enc: Encounter, c: Combatant, path: Spot[], r: Reach): number {
  const b = env.board;
  let spent = 0;
  for (const to of path) {
    const from = P(c);
    if (!c.disengaged) {
      for (const e of all(enc)) {
        if (e.side === c.side || !up(e) || !e.reaction || cantAct(e)) continue;
        const atk = bestMelee(e);
        if (!atk) continue;
        const rs = atk.reachFt / b.ftPerTile;
        if (gridDist(from, e) <= rs && gridDist(to, e) > rs && sees(env, e, c, true)) {
          e.reaction = false;
          doAttack(env, enc, e, c, atk, { oa: true });
          if (!up(c)) return spent;
        }
      }
    }
    c.x = to.x; c.y = to.y;
    spent = r.cost.get(idx(b, to.x, to.y)) ?? spent;
  }
  return spent;
}

/* ---------------------------------------------------------------- AI */

const FEARLESS = ["undead", "construct", "ooze", "plant", "elemental"];

function aiTurn(env: Env, enc: Encounter, c: Combatant) {
  const b = env.board;
  if (cantAct(c)) { say(enc, c, `${c.name} can't act this turn (${condNames(c).join(", ")}).`); return; }
  let budget = freshBudget(env, c).speedFt;
  if (hasC(c, "prone") && budget > 0) {
    budget -= Math.ceil(c.speed / 2);
    dropCond(c, (k) => k.name === "prone");
    say(enc, c, `${c.name} gets back up.`);
  }

  // try to spot hidden enemies
  for (const h of enemiesOf(enc, c).filter((o) => o.hiddenDc != null)) {
    if (sees(env, c, h, true) && coverBetween(b, P(c), P(h), [], env.cl).level === "none" && 10 + c.perception >= (h.hiddenDc ?? 99)) {
      h.hiddenDc = null;
      say(enc, c, `${c.name} spots ${h.name}.`);
    }
  }
  let targets = enemiesOf(enc, c).filter((o) => o.hiddenDc == null);
  if (!targets.length) {
    const hid = enemiesOf(enc, c).find((o) => o.hiddenDc != null);
    if (hid) {
      const r = d20Test({ abilityMod: c.perception, dc: hid.hiddenDc ?? 15 }, env.rng);
      if (r.success) { hid.hiddenDc = null; say(enc, c, `${c.name} searches and finds ${hid.name}!`, [ev("dice", `${c.name}: Perception`, `1d20${sign(c.perception)}`, r.rolls, r.modifier, r.total, { dc: r.dc, success: true })]); }
      else say(enc, c, `${c.name} searches but can't find ${hid.name}.`);
    }
    return;
  }

  // morale
  if (c.side === "foe" && !c.fleeing && !FEARLESS.includes(c.type ?? "") && c.mods.int >= -2) {
    const friends = all(enc).filter((o) => o.side === "foe" && up(o) && o.id !== c.id).length;
    const breaks = (c.hp <= c.hpMax / 4 && env.rng.die(3) === 1) || (!friends && c.hp <= c.hpMax / 3 && env.rng.die(4) === 1);
    if (breaks) { c.fleeing = true; say(enc, c, `${c.name} loses heart and tries to get away!`); }
  }
  if (c.fleeing) { flee(env, enc, c, budget); return; }

  // a usable save-based special (web, breath) takes the whole action
  const special = c.attacks.find((a) => a.save && (!a.recharge || c.charged?.[a.name]));
  if (special) {
    const t = targets.filter((o) => sees(env, c, o) && gridDist(c, o) * b.ftPerTile <= (special.range?.normal ?? 30)).sort((x, y) => gridDist(c, x) - gridDist(c, y))[0];
    if (t && (special.recharge || env.rng.die(2) === 1)) { useSpecial(env, enc, c, special, t); return; }
  }

  const melee = c.attacks.filter((a) => a.melee && !a.save);
  const ranged = c.attacks.filter((a) => a.ranged && !a.save && a.range);
  const bestM = melee.slice().sort((x, y) => avgAttack(y) - avgAttack(x))[0];
  const bestR = ranged.slice().sort((x, y) => avgAttack(y) - avgAttack(x))[0];
  const preferRanged = !!bestR && (!bestM || avgAttack(bestR) >= avgAttack(bestM) * 0.9);
  const occ = occupied(env, enc, c.id);
  const R = reach(b, P(c), budget * 2, occ);
  const ft = b.ftPerTile;
  const adjacentEnemy = targets.some((t) => gridDist(c, t) === 1);

  type Opt = { t: Combatant; spot: Spot; cost: number; mode: "melee" | "ranged"; score: number };
  const opts: Opt[] = [];
  for (const t of targets) {
    const hurtBonus = (t.hp / Math.max(1, t.hpMax)) * 4 - (t.kind === "hero" ? 0.5 : 0) - (t.side === "foe" && all(enc).some((o) => o.kind === "hero" && gridDist(o, t) === 1) ? 1 : 0);
    if (bestM) {
      const rs = Math.max(1, Math.floor(bestM.reachFt / ft));
      let best: { spot: Spot; cost: number } | null = null;
      for (let y = t.y - rs; y <= t.y + rs; y++) for (let x = t.x - rs; x <= t.x + rs; x++) {
        if (!inside(b, x, y) || (x === t.x && y === t.y)) continue;
        const i = idx(b, x, y);
        const here = x === c.x && y === c.y;
        if (!here && (occ.has(i) || !R.cost.has(i))) continue;
        if (!clearLine(b, { x, y }, P(t), env.cl)) continue;
        const cost = here ? 0 : R.cost.get(i)!;
        if (!best || cost < best.cost) best = { spot: { x, y }, cost };
      }
      if (best) opts.push({ t, spot: best.spot, cost: best.cost, mode: "melee", score: (best.cost > budget ? 12 : 0) + best.cost / ft * 0.4 + hurtBonus + (preferRanged ? 2 : 0) });
    }
    if (bestR) {
      const rangeFt = bestR.range!.normal;
      const okFrom = (s: Spot) => gridDist(s, t) * ft <= rangeFt && clearLine(b, s, P(t), env.cl) && coverBetween(b, s, P(t), [], env.cl).level !== "total";
      const nearEnemy = (s: Spot) => targets.some((o) => gridDist(o, s) === 1);
      let best: { spot: Spot; cost: number } | null = null;
      if (okFrom(P(c)) && !(adjacentEnemy && !bestM)) best = { spot: P(c), cost: 0 };
      else {
        for (const [i, cost] of R.cost) {
          if (cost > budget) continue;
          const s = { x: i % b.w, y: Math.floor(i / b.w) };
          if (!okFrom(s) || nearEnemy(s)) continue;
          if (!best || cost < best.cost) best = { spot: s, cost };
        }
      }
      const crowded = !!bestM && targets.some((o) => gridDist(o, best?.spot ?? P(c)) === 1);
      if (best) opts.push({ t, spot: best.spot, cost: best.cost, mode: "ranged", score: (preferRanged ? -1 : 2.5) + (crowded ? 4 : 0) + best.cost / ft * 0.3 + hurtBonus });
    }
  }
  if (!opts.length) {
    // nothing reachable: close in on the nearest enemy
    const t = targets.sort((x, y) => gridDist(c, x) - gridDist(c, y))[0]!;
    approach(env, enc, c, t, budget * 2, occ, "dashes toward");
    return;
  }
  opts.sort((x, y) => x.score - y.score);
  const o = opts[0]!;
  if (o.cost > budget) {
    approach(env, enc, c, o.t, budget * 2, occ, "dashes toward", o.spot);
    return;
  }
  if (o.cost > 0) {
    const path = pathFrom(b, R, P(c), o.spot);
    const walked = walk(env, enc, c, path, R);
    if (!up(c)) return;
    if (walked) say(enc, c, `${c.name} moves ${walked} ft${o.mode === "melee" ? ` to ${o.t.name}` : " into position"}.`);
  }
  aiAttacks(env, enc, c, o.t, o.mode);
}

function approach(env: Env, enc: Encounter, c: Combatant, t: Combatant, maxFt: number, occ: Set<number>, verb: string, goal?: Spot) {
  const b = env.board;
  const R = reach(b, P(c), maxFt, occ);
  // the reachable square closest to the goal
  let best: { i: number; d: number; cost: number } | null = null;
  const g = goal ?? P(t);
  for (const [i, cost] of R.cost) {
    const s = { x: i % b.w, y: Math.floor(i / b.w) };
    const d = Math.hypot(s.x - g.x, s.y - g.y);
    if (!best || d < best.d - 0.01 || (Math.abs(d - best.d) < 0.01 && cost < best.cost)) best = { i, d, cost };
  }
  if (!best || best.cost === 0) { say(enc, c, `${c.name} holds its ground.`); return; }
  const path = pathFrom(b, R, P(c), { x: best.i % b.w, y: Math.floor(best.i / b.w) });
  const walked = walk(env, enc, c, path, R);
  if (up(c) && walked) say(enc, c, `${c.name} ${verb} ${t.name} (${walked} ft).`);
}

function flee(env: Env, enc: Encounter, c: Combatant, budget: number) {
  const b = env.board;
  const nimble = c.traits.includes("nimble-escape");
  c.disengaged = true;
  const maxFt = nimble ? budget * 2 : budget;
  const enemies = enemiesOf(enc, c);
  const R = reach(b, P(c), maxFt, occupied(env, enc, c.id));
  let best: { i: number; score: number } | null = null;
  const exits = Object.values(b.exits);
  for (const [i] of R.cost) {
    const s = { x: i % b.w, y: Math.floor(i / b.w) };
    const far = Math.min(...enemies.map((e) => gridDist(e, s)), 99);
    const edge = s.x === 0 || s.y === 0 || s.x === b.w - 1 || s.y === b.h - 1 || exits.some((x) => x.x === s.x && x.y === s.y);
    const score = far + (edge ? 6 : 0);
    if (!best || score > best.score) best = { i, score };
  }
  if (best) {
    const to = { x: best.i % b.w, y: Math.floor(best.i / b.w) };
    walk(env, enc, c, pathFrom(b, R, P(c), to), R);
  }
  if (!up(c)) return;
  const onEdge = c.x === 0 || c.y === 0 || c.x === b.w - 1 || c.y === b.h - 1 || exits.some((x) => x.x === c.x && x.y === c.y);
  const unseen = !enemies.some((e) => sees(env, e, c, true));
  if (onEdge || (unseen && Math.min(...enemies.map((e) => gridDist(e, c)), 99) >= 6)) {
    c.fled = true;
    say(enc, c, `${c.name} ${nimble ? "slips away" : "flees"} and is gone.`);
  } else say(enc, c, `${c.name} disengages and runs.`);
}

function usable(env: Env, enc: Encounter, a: Combatant, t: Combatant, atk: CAttack): boolean {
  return !attackBlocked(env, enc, a, t, atk) && up(t) && sees(env, a, t);
}

function aiAttacks(env: Env, enc: Encounter, c: Combatant, first: Combatant, mode: "melee" | "ranged") {
  const n = c.multi?.count ?? 1;
  let t = first;
  for (let i = 0; i < n; i++) {
    if (!up(c)) return;
    if (!up(t)) {
      const next = enemiesOf(enc, c).filter((o) => o.hiddenDc == null && c.attacks.some((a) => !a.save && usable(env, enc, c, o, a))).sort((x, y) => gridDist(c, x) - gridDist(c, y))[0];
      if (!next) return;
      t = next;
    }
    let atk: CAttack | undefined;
    const fixedName = c.multi?.fixed?.[i];
    if (fixedName) atk = c.attacks.find((a) => a.name === fixedName && !a.save && usable(env, enc, c, t, a));
    if (!atk && !fixedName) {
      const pool = c.attacks.filter((a) => !a.save && usable(env, enc, c, t, a));
      const d = gridDist(c, t) * env.board.ftPerTile;
      atk = pool.filter((a) => (mode === "melee" ? a.melee && d <= a.reachFt : a.ranged)).sort((x, y) => avgAttack(y) - avgAttack(x))[0]
        ?? pool.sort((x, y) => avgAttack(y) - avgAttack(x))[0];
    }
    if (!atk) continue;
    doAttack(env, enc, c, t, atk);
  }
}

function useSpecial(env: Env, enc: Encounter, c: Combatant, atk: CAttack, t: Combatant) {
  const sv = atk.save!;
  if (atk.recharge && c.charged) c.charged[atk.name] = false;
  const s = saveRoll(env, t, sv.ab, sv.dc);
  const rolls: RollEvent[] = [s.ev];
  let total = 0;
  if (!s.ok || sv.half) {
    for (const p of atk.damage) {
      const d = rollDamage(p.dice, p.type, env.rng, { defenses: { resistances: t.resist, immunities: t.immune, vulnerabilities: t.vulnerable } });
      total += d.final;
      rolls.push(ev(c.side === "party" ? "damage" : "damage-taken", `${atk.name} damage`, p.dice, d.roll.dice, d.roll.modifier, d.final));
    }
    if (s.ok) total = Math.floor(total / 2);
  }
  let text = `${c.name} uses ${atk.name} on ${t.name}: ${sv.ab.toUpperCase()} save ${s.total} vs DC ${sv.dc}, ${s.ok ? "saved" : "failed"}`;
  if (total) text += `, ${total} damage.${hurt(env, enc, t, total, atk.damage[0]?.type ?? "damage", false, rolls)}`;
  else text += ".";
  if (!s.ok && sv.condition && up(t) && addCond(t, { name: sv.condition, by: c.id, ...(sv.untilStartOfNext ? { untilStartOf: c.id } : { save: { ab: sv.ab, dc: sv.dc } }) })) text += ` ${t.name} is ${sv.condition}.`;
  say(enc, c, text, rolls);
}

/* ------------------------------------------------------- hero actions */

export type HeroAction =
  | { type: "move"; x: number; y: number }
  | { type: "attack"; attack: string; target: string; smite?: number }
  | { type: "offhand"; attack: string; target: string }
  | { type: "cast"; spell: string; slot?: number; targets?: string[]; x?: number; y?: number }
  | { type: "dash" | "dodge" | "disengage" | "hide"; bonus?: boolean }
  | { type: "help"; target: string }
  | { type: "item"; item: string }
  | { type: "feature"; feature: "second-wind" | "rage" | "action-surge" | "martial-arts"; target?: string }
  | { type: "escape" }
  | { type: "flee" };

const POTIONS: [RegExp, string][] = [[/supreme/i, "10d4+20"], [/superior/i, "8d4+8"], [/greater/i, "4d4+4"], [/potion of healing/i, "2d4+2"]];
export const potionDice = (name: string) => POTIONS.find(([re]) => re.test(name))?.[1] ?? null;

function useFeature(state: HeroState, key: string, max: number): boolean {
  const used = state.featureUses?.[key] ?? 0;
  if (used >= max) return false;
  state.featureUses = { ...(state.featureUses ?? {}), [key]: used + 1 };
  return true;
}

/** Do one thing on the hero's turn. Returns an error message, or null when it happened. */
export function heroAct(env: Env, enc: Encounter, a: HeroAction): string | null {
  if (enc.status !== "active") return "The fight is over.";
  const h = enc.cs.hero!;
  if (current(enc)?.id !== "hero") return "It's not your turn.";
  if (!up(h)) return "You can't act right now.";
  const bdg = enc.budget;
  const b = env.board;
  const ft = b.ftPerTile;
  const nums = heroNumbers(env.hero.build, env.hero.sheet);
  const target = (id: string) => enc.cs[id] ?? null;
  const before = enc.log.length;
  const did = (s: string) => enc.heroDid.push(s);

  if (cantAct(h) && a.type !== "move") return `You're ${condNames(h).join(", ")} and can't act.`;

  switch (a.type) {
    case "move": {
      if (!inside(b, a.x, a.y)) return "That's off the map.";
      let left = bdg.speedFt - bdg.movedFt;
      if (hasC(h, "prone")) {
        const cost = Math.ceil(h.speed / 2);
        if (left < cost) return "You don't have enough movement left to stand up.";
        bdg.movedFt += cost; left -= cost;
        dropCond(h, (k) => k.name === "prone");
        say(enc, h, `${h.name} gets back up (${cost} ft).`);
        did("stood up");
      }
      if (a.x === h.x && a.y === h.y) return null;
      if (standingOn(env, enc, a, "hero")) return "Someone is standing there.";
      if (left <= 0) return "You've used all your movement this turn.";
      const R = reach(b, P(h), left, occupied(env, enc, "hero", h));
      const i = idx(b, a.x, a.y);
      if (!R.cost.has(i)) return "You can't get there with the movement you have left.";
      const path = pathFrom(b, R, P(h), a);
      const walked = walk(env, enc, h, path, R);
      bdg.movedFt += walked;
      const last = enc.log[enc.log.length - 1];
      if (last && last.actor === h.name && /^.+ moves \d+ ft\.$/.test(last.text) && last.round === enc.round) {
        // merge steps of one move into one line
        const prev = Number(last.text.match(/moves (\d+) ft/)?.[1] ?? 0);
        last.text = `${h.name} moves ${prev + walked} ft.`;
      } else say(enc, h, `${h.name} moves ${walked} ft.`);
      did(`moved ${walked} ft`);
      if (!up(h)) { say(enc, h, `${h.name} goes down mid-stride.`); }
      return null;
    }

    case "attack":
    case "offhand": {
      const t = target(a.target);
      if (!t || t.id === "hero") return "Pick someone to attack.";
      const atk = h.attacks.find((x) => x.name === a.attack);
      if (!atk) return `You don't have "${a.attack}".`;
      const blocked = attackBlocked(env, enc, h, t, atk);
      if (blocked) return blocked;
      if (a.type === "offhand") {
        if (!bdg.bonus) return "You've used your bonus action.";
        if (!bdg.attacked || !bdg.lightAttack) return "Off-hand attacks need the Attack action with a Light weapon first.";
        if (!atk.light || !atk.melee) return "Off-hand attacks need a Light melee weapon.";
        bdg.bonus = false;
        const off: CAttack = nums.twoWeaponStyle ? atk : { ...atk, damage: atk.damage.map((p, i) => (i === 0 ? { ...p, dice: p.dice.replace(/\+\d+$/, "") } : p)) };
        doAttack(env, enc, h, t, off, { label: `${atk.name} (off hand)` });
        did(`off-hand attack on ${t.name}`);
        return null;
      }
      if (bdg.attacksLeft > 0) bdg.attacksLeft--;
      else if (bdg.action) { bdg.action = false; bdg.attacked = true; bdg.attacksLeft = nums.attacksPerAction - 1; }
      else return "You have no attacks left this turn.";
      const melee = atk.melee && gridDist(h, t) * ft <= atk.reachFt;
      if (atk.light && melee) bdg.lightAttack = true;
      let smite = 0;
      if (a.smite && melee) {
        const known = heroSpellList(env.hero.sheet).some((s) => s.plan.index === "divine-smite");
        const slot = Math.max(1, a.smite);
        if (known && bdg.bonus && slotFree(env, slot)) smite = slot;
      }
      const r = doAttack(env, enc, h, t, atk);
      if (r.hit && smite && up(t)) {
        // smite after the hit: extra radiant damage
        spendSlot(env, smite); bdg.bonus = false; bdg.bonusSpell = true;
        const dice = `${1 + smite}d8${["fiend", "undead"].includes(t.type ?? "") ? "+1d8" : ""}`;
        const d = rollDamage(dice, "Radiant", env.rng, { defenses: { resistances: t.resist, immunities: t.immune, vulnerabilities: t.vulnerable } });
        const rolls = [ev("damage", "Divine Smite", dice, d.roll.dice, d.roll.modifier, d.final)];
        const out = hurt(env, enc, t, d.final, "Radiant", false, rolls);
        say(enc, h, `${h.name} channels a Divine Smite (level ${smite}): ${d.final} radiant damage.${out}`, rolls);
      }
      did(`${atk.name} vs ${t.name}: ${r.hit ? "hit" : "miss"}`);
      return null;
    }

    case "cast": return castSpell(env, enc, a, did);

    case "dash": case "disengage": case "hide": case "dodge": {
      const viaBonus = !!a.bonus;
      if (viaBonus) {
        if (!nums.cunning || a.type === "dodge") return "You can't do that as a bonus action.";
        if (!bdg.bonus) return "You've used your bonus action.";
      } else if (!bdg.action) return "You've used your action.";
      if (a.type === "hide") {
        const seen = enemiesOf(enc, h).some((e) => sees(env, e, h, true) && coverBetween(b, P(e), P(h), [], env.cl).level !== "three-quarters");
        if (seen) return "You can't hide while an enemy can see you clearly. Get out of sight or behind solid cover first.";
      }
      if (viaBonus) bdg.bonus = false; else bdg.action = false;
      if (a.type === "dash") { bdg.speedFt += freshBudget(env, h).speedFt; say(enc, h, `${h.name} dashes.`); }
      if (a.type === "disengage") { h.disengaged = true; say(enc, h, `${h.name} disengages: moving away won't provoke attacks this turn.`); }
      if (a.type === "dodge") { h.dodging = true; say(enc, h, `${h.name} takes the Dodge action: attacks against them have disadvantage until their next turn.`); }
      if (a.type === "hide") {
        const mod = h.stealth;
        const r = d20Test({ abilityMod: mod, dc: 15, exhaustion: env.hero.state.exhaustion ?? 0 }, env.rng);
        const e = ev("check", "Stealth (Hide)", `1d20${sign(mod)}`, r.rolls, r.modifier, r.total, { dc: 15, success: r.success });
        if (r.success) { h.hiddenDc = r.total; say(enc, h, `${h.name} slips out of sight (Stealth ${r.total}).`, [e]); }
        else say(enc, h, `${h.name} tries to hide but makes too much noise (Stealth ${r.total} vs DC 15).`, [e]);
      }
      did(a.type);
      return null;
    }

    case "help": {
      if (!bdg.action) return "You've used your action.";
      const t = target(a.target);
      if (!t || t.side === "party" || !up(t)) return "Pick an enemy next to you.";
      if (gridDist(h, t) > 1) return "You need to be next to them.";
      bdg.action = false;
      addCond(t, { name: "helped", by: "hero", untilStartOf: "hero" });
      say(enc, h, `${h.name} distracts ${t.name}: the next attack on them by an ally has advantage.`);
      did(`helped against ${t.name}`);
      return null;
    }

    case "item": {
      const st = env.hero.state;
      const it = st.inventory.find((i) => i.id === a.item);
      if (!it) return "You don't have that.";
      const dice = potionDice(it.name);
      if (dice) {
        if (!bdg.bonus) return "You've used your bonus action (drinking a potion is a bonus action).";
        bdg.bonus = false;
        it.qty -= 1;
        st.inventory = st.inventory.filter((i) => i.qty > 0);
        const r = roll(dice, env.rng);
        const extra = healUp(h, r.total);
        say(enc, h, `${h.name} drinks a ${it.name} and regains ${r.total} HP (${h.hp}/${h.hpMax}).${extra}`, [ev("heal", it.name, dice, r.dice, r.modifier, r.total)]);
        did(`drank ${it.name}`);
        return null;
      }
      if (!bdg.action) return "You've used your action.";
      bdg.action = false;
      say(enc, h, `${h.name} uses ${it.name}.`);
      did(`used ${it.name}`);
      return null;
    }

    case "feature": {
      const st = env.hero.state;
      if (a.feature === "second-wind") {
        if (!nums.secondWind) return "You don't have Second Wind.";
        if (!bdg.bonus) return "You've used your bonus action.";
        if (!useFeature(st, "second-wind", nums.secondWind)) return "No uses of Second Wind left. A rest brings them back.";
        bdg.bonus = false;
        const f = `1d10+${nums.level}`;
        const r = roll(f, env.rng);
        healUp(h, r.total);
        say(enc, h, `${h.name} catches a Second Wind: +${r.total} HP (${h.hp}/${h.hpMax}).`, [ev("heal", "Second Wind", f, r.dice, r.modifier, r.total)]);
        did("Second Wind");
        return null;
      }
      if (a.feature === "rage") {
        if (!nums.rage) return "You can't Rage.";
        if (hasC(h, "raging")) return "You're already raging.";
        if (!bdg.bonus) return "You've used your bonus action.";
        if (!useFeature(st, "rage", nums.rage)) return "No Rages left. A rest brings them back.";
        bdg.bonus = false;
        addCond(h, { name: "raging", rounds: 10 });
        say(enc, h, `${h.name} flies into a Rage! (+${nums.rageDamage} damage with Strength attacks, resistance to bludgeoning, piercing and slashing)`);
        did("Rage");
        return null;
      }
      if (a.feature === "action-surge") {
        if (!nums.actionSurge) return "You don't have Action Surge.";
        if (bdg.action) return "Use your action first.";
        if (!useFeature(st, "action-surge", nums.actionSurge)) return "Action Surge is used up until you rest.";
        bdg.action = true; bdg.attacksLeft = 0;
        say(enc, h, `${h.name} surges forward: one more action this turn!`);
        did("Action Surge");
        return null;
      }
      if (a.feature === "martial-arts") {
        if (!nums.martialArts) return "You don't know Martial Arts.";
        if (!bdg.bonus) return "You've used your bonus action.";
        if (!bdg.attacked) return "Take the Attack action first.";
        const t = target(a.target ?? "");
        const un = h.attacks.find((x) => x.name === "Unarmed Strike");
        if (!t || !un) return "Pick someone next to you.";
        const blocked = attackBlocked(env, enc, h, t, un);
        if (blocked) return blocked;
        bdg.bonus = false;
        doAttack(env, enc, h, t, un, { label: "Unarmed Strike (Martial Arts)" });
        did(`Martial Arts strike on ${t.name}`);
        return null;
      }
      return "Unknown feature.";
    }

    case "escape": {
      const g = h.conditions.find((k) => k.name === "grappled");
      if (!g) return "You're not grappled.";
      if (!bdg.action) return "You've used your action.";
      bdg.action = false;
      const sk = (k: string) => env.hero.sheet.skills.find((s) => s.index === k)?.mod ?? 0;
      const mod = Math.max(sk("athletics"), sk("acrobatics"));
      const r = d20Test({ abilityMod: mod, dc: g.escapeDc ?? 12 }, env.rng);
      const e = ev("check", "Escape the grapple", `1d20${sign(mod)}`, r.rolls, r.modifier, r.total, { dc: g.escapeDc ?? 12, success: r.success });
      if (r.success) { dropCond(h, (k) => k === g); enc.budget.speedFt = freshBudget(env, h).speedFt; say(enc, h, `${h.name} breaks free!`, [e]); }
      else say(enc, h, `${h.name} struggles but can't break free.`, [e]);
      did("tried to escape the grapple");
      return null;
    }

    case "flee": {
      const exits = Object.values(b.exits);
      const atEdge = h.x === 0 || h.y === 0 || h.x === b.w - 1 || h.y === b.h - 1 || exits.some((x) => gridDist(x, h) <= 1);
      if (!atEdge) return "Get to an exit or the edge of the map first.";
      enc.status = "fled";
      say(enc, h, `${h.name} breaks away and escapes!`);
      did("fled the fight");
      return null;
    }
  }
  void before;
  return "Unknown action.";
}

/** End the hero's turn and play everyone else's until the hero is up again. */
export function endHeroTurn(env: Env, enc: Encounter) {
  const h = enc.cs.hero!;
  if (current(enc)?.id === "hero") endTurn(env, enc, h);
  advance(env, enc);
}

/* -------------------------------------------------------------- spells */

function slotFree(env: Env, slot: number): boolean {
  const max = env.hero.sheet.spellcasting?.slots?.[String(slot)] ?? 0;
  return max - (env.hero.state.slotsUsed?.[String(slot)] ?? 0) > 0;
}
function spendSlot(env: Env, slot: number) {
  const st = env.hero.state;
  st.slotsUsed = { ...(st.slotsUsed ?? {}), [String(slot)]: (st.slotsUsed?.[String(slot)] ?? 0) + 1 };
}

/** Who a spell would hit, for previews and the cast itself. */
export function spellTargets(env: Env, enc: Encounter, p: SpellPlan, ids: string[], point: Spot | null): { list: Combatant[]; error: string | null } {
  const h = enc.cs.hero!;
  const ft = env.board.ftPerTile;
  if (p.area && (p.kind === "save" || p.kind === "utility")) {
    const aim = point ?? (p.area.fromSelf && p.area.shape === "emanation" ? P(h) : null);
    if (!aim) return { list: [], error: "Pick where to aim." };
    if (!p.area.fromSelf && gridDist(h, aim) * ft > p.rangeFt) return { list: [], error: `That point is out of range (${p.rangeFt} ft).` };
    if (!p.area.fromSelf && !clearLine(env.board, P(h), aim, env.cl)) return { list: [], error: "You can't see that spot." };
    const sq = new Set(areaSquares(env.board, p.area, P(h), aim).map((s) => idx(env.board, s.x, s.y)));
    const list = all(enc).filter((c) => alive(c) && !(c.dead) && sq.has(idx(env.board, c.x, c.y)) && !(p.selective && c.side === "party"));
    return { list, error: null };
  }
  const list: Combatant[] = [];
  for (const id of ids) {
    const t = enc.cs[id];
    if (!t || !alive(t)) return { list: [], error: "That target isn't in the fight." };
    const d = gridDist(h, t) * ft;
    const range = Math.max(5, p.rangeFt);
    if (t.id !== "hero" && d > range) return { list: [], error: `${t.name} is out of range (${d} ft, ${p.rangeFt === 5 ? "touch" : `${range} ft`}).` };
    if (t.id !== "hero" && !clearLine(env.board, P(h), P(t), env.cl)) return { list: [], error: `You can't see ${t.name} from here.` };
    list.push(t);
  }
  return { list, error: null };
}

function castSpell(env: Env, enc: Encounter, a: Extract<HeroAction, { type: "cast" }>, did: (s: string) => void): string | null {
  const h = enc.cs.hero!;
  const bdg = enc.budget;
  const entry = heroSpellList(env.hero.sheet).find((s) => s.plan.index === a.spell);
  if (!entry) return "You don't have that spell ready.";
  const p = entry.plan;
  if (p.kind === "smite") return "Divine Smite happens when you hit: pick it on a melee attack.";
  if (p.time === "reaction" || p.time === "other") return `${p.name} can't be cast as an action in a fight.`;
  const slot = p.level === 0 ? 0 : Math.max(p.level, a.slot ?? p.level);
  if (slot && !slotFree(env, slot)) return `No level ${slot} spell slots left.`;
  if (p.time === "action" && !bdg.action) return "You've used your action.";
  if (p.time === "bonus" && !bdg.bonus) return "You've used your bonus action.";
  if (slot && bdg.slotSpell) return "You can only cast one spell with a slot per turn.";
  if (p.time === "action" && slot && bdg.bonusSpell) return "After a bonus-action spell you can only cast a cantrip this turn.";
  const heroLvl = env.hero.build.level;
  const point = a.x !== undefined && a.y !== undefined ? { x: a.x, y: a.y } : null;
  let ids = a.targets ?? [];
  if ((p.kind === "heal" || p.kind === "buff") && !ids.length) ids = ["hero"];
  const tg = spellTargets(env, enc, p, ids, point);
  if (tg.error) return tg.error;
  const needTargets = p.kind === "attack" || p.kind === "missile" || p.kind === "mark" || (p.kind === "save" && !p.area);
  if (needTargets && !tg.list.length) return "Pick a target.";
  if (needTargets && tg.list.some((t) => t.side === "party") && p.kind !== "save") return "Pick an enemy.";
  if (p.kind === "buff" && tg.list.some((t) => t.side !== "party")) return "Pick yourself or an ally.";
  const maxT = p.kind === "buff" && p.buff === "bless" ? 3 + Math.max(0, slot - 1) : p.kind === "save" && !p.area ? p.maxTargets + (p.index === "hold-person" ? Math.max(0, slot - 2) : 0) : 99;
  if (tg.list.length > maxT) return `${p.name} can affect at most ${maxT} creature${maxT === 1 ? "" : "s"}.`;

  // spend
  if (p.time === "action") bdg.action = false; else bdg.bonus = false;
  if (slot) { spendSlot(env, slot); if (p.time === "action") bdg.slotSpell = true; }
  if (p.time === "bonus") bdg.bonusSpell = true;
  h.hiddenDc = null;
  if (p.concentration) { endConc(enc); enc.conc = { spell: p.index, name: p.name }; }
  const lvlNote = slot > p.level ? ` at level ${slot}` : "";
  const mod = entry.mod;
  did(`cast ${p.name}${lvlNote}`);

  switch (p.kind) {
    case "attack": {
      const n = raysAt(p, slot, heroLvl);
      const dice = damageAt(p, slot, heroLvl) + (p.addMod && mod ? sign(mod) : "");
      const atk: CAttack = {
        name: p.name, melee: p.attack === "melee", ranged: p.attack === "ranged", bonus: entry.attack,
        reachFt: p.attack === "melee" ? Math.max(5, p.rangeFt) : 5, range: p.attack === "ranged" ? { normal: p.rangeFt, long: p.rangeFt } : null,
        damage: [{ dice, type: p.dmgType ?? "Force" }],
      };
      for (let i = 0; i < n; i++) {
        let t = tg.list[i % tg.list.length]!;
        if (!up(t)) {
          const next = enemiesOf(enc, h).filter((o) => !attackBlocked(env, enc, h, o, atk)).sort((x, y) => gridDist(h, x) - gridDist(h, y))[0];
          if (!next) break;
          t = next;
        }
        doAttack(env, enc, h, t, atk, { spell: true, label: n > 1 ? `${p.name} (${i + 1}/${n})` : p.name });
      }
      return null;
    }
    case "missile": {
      const darts = 3 + Math.max(0, slot - 1);
      const rolls: RollEvent[] = [];
      const hits: string[] = [];
      for (let i = 0; i < darts; i++) {
        let t = tg.list[i % tg.list.length]!;
        if (!up(t)) { const n = enemiesOf(enc, h).filter((o) => sees(env, h, o)).sort((x, y) => gridDist(h, x) - gridDist(h, y))[0]; if (!n) break; t = n; }
        const d = rollDamage("1d4+1", "Force", env.rng, { defenses: { resistances: t.resist, immunities: t.immune, vulnerabilities: t.vulnerable } });
        rolls.push(ev("damage", `Magic Missile → ${t.name}`, "1d4+1", d.roll.dice, d.roll.modifier, d.final));
        hits.push(`${t.name} ${d.final}${hurt(env, enc, t, d.final, "Force", false, rolls)}`);
      }
      say(enc, h, `${h.name} casts Magic Missile${lvlNote}: ${darts} glowing darts strike (${hits.join("; ")}).`, rolls);
      return null;
    }
    case "save": {
      const rolls: RollEvent[] = [];
      let dmg = 0;
      let dice = "";
      if (p.damage) {
        dice = damageAt(p, slot, heroLvl) + (p.addMod && mod ? sign(mod) : "");
        const r = roll(dice, env.rng);
        dmg = Math.max(0, r.total);
        rolls.push(ev("damage", `${p.name} damage`, dice, r.dice, r.modifier, dmg, { detail: p.dmgType }));
      }
      const parts: string[] = [];
      for (const t of tg.list) {
        if (p.index === "hold-person" && t.type && t.type !== "humanoid") { parts.push(`${t.name} is unaffected (not a humanoid)`); continue; }
        const s = saveRoll(env, t, p.save!, entry.dc);
        rolls.push(s.ev);
        let got = 0;
        if (dmg) {
          const base = s.ok ? (p.half ? Math.floor(dmg / 2) : 0) : dmg;
          const type = (p.dmgType ?? "force").toLowerCase();
          got = t.immune.includes(type) ? 0 : t.resist.includes(type) ? Math.floor(base / 2) : t.vulnerable.includes(type) ? base * 2 : base;
        }
        let line = `${t.name} ${s.ok ? "saves" : "fails"} (${s.total})${got ? `: ${got} ${(p.dmgType ?? "").toLowerCase()} damage` : ""}`;
        if (got) line += hurt(env, enc, t, got, p.dmgType ?? "Force", false, rolls);
        if (!s.ok && p.condition && up(t)) {
          const entryC: CondEntry = {
            name: p.condition, by: "hero",
            ...(p.concentration ? { conc: p.index } : {}),
            ...(p.repeatSave ? { save: { ab: p.save!, dc: entry.dc } } : {}),
            ...(p.shortCondition ? { rounds: 1 } : p.rounds && !p.concentration ? { rounds: p.rounds } : {}),
          };
          if (addCond(t, entryC)) line += ` and is ${p.condition}`;
        }
        parts.push(line);
      }
      say(enc, h, `${h.name} casts ${p.name}${lvlNote}${p.area ? "" : ` on ${tg.list.map((t) => t.name).join(", ")}`}. ${parts.length ? parts.join("; ") + "." : "Nobody is caught in it."}`, rolls);
      if (p.concentration && !all(enc).some((c) => c.conditions.some((k) => k.conc === p.index))) endConc(enc);
      return null;
    }
    case "heal": {
      const t = tg.list[0]!;
      if (t.side !== "party") return null;
      const dice = damageAt(p, slot, heroLvl);
      const r = roll(dice, env.rng);
      const amount = Math.max(0, r.total + (p.addMod ? mod : 0));
      const extra = healUp(t, amount);
      say(enc, h, `${h.name} casts ${p.name}${lvlNote} on ${t.id === "hero" ? "themself" : t.name}: +${amount} HP (${t.hp}/${t.hpMax}).${extra}`, [ev("heal", p.name, `${dice}${p.addMod && mod ? sign(mod) : ""}`, r.dice, r.modifier + (p.addMod ? mod : 0), amount)]);
      return null;
    }
    case "buff": {
      for (const t of tg.list) addCond(t, { name: p.buff === "bless" ? "blessed" : "shield-of-faith", by: "hero", conc: p.index });
      say(enc, h, `${h.name} casts ${p.name}${lvlNote} on ${tg.list.map((t) => (t.id === "hero" ? "themself" : t.name)).join(", ")}${p.buff === "bless" ? " (+1d4 to attacks and saves)" : " (+2 AC)"}.`);
      return null;
    }
    case "mark": {
      const t = tg.list[0]!;
      for (const c of all(enc)) dropCond(c, (k) => k.name === "marked" && k.by === "hero");
      addCond(t, { name: "marked", by: "hero", conc: p.index, extra: { dice: "1d6", type: p.dmgType ?? "Force" } });
      say(enc, h, `${h.name} casts ${p.name} on ${t.name}: +1d6 ${(p.dmgType ?? "").toLowerCase()} damage on every hit.`);
      return null;
    }
    default: {
      say(enc, h, `${h.name} casts ${p.name}${lvlNote}${tg.list.length ? ` (${tg.list.map((t) => t.name).join(", ")})` : ""}. Its effect is up to the DM.`);
      return null;
    }
  }
}

/* --------------------------------------------------------- previews */

export function heroAttackPreview(env: Env, enc: Encounter, attack: string) {
  const h = enc.cs.hero!;
  const atk = h.attacks.find((a) => a.name === attack);
  if (!atk) return [];
  return all(enc).filter((c) => c.side === "foe" && up(c)).map((t) => {
    const blocked = attackBlocked(env, enc, h, t, atk);
    if (blocked) return { id: t.id, ok: false, reason: blocked };
    const o = attackOdds(env, enc, h, t, atk);
    return { id: t.id, ok: true, reason: "", advantage: o.advantage, why: [...o.adv.map((x) => `+${x}`), ...o.dis.map((x) => `-${x}`)].join(", "), cover: o.cover.bonus, toHit: atk.bonus, ac: t.ac + o.cover.bonus };
  });
}
