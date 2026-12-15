/**
 * The wider world: more to do than the main story.
 *
 * Once per campaign we sketch the region around the hero's home: cities, towns, villages
 * and adventure sites, each with a rumour and side jobs from people who live there.
 * These places are "heard of" (a stub: name, kind, where, a short summary). They show on
 * the region map, the DM knows them, and the Journal lists the jobs. The first time the
 * hero goes there (or zooms in on the map) the stub becomes a full place with its people,
 * exits and map, made from that summary so it matches what the rumours promised.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { scaleOf, type Scale, type Spot } from "@cozytavern/board";
import { db } from "../db/client.js";
import { campaigns, locationConnections, locations, npcs, quests } from "../db/schema.js";
import { chat } from "../ai/openrouter.js";
import { addPeopleAndSecrets, generateLocation, linkPlaces, opposite, parseJsonLoose, type LocationSpec } from "./world.js";
import { addChildToBoard, ancestry, heroMarkerOn, scaleOfLocation } from "./board.js";

/* ---------------------------------------------------------------- types */

export interface StubData {
  stub: true;
  scale: Scale;
  name: string;
  kind: string;
  canonicalDescription: string;
  /** "2 days north of Ashwater" */
  where: string;
  direction: string;
  days: number;
  rumour: string;
  /** people who must be there when the place is fleshed out (job givers) */
  people: { name: string; role: string }[];
}

export function isStub(loc: { baseData: Record<string, unknown> }): boolean {
  return loc.baseData?.stub === true;
}

/* -------------------------------------------------------- the gazetteer */

const GAZETTEER = `You sketch the wider region of a solo D&D 5e (SRD 5.2) campaign: the places around the hero's HOME that they can travel to, so there is plenty to do besides the main story.
Return ONE JSON object:
{ "region": { "name": "name of the region", "description": "60-120 words: the land, roads, rivers, who rules it" },
  "places": [ {
    "name": "unique name",
    "kind": "city" | "town" | "village" | "hamlet" | "castle" | "tower" | "ruin" | "cave" | "camp" | "shrine" | "mine",
    "direction": "north" | "northeast" | "east" | "southeast" | "south" | "southwest" | "west" | "northwest",
    "days": travel days on foot from HOME (0.5 - 6),
    "summary": "50-90 words of canon: what it looks like, who lives there, what it's known for, its trouble",
    "rumour": "one sentence the hero might hear about it in a tavern",
    "jobs": [ { "title": "short job title", "giver": "full name", "giverRole": "who they are (e.g. 'miller', 'temple warden')", "description": "1-2 sentences: what they need and why", "reward": "what they offer (coins in gp, an item, a favour)", "kind": "hunt" | "fetch" | "escort" | "delivery" | "mystery" | "rescue" | "dungeon" | "social" } ]
  } ] }
Rules:
- 8-11 places: 1-2 cities, 2-3 towns, 2-3 villages or hamlets, and 3-4 adventure sites (ruins, caves, towers, camps, mines, shrines).
- Settlements have 1-3 jobs each; adventure sites 0-1 (usually none: they are where jobs lead). Jobs are side content: varied, fit for a level 1-5 hero, NOT the main quest. Some jobs point at the adventure sites.
- Use names from the WORLD NOTES when they fit (places already mentioned there should be included with the same name), but never one of the EXISTING places. Spread places in all directions.
- If HOME is a building or room (tavern, inn, house...), the first place must be the settlement it stands in, with "days": 0 and "home": true.
JSON only.`;

interface GPlace { name?: string; kind?: string; direction?: string; days?: number; summary?: string; rumour?: string; home?: boolean; jobs?: { title?: string; giver?: string; giverRole?: string; description?: string; reward?: string; kind?: string }[] }

const running = new Map<string, Promise<void>>();

