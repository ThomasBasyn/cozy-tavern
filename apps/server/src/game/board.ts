/**
 * Boards on the server: one per location, generated once (AI layout -> rasterized board,
 * or a fallback layout), then canon. Holds token positions and the explored fog per board,
 * moves the hero within their speed, and builds zoom-out layers (room -> town -> region -> world).
 */
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  fallbackLayout, hashString, idx, settlePlaces, nearestFree, packBits, pathTo, rasterize, scaleOf, unpackBits, visibleSquares, cells,
  type Board, type Layout, type Scale, type Senses, type Spot,
} from "@cozytavern/board";
import { db } from "../db/client.js";
import { boards, campaigns, locationConnections, locations, npcs } from "../db/schema.js";
import { chat } from "../ai/openrouter.js";
import { parseJsonLoose, type LocationSpec } from "./world.js";
import type { Sheet } from "./character.js";
import type { HeroState } from "./hero.js";
import { expandStub, spotFrom } from "./gazetteer.js";

export interface BoardState {
  /** token id ("hero", npc id, foe id) -> square */
  tokens: Record<string, Spot>;
  /** squares the hero has ever seen (base64 bitmap) */
  explored: string;
}

const UP: Record<Scale, Scale[]> = {
  interior: ["site", "town", "region"],
  site: ["town", "region"],
  town: ["region"],
  region: ["world"],
  world: [],
};

export function scaleOfLocation(loc: { kind: string; baseData: Record<string, unknown> }): Scale {
  const s = loc.baseData?.scale as Scale | undefined;
  return s ?? scaleOf(loc.kind);
}

/* --------------------------------------------------------- AI layouts */

const OBJECTS_LOCAL = "building (exterior seen from above; use 'buildings' instead), tree, pine, bush, rock, boulder, flowers, tuft, reeds, crate, barrel, cart, well, fence (use w or h for a line), wall_low, table, chair, bench, bed, hearth, bar, shelf, chest, rug (c = colour), stairs, door, lamp, torch, statue, fountain, stall, tent, campfire, dock, boat, anvil, forge, haystack, crops, sign, grave, altar, pillar, debris, log, stump, trapdoor, cauldron, sack, weaponrack, banner, chain_post";
const TERRAINS = "grass, meadow, dirt, path, cobble, flagstone, planks, bridge, deep_water, shallow_water, sand, forest, farmland, marsh, snow, hills, mountain, rock_wall, stone_wall, timber_wall, void";

