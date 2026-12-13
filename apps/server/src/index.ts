import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { env } from "./env.js";
import { runMigrations } from "./db/migrate.js";
import { pool } from "./db/client.js";
import { healthRoutes } from "./routes/health.js";

const here = path.dirname(fileURLToPath(import.meta.url));

async function main(): Promise<void> {
  const app = Fastify({ logger: { level: env.NODE_ENV === "production" ? "info" : "debug" } });

  await fs.mkdir(path.join(env.DATA_DIR, "assets"), { recursive: true });

  app.log.info("Applying database migrations...");
  await runMigrations();
  app.log.info("Migrations up to date.");

  await app.register(healthRoutes);
  // Temporary landing page until the SvelteKit frontend arrives (step 1c/1d)
  await app.register(fastifyStatic, { root: path.resolve(here, "../public") });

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
