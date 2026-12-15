import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, eq, inArray } from "drizzle-orm";
import { idx } from "@cozytavern/board";
import { db } from "../db/client.js";
import { boards, campaignCharacters, campaigns, characters, locations, npcs } from "../db/schema.js";
import { requireAuth } from "../lib/auth.js";
import { AiError } from "../ai/openrouter.js";
import { buildSchema } from "../game/character.js";
import { deriveHeroSheet, type HeroState } from "../game/hero.js";
import { isBusy } from "../game/turn.js";
import {
  ancestry, boardFor, ensureParent, stepNpcs, exploreFrom, heroMarkerOn, moveHero, moveSchema, scaleOfLocation, sensesOf, syncTokens,
  type BoardState, type TokenInfo,
} from "../game/board.js";
import { loadPlay, tryLock, unlock } from "../game/turn.js";
import { combatView, encounterOf, fightEnv, refreshHero, saveFight, tokensOf } from "../game/combat/service.js";
import { heroAct, syncHeroOut, up } from "../game/combat/engine.js";
import { assetUrl } from "./art.js";
import { noticeEvent, walkWatched, watchersOn } from "../game/notice.js";
import type { RollEvent } from "../game/dm-tools.js";

const uuid = z.string().uuid();
const zooming = new Map<string, Promise<string | null>>();

const ticked = new Map<string, number>();

