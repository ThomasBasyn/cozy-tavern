/**
 * The persistent world. A location is generated ONCE, stored as canon (base_data),
 * and only changes through logged world_events (applied into current_state).
 */
import { autoPaint } from "./art.js";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/client.js";
import { campaigns, locations, locationConnections, npcs, worldEvents, quests, facts } from "../db/schema.js";
import { chat } from "../ai/openrouter.js";
import { formatSpec, guessTraits, pickVoice } from "../ai/voice.js";

/* ---------------------------------------------------------------- types */

export const locationSpecSchema = z.object({
  name: z.string().min(1).max(80),
  kind: z.string().max(40).default("place"),
  canonicalDescription: z.string().min(10).max(2500),
  ambience: z.string().max(400).default(""),
  pointsOfInterest: z.array(z.object({ name: z.string().max(80), description: z.string().max(400) })).max(8).default([]),
  exits: z.array(z.object({ label: z.string().max(80), direction: z.string().max(30).default(""), kind: z.string().max(30).default("path"), hidden: z.boolean().default(false) })).max(8).default([]),
  npcs: z.array(z.object({
    name: z.string().max(60), role: z.string().max(80).default(""), appearance: z.string().max(400), personality: z.string().max(400),
    attitude: z.number().int().min(-5).max(5).default(0),
    gender: z.string().optional(), age: z.string().optional(), timbre: z.string().optional(),
  })).max(6).default([]),
  secrets: z.array(z.string().max(300)).max(4).default([]),
});
export type LocationSpec = z.infer<typeof locationSpecSchema>;

export interface CurrentState { changes: { change: string; reason: string; session: number }[] }

/* -------------------------------------------------------------- helpers */

export function parseJsonLoose(text: string): unknown {
  const raw = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("No JSON object in response");
  return JSON.parse(raw.slice(start, end + 1));
}

/* --------------------------------------------------- generate a location */

const LOCATION_SYSTEM = `You design ONE location for a D&D 5e (SRD 5.2) campaign. It becomes permanent canon: be concrete and specific.
Return ONE JSON object:
{ "name", "kind" (town, tavern, room, forest, cave, road, dungeon_level, ...),
  "canonicalDescription" (80-180 words, what is physically there: layout, materials, light, sounds, smells; no player actions),
  "ambience" (one line: mood, typical sounds),
  "pointsOfInterest": [{ "name", "description" }] (2-5),
  "exits": [{ "label" (e.g. "Oak door to the street"), "direction", "kind" (door, path, stairs, road, tunnel, portal), "hidden": false }] (1-5),
  "npcs": [{ "name", "role", "appearance" (one sentence that starts with who they are, e.g. "A stout old woman with…", "A wiry young man in…"), "personality", "attitude" (-5..5), "gender" ("male"|"female"), "age" ("young"|"adult"|"old"), "timbre" ("deep"|"warm"|"bright"|"rough"|"soft") }] (0-4, only people who are plausibly here now),
  "secrets": [ "facts the DM knows but the player doesn't yet" ] (0-2) }
Stay consistent with the world notes and the way the player arrived. No modern objects. JSON only.`;

export async function generateLocation(campaignId: string, request: { name?: string; kind?: string; hint: string; cameFrom?: string }): Promise<LocationSpec> {
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId));
  const res = await chat({
    task: "location",
    campaignId,
    json: true,
    messages: [
      { role: "system", content: LOCATION_SYSTEM },
      { role: "user", content: [
        `WORLD NOTES:\n${c?.worldNotes || c?.settingPrompt || "A classic fantasy world."}`,
        c?.contentRating ? `CONTENT RATING: ${c.contentRating}` : "",
        request.cameFrom ? `THE PLAYER ARRIVES FROM: ${request.cameFrom}` : "",
        `REQUESTED LOCATION: ${[request.name, request.kind].filter(Boolean).join(" · ")}\n${request.hint}`,
      ].filter(Boolean).join("\n\n") },
    ],
  });
  const parsed = locationSpecSchema.safeParse(parseJsonLoose(res.content));
  if (!parsed.success) throw new Error(`Location generation returned invalid data: ${parsed.error.issues[0]?.message}`);
  if (request.name) parsed.data.name = request.name;
  return parsed.data;
}