function layoutPrompt(scale: Scale): string {
  const common = `You draw a top-down battle map for a D&D game as JSON. Coordinates are grid squares, x to the right (0..w-1), y down (0..h-1).
Terrains: ${TERRAINS}. Return ONE JSON object only.`;
  if (scale === "interior") return `${common}
Scale: interior, 1 square = 5 ft. Size: w 18-34, h 14-28 (fit the place; a small cottage is small, a great hall is big).
{ "scale": "interior", "w", "h", "base": "void" (or "rock_wall" for caves), "light": "dim"|"dark"|"bright",
  "rooms": [{ "rect": [x,y,w,h], "floor": "planks"|"flagstone"|"dirt", "wall": "stone_wall"|"timber_wall"|"rock_wall", "doors": [[x,y]] }]  (walls are the rect border; rooms may share walls; doors sit ON a wall square),
  "areas": [{ "terrain", "rect": [x,y,w,h] | "ellipse": [cx,cy,rx,ry] }]  (caves: carve dirt/flagstone areas out of rock_wall),
  "objects": [{ "t", "x", "y", "w"?, "h"?, "n"? }]  (25-60 objects: furniture, clutter, light sources; use w/h for long things like a bar),
  "spawn": [x,y], "npcs": { "Name": [x,y] }, "pois": { "Name": [x,y] }, "exits": { "Exit label": [x,y] } }
Objects: ${OBJECTS_LOCAL}.
Make it feel lived-in and match the description exactly (where the hearth, bar, doors and rooms are). Exits are doors, stairs or trapdoors.`;
  if (scale === "site" || scale === "town") return `${common}
Scale: ${scale}, 1 square = ${scale === "town" ? "10 ft (a whole village or town)" : "5 ft (one outdoor area: a street, landing, clearing, farm)"}. Size: w ${scale === "town" ? "36-48" : "26-40"}, h ${scale === "town" ? "30-44" : "22-34"}.
{ "scale": "${scale}", "w", "h", "base": "grass"|"forest"|"sand"|"snow"|..., "light": "bright"|"dim"|"dark",
  "areas": [{ "terrain", "rect" | "ellipse" | "poly": [[x,y],...] }]  (squares, plazas, ponds, fields, forest patches),
  "paths": [{ "terrain": "cobble"|"path"|"dirt"|"deep_water"|"shallow_water", "width": 1-5, "points": [[x,y],...] }]  (roads and rivers, crossing the map edge where they lead away; a road over water becomes a bridge),
  "buildings": [{ "rect": [x,y,w,h], "roof": "thatch"|"red"|"slate"|"wood", "name"?, "door": [x,y] (on the building's edge) }]  (${scale === "town" ? "15-35 buildings, larger ones for important places" : "0-8"}),
  "objects": [{ "t", "x", "y", "w"?, "h"?, "n"? }]  (${scale === "town" ? "15-40" : "25-60"} props: carts, barrels, crates, stalls, wells, fences, docks, boats, lamps, signs…),
  "scatter": [{ "t": "tree"|"pine"|"bush"|"rock"|"flowers"|"tuft"|"reeds", "area": [x,y,w,h], "density": 0.02-0.5 }],
  "spawn": [x,y], "npcs": { "Name": [x,y] }, "pois": { "Name": [x,y] }, "exits": { "Exit label": [x,y] } (on the map edge where the road/path leaves, or at a building door) }
Objects: ${OBJECTS_LOCAL}.
Rich, natural and readable like a hand-painted battle map. Match the description.`;
  return `${common}
Scale: ${scale}, 1 square = ${scale === "region" ? "1 mile" : "10 miles"}. Size: w 48-64, h 36-48.
{ "scale": "${scale}", "w", "h", "base": ${scale === "world" ? '"deep_water" (sea) with land areas' : '"grass"'},
  "areas": [{ "terrain": "grass"|"forest"|"hills"|"mountain"|"marsh"|"farmland"|"sand"|"snow"|"deep_water", "poly": [[x,y],...] | "ellipse": [cx,cy,rx,ry] }]  (natural shapes: forests, ranges, lakes${scale === "world" ? ", continents and islands" : ""}),
  "paths": [{ "terrain": "deep_water" (rivers, width 1-2) | "path"|"cobble" (roads, width 1), "points": [[x,y],...] }],
  "places": [{ "name", "kind": "city"|"town"|"village"|"hamlet"|"castle"|"tower"|"ruin"|"cave"|"camp", "x", "y" }]  (6-${scale === "world" ? "16" : "14"}; every given place MUST be included with its exact name),
  "objects": [{ "t": "label", "x", "y", "n": "name of a forest, range or sea" }],
  "spawn": [x,y] }
Geography must make sense: rivers run from mountains to lakes or the sea, roads link settlements.`;
}

async function aiLayout(campaignId: string, scale: Scale, brief: string): Promise<Layout | null> {
  try {
    const res = await chat({
      task: "location", campaignId, json: true,
      messages: [{ role: "system", content: layoutPrompt(scale) }, { role: "user", content: brief }],
    });
    const raw = parseJsonLoose(res.content) as Layout;
    if (!raw || typeof raw !== "object") return null;
    return { ...raw, scale };
  } catch (e) {
    console.warn(`board layout failed: ${(e as Error).message}`);
    return null;
  }
}

/* ------------------------------------------------------- board storage */

const inflight = new Map<string, Promise<void>>();

async function locationInfo(locId: string) {
  const [loc] = await db.select().from(locations).where(eq(locations.id, locId));
  if (!loc) return null;
  const spec = loc.baseData as unknown as LocationSpec & { scale?: Scale };
  const exits = await db.select().from(locationConnections).where(eq(locationConnections.fromLocationId, locId));
  const here = await db.select({ name: npcs.name }).from(npcs).where(and(eq(npcs.homeLocationId, locId)));
  const children = await db.select({ id: locations.id, name: locations.name, kind: locations.kind, baseData: locations.baseData }).from(locations).where(eq(locations.parentLocationId, locId));
  return { loc, spec, exits, npcNames: here.map((n) => n.name), children };
}

