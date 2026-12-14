import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { createHash } from "node:crypto";
import { cryptoRng, roll } from "@cozytavern/rules";
import { db } from "../db/client.js";
import { characters, campaignCharacters } from "../db/schema.js";
import { requireAuth } from "../lib/auth.js";
import { creatorOptions } from "../game/creator-options.js";
import { buildSchema, deriveSheet, finalScores, type Build } from "../game/character.js";
import { autoComplete } from "../game/autocomplete.js";
import { quickBuild } from "../game/quick-build.js";

function parseBuild(raw: unknown): { ok: true; build: Build } | { ok: false; error: string } {
  const r = buildSchema.safeParse(raw ?? {});
  if (!r.success) return { ok: false, error: r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  return { ok: true, build: r.data };
}

export function rowValues(b: Build, sheet: ReturnType<typeof deriveSheet>) {
  return {
    name: b.name,
    species: b.species || "-",
    className: b.className || "-",
    subclass: b.subclass,
    background: b.background === "custom" ? (b.customBackground?.name ?? "custom") : (b.background || "-"),
    level: b.level,
    abilities: finalScores(b),
    proficiencies: { skills: sheet.skills.filter((s) => s.proficient).map((s) => s.index), ...sheet.proficiencies },
    spellsKnown: [...b.cantrips, ...b.spells],
    personality: b.personality,
    appearance: Object.values(b.appearance).filter(Boolean).join(", "),
    backstory: b.backstory,
    build: b as unknown as Record<string, unknown>,
    complete: sheet.complete,
    summary: sheet.summary,
  };
}

export async function characterRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", requireAuth);

  /* Everything the creator can choose from (cached, ~600 KB, gzip ~90 KB). */
  let etag: string | null = null;
  app.get("/api/creator/options", async (req, reply) => {
    const opts = creatorOptions();
    etag ??= `"${createHash("sha1").update(JSON.stringify(opts)).digest("hex").slice(0, 16)}"`;
    if (req.headers["if-none-match"] === etag) return reply.code(304).send();
    // no-cache = the browser may keep a copy but must check the ETag every time,
    // so new prices/rules show up right after an update (a 304 costs almost nothing)
    reply.header("ETag", etag).header("Cache-Control", "private, no-cache");
    return opts;
  });

  /* Live sheet for an unsaved draft. */
  app.post("/api/characters/preview", async (req, reply) => {
    const p = parseBuild((req.body as { build?: unknown })?.build);
    if (!p.ok) return reply.code(400).send({ error: p.error });
    return { build: p.build, sheet: deriveSheet(p.build) };
  });

  /* Fill every missing or invalid choice with a sensible default. */
  app.post("/api/characters/autocomplete", async (req, reply) => {
    const raw = (req.body as { build?: unknown })?.build ?? {};
    const p = buildSchema.partial().safeParse(raw);
    if (!p.success) return reply.code(400).send({ error: "Invalid build" });
    const build = autoComplete(p.data as Partial<Build>);
    return { build, sheet: deriveSheet(build) };
  });

  /* Server-side dice for ability scores and hit points (real crypto dice). */
  app.post("/api/characters/roll", async (req, reply) => {
    const body = z.object({ kind: z.enum(["abilities", "hp"]), die: z.number().int().min(6).max(12).optional(), count: z.number().int().min(1).max(19).optional() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid roll" });
    if (body.data.kind === "abilities") {
      const sets = Array.from({ length: 6 }, () => roll("4d6kh3", cryptoRng));
      return { scores: sets.map((s) => s.total), dice: sets.map((s) => s.terms[0]!.rolls) };
    }
    const die = body.data.die ?? 8;
    return { rolls: Array.from({ length: body.data.count ?? 1 }, () => cryptoRng.die(die)) };
  });

  /* AI quick character from one sentence. */
  app.post("/api/characters/quick", async (req, reply) => {
    const body = z.object({ prompt: z.string().max(600).default(""), level: z.number().int().min(1).max(20).default(1) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid request" });
    const r = await quickBuild(body.data.prompt, body.data.level);
    return { build: r.build, sheet: deriveSheet(r.build), costUsd: r.costUsd, model: r.model };
  });

  /* ------------------------------------------------------------- CRUD */

  app.get("/api/characters", async (req) => {
    const rows = await db.select({
      id: characters.id, name: characters.name, summary: characters.summary, level: characters.level,
      complete: characters.complete, className: characters.className, species: characters.species, updatedAt: characters.updatedAt,
    }).from(characters).where(and(eq(characters.ownerUserId, req.user!.id), eq(characters.kind, "template"))).orderBy(desc(characters.updatedAt));
    return rows;
  });

  app.get<{ Params: { id: string } }>("/api/characters/:id", async (req, reply) => {
    const [row] = await db.select().from(characters).where(and(eq(characters.id, req.params.id), eq(characters.ownerUserId, req.user!.id), eq(characters.kind, "template")));
    if (!row?.build) return reply.code(404).send({ error: "Character not found" });
    const build = buildSchema.parse(row.build);
    return { id: row.id, build, sheet: deriveSheet(build), updatedAt: row.updatedAt };
  });

  app.post("/api/characters", async (req, reply) => {
    const p = parseBuild((req.body as { build?: unknown })?.build);
    if (!p.ok) return reply.code(400).send({ error: p.error });
    if (!p.build.name) return reply.code(400).send({ error: "Give your character a name" });
    const sheet = deriveSheet(p.build);
    const [row] = await db.insert(characters).values({ ownerUserId: req.user!.id, ...rowValues(p.build, sheet) }).returning({ id: characters.id });
    return { id: row!.id, sheet };
  });

  app.put<{ Params: { id: string } }>("/api/characters/:id", async (req, reply) => {
    const p = parseBuild((req.body as { build?: unknown })?.build);
    if (!p.ok) return reply.code(400).send({ error: p.error });
    if (!p.build.name) return reply.code(400).send({ error: "Give your character a name" });
    const sheet = deriveSheet(p.build);
    const res = await db.update(characters).set(rowValues(p.build, sheet))
      .where(and(eq(characters.id, req.params.id), eq(characters.ownerUserId, req.user!.id), eq(characters.kind, "template"))).returning({ id: characters.id });
    if (!res.length) return reply.code(404).send({ error: "Character not found" });
    return { id: req.params.id, sheet };
  });

  app.post<{ Params: { id: string } }>("/api/characters/:id/copy", async (req, reply) => {
    const [row] = await db.select().from(characters).where(and(eq(characters.id, req.params.id), eq(characters.ownerUserId, req.user!.id)));
    if (!row?.build) return reply.code(404).send({ error: "Character not found" });
    const build = buildSchema.parse({ ...row.build, name: `${row.name} (copy)`.slice(0, 60) });
    const [copy] = await db.insert(characters).values({ ownerUserId: req.user!.id, ...rowValues(build, deriveSheet(build)) }).returning({ id: characters.id });
    return { id: copy!.id };
  });

  app.delete<{ Params: { id: string } }>("/api/characters/:id", async (req, reply) => {
    const used = await db.select({ id: campaignCharacters.id }).from(campaignCharacters).where(eq(campaignCharacters.characterId, req.params.id)).limit(1);
    // a template that heroes were made from can still be deleted: heroes keep their own copy of the build
    if (used.length) return reply.code(409).send({ error: "This character is part of a campaign. Remove it from the campaign first." });
    const res = await db.delete(characters).where(and(eq(characters.id, req.params.id), eq(characters.ownerUserId, req.user!.id))).returning({ id: characters.id });
    if (!res.length) return reply.code(404).send({ error: "Character not found" });
    return { ok: true };
  });
}
