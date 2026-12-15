/**
 * One turn of play: player input -> DM (LLM + tools) -> persisted state.
 *
 * Truth lives in the database and the rules engine, never in the model:
 *  - rolls happen in dm-tools.ts with real dice,
 *  - places are canon once generated (world.ts) and only change through world_events,
 *  - the hero's HP, slots, items and coins are updated by code.
 * The model gets a compact context every turn: canon block + hero + quests + facts +
 * rolling summary + the last few turns. It never sees the whole history.
 */
import { and, asc, desc, eq, gt, ilike, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db } from "../db/client.js";
import {
  campaigns, campaignCharacters, characters, dmPersonas, facts, gameSessions, houseRules, journalEntries, locationConnections, locations,
  npcMemories, npcs, questUpdates, quests, rolls, steeringNotes, turns,
} from "../db/schema.js";
import { levelForXp } from "@cozytavern/rules";
import { indexCampaign, recall, type Recalled } from "../ai/memory.js";
import { boardFor, moveHeroToward, moveNpcToward, placeHints, sceneNow, sensesOf, syncTokens } from "./board.js";
import { chat, chatStream, AiError, type ChatMessage, type ToolCall } from "../ai/openrouter.js";
import { buildSchema, type Build } from "./character.js";
import { deriveHeroSheet, type HeroState, type InvItem } from "./hero.js";
import { DM_TOOLS, finishSchema, foesLine, runTool, srdItemIndex, type FinishPayload, type Foe, type RollEvent, type ToolContext } from "./dm-tools.js";
import { formatSpec, guessTraits, pickVoice, segmentNarration } from "../ai/voice.js";
import { canonText, createLocation, findLocationByName, generateLocation, linkPlaces, locationCanon, parseJsonLoose, recordWorldEvent } from "./world.js";
import { addToFight, combatView, encounterOf, finishFight, portraitsOf, refreshHero, resolveDying, saveFight, tokensOf } from "./combat/service.js";
import { advance, all, current, say, syncHeroOut, up, type Env } from "./combat/engine.js";
import type { Encounter } from "./combat/types.js";
import { autoPaint, facesBusy, facesReady, turnsSinceMoment } from "./art.js";
import { ensureGazetteer, expandStub, isStub, sideContentBlock } from "./gazetteer.js";

/** Tools the DM can't use while a fight runs on the board (the board does these). */
/** "I head to the guildhall and look around" -> "guildhall" (a place on this map the player walks to). */
export function walkIntent(text: string): string | null {
  const m = /\b(?:go|goes|head|heads|walk|walks|move|moves|step|steps|stroll|wander|hurry|run|return|cross|make my way|approach)\b(?:\s+(?:back|over|up|down|across|straight|quickly|calmly|slowly))*\s+(?:to|into|towards?|toward|over to|up to|inside|in)\s+(?:the\s+)?([^,.;!?]{2,60})/i.exec(text);
  if (!m) return null;
  let t = m[1]!.replace(/\s+(?:and|then|to|while|so|but|where|with)\b.*$/i, "").trim();
  if (/^(him|her|them|it|there|here|me|you|that|this|someone|somewhere|sleep|bed)$/i.test(t)) return null;
  t = t.replace(/^(that|this)\s+/i, "");
  if (/^(building|house|place|door|one|way)$/i.test(t)) return null;
  return t.length >= 3 ? t : null;
}

const FIGHT_LOCKED = new Set(["hero_attack", "enemy_attack", "damage_foe", "cast_spell", "death_save", "move_hero", "move_npc", "enter_location"]);

