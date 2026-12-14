/**
 * Fights in the game: start them (from the DM or from the map), keep them in the campaign's
 * scene, mirror positions to the board, narrate each round with the DM and wrap up (XP, fallen
 * NPCs, the hero's death saves).
 */
import { and, eq, inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { cryptoRng, deathSave, levelForXp } from "@cozytavern/rules";
import { cells, clearLine, gridDist, idx, inside, nearestFree, type Spot } from "@cozytavern/board";
import { db } from "../../db/client.js";
import { boards, campaigns, dmPersonas, npcs, rolls, turns } from "../../db/schema.js";
import { chatStream } from "../../ai/openrouter.js";
import { segmentNarration } from "../../ai/voice.js";
import { indexCampaign } from "../../ai/memory.js";
import { locationCanon, recordWorldEvent } from "../world.js";
import { exploreFrom, sensesOf, waitForBoard, type BoardState } from "../board.js";
import { deriveHeroSheet } from "../hero.js";
import { currentSession, maybeSummarize, RATING, saveHero, type loadPlay } from "../turn.js";
import type { RollEvent } from "../dm-tools.js";
import { findMonster, fromMonster, heroCombatant, heroNumbers, improvised, npcStatBlock } from "./stats.js";
import { heroSpellList } from "./spells.js";
import {
  advance, all, alive, current, joinEncounter, makeEnv, potionDice, startEncounter, syncHeroIn, syncHeroOut, up,
  type Env,
} from "./engine.js";
import type { Combatant, Encounter } from "./types.js";

export type Play = NonNullable<Awaited<ReturnType<typeof loadPlay>>>;
type Sheet = ReturnType<typeof deriveHeroSheet>;

export const encounterOf = (c: { scene?: { encounter?: Encounter | null } | null }): Encounter | null =>
  c.scene?.encounter && c.scene.encounter.status === "active" ? c.scene.encounter : null;

/* ------------------------------------------------------------ board env */

export async function fightEnv(play: Play, sheet: Sheet, locId: string, enc: Encounter | null) {
  const b = await waitForBoard(locId);
  if (!b) return null;
  const board = b.board;
  const inFight = new Set(enc ? Object.keys(enc.cs) : []);
  // NPCs standing around who aren't in the fight are in the way
  const blockers = new Set<number>();
  for (const [id, s] of Object.entries(b.state.tokens)) if (id !== "hero" && !inFight.has(id)) blockers.add(idx(board, s.x, s.y));
  const env = makeEnv(board, cells(board), cryptoRng, { build: play.build, sheet, state: play.state }, blockers);
  return { env, b };
}

/* ------------------------------------------------------------ creatures */

export interface FoeSpec { monster?: string; name: string; count?: number; ac?: number; hp?: number }

function makeFoes(specs: FoeSpec[]): Combatant[] {
  const out: Combatant[] = [];
  for (const f of specs) {
    const m = f.monster ? findMonster(f.monster) : findMonster(f.name);
    const n = Math.min(8, Math.max(1, f.count ?? 1));
    for (let i = 0; i < n; i++) {
      const name = (n > 1 ? `${f.name} ${i + 1}` : f.name).slice(0, 60);
      out.push(m ? fromMonster(m, { name, side: "foe" }) : improvised(name, "foe", f.ac ?? 12, f.hp ?? 11));
    }
  }
  return out;
}

function npcCombatant(n: { id: string; name: string; personality: string; appearance: string }, side: "party" | "foe"): Combatant {
  const m = findMonster(npcStatBlock(`${n.personality} ${n.appearance} ${n.name}`)) ?? findMonster("Commoner")!;
  return fromMonster(m, { id: n.id, name: n.name, side, npcId: n.id });
}

/** Where new foes appear: a group near each other, some distance from the hero, in sight if possible. */
function placeFoes(env: Env, there: Combatant[], foes: Combatant[], wantNear?: Spot) {
  const b = env.board;
  const hero = there.find((c) => c.kind === "hero")!;
  const taken = new Set<number>(env.blockers);
  for (const c of there) if (!foes.includes(c) && alive(c)) taken.add(idx(b, c.x, c.y));
  let anchor: Spot | null = wantNear ?? null;
  if (!anchor) {
    let best: { s: Spot; score: number } | null = null;
    for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) {
      const i = idx(b, x, y);
      if (env.cl[i]!.block || taken.has(i)) continue;
      const d = gridDist({ x, y }, hero);
      if (d < 3) continue;
      const seen = clearLine(b, { x, y }, hero, env.cl);
      const score = Math.abs(d - 6) + (seen ? 0 : 3) + env.rng.die(4) * 0.3;
      if (!best || score < best.score) best = { s: { x, y }, score };
    }
    anchor = best?.s ?? { x: Math.min(b.w - 1, hero.x + 5), y: hero.y };
  }
  for (const f of foes) {
    const s = nearestFree(b, anchor, taken);
    f.x = s.x; f.y = s.y;
    taken.add(idx(b, s.x, s.y));
  }
}

