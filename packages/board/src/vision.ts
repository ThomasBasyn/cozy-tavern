/**
 * What the hero can see: recursive shadowcasting from their square. Opaque squares
 * (walls, buildings, pillars) block sight. Then light decides:
 *  - bright: everything in line of sight
 *  - dim:    everything in line of sight (dim light still lets you see)
 *  - dark:   only squares within the hero's own light/darkvision, or lit by a light source
 */
import { cells, idx, inside, lightSources, type Board, type Spot } from "./types.js";

const OCTANTS = [
  [1, 0, 0, 1], [0, 1, 1, 0], [0, -1, 1, 0], [-1, 0, 0, 1],
  [-1, 0, 0, -1], [0, -1, -1, 0], [0, 1, -1, 0], [1, 0, 0, -1],
] as const;

/** Squares in line of sight of `from` within `radius` squares. */
export function lineOfSight(b: Board, from: Spot, radius: number): Set<number> {
  const c = cells(b);
  const seen = new Set<number>([idx(b, from.x, from.y)]);
  const opaque = (x: number, y: number) => !inside(b, x, y) || c[idx(b, x, y)]!.opaque;
  for (const [xx, xy, yx, yy] of OCTANTS) {
    const cast = (row: number, start: number, end: number) => {
      if (start < end) return;
      let newStart = 0;
      for (let j = row; j <= radius; j++) {
        let blocked = false;
        for (let dx = -j, dy = -j; dx <= 0; dx++) {
          const lSlope = (dx - 0.5) / (dy + 0.5), rSlope = (dx + 0.5) / (dy - 0.5);
          if (start < rSlope) continue;
          if (end > lSlope) break;
          const X = from.x + dx * xx + dy * xy, Y = from.y + dx * yx + dy * yy;
          if (dx * dx + dy * dy <= radius * radius && inside(b, X, Y)) seen.add(idx(b, X, Y));
          if (blocked) {
            if (opaque(X, Y)) { newStart = rSlope; continue; }
            blocked = false; start = newStart;
          } else if (opaque(X, Y) && j < radius) {
            blocked = true;
            cast(j + 1, start, lSlope);
            newStart = rSlope;
          }
        }
        if (blocked) break;
      }
    };
    cast(1, 1, 0);
  }
  return seen;
}

export interface Senses {
  /** darkvision range in feet (0 if none) */
  darkvisionFt: number;
  /** radius of a light the hero carries (torch 20 ft), 0 if none */
  carriedLightFt: number;
}

/** Visible squares for the hero standing on `from`. */
export function visibleSquares(b: Board, from: Spot, senses: Senses): Set<number> {
  const big = b.scale === "region" || b.scale === "world";
  if (big) return new Set(Array.from({ length: b.w * b.h }, (_, i) => i));
  const maxR = Math.min(60, Math.max(b.w, b.h));
  const los = lineOfSight(b, from, maxR);
  if (b.light !== "dark") return los;

  const own = Math.max(senses.darkvisionFt, senses.carriedLightFt) / b.ftPerTile;
  const lit = new Set<number>();
  for (const l of lightSources(b)) {
    const r = l.ft / b.ftPerTile;
    for (const i of lineOfSight(b, l, Math.ceil(r))) lit.add(i);
  }
  const out = new Set<number>();
  for (const i of los) {
    const x = i % b.w, y = Math.floor(i / b.w);
    if (Math.hypot(x - from.x, y - from.y) <= own + 0.5 || lit.has(i)) out.add(i);
  }
  return out;
}

/** Explored-squares bitmap as a compact base64 string (stored per board). */
export function packBits(set: Set<number>, size: number): string {
  const bytes = new Uint8Array(Math.ceil(size / 8));
  for (const i of set) if (i < size) bytes[i >> 3]! |= 1 << (i & 7);
  let s = "";
  for (const v of bytes) s += String.fromCharCode(v);
  return btoa(s);
}

export function unpackBits(data: string | null | undefined, size: number): Set<number> {
  const out = new Set<number>();
  if (!data) return out;
  const raw = atob(data);
  for (let i = 0; i < Math.min(size, raw.length * 8); i++) if (raw.charCodeAt(i >> 3) & (1 << (i & 7))) out.add(i);
  return out;
}