function fightBlock(enc: Encounter): string {
  const cur = current(enc);
  const h = enc.cs.hero!;
  const ft = (c: { x: number; y: number }) => Math.max(Math.abs(c.x - h.x), Math.abs(c.y - h.y)) * 5;
  const people = all(enc).filter((c) => c.kind !== "hero" && !c.fled && !(c.dead && c.kind === "foe"))
    .map((c) => `${c.name} (${c.side === "foe" ? "enemy" : "ally"}, ${c.down ? "down" : c.hp <= c.hpMax / 3 ? "badly hurt" : c.hp < c.hpMax ? "hurt" : "unhurt"}${c.conditions.length ? `, ${[...new Set(c.conditions.map((k) => k.name))].join(", ")}` : ""}, ${ft(c)} ft away)`);
  return `A FIGHT IS RUNNING ON THE BATTLE MAP (round ${enc.round}, ${cur?.id === "hero" ? "the hero's turn" : `${cur?.name ?? "someone"}'s turn`}).
Hero: ${h.hp}/${h.hpMax} HP. Others: ${people.join("; ") || "none"}.
The map's rules engine handles ALL attacks, spells, movement, enemy turns and damage; the player does those with the buttons on the map. In this turn the player is talking or trying something else: answer in a few sentences. Improvised stunts (shove, trip, disarm, trick, intimidate) use roll_check and cost the hero's action. Don't narrate enemy attacks or damage and don't invent hits. If the enemies surrender, a truce is made or everyone flees for good, call end_fight. Enemies joining the fight: add_foes.`;
}

export type Emit = (event: string, data: unknown) => void;

const MAX_TOOL_ROUNDS = 7;
const HISTORY_TURNS = 14;
const SUMMARY_EVERY = 10;

/* ------------------------------------------------------------- locking */

const busy = new Set<string>();
export const isBusy = (campaignId: string) => busy.has(campaignId);
/** Take the campaign's lock (one thing at a time: a DM turn or a fight action). */
export function tryLock(campaignId: string): boolean {
  if (busy.has(campaignId)) return false;
  busy.add(campaignId);
  return true;
}
export function unlock(campaignId: string) { busy.delete(campaignId); }

/* ------------------------------------------------------------- loading */

export async function loadPlay(campaignId: string) {
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId));
  if (!c) return null;
  const [link] = await db.select().from(campaignCharacters).where(eq(campaignCharacters.campaignId, campaignId)).limit(1);
  const [hero] = link ? await db.select().from(characters).where(eq(characters.id, link.characterId)) : [];
  if (!hero) return null;
  const build = buildSchema.parse(hero.build);
  const state = hero.state as unknown as HeroState;
  return { campaign: c, link: link!, hero, build, state };
}

export async function currentSession(campaignId: string, number: number) {
  const [s] = await db.select().from(gameSessions).where(and(eq(gameSessions.campaignId, campaignId), eq(gameSessions.number, number)));
  if (s) return s;
  const [created] = await db.insert(gameSessions).values({ campaignId, number }).onConflictDoNothing().returning();
  return created ?? (await db.select().from(gameSessions).where(and(eq(gameSessions.campaignId, campaignId), eq(gameSessions.number, number))))[0]!;
}

/* ------------------------------------------------------------- prompts */

const DM_RULES = `You are the Dungeon Master of a solo Dungeons & Dragons 5e game (SRD 5.2 rules) for ONE player and their hero.

HOW YOU RUN THE GAME
- Fair but strict: actions have real consequences, enemies fight smart, the world doesn't bend to the player. Never cruel without cause, never a pushover.
- Never decide the outcome of an uncertain action yourself. When success is uncertain AND failure matters, call a tool (roll_check, roll_save, hero_attack, ...). Narrate exactly what the tool result says. Trivial actions just succeed; impossible ones just fail.
- Only the player decides what the hero says, thinks and does. Don't put words in their mouth or take big actions for them.
- Write in English, second person ("you"), present tense. Usually 60-200 words. Vivid, concrete, sensory, not purple. End at a moment where the player can act; don't list options unless they seem stuck.
- NPCs have their own goals, act on their personality and remember what happened. Give them distinct voices in dialogue.
- Your text is read aloud with a separate voice per character: put ALL spoken words in "double quotes", make clear who speaks (name them near the quote), never quote two speakers in one sentence, and list the speakers in finish_turn.dialogue.
- Keep secrets secret until discovered.

CANON (very important)
- The LOCATION block is canon. Never contradict it: same layout, same people, same objects. Things only change when the story changes them, and then you must log it in finish_turn.world_events with a reason.
- Before the hero moves to ANOTHER place, call enter_location (exit_label for a known exit, or new_place for somewhere new) and describe what it returns.
- When the player walks off the edge of the map ("I leave X and head south"), they really leave: call enter_location in that same turn (a known exit or place that lies that way, or new_place for what lies that way: a road, the next village, the wilds) and narrate the short journey. Don't stop them unless something in the story truly blocks the way.
- The world is bigger than the main story. SIDE JOBS HERE are things people in this place need help with: let them come up naturally (a notice board, a worried local, the giver asking when the hero looks idle or asks around for work), never forced, at most one new offer per scene. When the hero takes one, add it with quest_updates using its exact title and status "active". OTHER PLACES are real places with their own rumours: mention them when the hero asks for directions, news or work, and travel there with enter_location using their exact name.
- Already-visited places keep their description: returning to a place shows it as it was, plus logged changes. To go back somewhere, use the exit that leads there (see "-> place" in the exits), or new_place with that place's exact name.

COMBAT AND RESOURCES
- Fights: the moment a fight breaks out, call add_foes (SRD creature names when they fit; the exact name for people already in the scene who turn hostile). The fight is then played on the battle map by the rules engine: initiative, movement, attacks, spells and enemy turns. You narrate what it reports, never other results. Only when add_foes says there is no map, run the fight yourself with hero_attack / enemy_attack / damage_foe and end_fight. Enemies use their real stat blocks (lookup_monster).
- HP, spell slots, coins and items are tracked in code: use the tools (cast_spell, heal_hero, rest, finish_turn items/coins). Don't let the hero use what they don't have.
- At 0 HP the hero is dying: call death_save at the start of each of their turns until stable, healed or dead. Death is possible.

EVERY TURN
- Use tools as needed, write your narration, then call finish_turn exactly once as the very last step, with a one-sentence summary and every change (new NPCs, NPC attitude/memories, quests, important facts, items, coins in copper, XP).`;

export const RATING: Record<string, string> = {
  cozy: "CONTENT: cozy. No gore, no cruelty, no sexual content; danger and sadness are fine but gentle.",
  standard: "CONTENT: standard fantasy adventure (like a PG-13 film). Violence without lingering gore; no sexual content.",
  mature: "CONTENT: mature. Dark themes and graphic violence are allowed when the story calls for it; sexual content stays off-screen.",
};

function heroBlock(build: Build, state: HeroState, sheet: ReturnType<typeof deriveHeroSheet>): string {
  const equipped = state.inventory.filter((i) => i.slot).map((i) => i.name);
  const bag = state.inventory.filter((i) => !i.slot).map((i) => (i.qty > 1 ? `${i.name} x${i.qty}` : i.name));
  const slots = sheet.spellcasting ? Object.entries(sheet.spellcasting.slots).map(([l, n]) => `L${l} ${n - (state.slotsUsed?.[l] ?? 0)}/${n}`).join(", ") : "";
  const coins = state.coinsCp;
  return [
    `HERO: ${build.name || "The hero"} (${sheet.summary}). Pronouns: ${build.pronouns || "unspecified"}.`,
    `HP ${state.hp}/${sheet.hp.max}${state.tempHp ? ` +${state.tempHp} temp` : ""}${state.dead ? " DEAD" : state.hp === 0 ? (state.stable ? " (0 HP, stable)" : ` (0 HP, DYING: ${state.deathSaves?.successes ?? 0} successes / ${state.deathSaves?.failures ?? 0} failures)`) : ""} · AC ${sheet.ac.value} · Speed ${sheet.speed} ft · Init ${sheet.initiative >= 0 ? "+" : ""}${sheet.initiative} · Passive Perception ${sheet.passivePerception} · Hit dice ${sheet.hitDice.count - (state.hitDiceUsed ?? 0)}/${sheet.hitDice.count} d${sheet.hitDice.die}${state.exhaustion ? ` · Exhaustion ${state.exhaustion}` : ""}${state.conditions?.length ? ` · Conditions: ${state.conditions.join(", ")}` : ""}`,
    `Abilities: ${Object.entries(sheet.mods).map(([k, v]) => `${k.toUpperCase()} ${sheet.scores[k as keyof typeof sheet.scores]} (${v >= 0 ? "+" : ""}${v})`).join(", ")}. Saves proficient: ${sheet.saves.filter((s) => s.proficient).map((s) => s.ability.toUpperCase()).join(", ") || "none"}.`,
    `Skills: ${sheet.skills.filter((s) => s.proficient).map((s) => `${s.name} ${s.mod >= 0 ? "+" : ""}${s.mod}${s.expertise ? " (expertise)" : ""}`).join(", ") || "none"}.`,
    `Attacks: ${sheet.attacks.map((a) => `${a.name} ${a.toHit >= 0 ? "+" : ""}${a.toHit} (${a.damage} ${a.type})`).join("; ")}.`,
    sheet.spellcasting ? `Spellcasting: save DC ${sheet.spellcasting.saveDc}, attack +${sheet.spellcasting.attack}. Slots: ${slots || "none"}. Cantrips: ${sheet.spellcasting.cantrips.join(", ") || "none"}. Prepared: ${sheet.spellcasting.prepared.join(", ") || "none"}.` : "",
    `Key features: ${sheet.features.map((f) => f.name).slice(0, 18).join(", ")}.`,
    `Equipped: ${equipped.join(", ") || "nothing"}. Pack: ${bag.join(", ") || "empty"}. Coins: ${Math.floor(coins / 100)} gp ${Math.floor((coins % 100) / 10)} sp ${coins % 10} cp.`,
    build.backstory ? `Backstory (short): ${build.backstory.slice(0, 500)}` : "",
    `XP: ${state.xp ?? 0}.`,
  ].filter(Boolean).join("\n");
}

async function buildContext(play: NonNullable<Awaited<ReturnType<typeof loadPlay>>>, locationId: string | null, foes: Foe[], recallQuery = "") {
  const { campaign: c, build, state } = play;
  const sheet = deriveHeroSheet(build, state);
  const [persona] = c.dmPersonaId ? await db.select().from(dmPersonas).where(eq(dmPersonas.id, c.dmPersonaId)) : [];
  const rules = await db.select().from(houseRules).where(and(eq(houseRules.campaignId, c.id), eq(houseRules.active, true))).orderBy(asc(houseRules.sortOrder));
  const steer = await db.select().from(steeringNotes).where(and(eq(steeringNotes.campaignId, c.id), eq(steeringNotes.active, true))).orderBy(asc(steeringNotes.createdAt));
  const qs = await db.select().from(quests).where(and(eq(quests.campaignId, c.id), eq(quests.status, "active")));
  const fs = await db.select().from(facts).where(and(eq(facts.campaignId, c.id), eq(facts.resolved, false))).orderBy(desc(facts.createdAt)).limit(25);
  const canon = locationId ? await locationCanon(locationId) : null;

  let npcBlock = "";
  if (canon?.npcs.length) {
    const lines: string[] = [];
    for (const n of canon.npcs) {
      const mem = await db.select().from(npcMemories).where(eq(npcMemories.npcId, n.id)).orderBy(desc(npcMemories.createdAt)).limit(5);
      if (mem.length) lines.push(`${n.name} remembers: ${mem.reverse().map((m) => m.text).join("; ")}`);
    }
    npcBlock = lines.join("\n");
  }
  const companions = await db.select().from(npcs).where(and(eq(npcs.campaignId, c.id), eq(npcs.isCompanion, true), eq(npcs.alive, true)));

  // long-term memory: older moments that matter for what happens now
  let memories: Recalled[] = [];
  if (recallQuery.trim()) {
    const recent = await db.select({ id: turns.id }).from(turns).where(eq(turns.campaignId, c.id)).orderBy(desc(turns.createdAt)).limit(HISTORY_TURNS);
    const query = [recallQuery, canon?.name, ...(canon?.npcs.map((n) => n.name) ?? []), ...companions.map((n) => n.name)].filter(Boolean).join(" · ");
    memories = await recall(c.id, query, recent.map((r) => r.id)).catch(() => []);
  }

  const system = [
    DM_RULES,
    persona ? `YOUR STYLE (${persona.name}): ${persona.stylePrompt}` : "",
    RATING[c.contentRating] ?? RATING.standard,
    c.tone ? `TONE: ${c.tone}` : "",
    c.xpMode === "milestone"
      ? "PROGRESSION: milestone. Give xp 0. Set finish_turn.milestone = true only when the hero completes something big in the story (a major quest step, a hard-won alliance, surviving a great danger); not for small wins. Pace it to the story, roughly once every few sessions."
      : "PROGRESSION: XP. Award SRD XP for defeated foes and solved challenges via finish_turn.xp.",
    rules.length ? `HOUSE RULES (always follow):\n${rules.map((r) => `- ${r.text}`).join("\n")}` : "",
    steer.length ? `THE PLAYER'S WISHES FOR THE STORY (steer gently, don't break immersion):\n${steer.map((s) => `- ${s.text}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");

  // where everyone stands on the board
  let boardBlock = "";
  const scene = locationId && canon ? await sceneNow(c.id, locationId, canon.name).catch(() => null) : null;
  if (locationId) {
    const b = await boardFor(locationId).catch(() => null);
    const hero = b?.state.tokens.hero;
    if (b && hero) {
      const bd = b.board;
      const ft = (s: { x: number; y: number }) => Math.max(Math.abs(s.x - hero.x), Math.abs(s.y - hero.y)) * bd.ftPerTile;
      const people = canon?.npcs ?? [];
      const near = [
        ...people.filter((n) => b.state.tokens[n.id]).map((n) => `${n.name} ${ft(b.state.tokens[n.id]!)} ft`),
        ...Object.entries(bd.exits).map(([k, v]) => `exit "${k}" ${ft(v)} ft`),
        ...Object.entries(bd.pois).map(([k, v]) => `${k} ${ft(v)} ft`),
      ];
      boardBlock = `BOARD: the player moves the hero on a ${bd.scale} map (1 square = ${bd.ftPerTile} ft); hero at square (${hero.x},${hero.y}). Distances: ${near.join(", ") || "nothing notable"}. Respect this position; when the hero moves somewhere in the story, call move_hero; when someone else walks somewhere (comes over, leaves through a door, goes to the bar), call move_npc. Outside fights the player also walks around the map freely by themselves: don't narrate those walks, only react when the map reports an event.${scene ? `\n${scene.long}` : ""}`;
    }
  }

  const minute = c.inGameTime.minute;
  const state2 = [
    `WORLD NOTES (canon):\n${c.worldNotes || c.settingPrompt}`,
    `IN-GAME TIME: day ${c.inGameTime.day}, ${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}. Session ${c.currentSessionNo}.`,
    c.rollingSummary ? `STORY SO FAR:\n${c.rollingSummary}` : "",
    memories.length ? `MEMORIES FROM EARLIER IN THE CAMPAIGN (true; use them when they matter, keep people and promises consistent):\n${memories.map((m) => `- ${m.text}`).join("\n")}` : "",
    canon ? canonText(canon) : "LOCATION: none yet. Call enter_location with new_place to establish where the hero is.",
    boardBlock,
    npcBlock,
    companions.length ? `COMPANIONS travelling with the hero: ${companions.map((n) => `${n.name} (${n.personality})`).join("; ")}` : "",
    foes.some((f) => !f.down) ? `ACTIVE FIGHT, tracked foes: ${foesLine({ foes })}` : "",
    heroBlock(build, state, sheet),
    qs.length ? `ACTIVE QUESTS: ${qs.map((q) => `${q.isCurrentObjective ? "[CURRENT] " : ""}${q.title}${q.description ? ` - ${q.description}` : ""}`).join(" | ")}` : "ACTIVE QUESTS: none yet.",
    fs.length ? `OPEN THREADS / FACTS:\n${fs.reverse().map((f) => `- (${f.kind}) ${f.text}`).join("\n")}` : "",
    await sideContentBlock(c.id, locationId).catch(() => ""),
  ].filter(Boolean).join("\n\n");

  return { system, state: state2, sheet, canon, sceneShort: scene?.short ?? "" };
}

