import type { FastifyInstance } from "fastify";
import { createReadStream } from "node:fs";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { campaigns, dmPersonas, npcs, settings, turns } from "../db/schema.js";
import { requireAuth } from "../lib/auth.js";
import { embeddingsStatus } from "../ai/memory.js";
import {
  BASE_VOICES, TtsError, formatSpec, genderFromStory, guessTraits, parseSpec, pickVoice, segmentNarration, specGender, synthesize, ttsStatus,
  type Segment, type VoiceSpec,
} from "../ai/voice.js";

const uuid = z.string().uuid();
const DEFAULT_NARRATOR: VoiceSpec = { voice: "bm_george", speed: 1 };

interface StoredSegment extends Segment { quote?: boolean }

async function userSpeed(userId: string): Promise<number> {
  const [s] = await db.select({ v: settings.voiceSpeed }).from(settings).where(eq(settings.userId, userId));
  return s?.v ?? 1;
}

async function narratorFor(campaignId: string): Promise<VoiceSpec> {
  const [c] = await db.select({ p: campaigns.dmPersonaId }).from(campaigns).where(eq(campaigns.id, campaignId));
  if (!c?.p) return DEFAULT_NARRATOR;
  const [p] = await db.select({ v: dmPersonas.ttsVoiceId }).from(dmPersonas).where(eq(dmPersonas.id, c.p));
  return parseSpec(p?.v) ?? DEFAULT_NARRATOR;
}

/**
 * An NPC's voice. If their gender isn't certain yet, the story decides: how the DM refers
 * to them ("she says", "his hands"). Once the story is clear the voice is fixed for good.
 */
async function npcVoice(npcId: string, campaignId: string): Promise<VoiceSpec> {
  const [n] = await db.select().from(npcs).where(eq(npcs.id, npcId));
  if (!n) return pickVoice({}, `${campaignId}:stranger`);
  const existing = parseSpec(n.voiceId);
  if (existing?.sure) return existing;
  const stories = await db.select({ content: turns.content }).from(turns)
    .where(and(eq(turns.campaignId, campaignId), eq(turns.kind, "dm"))).orderBy(desc(turns.createdAt)).limit(150);
  const told = genderFromStory(n.name, stories.map((t) => t.content));
  const traits = guessTraits(`${n.appearance} ${n.personality}`);
  const gender = told.gender ?? traits.gender;
  let spec: VoiceSpec;
  if (existing && (!gender || specGender(existing) === gender)) spec = existing;
  else spec = pickVoice({ ...traits, gender }, `${campaignId}:${n.name}`);
  spec = { ...spec, sure: told.strength >= 2 };
  if (formatSpec(spec) !== n.voiceId) await db.update(npcs).set({ voiceId: formatSpec(spec) }).where(eq(npcs.id, n.id));
  return spec;
}

/** Segments for a DM turn (computed once and stored with the turn). */
async function turnSegments(campaignId: string, turnId: string): Promise<StoredSegment[] | null> {
  const [t] = await db.select().from(turns).where(and(eq(turns.id, turnId), eq(turns.campaignId, campaignId)));
  if (!t || (t.kind !== "dm" && !(t.kind === "ooc" && (t.stateDelta as { answer?: boolean } | null)?.answer))) return null;
  const delta = (t.stateDelta ?? {}) as Record<string, unknown>;
  if (Array.isArray(delta.voice)) return delta.voice as StoredSegment[];
  const known = await db.select({ id: npcs.id, name: npcs.name }).from(npcs).where(eq(npcs.campaignId, campaignId));
  const hints = ((delta.finish as { dialogue?: { speaker: string; first_words: string }[] } | undefined)?.dialogue) ?? [];
  const voice = t.kind === "ooc" ? [{ text: t.content.replace(/\*\*?/g, ""), speaker: null }] : segmentNarration(t.content, known, hints);
  await db.update(turns).set({ stateDelta: { ...delta, voice } }).where(eq(turns.id, t.id));
  return voice;
}

