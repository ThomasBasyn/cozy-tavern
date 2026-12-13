import "@fastify/cookie"; // type augmentation for req.cookies / reply.setCookie
import type { FastifyReply, FastifyRequest } from "fastify";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { users } from "../db/schema.js";
import { sign, safeEqual } from "./crypto.js";
import { env } from "../env.js";

export const SESSION_COOKIE = "ct_session";
const SESSION_DAYS = 30;

export interface SessionUser { id: string; username: string; displayName: string; isAdmin: boolean }

declare module "fastify" {
  interface FastifyRequest { user?: SessionUser }
}

/** Stateless signed session: userId.expiresAtMs.signature */
export function createSessionToken(userId: string): { token: string; maxAge: number } {
  const maxAge = SESSION_DAYS * 24 * 3600;
  const payload = `${userId}.${Date.now() + maxAge * 1000}`;
  return { token: `${payload}.${sign(payload)}`, maxAge };
}

function parseSessionToken(token: string | undefined): string | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [userId, exp, sig] = parts as [string, string, string];
  if (!safeEqual(sig, sign(`${userId}.${exp}`))) return null;
  if (Number(exp) < Date.now()) return null;
  return userId;
}

export function setSessionCookie(reply: FastifyReply, userId: string): void {
  const { token, maxAge } = createSessionToken(userId);
  reply.setCookie(SESSION_COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: (env.APP_URL ?? "").startsWith("https://"),
    maxAge,
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
}

export async function loadUser(req: FastifyRequest): Promise<SessionUser | undefined> {
  const userId = parseSessionToken(req.cookies[SESSION_COOKIE]);
  if (!userId) return undefined;
  const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  return u ? { id: u.id, username: u.username, displayName: u.displayName, isAdmin: u.isAdmin } : undefined;
}

/** preHandler: 401 unless logged in. */
export async function requireAuth(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const user = await loadUser(req);
  if (!user) {
    await reply.code(401).send({ error: "Not logged in" });
    return;
  }
  req.user = user;
}

/* Simple in-memory login throttle: 5 failed attempts per IP per 5 minutes. */
const failures = new Map<string, { count: number; until: number }>();
export function loginBlocked(ip: string): boolean {
  const f = failures.get(ip);
  return !!f && f.count >= 5 && f.until > Date.now();
}
export function registerLoginFailure(ip: string): void {
  const f = failures.get(ip);
  if (!f || f.until < Date.now()) failures.set(ip, { count: 1, until: Date.now() + 5 * 60_000 });
  else f.count += 1;
}
export function clearLoginFailures(ip: string): void { failures.delete(ip); }
