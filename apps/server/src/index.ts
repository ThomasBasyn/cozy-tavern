import path from "node:path";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import fastifyCookie from "@fastify/cookie";
import fastifyCompress from "@fastify/compress";
import { env } from "./env.js";
import { runMigrations } from "./db/migrate.js";
import { pool } from "./db/client.js";
import { healthRoutes } from "./routes/health.js";
import { authRoutes } from "./routes/auth.js";
import { settingsRoutes } from "./routes/settings.js";
import { aiTestRoutes } from "./routes/ai-test.js";
import { characterRoutes } from "./routes/characters.js";
import { heroRoutes } from "./routes/heroes.js";
import { campaignRoutes } from "./routes/campaigns.js";
import { voiceRoutes } from "./routes/voice.js";
import { boardRoutes } from "./routes/board.js";
import { combatRoutes } from "./routes/combat.js";
import { artRoutes } from "./routes/art.js";
import { ensurePersonas } from "./game/personas.js";
import { indexAllCampaigns } from "./ai/memory.js";
import { ensureModelDefaults, AiError } from "./ai/openrouter.js";

const here = path.dirname(fileURLToPath(import.meta.url));
// Built SvelteKit SPA (apps/web/build); falls back to the placeholder page.
const webBuild = path.resolve(here, "../../web/build");
const webRoot = existsSync(path.join(webBuild, "index.html")) ? webBuild : path.resolve(here, "../public");

async function main(): Promise<void> {
  const app = Fastify({
    logger: { level: env.NODE_ENV === "production" ? "info" : "debug" },
    trustProxy: true, // behind `tailscale serve`
  });

  await fs.mkdir(path.join(env.DATA_DIR, "assets"), { recursive: true });

  app.log.info("Applying database migrations...");
  await runMigrations();
  await ensureModelDefaults();
  await ensurePersonas();
  // catch up long-term memory in the background (the memory server may still be starting)
  setTimeout(() => { indexAllCampaigns().catch(() => {}); }, 20_000);
  app.log.info("Migrations up to date.");

  await app.register(fastifyCompress, { global: true, threshold: 2048 });
  await app.register(fastifyCookie);
  await app.register(healthRoutes);
  await app.register(authRoutes);
  await app.register(settingsRoutes);
  await app.register(aiTestRoutes);
  await app.register(characterRoutes);
  await app.register(heroRoutes);
  await app.register(campaignRoutes);
  await app.register(voiceRoutes);
  await app.register(boardRoutes);
  await app.register(combatRoutes);
  await app.register(artRoutes);

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AiError) return reply.code(err.status).send({ error: err.message, code: err.code });
    req.log.error(err);
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    return reply.code(status).send({ error: status >= 500 ? "Internal server error" : (err as Error).message });
  });

  await app.register(fastifyStatic, { root: webRoot, wildcard: false });
  // SPA fallback: every non-API GET returns index.html
  app.setNotFoundHandler((req, reply) => {
    if (req.method === "GET" && !req.url.startsWith("/api/")) return reply.sendFile("index.html");
    return reply.code(404).send({ error: "Not found" });
  });
  app.log.info(`Serving web UI from ${webRoot}`);

  const shutdown = async (signal: string) => {
    app.log.info(`${signal} received, shutting down`);
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({ host: "0.0.0.0", port: env.PORT });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