export async function voiceRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", requireAuth);

  const ownCampaign = async (id: string, userId: string) => {
    if (!uuid.safeParse(id).success) return null;
    const [c] = await db.select({ id: campaigns.id }).from(campaigns).where(and(eq(campaigns.id, id), eq(campaigns.ownerId, userId)));
    return c ?? null;
  };

  app.get("/api/tts/status", async () => ttsStatus());
  app.get("/api/memory/status", async () => embeddingsStatus());

  app.get("/api/tts/voices", async () => ({
    voices: BASE_VOICES.map((v) => ({ id: v.id, gender: v.gender, accent: v.accent, tags: v.tags })),
  }));

  /** What a voice sounds like (for picking an NPC voice). */
  app.get<{ Querystring: { voice?: string; text?: string } }>("/api/tts/preview", async (req, reply) => {
    const spec = parseSpec(req.query.voice);
    if (!spec) return reply.code(400).send({ error: "Unknown voice" });
    const text = (req.query.text ?? "").trim().slice(0, 200) || "Well met, traveller. The road ahead is long, and the night is cold.";
    try {
      const file = await synthesize(text, spec, await userSpeed(req.user!.id));
      return reply.type("audio/mpeg").header("Cache-Control", "private, max-age=86400").send(createReadStream(file));
    } catch (e) {
      return reply.code(503).send({ error: (e as Error).message });
    }
  });

  /** The lines of one DM turn and who speaks them. */
  app.get<{ Params: { id: string; turnId: string } }>("/api/campaigns/:id/turns/:turnId/speech", async (req, reply) => {
    const c = await ownCampaign(req.params.id, req.user!.id);
    if (!c || !uuid.safeParse(req.params.turnId).success) return reply.code(404).send({ error: "Not found" });
    const segs = await turnSegments(c.id, req.params.turnId);
    if (!segs) return reply.code(404).send({ error: "Nothing to read" });
    return { segments: segs.map((s, i) => ({ i, text: s.text, speaker: s.speaker?.name ?? (s.quote ? "Someone" : null) })) };
  });

  /** Audio for one line. Generated on first request, then served from the cache. */
  app.get<{ Params: { id: string; turnId: string; i: string } }>("/api/campaigns/:id/turns/:turnId/speech/:i", async (req, reply) => {
    const c = await ownCampaign(req.params.id, req.user!.id);
    if (!c || !uuid.safeParse(req.params.turnId).success) return reply.code(404).send({ error: "Not found" });
    const segs = await turnSegments(c.id, req.params.turnId);
    const seg = segs?.[Number(req.params.i.replace(/\.mp3$/, ""))];
    if (!seg) return reply.code(404).send({ error: "No such line" });
    const narrator = await narratorFor(c.id);
    let spec = seg.speaker ? await npcVoice(seg.speaker.id, c.id) : narrator;
    if (!seg.speaker && seg.quote) {
      // someone the story didn't name: a stranger's voice, never the narrator's
      spec = pickVoice({}, `${c.id}:stranger`, narrator.voice.match(/[a-z]+_[a-z]+/g) ?? []);
    }
    try {
      const file = await synthesize(seg.text, spec, await userSpeed(req.user!.id));
      return reply.type("audio/mpeg").header("Cache-Control", "private, max-age=86400").send(createReadStream(file));
    } catch (e) {
      if (e instanceof TtsError) return reply.code(503).send({ error: e.message });
      throw e;
    }
  });

  /** Change an NPC's voice: "auto" picks a new one, otherwise a voice expression like "bm_george(3)+am_onyx(1)@0.95". */
  app.put<{ Params: { id: string; npcId: string } }>("/api/campaigns/:id/npcs/:npcId/voice", async (req, reply) => {
    const body = z.object({ voice: z.string().max(120) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid voice" });
    const c = await ownCampaign(req.params.id, req.user!.id);
    if (!c || !uuid.safeParse(req.params.npcId).success) return reply.code(404).send({ error: "Not found" });
    const [n] = await db.select().from(npcs).where(and(eq(npcs.id, req.params.npcId), eq(npcs.campaignId, c.id)));
    if (!n) return reply.code(404).send({ error: "Not found" });
    let spec: VoiceSpec | null;
    const current = parseSpec(n.voiceId);
    if (body.data.voice === "female" || body.data.voice === "male") {
      spec = { ...pickVoice({ ...guessTraits(`${n.appearance} ${n.personality}`), gender: body.data.voice }, `${c.id}:${n.name}`), sure: true };
    } else if (body.data.voice === "auto") {
      // a fresh voice, same gender as now
      const gender = current ? specGender(current) : guessTraits(`${n.appearance} ${n.personality}`).gender;
      spec = { ...pickVoice({ ...guessTraits(`${n.appearance} ${n.personality}`), gender }, `${c.id}:${n.name}:${Date.now()}`), sure: true };
    } else {
      spec = parseSpec(body.data.voice);
      const ids = spec?.voice.match(/[a-z]+_[a-z]+/g) ?? [];
      if (!spec || !ids.every((v) => BASE_VOICES.some((b) => b.id === v))) return reply.code(400).send({ error: "Unknown voice" });
      spec.sure = true;
    }
    await db.update(npcs).set({ voiceId: formatSpec(spec) }).where(eq(npcs.id, n.id));
    return { voice: formatSpec(spec) };
  });
}