/** Make the board for a location (AI layout, fallback when that fails). */
async function generateBoard(locId: string): Promise<void> {
  // a place you've only heard of gets its full canon first (people, exits, description)
  await expandStub(locId);
  const info = await locationInfo(locId);
  if (!info) return;
  const { loc, spec, exits, npcNames, children } = info;
  const scale = scaleOfLocation(loc);
  const [camp] = await db.select({ notes: campaigns.worldNotes, prompt: campaigns.settingPrompt }).from(campaigns).where(eq(campaigns.id, loc.campaignId));
  const pois = (spec.pointsOfInterest ?? []).map((p) => p.name);
  const changes = ((loc.currentState as { changes?: { change: string }[] })?.changes ?? []).map((c) => c.change);
  const big = scale === "region" || scale === "world";
  const knownPlaces = big ? children.map((c) => ({ name: c.name, kind: c.kind, link: c.id })) : [];
  const brief = [
    `PLACE: ${loc.name} (${loc.kind})`,
    loc.canonicalDescription,
    spec.ambience ? `Ambience: ${spec.ambience}` : "",
    changes.length ? `Changed since (show this on the map): ${changes.join("; ")}` : "",
    pois.length ? `Points of interest (put each in "pois" with this exact name): ${pois.join(" | ")}` : "",
    !big && exits.length ? `Exits (put each in "exits" with this exact label): ${exits.map((e) => `${e.label}${e.direction ? ` [${e.direction}]` : ""}`).join(" | ")}` : "",
    !big && npcNames.length ? `People usually here (put each in "npcs"): ${npcNames.join(" | ")}` : "",
    !big && children.length ? `Buildings that are known places (give them this exact name): ${children.map((c) => c.name).join(" | ")}` : "",
    big && knownPlaces.length ? `Known places that MUST be on the map with these exact names (keep the distances and directions roughly right; 1 day on foot is about 6 squares): ${children.map((p) => `${p.name} (${p.kind}${(p.baseData as { where?: string }).where ? `, ${(p.baseData as { where?: string }).where}` : ""})`).join(" | ")}` : "",
    `WORLD NOTES: ${(camp?.notes || camp?.prompt || "").slice(0, 1800)}`,
  ].filter(Boolean).join("\n\n");

  const seed = hashString(loc.id);
  let layout = await aiLayout(loc.campaignId, scale, brief);
  let board: Board | null = null;
  if (layout) {
    try { board = rasterize(layout, seed); } catch (e) { console.warn(`rasterize failed: ${(e as Error).message}`); }
  }
  if (!board || (!big && cells(board).filter((c) => !c.block).length < 40)) {
    layout = fallbackLayout({ name: loc.name, kind: loc.kind, pois, exits: exits.map((e) => e.label), npcs: npcNames, places: knownPlaces, buildings: children.map((c) => ({ name: c.name, link: c.id })) }, seed);
    board = rasterize(layout, seed);
  }
  // link known child places / buildings by name
  for (const c of children) {
    const p = board.places.find((x) => x.name.toLowerCase() === c.name.toLowerCase());
    if (p) p.link = c.id;
    const b = board.objects.find((o) => (o.t === "building" || o.t === "door") && o.n?.toLowerCase() === c.name.toLowerCase());
    if (b) b.link = c.id;
  }
  // region/world: every known place is on the map, even when the drawing forgot one
  if (big) {
    const missing = children.filter((c) => !board!.places.some((p) => p.link === c.id));
    if (missing.length) {
      const homeChild = children.find((c) => (c.baseData as { where?: string }).where === "" && board!.places.some((p) => p.link === c.id))
        ?? children.find((c) => board!.places.some((p) => p.link === c.id && !(c.baseData as { direction?: string }).direction));
      const hp = homeChild ? board.places.find((p) => p.link === homeChild.id) : undefined;
      const anchor = hp ? { x: hp.x, y: hp.y } : { x: Math.floor(board.w / 2), y: Math.floor(board.h / 2) };
      for (const c of missing) {
        const bd = c.baseData as { direction?: string; days?: number };
        const want = bd.direction ? spotFrom(anchor, bd.direction, bd.days ?? 1) : anchor;
        const free = nearestFree(board, { x: Math.max(2, Math.min(board.w - 3, want.x)), y: Math.max(2, Math.min(board.h - 3, want.y)) });
        board.places.push({ name: c.name, kind: placeKind(c.kind), x: free.x, y: free.y, link: c.id });
      }
      settlePlaces(board);
    }
  }
  const state: BoardState = { tokens: {}, explored: "" };
  await db.insert(boards).values({
    locationId: loc.id, width: board.w, height: board.h,
    baseGrid: board as unknown as Record<string, unknown>, currentGrid: state as unknown as Record<string, unknown>,
  }).onConflictDoNothing();
  if (!loc.baseData.scale) await db.update(locations).set({ baseData: { ...loc.baseData, scale } }).where(eq(locations.id, loc.id));
}

