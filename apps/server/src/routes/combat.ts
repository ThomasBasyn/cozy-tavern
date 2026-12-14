/**
 * Fights on the board: start one from the map, do things on your turn, end your turn
 * (enemies and allies act, then the DM narrates the round).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { boards, campaigns, npcs } from "../db/schema.js";
import { requireAuth } from "../lib/auth.js";
import { AiError } from "../ai/openrouter.js";
import { deriveHeroSheet } from "../game/hero.js";
import { loadPlay, saveHero, tryLock, unlock } from "../game/turn.js";
import type { BoardState } from "../game/board.js";
import { addToFight, combatView, encounterOf, fightEnv, portraitsOf, refreshHero, runRound, saveFight, tokensOf } from "../game/combat/service.js";
import { endHeroTurn, heroAct, heroAttackPreview, say, syncHeroOut, up, type HeroAction } from "../game/combat/engine.js";

const uuid = z.string().uuid();

const actionSchema = z.object({
  type: z.enum(["move", "attack", "offhand", "cast", "dash", "dodge", "disengage", "hide", "help", "item", "feature", "escape", "flee"]),
  x: z.number().int().min(0).max(300).optional(),
  y: z.number().int().min(0).max(300).optional(),
  attack: z.string().max(80).optional(),
  target: z.string().max(80).optional(),
  targets: z.array(z.string().max(80)).max(12).optional(),
  smite: z.number().int().min(1).max(9).optional(),
  spell: z.string().max(80).optional(),
  slot: z.number().int().min(1).max(9).optional(),
  bonus: z.boolean().optional(),
  item: z.string().max(80).optional(),
  feature: z.enum(["second-wind", "rage", "action-surge", "martial-arts"]).optional(),
});

export async function combatRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", requireAuth);

  const own = async (id: string, userId: string) => {
    if (!uuid.safeParse(id).success) return null;
    const [c] = await db.select().from(campaigns).where(and(eq(campaigns.id, id), eq(campaigns.ownerId, userId)));
    return c ?? null;
  };

  /** Run something under the campaign lock as a Server-Sent Events stream. */
  async function stream(req: FastifyRequest, reply: FastifyReply, campaignId: string, run: (send: (e: string, d: unknown) => void) => Promise<void>) {
    if (!tryLock(campaignId)) return reply.code(409).send({ error: "Wait until the DM has finished." });
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    let open = true;
    req.raw.on("close", () => { open = false; });
    const send = (event: string, data: unknown) => { if (open) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
    const ping = setInterval(() => { if (open) res.write(": ping\n\n"); }, 15000);
    try {
      await run(send);
    } catch (err) {
      const e = err instanceof AiError ? err : new AiError((err as Error).message, 500, "error");
      if (!(err instanceof AiError)) req.log.error(err);
      send("error", { error: e.message, code: e.code });
    } finally {
      clearInterval(ping);
      unlock(campaignId);
      if (open) res.end();
    }
  }

  async function loadFight(campaignId: string) {
    const play = await loadPlay(campaignId);
    if (!play) return null;
    const enc = encounterOf(play.campaign);
    if (!enc || enc.locationId !== play.campaign.currentLocationId) return null;
    const sheet = deriveHeroSheet(play.build, play.state);
    const fe = await fightEnv(play, sheet, enc.locationId, enc);
    if (!fe) return null;
    refreshHero(enc, play, sheet);
    return { play, sheet, enc, ...fe };
  }

  /** Attack someone on the map: the fight starts with initiative (they're caught off guard). */
  app.post<{ Params: { id: string } }>("/api/campaigns/:id/combat/start", async (req, reply) => {
    const body = z.object({ target: uuid }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Pick someone to attack." });
    const c = await own(req.params.id, req.user!.id);
    if (!c) return reply.code(404).send({ error: "Campaign not found" });
    if (encounterOf(c)) return reply.code(409).send({ error: "You're already in a fight." });
    if (!c.currentLocationId) return reply.code(400).send({ error: "No map yet." });
    const [npc] = await db.select().from(npcs).where(and(eq(npcs.id, body.data.target), eq(npcs.campaignId, c.id)));
    if (!npc || !npc.alive) return reply.code(404).send({ error: "They're not here." });
    return stream(req, reply, c.id, async (send) => {
      const play = await loadPlay(c.id);
      if (!play) throw new AiError("Campaign or hero not found.", 404, "not_found");
      if (play.state.dead || play.state.hp <= 0) throw new AiError("Your hero can't fight right now.", 409, "down");
      const sheet = deriveHeroSheet(play.build, play.state);
      const r = await addToFight(play, sheet, c.currentLocationId!, null, { npcFoeIds: [npc.id], surprised: "foes" });
      if ("error" in r) throw new AiError("The map isn't ready yet.", 409, "no_board");
      if (!r.enc.cs[npc.id]) throw new AiError(`${npc.name} isn't on the map.`, 400, "not_here");
      r.enc.log.unshift({ round: 1, actor: play.build.name, side: "party", text: `${play.build.name} attacks ${npc.name} without warning!`, rolls: [] });
      r.enc.heroDid.push(`attacked ${npc.name}`);
      send("combat", { combat: combatView(r.env, r.enc, play, sheet), tokens: tokensOf(r.enc, r.env, null, await portraitsOf(r.enc, play)) });
      await runRound(play, sheet, r.enc, r.env, r.b.id, req.user!.id, send);
    });
  });

  /** Do one thing on your turn (instant, no narration). */
  app.post<{ Params: { id: string } }>("/api/campaigns/:id/combat/act", async (req, reply) => {
    const body = actionSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid action" });
    const c = await own(req.params.id, req.user!.id);
    if (!c) return reply.code(404).send({ error: "Campaign not found" });
    if (!tryLock(c.id)) return reply.code(409).send({ error: "Wait a moment." });
    try {
      const f = await loadFight(c.id);
      if (!f) return reply.code(409).send({ error: "There's no fight going on." });
      const { play, sheet, enc, env, b } = f;
      const err = heroAct(env, enc, body.data as HeroAction);
      if (err) return reply.code(400).send({ error: err });
      syncHeroOut(enc, play.state);
      await saveHero(play);
      await saveFight(c.id, play, enc, env, b.id, 0);
      const [row] = await db.select().from(boards).where(eq(boards.id, b.id));
      return {
        ok: true, combat: combatView(env, enc, play, sheet), tokens: tokensOf(enc, env, null, await portraitsOf(enc, play)),
        explored: (row?.currentGrid as unknown as BoardState | undefined)?.explored ?? "",
        hero: { hp: play.state.hp, tempHp: play.state.tempHp, slotsUsed: play.state.slotsUsed ?? {} },
        // the fight is decided or the hero dropped: end the turn to hear what happens
        ended: enc.status !== "active" || !up(enc.cs.hero!),
      };
    } finally { unlock(c.id); }
  });

  /** End your turn: everyone else acts, then the DM tells the round. */
  app.post<{ Params: { id: string } }>("/api/campaigns/:id/combat/end-turn", async (req, reply) => {
    const c = await own(req.params.id, req.user!.id);
    if (!c) return reply.code(404).send({ error: "Campaign not found" });
    if (!encounterOf(c)) return reply.code(409).send({ error: "There's no fight going on." });
    return stream(req, reply, c.id, async (send) => {
      const f = await loadFight(c.id);
      if (!f) throw new AiError("There's no fight going on.", 409, "no_fight");
      const { play, sheet, enc, env, b } = f;
      await runRound(play, sheet, enc, env, b.id, req.user!.id, send, () => {
        // a fight that was just decided only needs telling
        if (enc.status === "active") endHeroTurn(env, enc);
      });
    });
  });

  /** Who you could hit with an attack, with advantage/cover notes. */
  app.get<{ Params: { id: string }; Querystring: { attack?: string } }>("/api/campaigns/:id/combat/preview", async (req, reply) => {
    const c = await own(req.params.id, req.user!.id);
    if (!c) return reply.code(404).send({ error: "Campaign not found" });
    const f = await loadFight(c.id);
    if (!f) return { targets: [] };
    return { targets: heroAttackPreview(f.env, f.enc, String(req.query.attack ?? "")) };
  });

  /** Give up the fight (the DM decides what that means). */
  app.post<{ Params: { id: string } }>("/api/campaigns/:id/combat/yield", async (req, reply) => {
    const c = await own(req.params.id, req.user!.id);
    if (!c) return reply.code(404).send({ error: "Campaign not found" });
    if (!encounterOf(c)) return reply.code(409).send({ error: "There's no fight going on." });
    return stream(req, reply, c.id, async (send) => {
      const f = await loadFight(c.id);
      if (!f) throw new AiError("There's no fight going on.", 409, "no_fight");
      const { play, sheet, enc, env, b } = f;
      enc.status = "ended";
      say(enc, enc.cs.hero!, `${play.build.name} throws down their weapon and yields to the enemy. What happens to them now is up to the foes.`);
      enc.heroDid.push("yielded");
      await runRound(play, sheet, enc, env, b.id, req.user!.id, send, () => {});
    });
  });
}