/** Has this campaign's wider world been sketched yet? */
export async function hasGazetteer(campaignId: string): Promise<boolean> {
  const rows = await db.select({ baseData: locations.baseData }).from(locations).where(eq(locations.campaignId, campaignId));
  return rows.some((r) => r.baseData?.gazetteer === true);
}

/** Sketch the region once (in the background; safe to call often). */
export function ensureGazetteer(campaignId: string): Promise<void> {
  const busy = running.get(campaignId);
  if (busy) return busy;
  const p = (async () => {
    if (await hasGazetteer(campaignId)) return;
    await buildGazetteer(campaignId);
  })().catch((e) => console.warn(`gazetteer failed: ${(e as Error).message}`)).finally(() => running.delete(campaignId));
  running.set(campaignId, p);
  return p;
}

/** Where a place lies on a region map, from the home marker: about 6 squares per day on foot. */
export function spotFrom(anchor: Spot, direction: string, days: number): Spot {
  const [dx, dy] = DIR[direction] ?? [0, -1];
  const dist = Math.max(3, Math.round(days * 6));
  return { x: Math.round(anchor.x + dx * dist), y: Math.round(anchor.y + dy * dist) };
}

const DIR: Record<string, [number, number]> = {
  north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0],
  northeast: [0.7, -0.7], northwest: [-0.7, -0.7], southeast: [0.7, 0.7], southwest: [-0.7, 0.7],
};

