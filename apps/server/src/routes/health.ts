import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { db } from "../db/client.js";

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/health", async (_req, reply) => {
    try {
      const res = await db.execute<{ pg: string; vector: string | null }>(sql`
        select current_setting('server_version') as pg,
               (select extversion from pg_extension where extname = 'vector') as vector
      `);
      const row = res.rows[0];
      return { status: "ok", app: "cozy-tavern", version: "0.1.0", postgres: row?.pg, pgvector: row?.vector };
    } catch (err) {
      reply.code(503);
      return { status: "error", error: (err as Error).message };
    }
  });
}
