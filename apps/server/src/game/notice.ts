/**
 * Walking around freely outside fights. Nobody cares where you stroll, except people who are
 * hostile to you: when one of them can see you along your way (line of sight, light, distance),
 * you stop there and the DM gets to react. Sneaking turns that into Stealth against their
 * passive Perception. Each hostile notices you once per visit to a place.
 */
import { and, eq } from "drizzle-orm";
import { cryptoRng, d20Test } from "@cozytavern/rules";
import { cells, clearLine, gridDist, idx, lightSources, lineOfSight, type Board, type Spot } from "@cozytavern/board";
import { db } from "../db/client.js";
import { npcs } from "../db/schema.js";
import { findMonster, npcStatBlock } from "./combat/stats.js";
import type { RollEvent } from "./dm-tools.js";
import { randomUUID } from "node:crypto";

export interface Watcher { id: string; name: string; at: Spot; passive: number; darkvisionFt: number }

/** Hostile people on this map (attitude -3 or worse). */
export async function watchersOn(campaignId: string, locId: string, tokens: Record<string, Spot>, skip: string[]): Promise<Watcher[]> {
  const rows = await db.select().from(npcs).where(and(eq(npcs.campaignId, campaignId), eq(npcs.currentLocationId, locId), eq(npcs.alive, true)));
  return rows.filter((n) => n.attitude <= -3 && !n.isCompanion && tokens[n.id] && !skip.includes(n.id)).map((n) => {
    const m = findMonster(npcStatBlock(`${n.personality} ${n.appearance} ${n.name}`)) ?? findMonster("Commoner")!;
    const dv = Number(String(m.senses?.darkvision ?? "0").match(/\d+/)?.[0] ?? 0);
    return { id: n.id, name: n.name, at: tokens[n.id]!, passive: Number(m.senses?.passive_perception ?? 10), darkvisionFt: dv };
  });
}

/** Squares lit by light sources (only matters on dark maps). */
function litSet(b: Board): Set<number> | null {
  if (b.light !== "dark") return null;
  const lit = new Set<number>();
  for (const l of lightSources(b)) for (const i of lineOfSight(b, l, Math.ceil(l.ft / b.ftPerTile))) lit.add(i);
  return lit;
}

/** Can the watcher see the hero standing on `s`? */
export function canSee(b: Board, w: Watcher, s: Spot, heroLightFt: number, lit: Set<number> | null, cl = cells(b)): boolean {
  const d = gridDist(w.at, s) * b.ftPerTile;
  if (d > (b.light === "dim" ? 60 : 120)) return false;
  if (!clearLine(b, w.at, s, cl)) return false;
  if (!lit) return true;
  return lit.has(idx(b, s.x, s.y)) || heroLightFt > 0 || w.darkvisionFt >= d;
}

/**
 * Walk the path square by square. Returns where the hero ends up: the goal, or the square
 * where a hostile spotted them (with the Stealth roll when sneaking).
 */
export function walkWatched(b: Board, path: Spot[], watchers: Watcher[], opts: { sneak: boolean; stealthMod: number; heroLightFt: number }) {
  const cl = cells(b);
  const lit = litSet(b);
  let stealth: { total: number; roll: RollEvent } | null = null;
  if (opts.sneak && watchers.length) {
    const r = d20Test({ abilityMod: opts.stealthMod }, cryptoRng);
    stealth = { total: r.total, roll: { id: randomUUID(), kind: "check", label: "Stealth (sneaking)", formula: `1d20${opts.stealthMod >= 0 ? "+" : ""}${opts.stealthMod}`, dice: r.rolls, modifier: r.modifier, total: r.total, advantage: r.advantage } };
  }
  for (let i = 0; i < path.length; i++) {
    const s = path[i]!;
    const seenBy = watchers.filter((w) => canSee(b, w, s, opts.heroLightFt, lit, cl) && (!stealth || w.passive >= stealth.total));
    if (seenBy.length) return { stop: s, steps: i + 1, seenBy, stealth };
  }
  return { stop: path[path.length - 1] ?? null, steps: path.length, seenBy: [] as Watcher[], stealth };
}

/** What the DM is told when someone spots the hero. */
export function noticeEvent(names: string[], heroName: string, place: string, sneaking: boolean): string {
  const who = names.join(" and ");
  return sneaking
    ? `${heroName} tries to sneak through ${place}, but ${who} ${names.length > 1 ? "spot" : "spots"} them (the Stealth roll was not good enough).`
    : `${heroName} walks through ${place} and ${who} ${names.length > 1 ? "notice" : "notices"} them.`;
}