async function recentHistory(campaignId: string): Promise<ChatMessage[]> {
  const rows = await db.select().from(turns).where(eq(turns.campaignId, campaignId)).orderBy(desc(turns.createdAt)).limit(HISTORY_TURNS);
  return rows.reverse().filter((t) => t.kind === "player" || t.kind === "dm").map((t) => ({
    role: t.kind === "player" ? "user" as const : "assistant" as const,
    content: t.content,
  }));
}

/* ------------------------------------------------------- world genesis */

const GENESIS = `You create the world bible for a new solo D&D 5e (SRD 5.2) campaign. Return ONE JSON object:
{ "worldNotes": "180-320 words of canon for the DM: the region and its name, 2-3 settlements or landmarks, 2 factions with goals, a looming threat, the themes, and 2-3 secrets the hero might uncover. Concrete names. No player actions.",
  "start": { "name": "starting location name", "kind": "town|tavern|road|forest|...", "hint": "what this place is and why the hero is here, 1-3 sentences" },
  "hook": "one or two sentences: the situation the hero finds themselves in at the very start",
  "firstQuest": { "title": "short quest title", "description": "one sentence" } }
Fit the hero into the world naturally. JSON only.`;

async function genesis(play: NonNullable<Awaited<ReturnType<typeof loadPlay>>>, emit: Emit) {
  const { campaign: c, build } = play;
  emit("status", { text: "Building the world..." });
  const res = await chat({
    task: "location", campaignId: c.id, json: true,
    messages: [
      { role: "system", content: GENESIS },
      { role: "user", content: `CAMPAIGN SETTING FROM THE PLAYER:\n${c.settingPrompt}\n\n${c.tone ? `TONE: ${c.tone}\n` : ""}${RATING[c.contentRating]}\n\nHERO: ${build.name}, ${play.hero.summary}. Backstory: ${(build.backstory || "unknown").slice(0, 600)}` },
    ],
  });
  const g = parseJsonLoose(res.content) as { worldNotes?: string; start?: { name?: string; kind?: string; hint?: string }; hook?: string; firstQuest?: { title?: string; description?: string } };
  const worldNotes = `${g.worldNotes ?? c.settingPrompt}${g.hook ? `\n\nOPENING SITUATION: ${g.hook}` : ""}`;
  await db.update(campaigns).set({ worldNotes }).where(eq(campaigns.id, c.id));
  play.campaign.worldNotes = worldNotes;

  emit("status", { text: "Drawing the first place..." });
  const spec = await generateLocation(c.id, { name: g.start?.name, kind: g.start?.kind, hint: `${g.start?.hint ?? "Where the adventure begins."} ${g.hook ?? ""}` });
  const locId = await createLocation(c.id, spec, c.currentSessionNo);
  await db.update(campaigns).set({ currentLocationId: locId }).where(eq(campaigns.id, c.id));
  play.campaign.currentLocationId = locId;
  if (g.firstQuest?.title) {
    await db.insert(quests).values({ campaignId: c.id, title: g.firstQuest.title.slice(0, 120), description: (g.firstQuest.description ?? "").slice(0, 400), isCurrentObjective: true });
  }
  emit("location", { id: locId, name: spec.name });
}

