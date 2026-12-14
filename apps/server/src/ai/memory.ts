/**
 * Long-term memory: every turn, fact, NPC memory and session recap is stored with an
 * embedding (bge-small-en-v1.5, 384 dims, served locally by Text Embeddings Inference).
 * Each turn the DM gets the handful of old memories most relevant to what is happening now,
 * so a promise from session 3 can come back in session 40.
 *
 * Everything here is best-effort: if the embedding server is down the game goes on
 * without recall, and unindexed items are picked up later.
 */
import { and, cosineDistance, desc, eq, notInArray, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { campaigns, facts, gameSessions, journalEntries, memoryChunks, npcMemories, npcs, turns } from "../db/schema.js";
import { env } from "../env.js";

const QUERY_PREFIX = "Represent this sentence for searching relevant passages: ";

export async function embed(texts: string[], query = false): Promise<number[][] | null> {
  if (!texts.length) return [];
  try {
    const res = await fetch(`${env.EMBEDDINGS_URL.replace(/\/$/, "")}/embed`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ inputs: texts.map((t) => (query ? QUERY_PREFIX : "") + t.slice(0, 2000)), normalize: true, truncate: true }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const vecs = await res.json() as number[][];
    return vecs.length === texts.length ? vecs : null;
  } catch (e) {
    console.warn(`embeddings unavailable: ${(e as Error).message}`);
    return null;
  }
}

export async function embeddingsStatus(): Promise<{ ok: boolean; error?: string }> {
  const v = await embed(["ping"]);
  return v && v[0]?.length === 384 ? { ok: true } : { ok: false, error: "The memory server (embeddings) can't be reached." };
}

interface NewChunk { sourceType: "turn" | "fact" | "npc" | "recap"; sourceId: string | null; text: string; importance: number; sessionNo: number | null }

/** Store chunks with their embeddings (one request for the whole batch). */
async function store(campaignId: string, chunks: NewChunk[]): Promise<boolean> {
  if (!chunks.length) return true;
  const vecs = await embed(chunks.map((c) => c.text));
  if (!vecs) return false;
  await db.insert(memoryChunks).values(chunks.map((c, i) => ({ campaignId, ...c, embedding: vecs[i]! })));
  return true;
}

/** What one DM turn adds to memory: what the player did and what came of it. */
function turnText(sessionNo: number, player: string | null, dm: string, summary: string | undefined): string {
  const body = dm.replace(/\s+/g, " ").trim();
  return [
    `Session ${sessionNo}.`,
    player ? `The hero: ${player.replace(/\s+/g, " ").slice(0, 300)}` : "",
    summary ? `Outcome: ${summary}` : "",
    `Scene: ${body.slice(0, 700)}${body.length > 700 ? "…" : ""}`,
  ].filter(Boolean).join(" ");
}

/**
 * Index everything of a campaign that isn't in memory yet (new turns, facts, NPC memories,
 * recaps). Cheap to call after every turn; also catches up after the memory server was down.
 */
export async function indexCampaign(campaignId: string): Promise<number> {
  const known = new Set((await db.select({ id: memoryChunks.sourceId }).from(memoryChunks)
    .where(eq(memoryChunks.campaignId, campaignId))).map((r) => r.id));
  const chunks: NewChunk[] = [];

  const rows = await db.select({ id: turns.id, kind: turns.kind, content: turns.content, delta: turns.stateDelta, at: turns.createdAt, sessionId: turns.sessionId })
    .from(turns).where(eq(turns.campaignId, campaignId)).orderBy(turns.createdAt);
  const sessionNos = new Map<string, number>();
  for (const s of await db.select({ id: gameSessions.id, n: gameSessions.number }).from(gameSessions).where(eq(gameSessions.campaignId, campaignId))) sessionNos.set(s.id, s.n);
  let lastPlayer: string | null = null;
  for (const t of rows) {
    if (t.kind === "player") { lastPlayer = t.content; continue; }
    if (t.kind !== "dm") continue;
    if (!known.has(t.id)) {
      const summary = (t.delta as { summary?: string } | null)?.summary;
      chunks.push({ sourceType: "turn", sourceId: t.id, text: turnText(sessionNos.get(t.sessionId ?? "") ?? 1, lastPlayer, t.content, summary), importance: 1, sessionNo: sessionNos.get(t.sessionId ?? "") ?? null });
    }
    lastPlayer = null;
  }

  for (const f of await db.select().from(facts).where(eq(facts.campaignId, campaignId))) {
    if (known.has(f.id)) continue;
    chunks.push({ sourceType: "fact", sourceId: f.id, text: `${f.kind === "secret" ? "Secret (the hero may not know): " : `${f.kind[0]!.toUpperCase()}${f.kind.slice(1)}: `}${f.text}`, importance: f.kind === "promise" || f.kind === "debt" || f.kind === "secret" ? 3 : 2, sessionNo: null });
  }

  const people = await db.select({ id: npcs.id, name: npcs.name }).from(npcs).where(eq(npcs.campaignId, campaignId));
  if (people.length) {
    const mems = await db.select().from(npcMemories).where(sql`${npcMemories.npcId} in (${sql.join(people.map((p) => sql`${p.id}`), sql`, `)})`);
    for (const m of mems) {
      if (known.has(m.id)) continue;
      const who = people.find((p) => p.id === m.npcId)?.name ?? "Someone";
      chunks.push({ sourceType: "npc", sourceId: m.id, text: `${who} remembers: ${m.text}`, importance: 2, sessionNo: null });
    }
  }

  for (const j of await db.select().from(journalEntries).where(eq(journalEntries.campaignId, campaignId))) {
    if (known.has(j.id)) continue;
    chunks.push({ sourceType: "recap", sourceId: j.id, text: `${j.kind === "recap" ? `Recap of session ${j.sessionNo}` : "Milestone"}: ${j.text}`, importance: 3, sessionNo: j.sessionNo });
  }

  let stored = 0;
  for (let i = 0; i < chunks.length; i += 32) {
    const batch = chunks.slice(i, i + 32);
    if (!(await store(campaignId, batch))) break;
    stored += batch.length;
  }
  return stored;
}

export interface Recalled { text: string; similarity: number; sourceType: string; sessionNo: number | null }

/**
 * The old memories most relevant to `query`. Turns already in the prompt (`skipTurnIds`)
 * are left out. Important things (promises, debts, secrets, recaps) get a small boost.
 */
export async function recall(campaignId: string, query: string, skipTurnIds: string[], limit = 8): Promise<Recalled[]> {
  const q = await embed([query], true);
  if (!q?.[0]) return [];
  const distance = cosineDistance(memoryChunks.embedding, q[0]);
  const rows = await db.select({
    text: memoryChunks.text, sourceType: memoryChunks.sourceType, sourceId: memoryChunks.sourceId,
    importance: memoryChunks.importance, sessionNo: memoryChunks.sessionNo, distance,
  }).from(memoryChunks)
    .where(and(
      eq(memoryChunks.campaignId, campaignId),
      sql`${memoryChunks.embedding} is not null`,
      skipTurnIds.length ? notInArray(memoryChunks.sourceId, skipTurnIds) : sql`true`,
    ))
    .orderBy(distance).limit(limit * 3);
  const scored = rows.map((r) => ({ text: r.text, sourceType: r.sourceType, sessionNo: r.sessionNo, similarity: 1 - Number(r.distance), score: 1 - Number(r.distance) + (r.importance - 1) * 0.03 }));
  // keep what is clearly related: above a floor, and not far below the best match
  const best = Math.max(0, ...scored.map((r) => r.similarity));
  return scored
    .filter((r) => r.similarity >= 0.35 && r.similarity >= best - 0.15)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ score: _s, ...r }) => r);
}

/** Catch up every campaign at startup (e.g. after the memory server was added). */
export async function indexAllCampaigns(): Promise<void> {
  const all = await db.select({ id: campaigns.id }).from(campaigns).orderBy(desc(campaigns.lastPlayedAt));
  for (const c of all) {
    try {
      const n = await indexCampaign(c.id);
      if (n) console.log(`memory: indexed ${n} items for campaign ${c.id}`);
    } catch (e) {
      console.warn(`memory: indexing failed for ${c.id}: ${(e as Error).message}`);
      return;
    }
  }
}