export async function boardRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", requireAuth);

  const load = async (id: string, userId: string) => {
    if (!uuid.safeParse(id).success) return null;
    const [c] = await db.select().from(campaigns).where(and(eq(campaigns.id, id), eq(campaigns.ownerId, userId)));
    if (!c) return null;
    const [link] = await db.select().from(campaignCharacters).where(eq(campaignCharacters.campaignId, c.id)).limit(1);
    const [hero] = link ? await db.select().from(characters).where(eq(characters.id, link.characterId)) : [];
    if (!hero) return null;
    const build = buildSchema.parse(hero.build);
    const state = hero.state as unknown as HeroState;
    return { c, hero, build, state, sheet: deriveHeroSheet(build, state) };
  };

  /** The board to show: the hero's current place, or any place they zoomed to. */
  app.get<{ Params: { id: string }; Querystring: { location?: string } }>("/api/campaigns/:id/board", async (req, reply) => {
    const p = await load(req.params.id, req.user!.id);
    if (!p) return reply.code(404).send({ error: "Campaign not found" });
    const { c, build, state, sheet, hero: heroRow } = p;
    const current = c.currentLocationId;
    if (!current) return { status: "none" };
    const target = req.query.location && uuid.safeParse(req.query.location).success ? req.query.location : current;
    const [loc] = await db.select().from(locations).where(and(eq(locations.id, target), eq(locations.campaignId, c.id)));
    if (!loc) return reply.code(404).send({ error: "Place not found" });

    const heroHere = target === current;
    const enc = encounterOf(c);
    const fighting = !!enc && heroHere && enc.locationId === target;
    let b = heroHere && !fighting ? await boardFor(target).then((x) => (x ? syncTokens(c.id, target, { foes: c.scene?.foes ?? [] }) : null)) : await boardFor(target);
    if (!b) return { status: "drawing", location: { id: loc.id, name: loc.name } };

    const board = b.board;
    const senses = sensesOf(sheet, state);
    let visible: Set<number> | null = null;
    let st: BoardState = b.state;
    if (heroHere && st.tokens.hero) {
      const r = exploreFrom(board, st, st.tokens.hero, senses);
      if (r.state.explored !== st.explored) {
        await db.update(boards).set({ currentGrid: r.state as unknown as Record<string, unknown> }).where(eq(boards.id, b.id));
      }
      st = r.state;
      visible = r.visible;
    }

    // tokens: on the hero's board everyone in sight; elsewhere only where the hero is
    const tokens: (TokenInfo & Record<string, unknown>)[] = [];
    const chain = await ancestry(current);
    let combat: ReturnType<typeof combatView> | null = null;
    if (fighting && enc) {
      const play = await loadPlay(c.id);
      const fe = play ? await fightEnv(play, sheet, target, enc) : null;
      if (play && fe) {
        refreshHero(enc, play, sheet);
        combat = combatView(fe.env, enc, play, sheet);
        const ids = Object.values(enc.cs).map((x) => x.npcId).filter((x): x is string => !!x);
        const pics = ids.length ? await db.select({ id: npcs.id, p: npcs.portraitAssetId }).from(npcs).where(inArray(npcs.id, ids)) : [];
        tokens.push(...tokensOf(enc, fe.env, visible, { hero: assetUrl(heroRow?.portraitAssetId), ...Object.fromEntries(pics.map((x) => [x.id, assetUrl(x.p)])) }));
        // bystanders who aren't in the fight
        const others = Object.keys(st.tokens).filter((k) => k !== "hero" && !enc.cs[k] && uuid.safeParse(k).success);
        const people = others.length ? await db.select({ id: npcs.id, name: npcs.name, portrait: npcs.portraitAssetId }).from(npcs).where(inArray(npcs.id, others)) : [];
        for (const n of people) {
          const s = st.tokens[n.id]!;
          if (!visible || visible.has(idx(board, s.x, s.y))) tokens.push({ id: n.id, kind: "npc", name: n.name, x: s.x, y: s.y, side: "neutral", portrait: assetUrl(n.portrait) });
        }
      }
    } else if (heroHere) {
      const ids = Object.keys(st.tokens).filter((k) => k !== "hero");
      const people = ids.length ? await db.select({ id: npcs.id, name: npcs.name, attitude: npcs.attitude, portrait: npcs.portraitAssetId, companion: npcs.isCompanion }).from(npcs).where(inArray(npcs.id, ids.filter((x) => uuid.safeParse(x).success))) : [];
      const foes = (c.scene?.foes ?? []).filter((f) => !f.down);
      for (const [id, s] of Object.entries(st.tokens)) {
        const seen = !visible || visible.has(idx(board, s.x, s.y));
        if (id === "hero") tokens.push({ id, kind: "hero", name: build.name, x: s.x, y: s.y, hp: state.hp, hpMax: sheet.hp.max, portrait: assetUrl(heroRow?.portraitAssetId) });
        else if (seen) {
          const n = people.find((x) => x.id === id);
          const f = foes.find((x) => x.id === id);
          if (n) tokens.push({ id, kind: "npc", name: n.name, x: s.x, y: s.y, portrait: assetUrl(n.portrait) });
          else if (f) tokens.push({ id, kind: "foe", name: f.name, x: s.x, y: s.y, hp: f.hp, hpMax: f.hpMax });
        }
      }
    } else {
      const m = await heroMarkerOn(board, chain);
      if (m) tokens.push({ id: "hero", kind: "hero", name: build.name, x: m.x, y: m.y, portrait: assetUrl(heroRow?.portraitAssetId) });
    }

    const parent = loc.parentLocationId ? (await db.select({ id: locations.id, name: locations.name }).from(locations).where(eq(locations.id, loc.parentLocationId)))[0] ?? null : null;
    const scale = scaleOfLocation(loc);
    const linkIds = [...new Set([...board.objects.map((o) => o.link), ...board.places.map((x) => x.link)].filter(Boolean) as string[])];
    const links = linkIds.length ? await db.select({ id: locations.id, name: locations.name }).from(locations).where(inArray(locations.id, linkIds)) : [];

    return {
      status: "ready",
      location: { id: loc.id, name: loc.name, kind: loc.kind, scale },
      current: { id: current, onPath: chain.map((x) => x.id) },
      board,
      version: b.version,
      explored: heroHere ? st.explored : null,
      senses,
      heroHere,
      tokens,
      parent,
      canZoomOut: !!parent || scale !== "world",
      links,
      movement: combat
        ? { speedFt: combat.budget.speedFt, usedFt: combat.budget.movedFt, inFight: true }
        : (c.scene?.foes ?? []).some((f) => !f.down)
          ? { speedFt: sheet.speed, usedFt: c.scene?.movedFt ?? 0, inFight: true }
          : { speedFt: sheet.speed, usedFt: 0, inFight: false, free: true },
      combat,
      busy: isBusy(c.id),
    };
  });

  /** Zoom out: the place one level up (made the first time, which takes a moment). */
  app.post<{ Params: { id: string } }>("/api/campaigns/:id/board/zoom-out", async (req, reply) => {
    const body = z.object({ from: z.string().uuid() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid request" });
    const p = await load(req.params.id, req.user!.id);
    if (!p) return reply.code(404).send({ error: "Campaign not found" });
    const [loc] = await db.select().from(locations).where(and(eq(locations.id, body.data.from), eq(locations.campaignId, p.c.id)));
    if (!loc) return reply.code(404).send({ error: "Place not found" });
    if (scaleOfLocation(loc) === "world" && !loc.parentLocationId) return reply.code(400).send({ error: "This is the whole world." });
    try {
      let job = zooming.get(loc.id);
      if (!job) { job = ensureParent(p.c.id, loc.id).finally(() => zooming.delete(loc.id)); zooming.set(loc.id, job); }
      const parentId = await job;
      if (!parentId) return reply.code(400).send({ error: "There is nothing bigger to show." });
      boardFor(parentId).catch(() => null); // start drawing right away
      return { locationId: parentId };
    } catch (e) {
      const err = e instanceof AiError ? e : new AiError((e as Error).message, 500, "error");
      return reply.code(err.status >= 400 && err.status < 600 ? err.status : 500).send({ error: err.message });
    }
  });

  /** Time passes on the map: people go about their business (the page asks every few seconds while you look). */
  app.post<{ Params: { id: string } }>("/api/campaigns/:id/board/tick", async (req, reply) => {
    const p = await load(req.params.id, req.user!.id);
    if (!p) return reply.code(404).send({ error: "Campaign not found" });
    const locId = p.c.currentLocationId;
    if (!locId || isBusy(p.c.id) || encounterOf(p.c) || (p.c.scene?.foes ?? []).some((f) => !f.down)) return { paths: {} };
    const last = ticked.get(p.c.id) ?? 0;
    if (Date.now() - last < 4000) return { paths: {} };
    ticked.set(p.c.id, Date.now());
    if (!tryLock(p.c.id)) return { paths: {} };
    try {
      const life = await stepNpcs(p.c.id, locId, p.c.scene?.talkingTo ?? [], { idle: true });
      return { paths: life.paths };
    } finally {
      unlock(p.c.id);
    }
  });

  /** Move the hero on their current board, within the movement they have left this turn. */
  app.post<{ Params: { id: string } }>("/api/campaigns/:id/board/move", async (req, reply) => {
    const body = moveSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid square" });
    const p = await load(req.params.id, req.user!.id);
    if (!p) return reply.code(404).send({ error: "Campaign not found" });
    if (isBusy(p.c.id)) return reply.code(409).send({ error: "Wait until the DM has finished." });
    if (!p.c.currentLocationId) return reply.code(400).send({ error: "No map yet." });
    if (p.state.dead || p.state.hp <= 0) return reply.code(409).send({ error: "Your hero can't move right now." });
    // in a fight, moving is part of your turn (opportunity attacks and all)
    const enc = encounterOf(p.c);
    if (enc && enc.locationId === p.c.currentLocationId) {
      if (!tryLock(p.c.id)) return reply.code(409).send({ error: "Wait a moment." });
      try {
        const play = await loadPlay(p.c.id);
        const fe = play ? await fightEnv(play, p.sheet, enc.locationId, enc) : null;
        if (!play || !fe) return reply.code(400).send({ error: "No map yet." });
        refreshHero(enc, play, p.sheet);
        const err = heroAct(fe.env, enc, { type: "move", x: body.data.x, y: body.data.y });
        if (err) return reply.code(400).send({ error: err });
        syncHeroOut(enc, play.state);
        await db.update(characters).set({ state: play.state as unknown as Record<string, unknown> }).where(eq(characters.id, play.hero.id));
        await saveFight(p.c.id, play, enc, fe.env, fe.b.id, 0);
        const [row] = await db.select().from(boards).where(eq(boards.id, fe.b.id));
        return {
          ok: true, path: [], usedFt: enc.budget.movedFt, speedFt: enc.budget.speedFt,
          explored: (row?.currentGrid as unknown as BoardState | undefined)?.explored ?? "",
          combat: combatView(fe.env, enc, play, p.sheet), ended: enc.status !== "active" || !up(enc.cs.hero!),
        };
      } finally { unlock(p.c.id); }
    }
    // outside fights you walk where you like; only people hostile to you can stop you
    const legacyFight = (p.c.scene?.foes ?? []).some((f) => !f.down);
    const used = legacyFight ? p.c.scene?.movedFt ?? 0 : 0;
    const budget = legacyFight ? Math.max(0, p.sheet.speed - used) : 100_000;
    const locId = p.c.currentLocationId;
    const scene = p.c.scene ?? { foes: [] };
    const noticed = scene.noticedAt === locId ? scene.noticed ?? [] : [];
    const senses = sensesOf(p.sheet, p.state);
    const sneak = !!body.data.sneak;
    let spotted: { names: string[]; ids: string[]; roll: RollEvent | null } | null = null;
    const r = await moveHero(p.c.id, locId, body.data, budget, senses, legacyFight ? undefined : async (board, path, tokens) => {
      const watchers = await watchersOn(p.c.id, locId, tokens, noticed);
      if (!watchers.length) return { stop: null, steps: path.length };
      const stealthMod = p.sheet.skills.find((k) => k.index === "stealth")?.mod ?? 0;
      const w = walkWatched(board, path, watchers, { sneak, stealthMod, heroLightFt: senses.carriedLightFt });
      if (w.seenBy.length) spotted = { names: w.seenBy.map((x) => x.name), ids: w.seenBy.map((x) => x.id), roll: w.stealth?.roll ?? null };
      return { stop: w.seenBy.length ? w.stop : null, steps: w.steps };
    });
    if ("error" in r) return reply.code(400).send({ error: r.error });
    const seen = spotted as { names: string[]; ids: string[]; roll: RollEvent | null } | null;
    const [loc] = await db.select({ name: locations.name }).from(locations).where(eq(locations.id, locId));
    await db.update(campaigns).set({
      scene: {
        ...scene, movedFt: used + (legacyFight ? r.costFt : 0),
        noticed: seen ? [...noticed, ...seen.ids] : noticed, noticedAt: locId,
        pendingEvent: seen ? noticeEvent(seen.names, p.build.name, loc?.name ?? "this place", sneak) : scene.pendingEvent ?? null,
      },
    }).where(eq(campaigns.id, p.c.id));
    // the people here go on with their day (and whoever you talk with keeps up)
    let paths: Record<string, { x: number; y: number }[]> = { hero: [r.from, ...r.path] };
    if (!legacyFight && !seen) {
      const life = await stepNpcs(p.c.id, locId, scene.talkingTo ?? []).catch(() => null);
      if (life) {
        paths = { ...paths, ...life.paths };
        if ((scene.talkingTo ?? []).length !== life.stillTalking.length) {
          const [now] = await db.select({ scene: campaigns.scene }).from(campaigns).where(eq(campaigns.id, p.c.id));
          if (now) await db.update(campaigns).set({ scene: { ...now.scene, talkingTo: life.stillTalking } }).where(eq(campaigns.id, p.c.id));
        }
      }
    }
    return {
      ok: true, path: r.path, end: r.end, paths, usedFt: used + (legacyFight ? r.costFt : 0), speedFt: p.sheet.speed, explored: r.state.explored,
      // someone hostile saw you: the DM reacts (the client asks for that turn)
      spotted: seen ? { names: seen.names, roll: seen.roll } : null,
    };
  });
}
