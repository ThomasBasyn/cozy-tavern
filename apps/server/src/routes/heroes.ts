import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { characters, campaignCharacters } from "../db/schema.js";
import { requireAuth } from "../lib/auth.js";
import { buildSchema, deriveSheet, finalScores, type Build } from "../game/character.js";
import { isBusy } from "../game/turn.js";
import { SLOTS, deriveHeroSheet, equip, initialState, slotsFor, type HeroState, type Slot } from "../game/hero.js";
import { creatorOptions } from "../game/creator-options.js";

/** Where each skill proficiency comes from (for the Skills tab). */
function skillSources(b: Build): Record<string, string> {
  const o = creatorOptions();
  const out: Record<string, string> = {};
  const cls = o.classes.find((c) => c.index === b.className);
  for (const g of cls?.choices ?? []) for (const s of b.classChoices[g.key] ?? []) out[s] ??= `Class: ${cls!.name}`;
  const bgSkills = b.background === "custom" ? b.customBackground?.skills ?? [] : o.backgrounds.find((x) => x.index === b.background)?.skills ?? [];
  const bgName = b.background === "custom" ? b.customBackground?.name ?? "Custom" : o.backgrounds.find((x) => x.index === b.background)?.name ?? "";
  for (const s of bgSkills) out[s] ??= `Background: ${bgName}`;
  const sp = o.species.find((x) => x.index === b.species);
  for (const s of b.speciesSkills) out[s] ??= `Species: ${sp?.name ?? ""}`;
  for (const fc of [b.speciesFeat, b.backgroundFeat, ...b.asi.map((a) => a.feat)]) {
    if (fc?.feat === "skilled") for (const s of fc.proficiencies) out[s] ??= "Feat: Skilled";
  }
  return out;
}

function heroPayload(row: typeof characters.$inferSelect) {
  const build = buildSchema.parse(row.build);
  const state = row.state as unknown as HeroState;
  const items = creatorOptions().items;
  return {
    id: row.id,
    templateId: row.templateId,
    archived: row.archived,
    createdAt: row.createdAt,
    build,
    state,
    sheet: deriveHeroSheet(build, state),
    skillSources: skillSources(build),
    // per inventory entry: where it may go + display info
    itemInfo: Object.fromEntries(state.inventory.map((i) => {
      const d = items.find((x) => x.index === i.index);
      return [i.id, {
        slots: slotsFor(i.index, i.name),
        categories: d?.categories ?? [],
        weight: d?.weight ?? null,
        costCp: d?.costCp ?? null,
        weapon: d?.weapon ?? null,
        armor: d?.armor ?? null,
        description: d?.description ?? "",
      }];
    })),
  };
}

const bioSchema = buildSchema.pick({
  name: true, pronouns: true, alignment: true, faith: true, personality: true, appearance: true, backstory: true, trinket: true, portraitPrompt: true,
}).partial();