/** Companions travelling with the hero fight on their side. */
async function alliesFor(campaignId: string, tokens: BoardState["tokens"]): Promise<Combatant[]> {
  const comps = await db.select().from(npcs).where(and(eq(npcs.campaignId, campaignId), eq(npcs.isCompanion, true), eq(npcs.alive, true)));
  return comps.filter((n) => tokens[n.id]).map((n) => {
    const c = npcCombatant(n, "party");
    c.x = tokens[n.id]!.x; c.y = tokens[n.id]!.y;
    return c;
  });
}

/**
 * Start a fight (or add to the running one). `npcFoes` are people on the map who turn hostile
 * (they keep their place); `specs` are new creatures that show up.
 */
export async function addToFight(play: Play, sheet: Sheet, locId: string, enc: Encounter | null, opts: { specs?: FoeSpec[]; npcFoeIds?: string[]; surprised?: "party" | "foes" | null }): Promise<{ enc: Encounter; env: Env; b: NonNullable<Awaited<ReturnType<typeof waitForBoard>>> } | { error: string }> {
  const fe = await fightEnv(play, sheet, locId, enc);
  if (!fe) return { error: "no board" };
  const { env, b } = fe;
  const tokens = b.state.tokens;
  const heroAt = tokens.hero ?? b.board.spawn;

  // people already on the map whose name matches a foe become that foe
  const present = await db.select().from(npcs).where(and(eq(npcs.currentLocationId, locId), eq(npcs.alive, true)));
  const npcFoes: Combatant[] = [];
  const specs: FoeSpec[] = [];
  for (const s of opts.specs ?? []) {
    const n = present.find((p) => p.name.toLowerCase() === s.name.toLowerCase() || p.name.toLowerCase().split(" ")[0] === s.name.toLowerCase().split(" ")[0] && (s.count ?? 1) === 1 && !findMonster(s.name));
    if (n && tokens[n.id] && !(enc && enc.cs[n.id])) {
      const c = s.monster && findMonster(s.monster) ? fromMonster(findMonster(s.monster)!, { id: n.id, name: n.name, side: "foe", npcId: n.id }) : npcCombatant(n, "foe");
      c.x = tokens[n.id]!.x; c.y = tokens[n.id]!.y;
      npcFoes.push(c);
    } else specs.push(s);
  }
  for (const id of opts.npcFoeIds ?? []) {
    const n = present.find((p) => p.id === id);
    if (!n || !tokens[n.id] || enc?.cs[n.id]) continue;
    const c = npcCombatant(n, "foe");
    c.x = tokens[n.id]!.x; c.y = tokens[n.id]!.y;
    npcFoes.push(c);
  }
  for (const c of npcFoes) env.blockers.delete(idx(b.board, c.x, c.y));
  const fresh = makeFoes(specs);

  let e = enc;
  if (!e) {
    const senses = sensesOf(sheet, play.state);
    const hero = heroCombatant(play.build, sheet, play.state, senses);
    hero.x = heroAt.x; hero.y = heroAt.y;
    const allies = await alliesFor(play.campaign.id, tokens);
    for (const a of allies) env.blockers.delete(idx(b.board, a.x, a.y));
    placeFoes(env, [hero, ...allies, ...npcFoes], fresh);
    e = startEncounter(env, locId, [hero, ...allies, ...npcFoes, ...fresh], opts.surprised ?? null);
  } else {
    placeFoes(env, all(e), fresh);
    joinEncounter(env, e, [...npcFoes, ...fresh], opts.surprised ?? null);
  }
  return { enc: e, env, b };
}

