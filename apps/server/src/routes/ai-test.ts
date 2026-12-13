import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "../lib/auth.js";
import { chatStream, AiError } from "../ai/openrouter.js";

/**
 * GET /api/ai/test-stream?task=dm&prompt=...
 * Server-Sent Events: "delta" events with text, then one "done" event with model + cost.
 * Used by the Settings page to check key, model, streaming and cost logging end to end.
 */
export async function aiTestRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/ai/test-stream", { preHandler: requireAuth }, async (req, reply) => {
    const q = z.object({
      task: z.enum(["dm", "state", "summary", "location"]).default("dm"),
      prompt: z.string().max(500).default("In three sentences, describe the moment a weary traveler steps into a cozy tavern on a stormy night."),
    }).safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: "Invalid query" });

    const ctrl = new AbortController();
    req.raw.on("close", () => ctrl.abort());

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

    try {
      const result = await chatStream({
        task: q.data.task,
        signal: ctrl.signal,
        messages: [
          { role: "system", content: "You are a vivid but concise fantasy narrator. Write in English, second person." },
          { role: "user", content: q.data.prompt },
        ],
      }, (text) => send("delta", { text }));
      send("done", {
        model: result.model, provider: result.provider, usedFallback: result.usedFallback,
        promptTokens: result.promptTokens, completionTokens: result.completionTokens,
        costUsd: result.costUsd, latencyMs: result.latencyMs, budgetWarning: result.budgetWarning,
      });
    } catch (err) {
      const e = err instanceof AiError ? err : new AiError((err as Error).message, 500, "error");
      send("error", { error: e.message, code: e.code });
    } finally {
      res.end();
    }
  });
}