/** Store a generated location as canon (+ its NPCs and exits). Returns the new location id. */
export async function createLocation(campaignId: string, spec: LocationSpec, sessionNo: number, from?: { locationId: string; exitLabel?: string }): Promise<string> {
  const [loc] = await db.insert(locations).values({
    campaignId, name: spec.name, kind: spec.kind, canonicalDescription: spec.canonicalDescription,
    baseData: spec as unknown as Record<string, unknown>,
    currentState: { changes: [] } satisfies CurrentState as unknown as Record<string, unknown>,
    firstVisitedSession: sessionNo,
  }).returning({ id: locations.id });
  const id = loc!.id;

  for (const e of spec.exits) {
    await db.insert(locationConnections).values({ campaignId, fromLocationId: id, toLocationId: null, label: e.label, direction: e.direction, kind: e.kind, hidden: e.hidden });
  }
  if (from) {
    // link the exit the player used to this new place, and add a way back
    const [used] = await db.select().from(locationConnections)
      .where(and(eq(locationConnections.fromLocationId, from.locationId), eq(locationConnections.label, from.exitLabel ?? "")));
    if (used) await db.update(locationConnections).set({ toLocationId: id }).where(eq(locationConnections.id, used.id));
    else await db.insert(locationConnections).values({ campaignId, fromLocationId: from.locationId, toLocationId: id, label: `To ${spec.name}`, kind: "path" });
    const [origin] = await db.select({ name: locations.name }).from(locations).where(eq(locations.id, from.locationId));
    const back = await db.select().from(locationConnections).where(and(eq(locationConnections.fromLocationId, id), eq(locationConnections.toLocationId, from.locationId)));
    if (!back.length) {
      // reuse an unlinked exit that leads back: same name as the origin, or the opposite direction of the exit used
      const unlinked = (await db.select().from(locationConnections).where(eq(locationConnections.fromLocationId, id))).filter((x) => !x.toLocationId);
      const STOP = new Set(["the", "a", "an", "of", "to", "and", "old", "back", "down", "up", "inn", "road"]);
      const words = (origin?.name ?? "").toLowerCase().split(/[^a-z']+/).filter((w) => w.length > 3 && !STOP.has(w));
      const back = opposite(used?.direction ?? "");
      const guess = unlinked.find((x) => words.some((w) => x.label.toLowerCase().includes(w)))
        ?? (back ? unlinked.find((x) => (x.direction ?? "").toLowerCase() === back) : undefined)
        ?? unlinked.find((x) => /\bback\b|return/i.test(x.label));
      if (guess) await db.update(locationConnections).set({ toLocationId: from.locationId }).where(eq(locationConnections.id, guess.id));
      else await db.insert(locationConnections).values({ campaignId, fromLocationId: id, toLocationId: from.locationId, label: `Back to ${origin?.name ?? "where you came from"}`, kind: "path" });
    }
  }
  await addPeopleAndSecrets(campaignId, id, spec);
  return id;
}

/** The people, secrets and pictures of a place (new, or a place that was only heard of until now). */
export async function addPeopleAndSecrets(campaignId: string, id: string, spec: LocationSpec): Promise<string[]> {
  const met: string[] = [];
  for (const n of spec.npcs) {
    const guessed = guessTraits(`${n.role} ${n.appearance} ${n.personality}`);
    const voice = { ...pickVoice({ gender: n.gender ?? guessed.gender, age: n.age ?? guessed.age, timbre: n.timbre ?? guessed.timbre }, `${campaignId}:${n.name}`), sure: n.gender === "male" || n.gender === "female" };
    const [row] = await db.insert(npcs).values({ campaignId, name: n.name, appearance: n.appearance, personality: `${n.role ? n.role + ". " : ""}${n.personality}`, attitude: n.attitude, homeLocationId: id, currentLocationId: id, voiceId: formatSpec(voice) }).returning({ id: npcs.id });
    met.push(row!.id);
  }
  // portraits and a picture of the place, in the background (as the settings allow)
  void autoPaint({ campaignId, place: id, npcs: met });
  for (const s of spec.secrets) {
    await db.insert(facts).values({ campaignId, kind: "secret", text: `${spec.name}: ${s}`, subjectRefs: [{ type: "location", id }] });
  }
  return met;
}

export const OPP: Record<string, string> = { north: "south", south: "north", east: "west", west: "east", up: "down", down: "up", in: "out", out: "in",
  northeast: "southwest", southwest: "northeast", northwest: "southeast", southeast: "northwest" };
export function opposite(direction: string): string | undefined {
  return OPP[direction.trim().toLowerCase().replace(/[^a-z]/g, "")];
}

/** An existing place in this campaign with (almost) the same name, so the world never gets a duplicate. */
export async function findLocationByName(campaignId: string, name: string | undefined) {
  if (!name?.trim()) return undefined;
  const norm = (x: string) => x.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9]+/g, " ").trim();
  const rows = await db.select({ id: locations.id, name: locations.name }).from(locations).where(eq(locations.campaignId, campaignId));
  return rows.find((r) => norm(r.name) === norm(name));
}