/** The board of a location, or null while it is being drawn (generation starts in the background). */
export async function boardFor(locId: string): Promise<{ id: string; board: Board; state: BoardState; version: number } | null> {
  const [row] = await db.select().from(boards).where(eq(boards.locationId, locId));
  if (row) {
    const board = row.baseGrid as unknown as Board;
    // older region maps could put a town in a river: move it onto the bank (once, then saved)
    if (settlePlaces(board)) {
      await db.update(boards).set({ baseGrid: board as unknown as Record<string, unknown>, version: row.version + 1 }).where(eq(boards.id, row.id));
      return { id: row.id, board, state: row.currentGrid as unknown as BoardState, version: row.version + 1 };
    }
    return { id: row.id, board, state: row.currentGrid as unknown as BoardState, version: row.version };
  }
  if (!inflight.has(locId)) {
    inflight.set(locId, generateBoard(locId).catch((e) => console.error(`board generation failed: ${(e as Error).message}`)).finally(() => inflight.delete(locId)));
  }
  return null;
}

export async function waitForBoard(locId: string): Promise<Awaited<ReturnType<typeof boardFor>>> {
  const b = await boardFor(locId);
  if (b) return b;
  await inflight.get(locId);
  return boardFor(locId);
}

async function saveState(boardId: string, state: BoardState) {
  await db.update(boards).set({ currentGrid: state as unknown as Record<string, unknown>, updatedAt: new Date() }).where(eq(boards.id, boardId));
}

/* --------------------------------------------------------------- senses */

export function sensesOf(sheet: Sheet, state: HeroState): Senses {
  let dv = 0;
  for (const f of sheet.features) {
    const m = `${f.name} ${f.description}`.match(/Darkvision[^0-9]{0,40}(\d+)\s*f(ee)?t/i);
    if (m) dv = Math.max(dv, Number(m[1]));
    else if (/^Darkvision/i.test(f.name)) dv = Math.max(dv, 60);
  }
  const held = state.inventory.filter((i) => i.slot);
  const light = held.some((i) => /lantern/i.test(i.name)) ? 30 : held.some((i) => /torch/i.test(i.name)) ? 20 : 0;
  return { darkvisionFt: dv, carriedLightFt: light };
}

/* --------------------------------------------------------------- tokens */

export interface TokenInfo { id: string; kind: "hero" | "npc" | "foe"; name: string; x: number; y: number; hp?: number; hpMax?: number }

/**
 * Put everyone in place on the hero's current board: the hero (where they were, at the exit
 * they came through, or the spawn), the NPCs who are here, and the foes of a fight.
 */
export async function syncTokens(campaignId: string, locId: string, opts: { arrivedVia?: string | null; foes?: { id: string; name: string; hp: number; hpMax: number; down: boolean }[] } = {}) {
  const b = await waitForBoard(locId);
  if (!b) return null;
  const { board, state } = b;
  const present = await db.select({ id: npcs.id, name: npcs.name }).from(npcs).where(and(eq(npcs.currentLocationId, locId), eq(npcs.alive, true)));
  const companions = await db.select({ id: npcs.id, name: npcs.name }).from(npcs).where(and(eq(npcs.campaignId, campaignId), eq(npcs.isCompanion, true), eq(npcs.alive, true)));
  const tokens: Record<string, Spot> = {};
  const occupied = new Set<number>();
  const place = (id: string, want: Spot) => {
    const s = nearestFree(board, want, occupied);
    tokens[id] = s;
    occupied.add(idx(board, s.x, s.y));
  };

  // hero first
  let heroAt = state.tokens.hero;
  if (opts.arrivedVia) {
    const conn = Object.entries(board.exits).find(([label]) => label.toLowerCase() === opts.arrivedVia!.toLowerCase());
    if (conn) heroAt = conn[1];
  }
  place("hero", heroAt ?? board.spawn);
  const hero = tokens.hero!;
  for (const n of present) place(n.id, state.tokens[n.id] ?? board.npcs[n.name] ?? { x: hero.x + 2, y: hero.y - 1 });
  for (const n of companions) place(n.id, state.tokens[n.id] ?? { x: hero.x - 1, y: hero.y + 1 });
  const foes = (opts.foes ?? []).filter((f) => !f.down);
  foes.forEach((f, i) => {
    const a = (i / Math.max(1, foes.length)) * Math.PI * 2;
    place(f.id, state.tokens[f.id] ?? { x: Math.round(hero.x + Math.cos(a) * 5), y: Math.round(hero.y + Math.sin(a) * 5) });
  });
  const next: BoardState = { ...state, tokens };
  await saveState(b.id, next);
  return { ...b, state: next };
}

