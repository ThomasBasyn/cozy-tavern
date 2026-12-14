import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { eq, sql, desc, gte } from "drizzle-orm";
import { db } from "../db/client.js";
import { settings, modelConfigs, aiCalls, campaigns } from "../db/schema.js";
import { requireAuth } from "../lib/auth.js";
import { encryptSecret, decryptSecret } from "../lib/crypto.js";
import { budgetStatus } from "../ai/budget.js";
import { getCatalog } from "../ai/catalog.js";
import { TASK_DEFAULTS } from "../ai/defaults.js";
import { checkApiKey } from "../ai/openrouter.js";
import { env } from "../env.js";

const settingsPatch = z.object({
  openrouterKey: z.string().trim().max(300).nullable().optional(), // null = remove, "" ignored
  budgetCapUsd: z.number().min(0).max(1000).optional(),
  budgetWarnPct: z.number().int().min(1).max(100).optional(),
  voiceOn: z.boolean().optional(),
  voiceSpeed: z.number().min(0.5).max(2).optional(),
  voiceVolume: z.number().min(0).max(1).optional(),
  musicVolume: z.number().min(0).max(1).optional(),
  artStylePrompt: z.string().trim().min(3).max(500).optional(),
  imagesMode: z.enum(["off", "portraits", "places", "moments"]).optional(),
});

const modelPatch = z.object({
  primaryModel: z.string().trim().min(3).max(120),
  fallbackModel: z.string().trim().max(120).nullable(),
  temperature: z.number().min(0).max(2).nullable(),
  maxTokens: z.number().int().min(16).max(32000).nullable(),
  reasoning: z.enum(["off", "low", "medium", "high"]).nullable().optional(),
});

function keyHint(enc: string | null): string | null {
  if (!enc) return null;
  try { const k = decryptSecret(enc); return `${k.slice(0, 8)}…${k.slice(-4)}`; } catch { return "unreadable (ENCRYPTION_KEY changed?)"; }
}