/** Link an exit (or a new "To X" exit) from one place to another, and make sure there's a way back. */
export async function linkPlaces(campaignId: string, fromId: string, toId: string, exitLabel?: string) {
  const [toName] = await db.select({ name: locations.name }).from(locations).where(eq(locations.id, toId));
  const [fromName] = await db.select({ name: locations.name }).from(locations).where(eq(locations.id, fromId));
  const [used] = exitLabel ? await db.select().from(locationConnections).where(and(eq(locationConnections.fromLocationId, fromId), eq(locationConnections.label, exitLabel))) : [];
  if (used && !used.toLocationId) await db.update(locationConnections).set({ toLocationId: toId }).where(eq(locationConnections.id, used.id));
  else if (!used) {
    const exists = await db.select().from(locationConnections).where(and(eq(locationConnections.fromLocationId, fromId), eq(locationConnections.toLocationId, toId)));
    if (!exists.length) await db.insert(locationConnections).values({ campaignId, fromLocationId: fromId, toLocationId: toId, label: `To ${toName?.name ?? "elsewhere"}`, kind: "path" });
  }
  const back = await db.select().from(locationConnections).where(and(eq(locationConnections.fromLocationId, toId), eq(locationConnections.toLocationId, fromId)));
  if (!back.length) await db.insert(locationConnections).values({ campaignId, fromLocationId: toId, toLocationId: fromId, label: `To ${fromName?.name ?? "where you came from"}`, kind: "path" });
}

/* ------------------------------------------------------------ canon block */

export async function locationCanon(locationId: string) {
  const [loc] = await db.select().from(locations).where(eq(locations.id, locationId));
  if (!loc) return null;
  const exits = await db.select().from(locationConnections).where(eq(locationConnections.fromLocationId, locationId)).orderBy(asc(locationConnections.createdAt));
  const targets = exits.map((e) => e.toLocationId).filter(Boolean) as string[];
  const targetRows = targets.length ? await db.select({ id: locations.id, name: locations.name }).from(locations).where(inArray(locations.id, targets)) : [];
  const present = await db.select().from(npcs).where(and(eq(npcs.currentLocationId, locationId), eq(npcs.alive, true)));
  const base = loc.baseData as unknown as LocationSpec;
  const state = (loc.currentState as unknown as CurrentState) ?? { changes: [] };
  return {
    id: loc.id, name: loc.name, kind: loc.kind, description: loc.canonicalDescription, ambience: base.ambience ?? "",
    pointsOfInterest: base.pointsOfInterest ?? [],
    exits: exits.filter((e) => !e.hidden || (e.state as { discovered?: boolean })?.discovered).map((e) => ({
      label: e.label, direction: e.direction, kind: e.kind, leadsTo: targetRows.find((t) => t.id === e.toLocationId)?.name ?? null,
      blocked: (e.state as { blocked?: string })?.blocked ?? null,
    })),
    npcs: present.map((n) => ({ id: n.id, name: n.name, appearance: n.appearance, personality: n.personality, attitude: n.attitude, isCompanion: n.isCompanion, portraitAssetId: n.portraitAssetId })),
    imageAssetId: loc.imageAssetId,
    changes: state.changes ?? [],
    firstVisitedSession: loc.firstVisitedSession,
  };
}
export type Canon = NonNullable<Awaited<ReturnType<typeof locationCanon>>>;

export function canonText(c: Canon): string {
  return [
    `LOCATION (CANON, do not contradict): ${c.name} [${c.kind}]`,
    c.description,
    c.ambience ? `Ambience: ${c.ambience}` : "",
    c.pointsOfInterest.length ? `Points of interest: ${c.pointsOfInterest.map((p) => `${p.name} (${p.description})`).join("; ")}` : "",
    `Exits: ${c.exits.map((e) => `"${e.label}"${e.direction ? ` [${e.direction}]` : ""}${e.leadsTo ? ` -> ${e.leadsTo}` : " -> unexplored"}${e.blocked ? ` (blocked: ${e.blocked})` : ""}`).join("; ") || "none known"}`,
    c.changes.length ? `CHANGES SINCE FIRST VISIT (canon): ${c.changes.map((x) => `session ${x.session}: ${x.change} (${x.reason})`).join("; ")}` : "No changes since it was first visited.",
    c.npcs.length ? `People here now: ${c.npcs.map((n) => `${n.name} [id ${n.id}] - ${n.appearance}; ${n.personality}; attitude ${n.attitude}`).join(" | ")}` : "Nobody else is here.",
  ].filter(Boolean).join("\n");
}

/* ---------------------------------------------------------- world events */

export async function recordWorldEvent(campaignId: string, sessionNo: number, turnId: string | null, ev: { target: "location" | "npc" | "exit"; id: string; change: string; reason: string }): Promise<void> {
  await db.insert(worldEvents).values({
    campaignId, sessionNo, turnId, entityType: ev.target, entityId: ev.id, eventType: "change",
    payload: { change: ev.change }, reason: ev.reason, source: "story",
  });
  if (ev.target === "location") {
    const [loc] = await db.select().from(locations).where(eq(locations.id, ev.id));
    if (!loc) return;
    const state = (loc.currentState as unknown as CurrentState) ?? { changes: [] };
    state.changes = [...(state.changes ?? []), { change: ev.change, reason: ev.reason, session: sessionNo }];
    await db.update(locations).set({ currentState: state as unknown as Record<string, unknown> }).where(eq(locations.id, ev.id));
  }
}

export async function activeQuests(campaignId: string) {
  return db.select().from(quests).where(eq(quests.campaignId, campaignId)).orderBy(asc(quests.createdAt));
}
