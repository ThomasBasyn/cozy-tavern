/**
 * Pictures: serve stored images, paint (or repaint) portraits, places and story moments,
 * and upload your own portrait for a hero.
 */
import type { FastifyInstance, FastifyReply } from "fastify";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { campaigns, characters, dmPersonas, locations, npcs, turns } from "../db/schema.js";
import { requireAuth } from "../lib/auth.js";
import { AiError } from "../ai/openrouter.js";
import { assetFile, saveImage } from "../ai/images.js";
import { paintHero, paintMoment, paintNpc, paintPersona, paintPlace } from "../game/art.js";

const uuid = z.string().uuid();
export const assetUrl = (id: string | null | undefined) => (id ? `/api/assets/${id}` : null);

function fail(reply: FastifyReply, e: unknown) {
  const err = e instanceof AiError ? e : new AiError((e as Error).message, 500, "error");
  return reply.code(err.status >= 400 && err.status < 600 ? err.status : 500).send({ error: err.message, code: err.code });
}

export async function artRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", requireAuth);

  // your own portrait: the raw image as the request body
  app.addContentTypeParser(["image/jpeg", "image/png", "image/webp"], { parseAs: "buffer", bodyLimit: 8 * 1024 * 1024 }, (_req, body, done) => done(null, body));

  /** A stored picture (immutable: a new picture gets a new id). */
  app.get<{ Params: { id: string } }>("/api/assets/:id", async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: "Not found" });
    const f = await assetFile(req.params.id);
    if (!f) return reply.code(404).send({ error: "Not found" });
    try { await fs.access(f.abs); } catch { return reply.code(404).send({ error: "The file is missing" }); }
    reply.header("Content-Type", f.mime).header("Cache-Control", "private, max-age=31536000, immutable");
    return reply.send(createReadStream(f.abs));
  });

  const ownHero = async (id: string, userId: string) => {
    if (!uuid.safeParse(id).success) return null;
    const [h] = await db.select().from(characters).where(and(eq(characters.id, id), eq(characters.ownerUserId, userId), eq(characters.kind, "hero")));
    return h ?? null;
  };
  const ownCampaign = async (id: string, userId: string) => {
    if (!uuid.safeParse(id).success) return null;
    const [c] = await db.select().from(campaigns).where(and(eq(campaigns.id, id), eq(campaigns.ownerId, userId)));
    return c ?? null;
  };

  /** Paint the hero's portrait (again). */
  app.post<{ Params: { id: string } }>("/api/heroes/:id/portrait", async (req, reply) => {
    const h = await ownHero(req.params.id, req.user!.id);
    if (!h) return reply.code(404).send({ error: "Hero not found" });
    try {
      const id = await paintHero(h.id, { force: true, campaignId: (h.state as { campaignId?: string | null })?.campaignId ?? null });
      return { portrait: assetUrl(id) };
    } catch (e) { return fail(reply, e); }
  });

  /** Use your own picture as the hero's portrait. */
  app.put<{ Params: { id: string } }>("/api/heroes/:id/portrait", async (req, reply) => {
    const h = await ownHero(req.params.id, req.user!.id);
    if (!h) return reply.code(404).send({ error: "Hero not found" });
    const body = req.body;
    if (!Buffer.isBuffer(body) || body.length < 100) return reply.code(400).send({ error: "Send a JPEG, PNG or WebP picture (max 8 MB)." });
    try {
      const id = await saveImage(body, { model: "upload", prompt: null });
      await db.update(characters).set({ portraitAssetId: id, updatedAt: new Date() }).where(eq(characters.id, h.id));
      return { portrait: assetUrl(id) };
    } catch (e) { return fail(reply, e); }
  });

  /** Paint the DM's portrait (again). */
  app.post<{ Params: { id: string } }>("/api/personas/:id/portrait", async (req, reply) => {
    if (!uuid.safeParse(req.params.id).success) return reply.code(404).send({ error: "Not found" });
    const [p] = await db.select({ id: dmPersonas.id }).from(dmPersonas).where(eq(dmPersonas.id, req.params.id));
    if (!p) return reply.code(404).send({ error: "Not found" });
    try { return { portrait: assetUrl(await paintPersona(p.id, { force: true })) }; } catch (e) { return fail(reply, e); }
  });

  /** Paint a person of the story (again). */
  app.post<{ Params: { id: string; npcId: string } }>("/api/campaigns/:id/npcs/:npcId/portrait", async (req, reply) => {
    const c = await ownCampaign(req.params.id, req.user!.id);
    if (!c || !uuid.safeParse(req.params.npcId).success) return reply.code(404).send({ error: "Not found" });
    const [n] = await db.select({ id: npcs.id }).from(npcs).where(and(eq(npcs.id, req.params.npcId), eq(npcs.campaignId, c.id)));
    if (!n) return reply.code(404).send({ error: "Not found" });
    try { return { portrait: assetUrl(await paintNpc(n.id, { force: true })) }; } catch (e) { return fail(reply, e); }
  });

  /** Paint a place (again). */
  app.post<{ Params: { id: string; locId: string } }>("/api/campaigns/:id/locations/:locId/image", async (req, reply) => {
    const c = await ownCampaign(req.params.id, req.user!.id);
    if (!c || !uuid.safeParse(req.params.locId).success) return reply.code(404).send({ error: "Not found" });
    const [l] = await db.select({ id: locations.id, img: locations.imageAssetId }).from(locations).where(and(eq(locations.id, req.params.locId), eq(locations.campaignId, c.id)));
    if (!l) return reply.code(404).send({ error: "Not found" });
    try { return { image: assetUrl(await paintPlace(l.id, { force: !!l.img })) }; } catch (e) { return fail(reply, e); }
  });

  /** Paint this moment of the story (a DM turn). */
  app.post<{ Params: { id: string; turnId: string } }>("/api/campaigns/:id/turns/:turnId/image", async (req, reply) => {
    const c = await ownCampaign(req.params.id, req.user!.id);
    if (!c || !uuid.safeParse(req.params.turnId).success) return reply.code(404).send({ error: "Not found" });
    const [t] = await db.select({ id: turns.id, kind: turns.kind }).from(turns).where(and(eq(turns.id, req.params.turnId), eq(turns.campaignId, c.id)));
    if (!t || t.kind !== "dm") return reply.code(404).send({ error: "Not found" });
    try { return { image: assetUrl(await paintMoment(c.id, t.id)) }; } catch (e) { return fail(reply, e); }
  });
}