/* --------------------------------------------------------------- saving */

/** The fight -> the campaign scene and the board tokens. */
export async function saveFight(campaignId: string, play: Play, enc: Encounter | null, env: Env | null, boardId: string | null, movedFt?: number) {
  const foes = enc ? all(enc).filter((c) => c.side === "foe").map((c) => ({ id: c.id, name: c.name, monster: c.monster ?? undefined, ac: c.ac, hp: c.hp, hpMax: c.hpMax, down: !up(c) })) : [];
  const scene = { foes: enc?.status === "active" ? foes : [], movedFt: movedFt ?? 0, encounter: enc?.status === "active" ? enc : null };
  await db.update(campaigns).set({ scene }).where(eq(campaigns.id, campaignId));
  play.campaign.scene = scene;
  if (enc && env && boardId) {
    const [row] = await db.select().from(boards).where(eq(boards.id, boardId));
    if (!row) return;
    let st = row.currentGrid as unknown as BoardState;
    const tokens = { ...st.tokens };
    for (const c of all(enc)) {
      if (c.fled || (c.dead && c.kind === "foe")) delete tokens[c.id];
      else tokens[c.id] = { x: c.x, y: c.y };
    }
    st = { ...st, tokens };
    const hero = enc.cs.hero!;
    st = exploreFrom(env.board, st, { x: hero.x, y: hero.y }, sensesOf(env.hero.sheet, env.hero.state)).state;
    await db.update(boards).set({ currentGrid: st as unknown as Record<string, unknown>, updatedAt: new Date() }).where(eq(boards.id, boardId));
  }
}

/* ------------------------------------------------------------ the view */

const DISPLAY_CONDS = new Set(["blinded", "charmed", "deafened", "frightened", "grappled", "incapacitated", "invisible", "paralyzed", "petrified", "poisoned", "prone", "restrained", "stunned", "unconscious", "raging", "blessed", "shield-of-faith", "marked", "helped"]);

export function combatView(env: Env, enc: Encounter, play: Play, sheet: Sheet) {
  const h = enc.cs.hero!;
  const nums = heroNumbers(play.build, sheet);
  const cur = current(enc);
  const yourTurn = enc.status === "active" && cur?.id === "hero" && up(h);
  const slots = Object.fromEntries(Object.entries(sheet.spellcasting?.slots ?? {}).map(([l, n]) => [l, Math.max(0, n - (play.state.slotsUsed?.[l] ?? 0))]));
  const used = play.state.featureUses ?? {};
  const spells = heroSpellList(sheet).filter((s) => s.plan.time === "action" || s.plan.time === "bonus" || s.plan.kind === "smite").map((s) => ({
    index: s.plan.index, name: s.plan.name, level: s.plan.level, time: s.plan.time, kind: s.plan.kind, rangeFt: s.plan.rangeFt,
    area: s.plan.area ?? null, concentration: s.plan.concentration, summary: s.plan.summary, dc: s.dc, attack: s.attack,
    selective: !!s.plan.selective, maxTargets: s.plan.maxTargets,
  }));
  return {
    id: enc.id, round: enc.round, status: enc.status, turnOf: cur?.id ?? null, yourTurn,
    order: enc.order.map((id) => enc.cs[id]!).filter((c) => !(c.kind === "foe" && c.dead && c.fled)).map((c) => ({
      id: c.id, name: c.name, side: c.side, kind: c.kind, init: c.init,
      // the players see exact HP for their side, a rough bar for enemies
      hp: c.side === "party" ? c.hp : Math.ceil((c.hp / Math.max(1, c.hpMax)) * 4), hpMax: c.side === "party" ? c.hpMax : 4,
      down: c.down, dead: c.dead, fled: c.fled, current: c.id === cur?.id, hidden: c.hiddenDc != null,
      conditions: [...new Set(c.conditions.map((k) => k.name).filter((n) => DISPLAY_CONDS.has(n)))], dodging: !!c.dodging,
    })),
    budget: enc.budget,
    hero: { speed: h.speed, prone: h.conditions.some((k) => k.name === "prone"), grappled: h.conditions.some((k) => k.name === "grappled"), hidden: h.hiddenDc != null, down: h.down },
    attacks: h.attacks.map((a) => ({ name: a.name, melee: a.melee, ranged: a.ranged, reachFt: a.reachFt, range: a.range, light: !!a.light, bonus: a.bonus, damage: a.damage.map((d) => `${d.dice} ${d.type.toLowerCase()}`).join(" + ") })),
    spells, slots,
    smite: spells.some((s) => s.index === "divine-smite"),
    features: [
      nums.secondWind && { key: "second-wind", name: "Second Wind", left: nums.secondWind - (used["second-wind"] ?? 0), time: "bonus" },
      nums.rage && { key: "rage", name: "Rage", left: nums.rage - (used.rage ?? 0), time: "bonus" },
      nums.actionSurge && { key: "action-surge", name: "Action Surge", left: nums.actionSurge - (used["action-surge"] ?? 0), time: "free" },
      nums.martialArts && { key: "martial-arts", name: "Martial Arts strike", left: null, time: "bonus" },
    ].filter(Boolean),
    cunning: nums.cunning,
    attacksPerAction: nums.attacksPerAction,
    items: play.state.inventory.filter((i) => potionDice(i.name)).map((i) => ({ id: i.id, name: i.name, qty: i.qty })),
    conc: enc.conc?.name ?? null,
    log: enc.log.slice(-80).map((l, i, arr) => ({ ...l, i: enc.log.length - arr.length + i })),
    narratedTo: enc.narratedTo,
  };
}
export type CombatView = ReturnType<typeof combatView>;

