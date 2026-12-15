import { describe, it, expect } from "vitest";
import type { Board } from "@cozytavern/board";

process.env.DATABASE_URL ??= "postgres://x@localhost/x";
process.env.SESSION_SECRET ??= "x".repeat(64);
process.env.ENCRYPTION_KEY ??= "0".repeat(64);
const { walkWatched, canSee } = await import("../src/game/notice.js");

function board(light: Board["light"] = "bright"): Board {
  const w = 20, h = 10;
  const g = "s".repeat(w * h).split("");
  for (let y = 0; y < 7; y++) g[y * w + 10] = "#"; // a wall with a gap at the bottom
  return { v: 1, scale: "interior", w, h, ftPerTile: 5, seed: 1, light, ground: g.join(""), objects: [], spawn: { x: 1, y: 1 }, npcs: {}, pois: {}, exits: {}, places: [] };
}
const guard = { id: "g", name: "Guard", at: { x: 15, y: 2 }, passive: 12, darkvisionFt: 0 };
const path = (from: number, to: number, y: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ x: from + i, y }));

describe("walking around", () => {
  it("nobody notices you behind a wall", () => {
    const r = walkWatched(board(), path(1, 8, 2), [guard], { sneak: false, stealthMod: 0, heroLightFt: 0 });
    expect(r.seenBy).toHaveLength(0);
    expect(r.stop).toEqual({ x: 8, y: 2 });
  });

  it("you stop where a hostile first sees you", () => {
    const b = board();
    const p = [...path(1, 8, 8), ...path(9, 14, 8)];
    const r = walkWatched(b, p, [guard], { sneak: false, stealthMod: 0, heroLightFt: 0 });
    expect(r.seenBy.map((x) => x.name)).toEqual(["Guard"]);
    expect(canSee(b, guard, r.stop!, 0, null)).toBe(true);
    expect(r.steps).toBeLessThan(p.length);
  });

  it("sneaking past someone who can't beat your Stealth works", () => {
    const sleepy = { ...guard, passive: 1 };
    const r = walkWatched(board(), path(11, 18, 8), [sleepy], { sneak: true, stealthMod: 5, heroLightFt: 0 });
    expect(r.seenBy).toHaveLength(0);
    expect(r.stealth?.roll.label).toMatch(/Stealth/);
  });

  it("in the dark they only see you with darkvision or a light", () => {
    const b = board("dark");
    expect(canSee(b, guard, { x: 15, y: 8 }, 0, new Set())).toBe(false);
    expect(canSee(b, guard, { x: 15, y: 8 }, 20, new Set())).toBe(true);
    expect(canSee(b, { ...guard, darkvisionFt: 60 }, { x: 15, y: 8 }, 0, new Set())).toBe(true);
  });
});