/** The label of the exit on `to` that leads back to `from` (where the hero appears). */
async function backLabel(to: string, from: string): Promise<string | null> {
  const [conn] = await db.select({ label: locationConnections.label }).from(locationConnections)
    .where(and(eq(locationConnections.fromLocationId, to), eq(locationConnections.toLocationId, from)));
  return conn?.label ?? null;
}

/* ------------------------------------------------------------ the turn */

/** "event": something happened on the map (a hostile spotted the hero) and the DM reacts. */
export interface TurnInput { kind: "start" | "player" | "ooc" | "event"; text: string }

export async function playTurn(campaignId: string, userId: string, input: TurnInput, emit: Emit): Promise<void> {
  if (busy.has(campaignId)) throw new AiError("The DM is still answering the previous turn.", 409, "busy");
  busy.add(campaignId);
  try {
    const play = await loadPlay(campaignId);
    if (!play) throw new AiError("Campaign or hero not found.", 404, "not_found");
    const { campaign: c } = play;
    if (c.status === "finished") throw new AiError("This campaign has ended.", 409, "finished");
    if (play.state.dead && input.kind !== "ooc") throw new AiError("Your hero has died. The tale is over.", 409, "dead");

    if (input.kind === "ooc") return await oocTurn(play, userId, input.text, emit);

    const session = await currentSession(c.id, c.currentSessionNo);
    const submittedAt = new Date();
    if (input.kind === "start") {
      const [any] = await db.select({ id: turns.id }).from(turns).where(eq(turns.campaignId, c.id)).limit(1);
      if (any) throw new AiError("This campaign has already started.", 409, "started");
      if (!c.currentLocationId) await genesis(play, emit);
    }

    // the map reported something (someone hostile spotted the hero): the DM reacts to that
    if (input.kind === "event") {
      const ev = c.scene?.pendingEvent;
      if (!ev) throw new AiError("Nothing happened that the DM needs to react to.", 409, "no_event");
      input = { kind: "event", text: ev };
    }

    // a fight on the board (only where the hero is)
    let enc: Encounter | null = encounterOf(c);
    if (enc && enc.locationId !== c.currentLocationId) enc = null;
    const fightBefore = !!enc;
    let fightEnv: Env | null = null;
    let fightBoardId: string | null = null;
    const foes: Foe[] = enc ? [] : structuredClone(c.scene?.foes ?? []);
    let locationId = c.currentLocationId;
    // "I head to the smithy": the hero walks there on the map first, so the DM sees them at the right door
    if (input.kind === "player" && locationId && !enc && !foes.some((f) => !f.down)) {
      const goal = walkIntent(input.text);
      if (goal) {
        const sheet0 = deriveHeroSheet(play.build, play.state);
        const people = await db.select({ id: npcs.id, name: npcs.name }).from(npcs).where(and(eq(npcs.campaignId, c.id), eq(npcs.alive, true)));
        const r = await moveHeroToward(c.id, locationId, goal, people, 100_000, sensesOf(sheet0, play.state)).catch(() => null);
        if (r?.ok) emit("board", { moved: true });
      }
    }
    const ctxData = await buildContext(play, locationId, foes, input.kind === "start" ? "" : input.text);
    if (enc) refreshHero(enc, play, ctxData.sheet);
    const history = input.kind === "start" ? [] : await recentHistory(c.id);
    const playerText = input.kind === "start"
      ? "[The adventure begins. Set the opening scene from the OPENING SITUATION in the world notes and the canon location. Introduce the hero in that place, give a reason to act, and end at a moment of choice.]"
      : input.kind === "event"
        ? `[MAP EVENT, not the player's words: ${input.text} React as the DM in 30-90 words: how they notice the hero and what they do right now, true to who they are (call out, raise the alarm, follow, come closer, or attack, and then call add_foes). Don't move the hero and don't decide for them. End at a moment the player can respond.]`
        : input.text;
    // the map's view of right now goes with the player's words (where they stand, who is here)
    const playerMsg = input.kind === "player" && ctxData.sceneShort ? `${playerText}\n\n${ctxData.sceneShort}` : playerText;

    const messages: ChatMessage[] = [
      { role: "system", content: ctxData.system },
      { role: "system", content: ctxData.state },
      ...(enc ? [{ role: "system" as const, content: fightBlock(enc) }] : []),
      ...history,
      { role: "user", content: playerMsg },
    ];

    const rollEvents: RollEvent[] = [];
    const locationsEntered: string[] = [];
    const toolCtx: ToolContext = {
      foes, build: play.build, sheet: ctxData.sheet, state: play.state, rolls: rollEvents, emit,
      combat: {
        addFoes: async (specs, surprise) => {
          if (!locationId) return null;
          if (enc && enc.locationId !== locationId) enc = null;
          const startedNow = !enc;
          const r = await addToFight(play, ctxData.sheet, locationId, enc, { specs, surprised: surprise }).catch((e) => ({ error: (e as Error).message }));
          if ("error" in r) return null;
          enc = r.enc; fightEnv = r.env; fightBoardId = r.b.id;
          const from = startedNow ? 0 : enc.log.length - 1;
          if (startedNow) advance(r.env, enc);
          syncHeroOut(enc, play.state);
          const fresh = enc.log.slice(from);
          for (const l of fresh) for (const ev of l.rolls) { rollEvents.push(ev); emit("roll", ev); }
          emit("combat", { combat: combatView(r.env, enc, play, ctxData.sheet), tokens: tokensOf(enc, r.env, null, await portraitsOf(enc, play)) });
          emit("hero", { hp: play.state.hp, tempHp: play.state.tempHp, dead: !!play.state.dead });
          await saveFight(c.id, play, enc, r.env, r.b.id, 0);
          emit("board", { fight: true });
          if (!startedNow) return `Joined the fight: ${fresh.map((l) => l.text).join(" ")} They act on their turn; don't narrate their attacks.`;
          const h = enc.cs.hero!;
          const after = fresh.slice(1).filter((l) => !/^Round \d+\.$/.test(l.text)).map((l) => `- ${l.text}`);
          return `A FIGHT STARTS ON THE BATTLE MAP. ${fresh[0]?.text ?? ""}
${after.length ? `Before the hero can act:\n${after.join("\n")}` : "The hero acts first."}
${enc.status !== "active" ? `The fight is already over (${enc.status}).` : up(h) ? "Now it is the hero's turn: they act on the map." : "The hero is down."}
Narrate how the fight breaks out and exactly these results (no other hits, misses or damage). Then STOP at the moment the hero acts: the player plays their turn on the map. Don't call attack tools.`;
        },
        end: async () => {
          if (!enc || enc.status !== "active") return null;
          enc.status = "ended";
          say(enc, null, "The fight ends.");
          return "The fight is over. If the hero overcame the enemies, award XP in finish_turn.";
        },
      },
      moveHero: async (target) => {
        if (!locationId) return "No map here.";
        const b = await boardFor(locationId);
        if (!b) return "The map is still being drawn; just narrate the movement.";
        const r = await moveHeroToward(c.id, locationId, target, ctxData.canon?.npcs ?? [], foes.some((f) => !f.down) ? Math.max(0, ctxData.sheet.speed - (c.scene?.movedFt ?? 0)) : 100_000, sensesOf(ctxData.sheet, play.state));
        if (r.ok) emit("board", { moved: true });
        return r.message;
      },
      moveNpc: async (name, target) => {
        if (!locationId) return "No map here.";
        const people = await db.select({ id: npcs.id, name: npcs.name }).from(npcs).where(and(eq(npcs.campaignId, c.id), eq(npcs.alive, true)));
        const n = name.trim().toLowerCase();
        const who = people.find((p) => p.name.toLowerCase() === n) ?? people.find((p) => p.name.toLowerCase().split(" ")[0] === n.split(" ")[0]);
        if (!who) return `Nobody called "${name}" is known. Add them with finish_turn.new_npcs first.`;
        const r = await moveNpcToward(c.id, locationId, who.id, target, people, play.build.name);
        if (r.ok) emit("board", { moved: true });
        return r.message;
      },
      enterLocation: async (args) => {
        // a place the hero only heard of becomes real the first time they arrive
        const arriveAt = async (id: string) => {
          const [l] = await db.select({ name: locations.name, baseData: locations.baseData }).from(locations).where(eq(locations.id, id));
          if (l && isStub(l)) { emit("status", { text: `Arriving at ${l.name}…` }); await expandStub(id); }
        };
        const from = locationId ? await locationCanon(locationId) : null;
        // known exit -> existing place?
        if (args.exit_label && from) {
          const [conn] = await db.select().from(locationConnections)
            .where(and(eq(locationConnections.fromLocationId, from.id), ilike(locationConnections.label, args.exit_label)));
          if (conn?.state && (conn.state as { blocked?: string }).blocked) return `BLOCKED: "${conn.label}" - ${(conn.state as { blocked?: string }).blocked}. The hero can't go this way right now.`;
          if (conn?.toLocationId) {
            await arriveAt(conn.toLocationId);
            arrivedVia = await backLabel(conn.toLocationId, from.id);
            boardFor(conn.toLocationId).catch(() => null);
            locationId = conn.toLocationId;
            const canon = await locationCanon(locationId);
            locationsEntered.push(locationId);
            emit("location", { id: locationId, name: canon?.name });
            return `The hero arrives at a KNOWN place. Describe it exactly as this canon says:\n${canon ? canonText(canon) : ""}`;
          }
        }
        // a place that already exists by name -> go there, never create a duplicate
        const known = await findLocationByName(c.id, args.new_place?.name);
        if (known && known.id !== from?.id) {
          await arriveAt(known.id);
          if (from) await linkPlaces(c.id, from.id, known.id, args.exit_label);
          if (from) arrivedVia = await backLabel(known.id, from.id);
          boardFor(known.id).catch(() => null);
          locationId = known.id;
          locationsEntered.push(known.id);
          const canon = await locationCanon(known.id);
          emit("location", { id: known.id, name: known.name });
          return `The hero returns to a KNOWN place. Describe it exactly as this canon says:\n${canon ? canonText(canon) : ""}`;
        }
        // a brand-new place
        emit("status", { text: "Discovering a new place..." });
        const hint = args.new_place?.hint ?? `The place beyond "${args.exit_label}"${from ? ` of ${from.name}` : ""}.`;
        const spec = await generateLocation(c.id, { name: args.new_place?.name, kind: args.new_place?.kind, hint, cameFrom: from ? `${from.name} via "${args.exit_label ?? "travel"}"` : undefined });
        const same = await findLocationByName(c.id, spec.name);
        if (same && same.id !== from?.id) {
          if (from) await linkPlaces(c.id, from.id, same.id, args.exit_label);
          if (from) arrivedVia = await backLabel(same.id, from.id);
          boardFor(same.id).catch(() => null);
          locationId = same.id;
          locationsEntered.push(same.id);
          const canon = await locationCanon(same.id);
          emit("location", { id: same.id, name: same.name });
          return `The hero arrives at a KNOWN place. Describe it exactly as this canon says:\n${canon ? canonText(canon) : ""}`;
        }
        const newId = await createLocation(c.id, spec, c.currentSessionNo, from ? { locationId: from.id, exitLabel: args.exit_label } : undefined);
        if (from) arrivedVia = await backLabel(newId, from.id);
        boardFor(newId).catch(() => null);
        locationId = newId;
        locationsEntered.push(newId);
        emit("location", { id: newId, name: spec.name });
        const canon = await locationCanon(newId);
        return `NEW place, now canon. Describe it from this (don't contradict it later):\n${canon ? canonText(canon) : ""}`;
      },
    };

    let arrivedVia: string | null = null;
    let narration = "";
    let finish: FinishPayload | null = null;
    let lastModel = "";
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      // after finish_turn was called, no more tools; in a fight the board does the fighting
      const tools = finish ? undefined : enc && (enc as Encounter).status === "active" ? DM_TOOLS.filter((t) => !FIGHT_LOCKED.has(t.function.name)) : DM_TOOLS;
      let roundText = "";
      let started = false;
      const res = await chatStream({ task: "dm", campaignId: c.id, messages, tools }, (delta) => {
        if (!started) {
          if (!delta.trim()) return; // skip leading whitespace of a round
          started = true;
          if (narration) emit("text", { text: "\n\n" }); // paragraph break between rounds
          delta = delta.trimStart();
        }
        roundText += delta;
        emit("text", { text: delta });
      });
      lastModel = res.model;
      if (roundText.trim()) narration += (narration ? "\n\n" : "") + roundText.trim();
      if (!res.toolCalls.length) break;

      messages.push({ role: "assistant", content: res.content || null, tool_calls: res.toolCalls });
      for (const call of res.toolCalls) {
        const result = await execute(call, toolCtx, (f) => { finish = f; });
        messages.push({ role: "tool", tool_call_id: call.id, content: result });
      }
      // finish_turn called and we have narration -> done
      if (finish && narration.trim()) break;
      if (finish && !narration.trim()) messages.push({ role: "user", content: "[Now write the narration for this turn. Do not call tools.]" });
    }

    if (!narration.trim()) {
      narration = "The moment hangs in the air. (The DM lost the thread - try again or rephrase your action.)";
      emit("text", { text: narration });
    }
    if (!finish) finish = await extractState(c.id, playerText, narration, rollEvents);

    // in a fight, a stunt on the hero's own turn costs their action
    const fight = enc as Encounter | null;
    if (fight && fightBefore && fight.status === "active" && current(fight)?.id === "hero" && rollEvents.some((r) => r.kind === "check")) {
      fight.budget.action = false;
      fight.heroDid.push(`tried: ${input.text.slice(0, 80)}`);
    }

    /* ---------------------------------------------- persist everything */
    const applied = await db.transaction(async (tx) => {
      let playerTurnId: string | null = null;
      if (input.kind === "player") {
        const [pt] = await tx.insert(turns).values({ campaignId: c.id, sessionId: session.id, actorUserId: userId, actorCharacterId: play.link.id, kind: "player", content: input.text, locationId: c.currentLocationId, createdAt: submittedAt }).returning({ id: turns.id });
        playerTurnId = pt!.id;
      }
      const [dt] = await tx.insert(turns).values({
        campaignId: c.id, sessionId: session.id, kind: "dm", content: narration, mood: finish!.mood, locationId,
        createdAt: new Date(Math.max(Date.now(), submittedAt.getTime() + 1)),
        stateDelta: { summary: finish!.summary, model: lastModel, rolls: rollEvents.map((r) => r.id), finish: finish as unknown as Record<string, unknown> },
      }).returning({ id: turns.id, createdAt: turns.createdAt });
      if (rollEvents.length) {
        await tx.insert(rolls).values(rollEvents.map((r) => ({
          id: r.id, campaignId: c.id, turnId: dt!.id,
          rollerType: (r.kind === "enemy-attack" || r.kind === "dice" ? "monster" : "pc") as "pc" | "monster",
          rollerId: r.kind === "enemy-attack" ? null : play.link.id,
          kind: r.kind, label: r.label.slice(0, 200), formula: r.formula, dice: r.dice, modifier: r.modifier, total: r.total,
          dc: r.dc ?? null, success: r.success ?? null, advantage: r.advantage ?? "none",
        })));
      }
      return { playerTurnId, dmTurnId: dt!.id, createdAt: dt!.createdAt };
    });

    const changes = await applyFinish(play, finish, locationId, session.number, applied.dmTurnId);
    if (fight) {
      if (fight.status === "lost") {
        // fallen with nobody to help: the death saves decide
        const d = resolveDying(fight);
        syncHeroOut(fight, play.state);
        if (d.rolls.length) {
          await db.insert(rolls).values(d.rolls.map((r) => ({ id: r.id, campaignId: c.id, turnId: applied.dmTurnId, rollerType: "pc" as const, rollerId: play.link.id, kind: r.kind, label: r.label, formula: r.formula, dice: r.dice, modifier: r.modifier, total: r.total, dc: r.dc ?? null, success: r.success ?? null, advantage: "none" as const })));
          for (const r of d.rolls) emit("roll", r);
        }
      }
      if (fight.status !== "active") changes.lines.push(...await finishFight(play, fight, applied.dmTurnId));
      // the DM told the start of the fight; the hero's own actions get told at the end of the round
      if (!fightBefore) { fight.narratedTo = fight.log.length; fight.heroDid = []; }
    }
    const known = await db.select({ id: npcs.id, name: npcs.name, at: npcs.currentLocationId }).from(npcs).where(eq(npcs.campaignId, c.id));
    const voice = segmentNarration(narration, known, finish.dialogue);
    // who the hero is talking with (they keep near the hero on the map while the talk goes on)
    const spoke = new Set(finish.dialogue.map((d) => d.speaker.trim().toLowerCase()));
    const talkingTo = known.filter((n) => n.at === locationId && (spoke.has(n.name.toLowerCase()) || [...spoke].some((x) => n.name.toLowerCase().split(" ")[0] === x.split(" ")[0]))).map((n) => n.id);
    await db.update(turns).set({ stateDelta: { summary: finish.summary, model: lastModel, rolls: rollEvents.map((r) => r.id), finish: finish as unknown as Record<string, unknown>, changes: changes.lines, voice } }).where(eq(turns.id, applied.dmTurnId));
    const minute = c.inGameTime.minute + (finish.minutes_passed ?? 0);
    await db.update(campaigns).set({
      currentLocationId: locationId, lastPlayedAt: new Date(),
      ...(fight ? {} : {
        scene: {
          foes: foes.some((f) => !f.down) ? foes : [],
          // who already spotted the hero here (forgotten when the hero goes somewhere else)
          noticed: locationId === c.scene?.noticedAt ? c.scene?.noticed ?? [] : [], noticedAt: locationId === c.scene?.noticedAt ? locationId : null,
          pendingEvent: null,
          talkingTo,
        },
      }),
      inGameTime: { day: c.inGameTime.day + Math.floor(minute / 1440), minute: minute % 1440 },
    }).where(eq(campaigns.id, c.id));
    if (fight) {
      // story damage/healing (damage_hero, heal_hero) goes into the fight too
      refreshHero(fight, play, deriveHeroSheet(play.build, play.state));
      await saveFight(c.id, play, fight, fightEnv, fightBoardId, fight.status === "active" ? c.scene?.movedFt ?? 0 : 0);
    }
    await saveHero(play);
    if (locationId && locationId !== c.currentLocationId) {
      syncTokens(c.id, locationId, { arrivedVia, foes }).catch((e) => console.warn("token sync failed:", (e as Error).message));
    }

    // pictures: the hero's and the DM's portraits once, a big moment when the DM marked one.
    // New faces are ready before the turn is shown (portraits of people met in this turn).
    const illustrate = finish.illustrate?.trim();
    const moment = illustrate && (await turnsSinceMoment(c.id)) >= 6 ? { campaignId: c.id, turnId: applied.dmTurnId, hint: illustrate } : undefined;
    await autoPaint({ campaignId: c.id, hero: play.hero.id, persona: c.dmPersonaId, moment });
    if (facesBusy(c.id)) {
      emit("status", { text: "Painting new faces…" });
      await facesReady(c.id);
    }

    // the wider world (villages, cities, side jobs) is sketched once, in the background
    void ensureGazetteer(c.id);

    emit("done", {
      turnId: applied.dmTurnId, playerTurnId: applied.playerTurnId, mood: finish.mood, locationId, changes,
      hero: { hp: play.state.hp, tempHp: play.state.tempHp, dead: !!play.state.dead, coinsCp: play.state.coinsCp, xp: play.state.xp ?? 0 },
    });

    // memory upkeep after the reply is complete (doesn't block the player)
    maybeSummarize(c.id).catch((e) => console.error("summary failed:", (e as Error).message))
      .finally(() => indexCampaign(c.id).catch((e) => console.warn("memory indexing failed:", (e as Error).message)));
  } finally {
    busy.delete(campaignId);
  }
}