/** Portrait urls of everyone in the fight (for the tokens). */
export async function portraitsOf(enc: Encounter, play: Play): Promise<Record<string, string | null>> {
  const ids = all(enc).map((x) => x.npcId).filter((x): x is string => !!x);
  const rows = ids.length ? await db.select({ id: npcs.id, p: npcs.portraitAssetId }).from(npcs).where(inArray(npcs.id, ids)) : [];
  const url = (id: string | null) => (id ? `/api/assets/${id}` : null);
  return { hero: url(play.hero.portraitAssetId), ...Object.fromEntries(rows.map((r) => [r.id, url(r.p)])) };
}

export function tokensOf(enc: Encounter, env: Env, visibleIdx: Set<number> | null, portraits: Record<string, string | null> = {}) {
  return all(enc).filter((c) => !c.fled && !(c.dead && c.kind === "foe")).filter((c) => c.kind === "hero" || !visibleIdx || visibleIdx.has(idx(env.board, c.x, c.y)) || c.side === "party").map((c) => ({
    id: c.id, kind: c.kind === "hero" ? "hero" as const : c.side === "foe" ? "foe" as const : "npc" as const, name: c.name, x: c.x, y: c.y,
    portrait: portraits[c.npcId ?? c.id] ?? null,
    hp: c.side === "party" ? c.hp : Math.ceil((c.hp / Math.max(1, c.hpMax)) * 4), hpMax: c.side === "party" ? c.hpMax : 4,
    side: c.side, down: c.down, current: current(enc)?.id === c.id, ally: c.kind === "ally",
    conditions: [...new Set(c.conditions.map((k) => k.name).filter((n) => DISPLAY_CONDS.has(n)))].concat(c.dodging ? ["dodging"] : [], c.hiddenDc != null ? ["hidden"] : []),
  }));
}

/* ----------------------------------------------------------- narration */

const NARRATE = `You are the Dungeon Master narrating a FIGHT in a solo D&D 5e game. A rules engine on the battle map already resolved everything: every move, roll and result in the LOG is final.
- Retell the LOG as vivid, fast prose: second person ("you") for the hero, present tense. 40-130 words.
- Never change or add results: no extra hits, misses, damage, deaths, spells or movement. Don't mention numbers, dice, AC or HP; show them (a graze, a deep gash, a staggering blow, barely standing).
- Enemies may shout, curse or taunt in "double quotes"; name who speaks. Never speak, think or decide for the hero.
- Keep names exactly as in the LOG.`;

