import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { count, eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { users, settings } from "../db/schema.js";
import { hashPassword, verifyPassword } from "../lib/crypto.js";
import {
  setSessionCookie, clearSessionCookie, loadUser, loginBlocked, registerLoginFailure, clearLoginFailures,
} from "../lib/auth.js";

const credentials = z.object({
  username: z.string().trim().min(3).max(32).regex(/^[a-zA-Z0-9_.-]+$/, "letters, digits, _ . - only"),
  password: z.string().min(10, "at least 10 characters").max(200),
});

async function userCount(): Promise<number> {
  const [r] = await db.select({ n: count() }).from(users);
  return r?.n ?? 0;
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/auth/status", async (req) => {
    const user = await loadUser(req);
    return { setupNeeded: (await userCount()) === 0, user: user ?? null };
  });

  /** First run only: create the owner account. */
  app.post("/api/auth/setup", async (req, reply) => {
    if ((await userCount()) > 0) return reply.code(409).send({ error: "Setup already done" });
    const body = credentials.extend({ displayName: z.string().trim().min(1).max(40) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: body.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(", ") });
    const [u] = await db.insert(users).values({
      username: body.data.username.toLowerCase(),
      displayName: body.data.displayName,
      passwordHash: await hashPassword(body.data.password),
      isAdmin: true,
    }).returning();
    await db.insert(settings).values({ userId: u!.id }).onConflictDoNothing();
    setSessionCookie(reply, u!.id);
    return { ok: true };
  });

  app.post("/api/auth/login", async (req, reply) => {
    if (loginBlocked(req.ip)) return reply.code(429).send({ error: "Too many attempts, try again in a few minutes" });
    const body = z.object({ username: z.string(), password: z.string() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid request" });
    const [u] = await db.select().from(users).where(eq(users.username, body.data.username.trim().toLowerCase())).limit(1);
    if (!u || !(await verifyPassword(body.data.password, u.passwordHash))) {
      registerLoginFailure(req.ip);
      return reply.code(401).send({ error: "Wrong username or password" });
    }
    clearLoginFailures(req.ip);
    setSessionCookie(reply, u.id);
    return { ok: true };
  });

  app.post("/api/auth/logout", async (_req, reply) => {
    clearSessionCookie(reply);
    return { ok: true };
  });
}