async function execute(call: ToolCall, ctx: ToolContext, onFinish: (f: FinishPayload) => void): Promise<string> {
  const name = call.function.name;
  if (name === "finish_turn") {
    let raw: unknown = {};
    try { raw = JSON.parse(call.function.arguments || "{}"); } catch { /* fall through */ }
    const parsed = finishSchema.safeParse(raw);
    if (!parsed.success) return `ERROR: ${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}. Call finish_turn again with valid arguments.`;
    onFinish(parsed.data);
    return "Turn recorded.";
  }
  try {
    return await runTool(name, call.function.arguments, ctx);
  } catch (err) {
    if (err instanceof AiError) throw err;
    return `ERROR: ${(err as Error).message}`;
  }
}

/* --------------------------------------------- fallback state extraction */

const EXTRACT = `You read one turn of a D&D game and list what changed. Return ONE JSON object with these keys (use empty arrays / 0 when nothing changed; only include what the narration clearly states):
{ "mood": "calm|tavern|exploration|tense|combat|dungeon|boss|sad|triumphant|mystery", "summary": "one sentence",
  "world_events": [{ "target": "location|exit|npc", "name": "...", "change": "...", "reason": "..." }],
  "new_npcs": [{ "name", "role", "appearance", "personality", "attitude", "at" }],
  "npc_updates": [{ "name", "attitude_delta", "remembers", "status": "here|left|dead|joined_party|left_party" }],
  "quest_updates": [{ "title", "status": "active|completed|failed", "note" }],
  "facts": [{ "kind": "decision|promise|debt|secret|relationship|lore|lead", "text" }],
  "items_gained": [{ "name", "qty" }], "items_lost": [{ "name", "qty" }], "coins_delta_cp": 0, "xp": 0, "minutes_passed": 0 }`;

