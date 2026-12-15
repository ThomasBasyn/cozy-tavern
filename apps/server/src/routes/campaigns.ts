import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, asc, desc, eq, inArray, lt, ne, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import {
  aiCalls, campaignCharacters, campaignMembers, campaigns, characters, dmPersonas, facts, houseRules, journalEntries,
  locations, npcs, quests, rolls, steeringNotes, turns,
} from "../db/schema.js";
import { requireAuth } from "../lib/auth.js";
import { AiError } from "../ai/openrouter.js";
import { buildSchema } from "../game/character.js";
import { deriveHeroSheet, type HeroState } from "../game/hero.js";
import { locationCanon } from "../game/world.js";
import { ancestry } from "../game/board.js";
import { endSession, isBusy, playTurn } from "../game/turn.js";
import { assetUrl } from "./art.js";
import { isPainting } from "../game/art.js";
import { displayBlocks } from "../ai/voice.js";
import { levelUpStatus } from "../game/level-up.js";

const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
  heroId: z.string().uuid(),
  settingPrompt: z.string().trim().min(10, "Describe the setting in a sentence or two").max(3000),
  tone: z.string().trim().max(200).default(""),
  contentRating: z.enum(["cozy", "standard", "mature"]).default("standard"),
  personaId: z.string().uuid().nullable().default(null),
  xpMode: z.enum(["xp", "milestone"]).default("milestone"),
  houseRules: z.array(z.string().trim().min(1).max(300)).max(20).default([]),
});

const updateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  tone: z.string().trim().max(200),
  contentRating: z.enum(["cozy", "standard", "mature"]),
  personaId: z.string().uuid().nullable(),
  status: z.enum(["active", "paused", "finished"]),
}).partial();

async function costOf(campaignIds: string[]): Promise<Record<string, number>> {
  if (!campaignIds.length) return {};
  const rows = await db.select({ id: aiCalls.campaignId, usd: sql<string>`coalesce(sum(${aiCalls.costUsd}), 0)` })
    .from(aiCalls).where(inArray(aiCalls.campaignId, campaignIds)).groupBy(aiCalls.campaignId);
  return Object.fromEntries(rows.map((r) => [r.id!, Number(r.usd)]));
}

/** Free the hero again (campaign deleted or finished). Progress stays with the hero. */
async function releaseHero(characterId: string, campaignId: string) {
  const [h] = await db.select().from(characters).where(eq(characters.id, characterId));
  if (!h) return;
  const s = h.state as unknown as HeroState;
  if (s.campaignId === campaignId) {
    s.campaignId = null;
    await db.update(characters).set({ state: s as unknown as Record<string, unknown> }).where(eq(characters.id, h.id));
  }
}