/** Mark what the hero sees now as explored. */
export function exploreFrom(board: Board, state: BoardState, from: Spot, senses: Senses): { state: BoardState; visible: Set<number> } {
  const visible = visibleSquares(board, from, senses);
  const explored = unpackBits(state.explored, board.w * board.h);
  for (const i of visible) explored.add(i);
  return { state: { ...state, explored: packBits(explored, board.w * board.h) }, visible };
}

/* ------------------------------------------------------------- movement */

export const moveSchema = z.object({ x: z.number().int().min(0).max(200), y: z.number().int().min(0).max(200), sneak: z.boolean().optional() });

/**
 * Move the hero on their current map. `budgetFt` limits it (old-style fights without a map
 * fight); outside fights it's unlimited. `watch` decides where the walk stops (someone hostile
 * spotting the hero on the way).
 */
export async function moveHero(campaignId: string, locId: string, to: Spot, budgetFt: number, senses: Senses, watch?: (board: Board, path: Spot[], tokens: Record<string, Spot>) => Promise<{ stop: Spot | null; steps: number }>) {
  const b = await boardFor(locId);
  if (!b) return { error: "The map is still being drawn." } as const;
  const { board } = b;
  const big = board.scale === "region" || board.scale === "world";
  if (big) return { error: "On this map you travel by telling the DM where you go." } as const;
  const from = b.state.tokens.hero ?? board.spawn;
  const occupied = new Set(Object.entries(b.state.tokens).filter(([k]) => k !== "hero").map(([, s]) => idx(board, s.x, s.y)));
  const route = pathTo(board, from, to, budgetFt, occupied);
  if (!route) return { error: budgetFt <= 0 ? "You've used all your movement this turn." : budgetFt < 10_000 ? "You can't get there with the movement you have left." : "You can't get there from here." } as const;
  let path = route.path;
  let end: Spot = { x: to.x, y: to.y };
  if (watch) {
    const w = await watch(board, path, b.state.tokens);
    if (w.stop) { end = w.stop; path = path.slice(0, w.steps); }
  }
  let state: BoardState = { ...b.state, tokens: { ...b.state.tokens, hero: end } };
  for (const s of path) state = exploreFrom(board, state, s, senses).state;
  await saveState(b.id, state);
  void campaignId;
  return { path, costFt: route.costFt, end, state } as const;
}

/* -------------------------------------------------------------- zoom out */

const PARENT_PICK = `You place a location inside the world of a D&D campaign. Given the CHILD place, decide the larger place that contains it.
Return ONE JSON object: { "existing": "exact name of one of the EXISTING places, or null", "name": "name of the containing place if new", "kind": "a short kind word (village, town, city, valley, barony, region, world, forest, road...)", "scale": one of the ALLOWED scales, "description": "60-120 words: what the containing place looks like (canon)" }
Prefer an EXISTING place when the child clearly lies inside it. Use names from the WORLD NOTES when they fit.`;