export async function heroRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", requireAuth);

  const own = async (id: string, userId: string, kind?: "template" | "hero") => {
    const [row] = await db.select().from(characters).where(and(eq(characters.id, id), eq(characters.ownerUserId, userId)));
    if (!row || (kind && row.kind !== kind)) return null;
    return row;
  };

  /** Turn a complete template into a hero. The template stays for reuse. */
  app.post<{ Params: { id: string } }>("/api/characters/:id/finalize", async (req, reply) => {
    const tpl = await own(req.params.id, req.user!.id, "template");
    if (!tpl?.build) return reply.code(404).send({ error: "Template not found" });
    const build = buildSchema.parse(tpl.build);
    const sheet = deriveSheet(build);
    if (!sheet.complete) return reply.code(400).send({ error: `This character isn't finished yet: ${sheet.issues[0]?.message}` });
    const state = initialState(build, sheet);
    const [hero] = await db.insert(characters).values({
      ownerUserId: req.user!.id, kind: "hero", templateId: tpl.id, state: state as unknown as Record<string, unknown>,
      name: build.name, species: build.species, className: build.className, subclass: build.subclass,
      background: build.background === "custom" ? (build.customBackground?.name ?? "custom") : build.background,
      level: build.level, abilities: finalScores(build), proficiencies: {}, spellsKnown: [...build.cantrips, ...build.spells],
      personality: build.personality, appearance: "", backstory: build.backstory,
      build: build as unknown as Record<string, unknown>, complete: true, summary: sheet.summary,
    }).returning({ id: characters.id });
    return { heroId: hero!.id };
  });

  app.get<{ Querystring: { archived?: string } }>("/api/heroes", async (req) => {
    const rows = await db.select().from(characters)
      .where(and(eq(characters.ownerUserId, req.user!.id), eq(characters.kind, "hero"), eq(characters.archived, req.query.archived === "1")))
      .orderBy(desc(characters.updatedAt));
    return rows.map((r) => {
      const b = buildSchema.parse(r.build);
      const o = creatorOptions();
      return {
        id: r.id, name: r.name, level: r.level, className: r.className, species: r.species, summary: r.summary,
        classLabel: `${o.species.find((s) => s.index === b.species)?.name ?? ""} ${o.classes.find((c) => c.index === b.className)?.name ?? ""}`.trim(),
        epithet: b.background === "custom" ? (b.customBackground?.name ?? "") : (o.backgrounds.find((x) => x.index === b.background)?.name ?? ""),
        archived: r.archived,
        inCampaign: !!(r.state as unknown as HeroState).campaignId,
        dead: !!(r.state as unknown as HeroState).dead,
      };
    });
  });

  app.get<{ Params: { id: string } }>("/api/heroes/:id", async (req, reply) => {
    const row = await own(req.params.id, req.user!.id, "hero");
    if (!row) return reply.code(404).send({ error: "Hero not found" });
    return heroPayload(row);
  });

  app.post<{ Params: { id: string } }>("/api/heroes/:id/equip", async (req, reply) => {
    const body = z.object({ itemId: z.string(), slot: z.enum(SLOTS).nullable() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid request" });
    const row = await own(req.params.id, req.user!.id, "hero");
    if (!row) return reply.code(404).send({ error: "Hero not found" });
    // the turn in progress saves the hero when it ends and would undo this change
    const inCampaign = (row.state as unknown as HeroState).campaignId;
    if (inCampaign && isBusy(inCampaign)) return reply.code(409).send({ error: "The DM is still answering. Change your gear when the turn is done." });
    let state: HeroState;
    try {
      state = equip(row.state as unknown as HeroState, body.data.itemId, body.data.slot as Slot | null);
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
    const [updated] = await db.update(characters).set({ state: state as unknown as Record<string, unknown> }).where(eq(characters.id, row.id)).returning();
    return heroPayload(updated!);
  });

  /** Story, looks and name stay editable. Rules (class, stats, ...) change through play. */
  app.put<{ Params: { id: string } }>("/api/heroes/:id/bio", async (req, reply) => {
    const body = bioSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: body.error.issues[0]?.message ?? "Invalid bio" });
    const row = await own(req.params.id, req.user!.id, "hero");
    if (!row) return reply.code(404).send({ error: "Hero not found" });
    if (body.data.name !== undefined && !body.data.name.trim()) return reply.code(400).send({ error: "Name can't be empty" });
    const build: Build = { ...buildSchema.parse(row.build), ...body.data } as Build;
    const sheet = deriveSheet(build);
    const [updated] = await db.update(characters).set({
      build: build as unknown as Record<string, unknown>, name: build.name, summary: sheet.summary,
      personality: build.personality, backstory: build.backstory,
    }).where(eq(characters.id, row.id)).returning();
    return heroPayload(updated!);
  });

  /** Permanent delete. The UI asks the player to type a confirmation word first. */
  app.delete<{ Params: { id: string } }>("/api/heroes/:id", async (req, reply) => {
    const body = z.object({ confirm: z.literal(true) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Deleting a hero needs confirmation" });
    const row = await own(req.params.id, req.user!.id, "hero");
    if (!row) return reply.code(404).send({ error: "Hero not found" });
    const used = await db.select({ id: campaignCharacters.id }).from(campaignCharacters).where(eq(campaignCharacters.characterId, row.id)).limit(1);
    if (used.length) return reply.code(409).send({ error: "This hero is part of a campaign. Delete that campaign first (the hero keeps their progress)." });
    await db.delete(characters).where(eq(characters.id, row.id));
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/heroes/:id/archive", async (req, reply) => {
    const body = z.object({ archived: z.boolean() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid request" });
    const row = await own(req.params.id, req.user!.id, "hero");
    if (!row) return reply.code(404).send({ error: "Hero not found" });
    await db.update(characters).set({ archived: body.data.archived }).where(eq(characters.id, row.id));
    return { ok: true };
  });
}