const ENDINGS: Record<string, string> = {
  active: "End at the moment the hero must act again. Don't offer options.",
  won: "This was the last exchange: the fight is OVER and the hero won. Describe how it ends and the sudden stillness after, then end where the hero can act (catch their breath, search, question someone). 60-150 words.",
  lost: "The hero has fallen and the fight is lost. Describe it with weight, fair and without needless cruelty. Then decide, in one or two sentences, what the enemies do next (take the hero captive, rob them and leave, drag them off), fitting who they are. End on that.",
  fled: "The hero breaks away and escapes the fight. Describe the escape and end once they're out of immediate danger.",
  ended: "The fight stops here. Describe how it ends.",
};

export async function narrateFight(play: Play, enc: Encounter, emit: (event: string, data: unknown) => void, deathNote = ""): Promise<string> {
  const c = play.campaign;
  const [persona] = c.dmPersonaId ? await db.select().from(dmPersonas).where(eq(dmPersonas.id, c.dmPersonaId)) : [];
  const canon = await locationCanon(enc.locationId);
  const lines = enc.log.slice(enc.narratedTo).filter((l) => !/^Round \d+\.$/.test(l.text)).map((l) => `- ${l.text}`);
  const h = enc.cs.hero!;
  const standing = all(enc).filter((x) => x.side === "foe" && up(x)).map((x) => `${x.name} (${x.hp <= x.hpMax / 3 ? "badly hurt" : x.hp < x.hpMax ? "hurt" : "unhurt"})`);
  const allies = all(enc).filter((x) => x.kind === "ally").map((x) => `${x.name} (${x.down ? "down" : "standing"})`);
  const system = [
    NARRATE,
    persona ? `YOUR STYLE (${persona.name}): ${persona.stylePrompt}` : "",
    RATING[c.contentRating] ?? RATING.standard,
    ENDINGS[enc.status] ?? ENDINGS.active,
  ].filter(Boolean).join("\n\n");
  const user = [
    `PLACE: ${canon?.name ?? "here"}. ${(canon?.description ?? "").slice(0, 400)}`,
    `HERO: ${play.build.name} (pronouns: ${play.build.pronouns || "they/them"}), ${h.down ? (h.dead ? "dead" : h.stable ? "unconscious but stable" : "dying") : h.hp <= h.hpMax / 3 ? "badly hurt" : h.hp < h.hpMax ? "hurt" : "unhurt"}.`,
    allies.length ? `ALLIES: ${allies.join(", ")}` : "",
    `ENEMIES STILL FIGHTING: ${standing.join(", ") || "none"}`,
    `LOG (round ${enc.round}):\n${lines.join("\n") || "- The fighters size each other up."}`,
    deathNote,
  ].filter(Boolean).join("\n\n");
  let text = "";
  let started = false;
  await chatStream({ task: "dm", campaignId: c.id, messages: [{ role: "system", content: system }, { role: "user", content: user }] }, (d) => {
    if (!started) { if (!d.trim()) return; started = true; d = d.trimStart(); }
    text += d;
    emit("text", { text: d });
  });
  return text.trim() || lines.join(" ").replace(/- /g, "");
}

/* --------------------------------------------------------- wrapping up */

/** After the last round: XP, fallen NPCs, the hero's fate. Returns change lines. */
export async function finishFight(play: Play, enc: Encounter, turnId: string | null): Promise<string[]> {
  const c = play.campaign;
  const lines: string[] = [];
  // what the fight did to the hero ends with it (standing up, grapples, spells)
  play.state.conditions = play.state.hp > 0 ? [] : ["unconscious"];
  if (enc.status === "won" && c.xpMode === "xp") {
    const xp = all(enc).filter((x) => x.side === "foe" && (x.dead || x.fled || x.down)).reduce((s, x) => s + x.xp, 0);
    if (xp > 0) {
      const s = play.state;
      const before = levelForXp(s.xp ?? 0);
      s.xp = (s.xp ?? 0) + xp;
      enc.xpAwarded = xp;
      lines.push(`+${xp} XP`);
      if (levelForXp(s.xp) > before && levelForXp(s.xp) > play.build.level) lines.push("Level up available!");
    }
  }
  if (enc.status === "won") lines.push("Victory");
  if (enc.status === "fled") lines.push("You got away");
  if (enc.status === "lost") lines.push(play.state.dead ? "You died" : "Defeated");
  if (enc.status === "ended") lines.push("The fight is over");
  // people from the story who fell or ran
  for (const x of all(enc)) {
    if (!x.npcId) continue;
    if (x.dead) {
      await db.update(npcs).set({ alive: false }).where(eq(npcs.id, x.npcId));
      await recordWorldEvent(c.id, c.currentSessionNo, turnId, { target: "npc", id: x.npcId, change: "died in a fight", reason: `killed in a fight with ${play.build.name}` });
      if (x.side === "party") lines.push(`${x.name} died`);
    } else if (x.fled) {
      await db.update(npcs).set({ currentLocationId: null }).where(eq(npcs.id, x.npcId));
    } else if (x.side === "foe") {
      await db.update(npcs).set({ attitude: -5 }).where(eq(npcs.id, x.npcId));
    }
  }
  return lines;
}