/** The location one zoom level up (created and drawn on first use). */
export async function ensureParent(campaignId: string, locId: string): Promise<string | null> {
  const [loc] = await db.select().from(locations).where(eq(locations.id, locId));
  if (!loc) return null;
  if (loc.parentLocationId) return loc.parentLocationId;
  const scale = scaleOfLocation(loc);
  const allowed = UP[scale];
  if (!allowed.length) return null;
  const all = await db.select().from(locations).where(eq(locations.campaignId, campaignId));
  const existing = all.filter((l) => l.id !== loc.id && allowed.includes(scaleOfLocation(l)));
  const [camp] = await db.select({ notes: campaigns.worldNotes, prompt: campaigns.settingPrompt }).from(campaigns).where(eq(campaigns.id, campaignId));

  let pick: { existing?: string | null; name?: string; kind?: string; scale?: string; description?: string } = {};
  try {
    const res = await chat({
      task: "location", campaignId, json: true,
      messages: [
        { role: "system", content: PARENT_PICK },
        { role: "user", content: `CHILD: ${loc.name} (${loc.kind}, scale ${scale})\n${loc.canonicalDescription}\n\nALLOWED scales: ${allowed.join(", ")}\n\nEXISTING places: ${existing.map((e) => `${e.name} (${e.kind}, ${scaleOfLocation(e)})`).join(" | ") || "none"}\n\nWORLD NOTES: ${(camp?.notes || camp?.prompt || "").slice(0, 2000)}` },
      ],
    });
    pick = parseJsonLoose(res.content) as typeof pick;
  } catch (e) {
    console.warn(`parent pick failed: ${(e as Error).message}`);
  }

  let parentId: string | null = null;
  const reuse = pick.existing ? existing.find((e) => e.name.toLowerCase() === String(pick.existing).toLowerCase()) : undefined;
  if (reuse) parentId = reuse.id;
  else {
    const pScale = (allowed.includes(pick.scale as Scale) ? pick.scale : allowed[allowed.length > 1 && scale === "interior" ? 1 : 0]) as Scale;
    const name = (pick.name || (pScale === "world" ? "The Known World" : pScale === "region" ? "The Surrounding Lands" : `Around ${loc.name}`)).slice(0, 80);
    const same = all.find((l) => l.name.toLowerCase() === name.toLowerCase());
    if (same) parentId = same.id;
    else {
      const [created] = await db.insert(locations).values({
        campaignId, name, kind: pick.kind || pScale, canonicalDescription: (pick.description || `The ${pScale} around ${loc.name}.`).slice(0, 2500),
        baseData: { name, kind: pick.kind || pScale, canonicalDescription: pick.description ?? "", ambience: "", pointsOfInterest: [], exits: [], npcs: [], secrets: [], scale: pScale },
        currentState: { changes: [] }, discovered: true,
      }).returning({ id: locations.id });
      parentId = created!.id;
    }
  }
  await db.update(locations).set({ parentLocationId: parentId }).where(eq(locations.id, loc.id));
  // a parent that is already drawn gets the child added to it
  if (parentId) await addChildToBoard(parentId, { id: loc.id, name: loc.name, kind: loc.kind });
  return parentId;
}

const PLACE_KINDS = new Set(["city", "town", "village", "hamlet", "castle", "tower", "ruin", "cave", "camp"]);
function placeKind(kind: string): Board["places"][number]["kind"] {
  const k = kind.toLowerCase();
  return (PLACE_KINDS.has(k) ? k : scaleOf(kind) === "town" ? "town" : /ruin|tomb|crypt|chapel|shrine/.test(k) ? "ruin" : /cave|mine|lair/.test(k) ? "cave" : /tower/.test(k) ? "tower" : /keep|fort|castle/.test(k) ? "castle" : /camp/.test(k) ? "camp" : "village") as Board["places"][number]["kind"];
}

/** Put a newly linked child on an existing parent board (a building or a place marker). `at`: where on a region map. */
export async function addChildToBoard(parentId: string, child: { id: string; name: string; kind: string }, at?: Spot) {
  const [row] = await db.select().from(boards).where(eq(boards.locationId, parentId));
  if (!row) return;
  const board = row.baseGrid as unknown as Board;
  const big = board.scale === "region" || board.scale === "world";
  const lname = child.name.toLowerCase();
  if (big) {
    const p = board.places.find((x) => x.name.toLowerCase() === lname);
    if (p) p.link = child.id;
    else {
      const want = at ?? { x: Math.floor(board.w / 2) + (hashString(child.id) % 9) - 4, y: Math.floor(board.h / 2) + (hashString(child.name) % 7) - 3 };
      const free = nearestFree(board, { x: Math.max(2, Math.min(board.w - 3, want.x)), y: Math.max(2, Math.min(board.h - 3, want.y)) });
      board.places.push({ name: child.name, kind: placeKind(child.kind), x: free.x, y: free.y, link: child.id });
      settlePlaces(board);
    }
  } else {
    const named = board.objects.find((o) => o.t === "building" && o.n?.toLowerCase() === lname);
    const target = named ?? board.objects.find((o) => o.t === "building" && !o.link && !o.n);
    if (target) { target.link = child.id; target.n = child.name; }
    const door = board.objects.find((o) => o.t === "door" && target && o.x >= target.x && o.x < target.x + (target.w ?? 1) && o.y >= target.y && o.y < target.y + (target.h ?? 1));
    if (door) { door.link = child.id; door.n = child.name; }
  }
  await db.update(boards).set({ baseGrid: board as unknown as Record<string, unknown>, version: row.version + 1 }).where(eq(boards.id, row.id));
}