export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", requireAuth);

  /* ------------------------------------------------------ settings */
  app.get("/api/settings", async (req) => {
    await db.insert(settings).values({ userId: req.user!.id }).onConflictDoNothing();
    const [s] = await db.select().from(settings).where(eq(settings.userId, req.user!.id));
    return {
      hasKey: !!s!.openrouterKeyEnc || !!env.OPENROUTER_API_KEY,
      keySource: s!.openrouterKeyEnc ? "settings" : env.OPENROUTER_API_KEY ? "env" : null,
      keyHint: keyHint(s!.openrouterKeyEnc),
      budgetCapUsd: Number(s!.budgetCapUsd),
      budgetWarnPct: s!.budgetWarnPct,
      voiceOn: s!.voiceOn, voiceSpeed: s!.voiceSpeed, voiceVolume: s!.voiceVolume, musicVolume: s!.musicVolume,
      artStylePrompt: s!.artStylePrompt, imagesMode: s!.imagesMode,
    };
  });

  app.put("/api/settings", async (req, reply) => {
    const body = settingsPatch.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: body.error.issues[0]?.message ?? "Invalid settings" });
    const { openrouterKey, budgetCapUsd, ...rest } = body.data;
    const patch: Record<string, unknown> = { ...rest };
    if (budgetCapUsd !== undefined) patch.budgetCapUsd = budgetCapUsd.toFixed(2);
    if (openrouterKey === null) patch.openrouterKeyEnc = null;
    else if (openrouterKey) {
      const check = await checkApiKey(openrouterKey).catch((e: Error) => ({ ok: false, error: e.message }));
      if (!check.ok) return reply.code(400).send({ error: `OpenRouter key check failed: ${check.error}` });
      patch.openrouterKeyEnc = encryptSecret(openrouterKey);
    }
    await db.insert(settings).values({ userId: req.user!.id }).onConflictDoNothing();
    if (Object.keys(patch).length) await db.update(settings).set(patch).where(eq(settings.userId, req.user!.id));
    return { ok: true };
  });

  /* -------------------------------------------------------- models */
  app.get("/api/models/config", async () => {
    const rows = await db.select().from(modelConfigs);
    return TASK_DEFAULTS.map((d) => {
      const r = rows.find((x) => x.task === d.task);
      return {
        task: d.task, label: d.label, kind: d.kind, description: d.description,
        defaults: { primaryModel: d.primaryModel, fallbackModel: d.fallbackModel, reasoning: d.reasoning ?? null },
        primaryModel: r?.primaryModel ?? d.primaryModel,
        fallbackModel: r?.fallbackModel ?? null,
        temperature: r?.temperature ?? null,
        maxTokens: r?.maxTokens ?? null,
        reasoning: r ? r.reasoning : (d.reasoning ?? null),
      };
    });
  });

  app.put<{ Params: { task: string } }>("/api/models/config/:task", async (req, reply) => {
    const d = TASK_DEFAULTS.find((t) => t.task === req.params.task);
    if (!d) return reply.code(404).send({ error: "Unknown task" });
    const body = modelPatch.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: body.error.issues[0]?.message ?? "Invalid config" });
    const v = { ...body.data, fallbackModel: body.data.fallbackModel || null };
    await db.insert(modelConfigs).values({ task: d.task, ...v, providerPrefs: d.providerPrefs ?? null })
      .onConflictDoUpdate({ target: modelConfigs.task, set: v });
    return { ok: true };
  });

  app.get<{ Querystring: { refresh?: string } }>("/api/models/catalog", async (req, reply) => {
    try {
      return { models: await getCatalog(req.query.refresh === "1") };
    } catch (err) {
      return reply.code(502).send({ error: `Could not load OpenRouter models: ${(err as Error).message}` });
    }
  });

  /* --------------------------------------------------------- costs */
  app.get("/api/costs", async () => {
    const monthStart = sql`date_trunc('month', now())`;
    const byTask = await db.select({
      task: aiCalls.task, calls: sql<number>`count(*)::int`, cost: sql<string>`coalesce(sum(${aiCalls.costUsd}),0)::text`,
      tokensIn: sql<number>`coalesce(sum(${aiCalls.promptTokens}),0)::int`, tokensOut: sql<number>`coalesce(sum(${aiCalls.completionTokens}),0)::int`,
    }).from(aiCalls).where(gte(aiCalls.createdAt, monthStart)).groupBy(aiCalls.task);

    const byModel = await db.select({
      model: aiCalls.model, calls: sql<number>`count(*)::int`, cost: sql<string>`coalesce(sum(${aiCalls.costUsd}),0)::text`,
      errors: sql<number>`count(*) filter (where ${aiCalls.status} = 'error')::int`,
    }).from(aiCalls).where(gte(aiCalls.createdAt, monthStart)).groupBy(aiCalls.model);

    const byCampaign = await db.select({
      campaignId: aiCalls.campaignId, name: campaigns.name, cost: sql<string>`coalesce(sum(${aiCalls.costUsd}),0)::text`,
    }).from(aiCalls).leftJoin(campaigns, eq(campaigns.id, aiCalls.campaignId)).groupBy(aiCalls.campaignId, campaigns.name);

    const byMonth = await db.execute<{ month: string; cost: string }>(sql`
      select to_char(date_trunc('month', created_at), 'YYYY-MM') as month, coalesce(sum(cost_usd),0)::text as cost
      from ai_calls group by 1 order by 1 desc limit 12`);

    const recent = await db.select({
      at: aiCalls.createdAt, task: aiCalls.task, model: aiCalls.model, status: aiCalls.status,
      tokensIn: aiCalls.promptTokens, tokensOut: aiCalls.completionTokens, cost: aiCalls.costUsd,
      latencyMs: aiCalls.latencyMs, error: aiCalls.error,
    }).from(aiCalls).orderBy(desc(aiCalls.createdAt)).limit(25);

    return { budget: await budgetStatus(), byTask, byModel, byCampaign, byMonth: byMonth.rows, recent };
  });

  app.get("/api/budget", async () => budgetStatus());
}