/** The hero lies dying with nobody to help: roll the remaining death saves. */
export function resolveDying(enc: Encounter): { note: string; rolls: RollEvent[] } {
  const h = enc.cs.hero!;
  const out: RollEvent[] = [];
  let note = "";
  for (let i = 0; i < 12 && h.down && !h.dead && !h.stable; i++) {
    const r = deathSave({ hp: h.hp, hpMax: h.hpMax, tempHp: h.tempHp, deathSaves: h.deathSaves ?? { successes: 0, failures: 0 }, stable: !!h.stable, dead: h.dead }, cryptoRng);
    h.hp = r.state.hp; h.deathSaves = r.state.deathSaves; h.stable = r.state.stable; h.dead = r.state.dead;
    if (r.outcome === "revived") h.down = false;
    out.push({ id: randomUUID(), kind: "death-save", label: "Death save", formula: "1d20", dice: [r.natural], modifier: 0, total: r.natural, dc: 10, success: r.outcome !== "failure" && r.outcome !== "dead", detail: r.outcome });
  }
  note = h.dead ? "THE HERO IS DEAD: their death saves failed. This is the end of their story." : h.stable ? "The hero is unconscious but stable (death saves held): they live, at the enemies' mercy." : !h.down ? "The hero rolled a natural 20 on a death save and comes to with 1 HP." : "";
  return { note, rolls: out };
}

/** Save one narrated round as story turns (what the hero did + the DM's narration). */
export async function persistRound(play: Play, enc: Encounter, narration: string, changes: string[], userId: string): Promise<string> {
  const c = play.campaign;
  const session = await currentSession(c.id, c.currentSessionNo);
  const entries = enc.log.slice(enc.narratedTo);
  const allRolls = entries.flatMap((l) => l.rolls);
  const now = Date.now();
  let dmId = "";
  await db.transaction(async (tx) => {
    if (enc.heroDid.length) {
      const said = enc.heroDid.map((s) => s.charAt(0).toUpperCase() + s.slice(1)).join(" · ");
      await tx.insert(turns).values({ campaignId: c.id, sessionId: session.id, actorUserId: userId, actorCharacterId: play.link.id, kind: "player", content: `⚔ ${said}`, locationId: enc.locationId, createdAt: new Date(now - 1), stateDelta: { combat: true } });
    }
    const mood = enc.status === "won" ? "triumphant" : enc.status === "lost" ? "sad" : enc.status === "fled" ? "tense" : "combat";
    const [dt] = await tx.insert(turns).values({
      campaignId: c.id, sessionId: session.id, kind: "dm", content: narration, mood, locationId: enc.locationId, createdAt: new Date(now),
      stateDelta: { summary: `Fight, round ${enc.round}${enc.status !== "active" ? ` (${enc.status})` : ""}`, combat: { round: enc.round, status: enc.status }, changes },
    }).returning({ id: turns.id });
    dmId = dt!.id;
    const seen = new Set<string>();
    const rows = allRolls.filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true))).map((r) => ({
      id: r.id, campaignId: c.id, turnId: dt!.id,
      rollerType: (r.kind === "enemy-attack" || r.kind === "damage-taken" ? "monster" : "pc") as "pc" | "monster",
      rollerId: null, kind: r.kind, label: r.label.slice(0, 200), formula: r.formula, dice: r.dice, modifier: r.modifier, total: r.total,
      dc: r.dc ?? null, success: r.success ?? null, advantage: r.advantage ?? "none",
    }));
    if (rows.length) await tx.insert(rolls).values(rows);
  });
  const known = await db.select({ id: npcs.id, name: npcs.name }).from(npcs).where(eq(npcs.campaignId, c.id));
  const voice = segmentNarration(narration, known, []);
  await db.update(turns).set({ stateDelta: { summary: `Fight, round ${enc.round}`, combat: { round: enc.round, status: enc.status }, changes, voice } }).where(eq(turns.id, dmId));
  enc.narratedTo = enc.log.length;
  enc.heroDid = [];
  // keep the stored log short
  if (enc.log.length > 160) { const cut = enc.log.length - 120; enc.log = enc.log.slice(cut); enc.narratedTo = Math.max(0, enc.narratedTo - cut); }
  await db.update(campaigns).set({ lastPlayedAt: new Date() }).where(eq(campaigns.id, c.id));
  maybeSummarize(c.id).catch(() => false).finally(() => indexCampaign(c.id).catch(() => 0));
  return dmId;
}