/** Chain of locations from the given one up to the top (current first). */
export async function ancestry(locId: string): Promise<{ id: string; name: string; scale: Scale }[]> {
  const out: { id: string; name: string; scale: Scale }[] = [];
  let cur: string | null = locId;
  for (let n = 0; cur && n < 8; n++) {
    const rows: (typeof locations.$inferSelect)[] = await db.select().from(locations).where(eq(locations.id, cur));
    const l = rows[0];
    if (!l) break;
    out.push({ id: l.id, name: l.name, scale: scaleOfLocation(l) });
    cur = l.parentLocationId;
  }
  return out;
}

/** Where to show the hero on an ancestor board: the marker of the child they are inside. */
export async function heroMarkerOn(board: Board, chain: { id: string }[]): Promise<Spot | null> {
  for (const c of chain) {
    const p = board.places.find((x) => x.link === c.id);
    if (p) return { x: p.x, y: p.y };
    const o = board.objects.find((x) => (x.t === "door" || x.t === "building") && x.link === c.id);
    if (o) return o.t === "door" ? { x: o.x, y: o.y } : { x: o.x + Math.floor((o.w ?? 1) / 2), y: o.y + (o.h ?? 1) };
  }
  return null;
}

export async function namesOf(ids: string[]) {
  if (!ids.length) return [];
  return db.select({ id: locations.id, name: locations.name }).from(locations).where(inArray(locations.id, ids));
}

/* --------------------------------------------- DM moves the hero (story) */

/** Move the hero next to a named person, exit, point of interest or object. */
export async function moveHeroToward(campaignId: string, locId: string, target: string, people: { id: string; name: string }[], budgetFt: number, senses: Senses): Promise<{ ok: boolean; message: string }> {
  const b = await boardFor(locId);
  if (!b) return { ok: false, message: "The map is still being drawn; just narrate it." };
  const { board } = b;
  const t = target.trim().toLowerCase().replace(/^(the|a|an)\s+/, "");
  if (!t) return { ok: false, message: "Say where to." };
  let goal: Spot | null = null;
  const person = people.find((p) => p.name.toLowerCase() === t || p.name.toLowerCase().split(" ")[0] === t.split(" ")[0]);
  if (person && b.state.tokens[person.id]) goal = b.state.tokens[person.id]!;
  goal ??= Object.entries(board.exits).find(([k]) => k.toLowerCase().includes(t) || t.includes(k.toLowerCase()))?.[1] ?? null;
  goal ??= Object.entries(board.pois).find(([k]) => k.toLowerCase().includes(t) || t.includes(k.toLowerCase()))?.[1] ?? null;
  if (!goal) {
    const o = board.objects.find((x) => (x.n && x.n.toLowerCase().includes(t)) || t.includes(x.t.replace("_", " ")));
    if (o) goal = { x: o.x, y: o.y };
  }
  if (!goal) return { ok: false, message: `There is no "${target}" on the map; narrate it without moving the token.` };
  const from = b.state.tokens.hero ?? board.spawn;
  const occupied = new Set(Object.entries(b.state.tokens).filter(([k]) => k !== "hero").map(([, s]) => idx(board, s.x, s.y)));
  // the goal itself may be blocked (a bar, a person): stand next to it
  const stand = cells(board)[idx(board, goal.x, goal.y)]!.block || occupied.has(idx(board, goal.x, goal.y)) ? nearestFree(board, goal, occupied) : goal;
  const route = pathTo(board, from, stand, budgetFt, occupied);
  if (!route) return { ok: false, message: budgetFt < 1000 ? "Too far to reach with the movement left this turn." : "The hero can't get there from here (blocked)." };
  let state: BoardState = { ...b.state, tokens: { ...b.state.tokens, hero: stand } };
  state = exploreFrom(board, state, stand, senses).state;
  await saveState(b.id, state);
  void campaignId;
  return { ok: true, message: `Hero moved ${route.costFt} ft to (${stand.x},${stand.y}), next to ${target}.` };
}