export async function campaignRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", requireAuth);

  const own = async (id: string, userId: string) => {
    if (!z.string().uuid().safeParse(id).success) return null;
    const [c] = await db.select().from(campaigns).where(and(eq(campaigns.id, id), eq(campaigns.ownerId, userId)));
    return c ?? null;
  };

  /** What the "new campaign" form needs. */
  app.get("/api/campaigns/options", async (req) => {
    const personas = await db.select().from(dmPersonas).orderBy(asc(dmPersonas.createdAt));
    const heroes = await db.select().from(characters)
      .where(and(eq(characters.ownerUserId, req.user!.id), eq(characters.kind, "hero"), eq(characters.archived, false)))
      .orderBy(desc(characters.updatedAt));
    return {
      personas: personas.map((p) => ({ id: p.id, name: p.name, style: p.stylePrompt, portrait: assetUrl(p.portraitAssetId) })),
      heroes: heroes.map((h) => {
        const s = h.state as unknown as HeroState;
        return { id: h.id, name: h.name, summary: h.summary, className: h.className, busy: !!s.campaignId, dead: !!s.dead, portrait: assetUrl(h.portraitAssetId) };
      }),
    };
  });

  app.get("/api/campaigns", async (req) => {
    const rows = await db.select().from(campaigns).where(eq(campaigns.ownerId, req.user!.id)).orderBy(desc(sql`coalesce(${campaigns.lastPlayedAt}, ${campaigns.createdAt})`));
    const ids = rows.map((r) => r.id);
    const links = ids.length ? await db.select().from(campaignCharacters).where(inArray(campaignCharacters.campaignId, ids)) : [];
    const heroIds = links.map((l) => l.characterId);
    const heroes = heroIds.length ? await db.select({ id: characters.id, name: characters.name, className: characters.className, summary: characters.summary, portrait: characters.portraitAssetId }).from(characters).where(inArray(characters.id, heroIds)) : [];
    const locIds = rows.map((r) => r.currentLocationId).filter(Boolean) as string[];
    const locs = locIds.length ? await db.select({ id: locations.id, name: locations.name }).from(locations).where(inArray(locations.id, locIds)) : [];
    const counts = ids.length ? await db.select({ id: turns.campaignId, n: sql<number>`count(*)::int` }).from(turns).where(and(inArray(turns.campaignId, ids), eq(turns.kind, "dm"))).groupBy(turns.campaignId) : [];
    const cost = await costOf(ids);
    return rows.map((c) => {
      const link = links.find((l) => l.campaignId === c.id);
      const hero = heroes.find((h) => h.id === link?.characterId);
      return {
        id: c.id, name: c.name, status: c.status, contentRating: c.contentRating, session: c.currentSessionNo,
        lastPlayedAt: c.lastPlayedAt, createdAt: c.createdAt, location: locs.find((l) => l.id === c.currentLocationId)?.name ?? null,
        hero: hero ? { id: hero.id, name: hero.name, className: hero.className, summary: hero.summary, hp: link!.hp, hpMax: link!.hpMax, portrait: assetUrl(hero.portrait) } : null,
        turns: counts.find((x) => x.id === c.id)?.n ?? 0, costUsd: cost[c.id] ?? 0,
      };
    });
  });

  app.post("/api/campaigns", async (req, reply) => {
    const body = createSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: body.error.issues[0]?.message ?? "Invalid campaign" });
    const d = body.data;
    const [hero] = await db.select().from(characters).where(and(eq(characters.id, d.heroId), eq(characters.ownerUserId, req.user!.id), eq(characters.kind, "hero")));
    if (!hero) return reply.code(404).send({ error: "Hero not found" });
    const state = hero.state as unknown as HeroState;
    if (state.dead) return reply.code(409).send({ error: `${hero.name} has died and can't adventure again.` });
    if (state.campaignId) {
      const [other] = await db.select({ id: campaigns.id, status: campaigns.status, name: campaigns.name }).from(campaigns).where(eq(campaigns.id, state.campaignId));
      if (other && other.status !== "finished") return reply.code(409).send({ error: `${hero.name} is already adventuring in "${other.name}". A hero can only be in one campaign at a time.` });
    }
    if (d.personaId) {
      const [p] = await db.select({ id: dmPersonas.id }).from(dmPersonas).where(eq(dmPersonas.id, d.personaId));
      if (!p) return reply.code(400).send({ error: "Unknown DM personality" });
    }

    const build = buildSchema.parse(hero.build);
    const sheet = deriveHeroSheet(build, state);
    const id = await db.transaction(async (tx) => {
      const [c] = await tx.insert(campaigns).values({
        ownerId: req.user!.id, name: d.name, settingPrompt: d.settingPrompt, tone: d.tone || null, contentRating: d.contentRating,
        dmPersonaId: d.personaId, xpMode: d.xpMode,
      }).returning({ id: campaigns.id });
      await tx.insert(campaignMembers).values({ campaignId: c!.id, userId: req.user!.id, role: "owner" });
      await tx.insert(campaignCharacters).values({
        campaignId: c!.id, characterId: hero.id, userId: req.user!.id, level: build.level,
        hp: state.hp, hpMax: sheet.hp.max, tempHp: state.tempHp, gold: state.coinsCp,
        hitDice: { die: sheet.hitDice.die, max: sheet.hitDice.count, used: state.hitDiceUsed ?? 0 },
      });
      if (d.houseRules.length) await tx.insert(houseRules).values(d.houseRules.map((text, i) => ({ campaignId: c!.id, text, sortOrder: i })));
      const next: HeroState = {
        ...state, campaignId: c!.id, conditions: state.conditions ?? [], deathSaves: state.deathSaves ?? { successes: 0, failures: 0 },
        xp: state.xp ?? 0, slotsUsed: state.slotsUsed ?? {}, hitDiceUsed: state.hitDiceUsed ?? 0, exhaustion: state.exhaustion ?? 0,
      };
      await tx.update(characters).set({ state: next as unknown as Record<string, unknown> }).where(eq(characters.id, hero.id));
      return c!.id;
    });
    return { id };
  });

  /** Everything the play screen needs except the turn history. */
  app.get<{ Params: { id: string } }>("/api/campaigns/:id", async (req, reply) => {
    const c = await own(req.params.id, req.user!.id);
    if (!c) return reply.code(404).send({ error: "Campaign not found" });
    const [link] = await db.select().from(campaignCharacters).where(eq(campaignCharacters.campaignId, c.id)).limit(1);
    const [hero] = link ? await db.select().from(characters).where(eq(characters.id, link.characterId)) : [];
    const build = hero ? buildSchema.parse(hero.build) : null;
    const state = hero ? hero.state as unknown as HeroState : null;
    const canon = c.currentLocationId ? await locationCanon(c.currentLocationId) : null;
    const [persona] = c.dmPersonaId ? await db.select().from(dmPersonas).where(eq(dmPersonas.id, c.dmPersonaId)) : [];
    const qs = await db.select().from(quests).where(eq(quests.campaignId, c.id)).orderBy(asc(quests.createdAt));
    const fs = await db.select().from(facts).where(and(eq(facts.campaignId, c.id), ne(facts.kind, "secret"))).orderBy(desc(facts.createdAt)).limit(40);
    const journal = await db.select().from(journalEntries).where(eq(journalEntries.campaignId, c.id)).orderBy(desc(journalEntries.createdAt)).limit(40);
    const metNpcs = await db.select().from(npcs).where(eq(npcs.campaignId, c.id)).orderBy(desc(npcs.updatedAt)).limit(60);
    const placeRows = await db.select({ id: locations.id, name: locations.name, kind: locations.kind, baseData: locations.baseData }).from(locations).where(eq(locations.campaignId, c.id)).orderBy(asc(locations.createdAt));
    const places = placeRows.map((p) => {
      const b = p.baseData as { stub?: boolean; where?: string; rumour?: string; scale?: string };
      return { id: p.id, name: p.name, kind: p.kind, heardOf: b.stub === true, where: b.where ?? "", rumour: b.rumour ?? "", big: b.scale === "region" || b.scale === "world" };
    });
    const placeName = new Map(places.map((p) => [p.id, p.name]));
    const around = c.currentLocationId ? (await ancestry(c.currentLocationId)).map((l) => l.id) : [];
    const rules = await db.select().from(houseRules).where(eq(houseRules.campaignId, c.id)).orderBy(asc(houseRules.sortOrder));
    const steer = await db.select().from(steeringNotes).where(and(eq(steeringNotes.campaignId, c.id), eq(steeringNotes.active, true))).orderBy(asc(steeringNotes.createdAt));
    const [started] = await db.select({ id: turns.id }).from(turns).where(eq(turns.campaignId, c.id)).limit(1);
    const cost = await costOf([c.id]);
    return {
      id: c.id, name: c.name, status: c.status, settingPrompt: c.settingPrompt, tone: c.tone ?? "", contentRating: c.contentRating,
      xpMode: c.xpMode, session: c.currentSessionNo, inGameTime: c.inGameTime, started: !!started, busy: isBusy(c.id),
      persona: persona ? { id: persona.id, name: persona.name, portrait: assetUrl(persona.portraitAssetId), portraitPending: isPainting(`dm:${persona.id}`) } : null,
      costUsd: cost[c.id] ?? 0,
      hero: hero && build && state ? { id: hero.id, name: build.name, build, state, sheet: deriveHeroSheet(build, state), levelUp: levelUpStatus(build, state, c.xpMode as "xp" | "milestone"), portrait: assetUrl(hero.portraitAssetId), portraitPending: isPainting(`hero:${hero.id}`) } : null,
      location: canon ? {
        id: canon.id, name: canon.name, kind: canon.kind, description: canon.description, ambience: canon.ambience, pointsOfInterest: canon.pointsOfInterest, exits: canon.exits,
        npcs: canon.npcs.map((n) => ({ id: n.id, name: n.name, appearance: n.appearance, attitude: n.attitude, portrait: assetUrl(n.portraitAssetId), portraitPending: isPainting(`npc:${n.id}`) })),
        changes: canon.changes, image: assetUrl(canon.imageAssetId), imagePending: isPainting(`place:${canon.id}`),
      } : null,
      foes: (c.scene?.foes ?? []).filter((f) => !f.down),
      quests: qs.map((q) => ({
        id: q.id, title: q.title, description: q.description, status: q.status, current: q.isCurrentObjective,
        giver: q.giver ?? null, reward: q.reward ?? null, placeId: q.locationId ?? null, place: q.locationId ? placeName.get(q.locationId) ?? null : null,
      })),
      facts: fs.map((f) => ({ id: f.id, kind: f.kind, text: f.text })),
      journal: journal.map((j) => ({ id: j.id, kind: j.kind, session: j.sessionNo, text: j.text, at: j.createdAt })),
      npcs: metNpcs.map((n) => ({ id: n.id, name: n.name, appearance: n.appearance, attitude: n.attitude, alive: n.alive, companion: n.isCompanion, here: n.currentLocationId === c.currentLocationId, voice: n.voiceId, portrait: assetUrl(n.portraitAssetId) })),
      places,
      /** the place the hero is in and everything around it (building -> town -> region) */
      around,
      houseRules: rules.map((r) => ({ id: r.id, text: r.text, active: r.active })),
      steering: steer.map((s) => ({ id: s.id, text: s.text })),
    };
  });

  /** Story history, newest page first (pass ?before=<iso date> for older pages). */
  app.get<{ Params: { id: string }; Querystring: { before?: string; limit?: string } }>("/api/campaigns/:id/turns", async (req, reply) => {
    const c = await own(req.params.id, req.user!.id);
    if (!c) return reply.code(404).send({ error: "Campaign not found" });
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 40) || 40));
    const before = req.query.before ? new Date(req.query.before) : null;
    const rows = await db.select().from(turns)
      .where(before && !Number.isNaN(before.getTime()) ? and(eq(turns.campaignId, c.id), lt(turns.createdAt, before)) : eq(turns.campaignId, c.id))
      .orderBy(desc(turns.createdAt)).limit(limit + 1);
    const more = rows.length > limit;
    const page = rows.slice(0, limit).reverse();
    const ids = page.map((t) => t.id);
    const rs = ids.length ? await db.select().from(rolls).where(inArray(rolls.turnId, ids)).orderBy(asc(rolls.createdAt)) : [];
    const people = await db.select({ id: npcs.id, name: npcs.name, portrait: npcs.portraitAssetId }).from(npcs).where(eq(npcs.campaignId, c.id));
    const speakers = people.map((n) => ({ id: n.id, name: n.name }));
    const blocksOf = (t: typeof page[number]) => {
      if (t.kind !== "dm") return [];
      const hints = ((t.stateDelta as { finish?: { dialogue?: { speaker: string; first_words: string }[] } } | null)?.finish?.dialogue) ?? [];
      return displayBlocks(t.content, speakers, hints).map((b) => ({
        speaker: b.speaker ? { id: b.speaker.id, name: b.speaker.name, portrait: people.find((n) => n.id === b.speaker!.id)?.portrait ? `/api/assets/${people.find((n) => n.id === b.speaker!.id)!.portrait}` : null } : null,
        unknown: !!b.unknown, parts: b.parts,
      }));
    };
    return {
      more,
      turns: page.map((t) => ({
        id: t.id, kind: t.kind, content: t.content, mood: t.mood, at: t.createdAt, blocks: blocksOf(t),
        ooc: t.kind === "ooc", oocAnswer: t.kind === "ooc" && !!(t.stateDelta as { answer?: boolean } | null)?.answer,
        changes: ((t.stateDelta as { changes?: string[] } | null)?.changes) ?? [],
        image: assetUrl((t.stateDelta as { image?: string } | null)?.image),
        imagePending: !!(t.stateDelta as { imagePending?: boolean } | null)?.imagePending && isPainting(`turn:${t.id}`),
        rolls: rs.filter((r) => r.turnId === t.id).map((r) => ({ id: r.id, kind: r.kind, label: r.label, formula: r.formula, dice: r.dice, modifier: r.modifier, total: r.total, dc: r.dc, success: r.success, advantage: r.advantage })),
      })),
    };
  });

  /** Play a turn. Server-Sent Events over POST: status, text, roll, hero, foes, location, done | error. */
  app.post<{ Params: { id: string } }>("/api/campaigns/:id/turn", async (req, reply) => {
    const body = z.object({ kind: z.enum(["start", "player", "ooc", "event"]), text: z.string().trim().max(2000).default("") }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid turn" });
    if ((body.data.kind === "player" || body.data.kind === "ooc") && !body.data.text) return reply.code(400).send({ error: "Say what you do." });
    const c = await own(req.params.id, req.user!.id);
    if (!c) return reply.code(404).send({ error: "Campaign not found" });
    if (isBusy(c.id)) return reply.code(409).send({ error: "The DM is still answering the previous turn." });

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    let open = true;
    req.raw.on("close", () => { open = false; });
    // the turn keeps running and is saved even if the browser disconnects
    const send = (event: string, data: unknown) => { if (open) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
    const ping = setInterval(() => { if (open) res.write(": ping\n\n"); }, 15000);
    try {
      await playTurn(c.id, req.user!.id, { kind: body.data.kind, text: body.data.text }, send);
    } catch (err) {
      const e = err instanceof AiError ? err : new AiError((err as Error).message, 500, "error");
      if (!(err instanceof AiError)) req.log.error(err);
      send("error", { error: e.message, code: e.code });
    } finally {
      clearInterval(ping);
      if (open) res.end();
    }
  });

  app.put<{ Params: { id: string } }>("/api/campaigns/:id", async (req, reply) => {
    const body = updateSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: body.error.issues[0]?.message ?? "Invalid update" });
    const c = await own(req.params.id, req.user!.id);
    if (!c) return reply.code(404).send({ error: "Campaign not found" });
    // reopening a finished campaign takes the hero back, if they're free
    if (body.data.status && body.data.status !== "finished" && c.status === "finished") {
      const [link] = await db.select().from(campaignCharacters).where(eq(campaignCharacters.campaignId, c.id)).limit(1);
      const [h] = link ? await db.select().from(characters).where(eq(characters.id, link.characterId)) : [];
      if (h) {
        const st = h.state as unknown as HeroState;
        if (st.campaignId && st.campaignId !== c.id) {
          const [other] = await db.select({ status: campaigns.status, name: campaigns.name }).from(campaigns).where(eq(campaigns.id, st.campaignId));
          if (other && other.status !== "finished") return reply.code(409).send({ error: `${h.name} is adventuring in "${other.name}" now. Finish that campaign first.` });
        }
        st.campaignId = c.id;
        await db.update(characters).set({ state: st as unknown as Record<string, unknown> }).where(eq(characters.id, h.id));
      }
    }
    const { personaId, tone, ...rest } = body.data;
    await db.update(campaigns).set({
      ...rest, ...(tone !== undefined ? { tone: tone || null } : {}), ...(personaId !== undefined ? { dmPersonaId: personaId } : {}),
    }).where(eq(campaigns.id, c.id));
    if (body.data.status === "finished") {
      const [link] = await db.select().from(campaignCharacters).where(eq(campaignCharacters.campaignId, c.id)).limit(1);
      if (link) await releaseHero(link.characterId, c.id);
    }
    return { ok: true };
  });

  app.put<{ Params: { id: string } }>("/api/campaigns/:id/house-rules", async (req, reply) => {
    const body = z.object({ rules: z.array(z.string().trim().min(1).max(300)).max(20) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid house rules" });
    const c = await own(req.params.id, req.user!.id);
    if (!c) return reply.code(404).send({ error: "Campaign not found" });
    await db.transaction(async (tx) => {
      await tx.delete(houseRules).where(eq(houseRules.campaignId, c.id));
      if (body.data.rules.length) await tx.insert(houseRules).values(body.data.rules.map((text, i) => ({ campaignId: c.id, text, sortOrder: i })));
    });
    return { ok: true };
  });

  /** Steering: wishes for the story the DM weaves in ("more intrigue", "Mira should return"). */
  app.post<{ Params: { id: string } }>("/api/campaigns/:id/steer", async (req, reply) => {
    const body = z.object({ text: z.string().trim().min(2).max(300) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Write a short wish (2-300 characters)." });
    const c = await own(req.params.id, req.user!.id);
    if (!c) return reply.code(404).send({ error: "Campaign not found" });
    const active = await db.select({ id: steeringNotes.id }).from(steeringNotes).where(and(eq(steeringNotes.campaignId, c.id), eq(steeringNotes.active, true)));
    if (active.length >= 8) return reply.code(400).send({ error: "At most 8 active wishes. Remove one first." });
    const [n] = await db.insert(steeringNotes).values({ campaignId: c.id, text: body.data.text }).returning();
    return { id: n!.id, text: n!.text };
  });

  app.delete<{ Params: { id: string; noteId: string } }>("/api/campaigns/:id/steer/:noteId", async (req, reply) => {
    const c = await own(req.params.id, req.user!.id);
    if (!c || !z.string().uuid().safeParse(req.params.noteId).success) return reply.code(404).send({ error: "Not found" });
    await db.update(steeringNotes).set({ active: false }).where(and(eq(steeringNotes.id, req.params.noteId), eq(steeringNotes.campaignId, c.id)));
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/campaigns/:id/end-session", async (req, reply) => {
    const c = await own(req.params.id, req.user!.id);
    if (!c) return reply.code(404).send({ error: "Campaign not found" });
    if (isBusy(c.id)) return reply.code(409).send({ error: "Wait until the DM has finished." });
    try {
      return await endSession(c.id);
    } catch (err) {
      const e = err instanceof AiError ? err : new AiError((err as Error).message, 500, "error");
      return reply.code(e.status >= 400 && e.status < 600 ? e.status : 500).send({ error: e.message });
    }
  });

  /** Permanent delete (typed confirmation in the UI). The hero survives and keeps what they gained. */
  app.delete<{ Params: { id: string } }>("/api/campaigns/:id", async (req, reply) => {
    const body = z.object({ confirm: z.literal(true) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Deleting a campaign needs confirmation" });
    const c = await own(req.params.id, req.user!.id);
    if (!c) return reply.code(404).send({ error: "Campaign not found" });
    if (isBusy(c.id)) return reply.code(409).send({ error: "Wait until the DM has finished." });
    const links = await db.select().from(campaignCharacters).where(eq(campaignCharacters.campaignId, c.id));
    await db.transaction(async (tx) => {
      await tx.update(campaigns).set({ currentLocationId: null }).where(eq(campaigns.id, c.id));
      await tx.delete(campaigns).where(eq(campaigns.id, c.id));
    });
    for (const l of links) await releaseHero(l.characterId, c.id);
    return { ok: true };
  });
}