/* ----------------------------------------------- the whole round, streamed */

/**
 * After the hero's turn (or at the start of a fight): play everyone else, stream each step,
 * narrate, save. `before` runs inside, under the lock, e.g. ending the hero's turn.
 */
export async function runRound(play: Play, sheet: Sheet, enc: Encounter, env: Env, boardId: string, userId: string, emit: (event: string, data: unknown) => void, before?: () => void) {
  const steps: ReturnType<typeof snapshot>[] = [];
  const pics = await portraitsOf(enc, play);
  const snapshot = () => ({ combat: combatView(env, enc, play, sheet), tokens: tokensOf(enc, env, null, pics) });
  env.onStep = () => steps.push(snapshot());
  if (before) before();
  else advance(env, enc);
  env.onStep = undefined;
  // let the enemies' moves play out on the board one by one
  for (const s of steps) { emit("combat", s); await new Promise((r) => setTimeout(r, 420)); }
  syncHeroOut(enc, play.state);

  let note = "";
  const extraRolls: RollEvent[] = [];
  if (enc.status === "lost") {
    const d = resolveDying(enc);
    note = d.note;
    extraRolls.push(...d.rolls);
    if (d.rolls.length) enc.log.push({ round: enc.round, actor: enc.cs.hero!.name, side: "party", text: `Alone and bleeding, ${enc.cs.hero!.name} rolls death saves. ${note}`, rolls: d.rolls });
    syncHeroOut(enc, play.state);
  }
  for (const r of extraRolls) emit("roll", r);
  for (const l of enc.log.slice(enc.narratedTo)) for (const r of l.rolls) if (!extraRolls.includes(r)) emit("roll", r);
  emit("hero", { hp: play.state.hp, tempHp: play.state.tempHp, dead: !!play.state.dead, slotsUsed: play.state.slotsUsed });
  emit("combat", snapshot());

  const narration = await narrateFight(play, enc, emit, note);
  const changes = enc.status !== "active" ? await finishFight(play, enc, null) : [];
  const turnId = await persistRound(play, enc, narration, changes, userId);
  await saveHero(play);
  await saveFight(play.campaign.id, play, enc, env, boardId, 0);
  emit("done", { turnId, changes: { lines: changes }, combat: enc.status === "active" ? combatView(env, enc, play, sheet) : null, ended: enc.status !== "active" ? enc.status : null });
}

export async function heroPresent(campaignId: string, ids: string[]) {
  if (!ids.length) return [];
  return db.select({ id: npcs.id, name: npcs.name }).from(npcs).where(and(eq(npcs.campaignId, campaignId), inArray(npcs.id, ids)));
}

export function inBounds(env: Env, s: Spot) { return inside(env.board, s.x, s.y); }

/** Refresh the hero's combatant from their saved state (HP may have changed by story). */
export function refreshHero(enc: Encounter, play: Play, sheet: Sheet) {
  syncHeroIn(enc, play.build, sheet, play.state);
}