async function buildGazetteer(campaignId: string) {
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId));
  if (!c?.currentLocationId) return;
  const chain = await ancestry(c.currentLocationId);
  if (!chain.length) return;
  const all = await db.select().from(locations).where(eq(locations.campaignId, campaignId));
  const byId = new Map(all.map((l) => [l.id, l]));

  // home: the settlement (or outdoor place) the hero is in; region: the land around it
  const homeRef = chain.find((l) => l.scale === "town") ?? chain.find((l) => l.scale === "site") ?? chain[0]!;
  const home = byId.get(homeRef.id)!;
  let regionRef = chain.find((l) => l.scale === "region");

  const res = await chat({
    task: "location", campaignId, json: true,
    messages: [
      { role: "system", content: GAZETTEER },
      { role: "user", content: [
        `HOME: ${home.name} (${home.kind})\n${home.canonicalDescription.slice(0, 700)}`,
        regionRef ? `THE REGION IS ALREADY NAMED: ${regionRef.name}` : "",
        `EXISTING places (don't repeat them): ${all.map((l) => l.name).join(" | ")}`,
        `WORLD NOTES:\n${(c.worldNotes || c.settingPrompt).slice(0, 2500)}`,
        `CONTENT RATING: ${c.contentRating}`,
      ].filter(Boolean).join("\n\n") },
    ],
  });
  const g = parseJsonLoose(res.content) as { region?: { name?: string; description?: string }; places?: GPlace[] };
  const places = (g.places ?? []).filter((p) => p.name?.trim()).slice(0, 12);
  if (!places.length) return;

  // the region (reuse the one the map already has)
  let regionId = regionRef?.id ?? null;
  if (!regionId) {
    const name = (g.region?.name || "The Surrounding Lands").slice(0, 80);
    const desc = (g.region?.description || `The lands around ${home.name}.`).slice(0, 2500);
    const [r] = await db.insert(locations).values({
      campaignId, name, kind: "region", canonicalDescription: desc,
      baseData: { name, kind: "region", canonicalDescription: desc, ambience: "", pointsOfInterest: [], exits: [], npcs: [], secrets: [], scale: "region", gazetteer: true },
      currentState: { changes: [] },
    }).returning({ id: locations.id });
    regionId = r!.id;
  } else {
    const r = byId.get(regionId)!;
    await db.update(locations).set({ baseData: { ...r.baseData, gazetteer: true } }).where(eq(locations.id, regionId));
  }

  // a home that is a building: the first place is the settlement around it
  let homeId = home.id;
  let homeName = home.name;
  const homeIsInside = scaleOfLocation(home) === "interior";
  const known = new Set(all.map((l) => norm(l.name)));
  const takenTitles = new Set((await db.select({ t: quests.title }).from(quests).where(eq(quests.campaignId, campaignId))).map((q) => norm(q.t)));
  const made: { id: string; name: string; kind: string; direction: string; days: number }[] = [];

  for (const p of places) {
    const name = p.name!.trim().slice(0, 80);
    if (known.has(norm(name))) continue;
    known.add(norm(name));
    const kind = (p.kind || "village").toLowerCase().slice(0, 40);
    let scale = scaleOf(kind);
    if (scale === "region" || scale === "world") scale = "site";
    const direction = DIR[(p.direction ?? "").toLowerCase()] ? p.direction!.toLowerCase() : "north";
    const days = Math.max(0, Math.min(8, Number(p.days) || 1));
    const isHome = homeIsInside && (p.home || days === 0) && scale === "town" && !made.some((m) => m.id === homeId);
    const where = isHome ? "" : `about ${days < 1 ? "half a day" : fmtDays(days)} ${direction} of ${homeName}`;
    const jobs = (p.jobs ?? []).filter((j) => j.title?.trim()).slice(0, 3);
    const data: StubData = {
      stub: true, scale, name, kind,
      canonicalDescription: (p.summary || `A ${kind} ${where}.`).slice(0, 1200),
      where, direction, days, rumour: (p.rumour ?? "").slice(0, 300),
      people: jobs.filter((j) => j.giver?.trim()).map((j) => ({ name: j.giver!.trim().slice(0, 60), role: (j.giverRole ?? "").slice(0, 80) })),
    };
    const [row] = await db.insert(locations).values({
      campaignId, parentLocationId: regionId, name, kind, canonicalDescription: data.canonicalDescription,
      baseData: data as unknown as Record<string, unknown>, currentState: { changes: [] }, discovered: true,
    }).returning({ id: locations.id });
    const id = row!.id;
    for (const j of jobs) {
      if (takenTitles.has(norm(j.title!))) continue;
      takenTitles.add(norm(j.title!));
      await db.insert(quests).values({
        campaignId, title: j.title!.trim().slice(0, 120), description: (j.description ?? "").slice(0, 400), status: "available",
        locationId: id, giver: j.giver ? `${j.giver.trim()}${j.giverRole ? `, ${j.giverRole}` : ""}`.slice(0, 120) : null, reward: (j.reward ?? "").slice(0, 160) || null,
      });
    }
    if (isHome) {
      // the building the hero is in stands in this settlement
      await db.update(locations).set({ parentLocationId: id }).where(eq(locations.id, home.id));
      homeId = id;
      homeName = name;
    } else {
      made.push({ id, name, kind, direction, days });
    }
  }

  // the home settlement belongs to the region
  const homeRow = homeId === home.id ? home : null;
  if (homeRow && !homeRow.parentLocationId) await db.update(locations).set({ parentLocationId: regionId }).where(eq(locations.id, homeRow.id));

  // roads from home to what's close by, so walking off the map gets you somewhere real
  for (const m of made.filter((x) => x.days <= 2).slice(0, 5)) {
    const exists = await db.select({ id: locationConnections.id }).from(locationConnections)
      .where(and(eq(locationConnections.fromLocationId, homeId), eq(locationConnections.toLocationId, m.id)));
    if (!exists.length) await db.insert(locationConnections).values({ campaignId, fromLocationId: homeId, toLocationId: m.id, label: `Road to ${m.name}`, direction: m.direction, kind: "road" });
  }
  // an unlinked exit of home that already points that way can lead there too
  const open = await db.select().from(locationConnections).where(and(eq(locationConnections.fromLocationId, homeId), isNull(locationConnections.toLocationId)));
  for (const e of open) {
    const d = (e.direction ?? "").toLowerCase();
    const m = made.find((x) => e.label.toLowerCase().includes(x.name.toLowerCase())) ?? made.filter((x) => x.direction === d).sort((a, b) => a.days - b.days)[0];
    if (m) await db.update(locationConnections).set({ toLocationId: m.id }).where(eq(locationConnections.id, e.id));
  }

  // a region map that is already drawn gets the new places, placed by direction and distance
  const { boardFor } = await import("./board.js");
  const rb = await boardFor(regionId);
  if (rb) {
    const anchor = await heroMarkerOn(rb.board, [{ id: homeId }, { id: home.id }]) ?? { x: Math.floor(rb.board.w / 2), y: Math.floor(rb.board.h / 2) };
    for (const m of made) await addChildToBoard(regionId, { id: m.id, name: m.name, kind: m.kind }, spotFrom(anchor, m.direction, m.days));
    if (homeId !== home.id) await addChildToBoard(regionId, { id: homeId, name: homeName, kind: "town" }, anchor);
  }
}