async function extractState(campaignId: string, action: string, narration: string, rollEvents: RollEvent[]): Promise<FinishPayload> {
  try {
    const res = await chat({
      task: "state", campaignId, json: true,
      messages: [
        { role: "system", content: EXTRACT },
        { role: "user", content: `PLAYER: ${action}\n\nROLLS: ${rollEvents.map((r) => `${r.label} ${r.total}${r.success === true ? " success" : r.success === false ? " fail" : ""}`).join("; ") || "none"}\n\nDM: ${narration}` },
      ],
    });
    const parsed = finishSchema.safeParse(parseJsonLoose(res.content));
    if (parsed.success) return parsed.data;
  } catch (e) {
    // the narration already reached the player; a failed extraction must not lose the turn
    console.error("state extraction failed:", (e as Error).message);
  }
  return finishSchema.parse({ mood: "exploration", summary: narration.slice(0, 160) });
}

/* ------------------------------------------------------ apply changes */

export interface AppliedChanges { lines: string[] }

async function findNpc(campaignId: string, name: string) {
  const [n] = await db.select().from(npcs).where(and(eq(npcs.campaignId, campaignId), ilike(npcs.name, name.trim())));
  if (n) return n;
  const first = name.trim().split(/\s+/)[0] ?? "";
  if (first.length < 3) return undefined;
  const [m] = await db.select().from(npcs).where(and(eq(npcs.campaignId, campaignId), ilike(npcs.name, `${first}%`)));
  return m;
}