const norm = (x: string) => x.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9]+/g, " ").trim();
const fmtDays = (d: number) => (d === 1 ? "a day" : Number.isInteger(d) ? `${d} days` : `${Math.floor(d)}½ days`);

/* ------------------------------------------------- a heard-of place, for real */

const expanding = new Map<string, Promise<void>>();

/** Turn a place you've only heard of into a full place (canon, people, exits). No-op for real places. */
export function expandStub(locId: string): Promise<void> {
  const busy = expanding.get(locId);
  if (busy) return busy;
  const p = doExpand(locId).finally(() => expanding.delete(locId));
  expanding.set(locId, p);
  return p;
}

async function doExpand(locId: string) {
  const [loc] = await db.select().from(locations).where(eq(locations.id, locId));
  if (!loc || !isStub(loc)) return;
  const stub = loc.baseData as unknown as StubData;
  const jobs = await db.select().from(quests).where(and(eq(quests.locationId, locId), inArray(quests.status, ["available", "active"])));
  const [region] = loc.parentLocationId ? await db.select({ name: locations.name }).from(locations).where(eq(locations.id, loc.parentLocationId)) : [];
  let spec: LocationSpec;
  try {
    spec = await generateLocation(loc.campaignId, {
      name: loc.name, kind: stub.kind,
      hint: [
        `A ${stub.kind}${region ? ` in ${region.name}` : ""}, ${stub.where}. This is what is known about it (keep to it): ${stub.canonicalDescription}`,
        stub.rumour ? `Rumour about it: ${stub.rumour}` : "",
        stub.people.length ? `These people live here and MUST be in "npcs" with exactly these names: ${stub.people.map((p) => `${p.name} (${p.role})`).join("; ")}.` : "",
        jobs.length ? `They need help with: ${jobs.map((j) => `"${j.title}" (${j.description})`).join("; ")}.` : "",
        stub.direction ? `One exit leads ${opposite(stub.direction) ?? "back"}, toward the road the hero most likely came by.` : "",
      ].filter(Boolean).join("\n"),
    });
  } catch (e) {
    console.warn(`expanding ${loc.name} failed: ${(e as Error).message}`);
    return;
  }
  spec.name = loc.name;
  // the job givers are there even if the writer forgot one
  for (const p of stub.people) {
    if (!spec.npcs.some((n) => n.name.toLowerCase() === p.name.toLowerCase())) {
      spec.npcs.push({ name: p.name, role: p.role, appearance: `A local ${p.role || "resident"} of ${loc.name}.`, personality: "Busy, but glad of help.", attitude: 1 });
    }
  }
  await db.update(locations).set({
    kind: spec.kind || stub.kind, canonicalDescription: spec.canonicalDescription,
    baseData: { ...spec, scale: stub.scale, where: stub.where, rumour: stub.rumour, direction: stub.direction, days: stub.days } as unknown as Record<string, unknown>,
  }).where(eq(locations.id, locId));

  // exits: the ones already linked (roads from elsewhere) stay; the new ones are added
  const linkedHere = await db.select().from(locationConnections).where(eq(locationConnections.toLocationId, locId));
  for (const e of spec.exits) {
    await db.insert(locationConnections).values({ campaignId: loc.campaignId, fromLocationId: locId, toLocationId: null, label: e.label, direction: e.direction, kind: e.kind, hidden: e.hidden });
  }
  // a way back along every road that leads here
  const mine = await db.select().from(locationConnections).where(eq(locationConnections.fromLocationId, locId));
  for (const road of linkedHere) {
    if (mine.some((m) => m.toLocationId === road.fromLocationId)) continue;
    const [origin] = await db.select({ name: locations.name }).from(locations).where(eq(locations.id, road.fromLocationId));
    const back = opposite(road.direction ?? "");
    const words = (origin?.name ?? "").toLowerCase().split(/[^a-z']+/).filter((w) => w.length > 3);
    const guess = mine.find((m) => !m.toLocationId && words.some((w) => m.label.toLowerCase().includes(w)))
      ?? (back ? mine.find((m) => !m.toLocationId && (m.direction ?? "").toLowerCase() === back) : undefined);
    if (guess) { await db.update(locationConnections).set({ toLocationId: road.fromLocationId }).where(eq(locationConnections.id, guess.id)); guess.toLocationId = road.fromLocationId; }
    else await linkPlaces(loc.campaignId, locId, road.fromLocationId);
  }

  const met = await addPeopleAndSecrets(loc.campaignId, locId, spec);
  // job givers: link the quest to the person
  if (met.length) {
    const people = await db.select({ id: npcs.id, name: npcs.name }).from(npcs).where(inArray(npcs.id, met));
    for (const j of jobs) {
      const giver = people.find((p) => j.giver && j.giver.toLowerCase().startsWith(p.name.toLowerCase()));
      if (giver) await db.update(quests).set({ giverNpcId: giver.id }).where(eq(quests.id, j.id));
    }
  }
}

/* ------------------------------------------------------- for the DM */

/** Side jobs and nearby places, for the DM's context. Empty when there is nothing. */
export async function sideContentBlock(campaignId: string, locationId: string | null): Promise<string> {
  if (!locationId) return "";
  const chain = await ancestry(locationId);
  const ids = chain.map((l) => l.id);
  const jobs = await db.select().from(quests).where(and(eq(quests.campaignId, campaignId), eq(quests.status, "available")));
  const here = jobs.filter((j) => j.locationId && ids.includes(j.locationId));
  const region = chain.find((l) => l.scale === "region");
  const nearby = region ? await db.select().from(locations).where(eq(locations.parentLocationId, region.id)) : [];
  const elsewhere = nearby.filter((l) => !ids.includes(l.id)).slice(0, 12);
  const jobsAt = (id: string) => jobs.filter((j) => j.locationId === id).length;
  const lines: string[] = [];
  if (here.length) {
    lines.push(`SIDE JOBS HERE (not the main story; offered by people who live here): ${here.map((j) => `"${j.title}"${j.giver ? ` from ${j.giver}` : ""}: ${j.description}${j.reward ? ` Pays: ${j.reward}.` : ""}`).join(" | ")}`);
  }
  if (elsewhere.length) {
    lines.push(`OTHER PLACES IN ${region!.name.toUpperCase()} (the hero can travel there; use these exact names with enter_location new_place.name): ${elsewhere.map((l) => {
      const b = l.baseData as Partial<StubData> & { where?: string; rumour?: string };
      const n = jobsAt(l.id);
      return `${l.name} (${l.kind}${b.where ? `, ${b.where}` : ""})${b.rumour ? `: ${b.rumour}` : ""}${n ? ` [${n} job${n > 1 ? "s" : ""}]` : ""}`;
    }).join(" | ")}`);
  }
  return lines.join("\n");
}