async function applyFinish(play: NonNullable<Awaited<ReturnType<typeof loadPlay>>>, f: FinishPayload, locationId: string | null, sessionNo: number, turnId: string): Promise<AppliedChanges> {
  const c = play.campaign;
  const lines: string[] = [];

  for (const n of f.new_npcs) {
    if (await findNpc(c.id, n.name)) continue;
    const guessed = guessTraits(`${n.role ?? ""} ${n.appearance} ${n.personality}`);
    const voice = { ...pickVoice({ ...guessed, ...Object.fromEntries(Object.entries(n.voice ?? {}).filter(([, v]) => v)) }, `${c.id}:${n.name}`), sure: n.voice?.gender === "male" || n.voice?.gender === "female" };
    const [row] = await db.insert(npcs).values({
      campaignId: c.id, name: n.name.slice(0, 80), appearance: n.appearance.slice(0, 600), personality: `${n.role ? n.role + ". " : ""}${n.personality}`.slice(0, 600),
      attitude: Math.max(-5, Math.min(5, n.attitude ?? 0)), homeLocationId: locationId, currentLocationId: locationId, voiceId: formatSpec(voice),
    }).returning({ id: npcs.id });
    void autoPaint({ campaignId: c.id, npcs: [row!.id] });
    if (n.at?.trim()) placeHints.set(row!.id, n.at.trim());
    lines.push(`Met ${n.name}`);
  }

  for (const u of f.npc_updates) {
    const n = await findNpc(c.id, u.name);
    if (!n) continue;
    const set: Partial<typeof npcs.$inferInsert> = {};
    if (u.attitude_delta) set.attitude = Math.max(-5, Math.min(5, n.attitude + u.attitude_delta));
    if (u.status === "left") set.currentLocationId = null;
    if (u.status === "here") set.currentLocationId = locationId;
    if (u.status === "dead") set.alive = false;
    if (u.status === "joined_party") { set.isCompanion = true; set.currentLocationId = null; lines.push(`${n.name} joined you`); }
    if (u.status === "left_party") { set.isCompanion = false; set.currentLocationId = locationId; lines.push(`${n.name} left the party`); }
    if (Object.keys(set).length) await db.update(npcs).set(set).where(eq(npcs.id, n.id));
    if (u.remembers) await db.insert(npcMemories).values({ npcId: n.id, text: u.remembers.slice(0, 400), turnId });
    if (u.status === "dead") await recordWorldEvent(c.id, sessionNo, turnId, { target: "npc", id: n.id, change: "died", reason: u.remembers ?? "story" });
  }

  for (const ev of f.world_events) {
    if (ev.target === "location" && locationId) {
      await recordWorldEvent(c.id, sessionNo, turnId, { target: "location", id: locationId, change: ev.change, reason: ev.reason });
      lines.push(`Changed: ${ev.change}`);
    } else if (ev.target === "npc" && ev.name) {
      const n = await findNpc(c.id, ev.name);
      if (n) await recordWorldEvent(c.id, sessionNo, turnId, { target: "npc", id: n.id, change: ev.change, reason: ev.reason });
    } else if (ev.target === "exit" && locationId) {
      const [conn] = await db.select().from(locationConnections).where(and(eq(locationConnections.fromLocationId, locationId), ilike(locationConnections.label, `%${ev.name ?? ""}%`)));
      if (conn) {
        const opened = /open|unlock|clear|unblock|repair|discover|reveal|found/i.test(ev.change);
        const blocked = /block|lock|collaps|seal|bar|cave.?in|destroy/i.test(ev.change) && !opened;
        const st = { ...(conn.state as Record<string, unknown>), note: ev.change, ...(opened ? { blocked: undefined, discovered: true } : {}), ...(blocked ? { blocked: ev.change } : {}) };
        await db.update(locationConnections).set({ state: st }).where(eq(locationConnections.id, conn.id));
        await recordWorldEvent(c.id, sessionNo, turnId, { target: "exit", id: conn.id, change: ev.change, reason: ev.reason });
      } else if (locationId) {
        // a new way out that didn't exist yet (secret door found, hole blasted)
        const blocked = /block|lock|collaps|seal|bar|cave.?in|destroy/i.test(ev.change) && !/open|unlock|clear/i.test(ev.change);
        await db.insert(locationConnections).values({ campaignId: c.id, fromLocationId: locationId, label: (ev.name ?? ev.change).slice(0, 80), kind: "path", state: { discovered: true, note: ev.change, ...(blocked ? { blocked: ev.change } : {}) } });
        await recordWorldEvent(c.id, sessionNo, turnId, { target: "location", id: locationId, change: `New way: ${ev.name ?? ev.change}`, reason: ev.reason });
      }
    }
  }

  for (const q of f.quest_updates) {
    let [row] = await db.select().from(quests).where(and(eq(quests.campaignId, c.id), ilike(quests.title, q.title.trim())));
    if (!row) {
      [row] = await db.insert(quests).values({ campaignId: c.id, title: q.title.slice(0, 120), description: q.note.slice(0, 400), status: q.status }).returning();
      lines.push(`New quest: ${q.title}`);
    } else if (row.status !== q.status) {
      await db.update(quests).set({ status: q.status }).where(eq(quests.id, row.id));
      lines.push(row.status === "available" && q.status === "active" ? `Took on: ${row.title}` : `Quest ${q.status}: ${row.title}`);
      if (q.status === "completed") await db.insert(journalEntries).values({ campaignId: c.id, sessionNo, kind: "milestone", text: `Completed "${row.title}": ${q.note}` });
    }
    if (q.current_objective) {
      await db.update(quests).set({ isCurrentObjective: false }).where(eq(quests.campaignId, c.id));
      await db.update(quests).set({ isCurrentObjective: true }).where(eq(quests.id, row!.id));
    }
    await db.insert(questUpdates).values({ questId: row!.id, turnId, note: q.note.slice(0, 600), status: q.status });
  }

  for (const fact of f.facts) {
    const [dup] = await db.select({ id: facts.id }).from(facts).where(and(eq(facts.campaignId, c.id), ilike(facts.text, fact.text.trim())));
    if (!dup) await db.insert(facts).values({ campaignId: c.id, kind: fact.kind, text: fact.text.slice(0, 600), turnId });
  }

  // items, coins, xp -> hero state
  const s = play.state;
  for (const it of f.items_gained) {
    const index = srdItemIndex(it.name);
    const stack = s.inventory.find((i) => !i.slot && i.name.toLowerCase() === it.name.toLowerCase());
    if (stack) stack.qty += it.qty;
    else s.inventory.push({ id: randomUUID(), index, name: it.name.slice(0, 80), qty: it.qty, slot: null } satisfies InvItem);
    lines.push(`+ ${it.qty > 1 ? `${it.qty}x ` : ""}${it.name}`);
  }
  for (const it of f.items_lost) {
    let left = it.qty;
    const matches = s.inventory.filter((i) => i.name.toLowerCase() === it.name.toLowerCase() || i.name.toLowerCase().includes(it.name.toLowerCase()))
      .sort((a, b) => Number(!!a.slot) - Number(!!b.slot));
    for (const m of matches) {
      if (left <= 0) break;
      const take = Math.min(left, m.qty);
      m.qty -= take; left -= take;
    }
    if (matches.length) lines.push(`- ${it.qty > 1 ? `${it.qty}x ` : ""}${it.name}`);
    s.inventory = s.inventory.filter((i) => i.qty > 0);
  }
  if (f.coins_delta_cp) {
    s.coinsCp = Math.max(0, s.coinsCp + f.coins_delta_cp);
    lines.push(`${f.coins_delta_cp > 0 ? "+" : "-"}${fmtCoins(Math.abs(f.coins_delta_cp))}`);
  }
  if (f.xp && c.xpMode === "xp") {
    const beforeLvl = levelForXp(s.xp ?? 0);
    s.xp = (s.xp ?? 0) + f.xp;
    lines.push(`+${f.xp} XP`);
    if (levelForXp(s.xp) > beforeLvl && levelForXp(s.xp) > play.build.level) lines.push("Level up available!");
  }
  if (f.milestone && c.xpMode === "milestone" && play.build.level + (s.levelUps ?? 0) < 20) {
    s.levelUps = (s.levelUps ?? 0) + 1;
    lines.push("Milestone reached: level up available!");
  }
  return { lines };
}

export function fmtCoins(cp: number): string {
  const gp = Math.floor(cp / 100), sp = Math.floor((cp % 100) / 10), c = cp % 10;
  return [gp && `${gp} gp`, sp && `${sp} sp`, c && `${c} cp`].filter(Boolean).join(" ") || "0 cp";
}

export async function saveHero(play: NonNullable<Awaited<ReturnType<typeof loadPlay>>>) {
  const s = play.state;
  await db.update(characters).set({ state: s as unknown as Record<string, unknown>, updatedAt: new Date() }).where(eq(characters.id, play.hero.id));
  const sheet = deriveHeroSheet(play.build, s);
  await db.update(campaignCharacters).set({
    hp: s.hp, hpMax: sheet.hp.max, tempHp: s.tempHp, xp: s.xp ?? 0, gold: s.coinsCp,
    conditions: s.conditions ?? [], exhaustion: s.exhaustion ?? 0, deathSaves: s.deathSaves ?? { successes: 0, failures: 0 },
    hitDice: { die: sheet.hitDice.die, max: sheet.hitDice.count, used: s.hitDiceUsed ?? 0 },
    spellSlots: Object.fromEntries(Object.entries(sheet.spellcasting?.slots ?? {}).map(([l, n]) => [l, { max: n, used: s.slotsUsed?.[l] ?? 0 }])),
    updatedAt: new Date(),
  }).where(eq(campaignCharacters.id, play.link.id));
}

/* ------------------------------------------------------ out of character */

async function oocTurn(play: NonNullable<Awaited<ReturnType<typeof loadPlay>>>, userId: string, question: string, emit: Emit) {
  const c = play.campaign;
  const ctx = await buildContext(play, c.currentLocationId, structuredClone(c.scene?.foes ?? []), question);
  const history = await recentHistory(c.id);
  let answer = "";
  await chatStream({
    task: "dm", campaignId: c.id,
    messages: [
      { role: "system", content: "You are the Dungeon Master answering an OUT-OF-CHARACTER question from the player (rules, their hero, what they know, a recap). Be brief and helpful (max ~120 words). Don't advance the story, don't reveal secrets the hero doesn't know, don't roll dice." },
      { role: "system", content: ctx.state },
      ...history.slice(-6),
      { role: "user", content: question },
    ],
  }, (d) => { answer += d; emit("text", { text: d }); });
  const session = await currentSession(c.id, c.currentSessionNo);
  const now = Date.now();
  await db.insert(turns).values([
    { campaignId: c.id, sessionId: session.id, actorUserId: userId, kind: "ooc", content: question, createdAt: new Date(now - 1) },
    { campaignId: c.id, sessionId: session.id, kind: "ooc", content: answer.trim() || "...", stateDelta: { answer: true }, createdAt: new Date(now) },
  ]);
  emit("done", { ooc: true });
}

/* ------------------------------------------------------- rolling memory */

const SUMMARY = `You maintain the running memory of a D&D campaign for the DM. Merge the previous summary with the new events into ONE updated summary.
Keep: names, places, promises, debts, enemies made, items of note, open mysteries, the hero's choices and their consequences.
Drop: moment-to-moment detail, dice, flavour. Past tense, third person, plain prose. At most 350 words; compress the oldest parts the most.`;

export async function maybeSummarize(campaignId: string, force = false): Promise<boolean> {
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId));
  if (!c) return false;
  const [cnt] = await db.select({ n: sql<number>`count(*)::int` }).from(turns).where(and(eq(turns.campaignId, campaignId), eq(turns.kind, "dm")));
  const n = cnt?.n ?? 0;
  if (!force && n - c.summarizedTurns < SUMMARY_EVERY) return false;
  if (n <= c.summarizedTurns) return false;
  const dmRows = await db.select({ createdAt: turns.createdAt }).from(turns).where(and(eq(turns.campaignId, campaignId), eq(turns.kind, "dm"))).orderBy(asc(turns.createdAt)).offset(Math.max(0, c.summarizedTurns - 1)).limit(1);
  const since = c.summarizedTurns > 0 ? dmRows[0]?.createdAt : undefined;
  const rows = await db.select().from(turns)
    .where(since ? and(eq(turns.campaignId, campaignId), gt(turns.createdAt, since)) : eq(turns.campaignId, campaignId))
    .orderBy(asc(turns.createdAt));
  const story = rows.filter((t) => t.kind === "player" || t.kind === "dm").map((t) => `${t.kind === "player" ? "PLAYER" : "DM"}: ${t.content}`).join("\n").slice(-24000);
  if (!story) return false;
  const res = await chat({
    task: "summary", campaignId,
    messages: [
      { role: "system", content: SUMMARY },
      { role: "user", content: `PREVIOUS SUMMARY:\n${c.rollingSummary || "(none yet)"}\n\nNEW EVENTS:\n${story}` },
    ],
  });
  if (!res.content.trim()) return false;
  await db.update(campaigns).set({ rollingSummary: res.content.trim().slice(0, 4000), summarizedTurns: n }).where(eq(campaigns.id, campaignId));
  return true;
}

/** End the current session: recap in the journal, next session number. */
export async function endSession(campaignId: string): Promise<{ recap: string; next: number }> {
  await maybeSummarize(campaignId, true).catch(() => false);
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId));
  if (!c) throw new AiError("Campaign not found.", 404, "not_found");
  const session = await currentSession(c.id, c.currentSessionNo);
  const rows = await db.select().from(turns).where(and(eq(turns.campaignId, c.id), eq(turns.sessionId, session.id), eq(turns.kind, "dm"))).orderBy(asc(turns.createdAt));
  let recap = "Nothing much happened this session.";
  if (rows.length) {
    const res = await chat({
      task: "summary", campaignId: c.id,
      messages: [
        { role: "system", content: "Write a short 'Previously on...' recap (60-120 words, past tense, second person: 'you') of this game session for the player. Mention open threads at the end." },
        { role: "user", content: rows.map((r) => (r.stateDelta as { summary?: string } | null)?.summary || r.content.slice(0, 300)).join("\n") },
      ],
    });
    recap = res.content.trim() || recap;
  }
  await db.update(gameSessions).set({ endedAt: new Date(), recap }).where(eq(gameSessions.id, session.id));
  await db.insert(journalEntries).values({ campaignId: c.id, sessionNo: c.currentSessionNo, kind: "recap", text: recap });
  await db.update(campaigns).set({ currentSessionNo: c.currentSessionNo + 1 }).where(eq(campaigns.id, c.id));
  indexCampaign(c.id).catch(() => 0);
  return { recap, next: c.currentSessionNo + 1 };
}
