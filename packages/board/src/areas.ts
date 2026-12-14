/**
 * Combat geometry on the grid, shared by the server (rules) and the browser (previews):
 *  - distance in feet (SRD 5.2: every square, also diagonal, is 5 ft),
 *  - a clear line between two squares and the cover in between,
 *  - the squares inside a spell's area (sphere, cone, cube, line, emanation, cylinder).
 */
import { cells, idx, inside, type Board, type Cell, type Spot } from "./types.js";
import { lineOfSight } from "./vision.js";

export type AreaShape = "sphere" | "cone" | "cube" | "line" | "emanation" | "cylinder";

export interface AreaSpec {
  shape: AreaShape;
  /** radius (sphere, cylinder, emanation), length (cone, line) or side (cube), in feet */
  sizeFt: number;
  /** line width in feet (default 5) */
  widthFt?: number;
  /** true when the area starts at the caster (cone, line, self cube, emanation) */
  fromSelf: boolean;
}

/** Distance between two squares in squares (diagonals count as 1). */
export const gridDist = (a: Spot, b: Spot) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
/** Distance between two squares in feet. */
export const distFt = (b: { ftPerTile: number }, a: Spot, c: Spot) => gridDist(a, c) * b.ftPerTile;

/** Squares crossed by the straight line between two square centres (start and end excluded). */
export function squaresBetween(a: Spot, b: Spot): Spot[] {
  const out: Spot[] = [];
  const seen = new Set<string>([`${a.x},${a.y}`, `${b.x},${b.y}`]);
  const dx = b.x - a.x, dy = b.y - a.y;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) * 6));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const fx = a.x + 0.5 + dx * t, fy = a.y + 0.5 + dy * t;
    // a line that runs exactly along a corner touches two squares; take the one nearer the centre line
    const x = Math.floor(fx), y = Math.floor(fy);
    const k = `${x},${y}`;
    if (!seen.has(k)) { seen.add(k); out.push({ x, y }); }
  }
  return out;
}

/** True when nothing opaque stands between the two squares. */
export function clearLine(b: Board, a: Spot, c: Spot, cl: Cell[] = cells(b)): boolean {
  return squaresBetween(a, c).every((s) => inside(b, s.x, s.y) && !cl[idx(b, s.x, s.y)]!.opaque);
}

export interface CoverResult {
  /** "none" | "half" (+2 AC) | "three-quarters" (+5 AC) | "total" (can't be targeted) */
  level: "none" | "half" | "three-quarters" | "total";
  bonus: number;
}

/**
 * Cover between an attacker and a target: walls and other opaque things give total cover,
 * low obstacles (fences, low walls, carts, wells) and other creatures in the way give
 * half cover, two or more of them three-quarters cover.
 */
export function coverBetween(b: Board, from: Spot, to: Spot, creatures: Spot[] = [], cl: Cell[] = cells(b)): CoverResult {
  let n = 0;
  for (const s of squaresBetween(from, to)) {
    if (!inside(b, s.x, s.y)) return { level: "total", bonus: 0 };
    const c = cl[idx(b, s.x, s.y)]!;
    if (c.opaque) return { level: "total", bonus: 0 };
    if (c.block || creatures.some((k) => k.x === s.x && k.y === s.y)) n++;
  }
  if (n >= 2) return { level: "three-quarters", bonus: 5 };
  if (n === 1) return { level: "half", bonus: 2 };
  return { level: "none", bonus: 0 };
}

/**
 * Squares covered by an area. `caster` is where the caster stands, `point` the square they
 * aim at (the centre of a sphere, or the direction of a cone, line or self cube).
 * Squares behind total cover from the point of origin are left out.
 */
export function areaSquares(b: Board, area: AreaSpec, caster: Spot, point: Spot): Spot[] {
  const tile = b.ftPerTile;
  const out: Spot[] = [];
  const size = area.sizeFt / tile;
  let origin: Spot = caster;
  const dirX = point.x - caster.x, dirY = point.y - caster.y;
  const dLen = Math.hypot(dirX, dirY) || 1;
  const ux = dirX / dLen, uy = dirY / dLen;

  const add = (x: number, y: number) => { if (inside(b, x, y)) out.push({ x, y }); };

  switch (area.shape) {
    case "sphere":
    case "cylinder": {
      origin = area.fromSelf ? caster : point;
      const r = size;
      for (let y = Math.floor(origin.y - r); y <= Math.ceil(origin.y + r); y++) {
        for (let x = Math.floor(origin.x - r); x <= Math.ceil(origin.x + r); x++) {
          if (Math.hypot(x - origin.x, y - origin.y) <= r + 0.25) add(x, y);
        }
      }
      break;
    }
    case "emanation": {
      origin = caster;
      const r = Math.max(1, Math.round(size));
      for (let y = caster.y - r; y <= caster.y + r; y++) {
        for (let x = caster.x - r; x <= caster.x + r; x++) if (!(x === caster.x && y === caster.y)) add(x, y);
      }
      break;
    }
    case "cone": {
      if (point.x === caster.x && point.y === caster.y) break;
      const half = Math.atan(0.5) + 0.06;
      for (let y = Math.floor(caster.y - size - 1); y <= Math.ceil(caster.y + size + 1); y++) {
        for (let x = Math.floor(caster.x - size - 1); x <= Math.ceil(caster.x + size + 1); x++) {
          if (x === caster.x && y === caster.y) continue;
          const vx = x - caster.x, vy = y - caster.y;
          const d = Math.hypot(vx, vy);
          if (d > size + 0.35) continue;
          const along = (vx * ux + vy * uy);
          if (along <= 0) continue;
          const ang = Math.acos(Math.max(-1, Math.min(1, along / d)));
          // the first ring is three squares wide, like the classic grid cone
          if (ang <= half || (Math.max(Math.abs(vx), Math.abs(vy)) === 1 && ang <= Math.PI / 4 + 0.01)) add(x, y);
        }
      }
      break;
    }
    case "line": {
      if (point.x === caster.x && point.y === caster.y) break;
      const w = Math.max(1, (area.widthFt ?? 5) / tile) / 2;
      for (let y = Math.floor(caster.y - size - 1); y <= Math.ceil(caster.y + size + 1); y++) {
        for (let x = Math.floor(caster.x - size - 1); x <= Math.ceil(caster.x + size + 1); x++) {
          if (x === caster.x && y === caster.y) continue;
          const vx = x - caster.x, vy = y - caster.y;
          const along = vx * ux + vy * uy;
          if (along <= 0 || along > size + 0.3) continue;
          const across = Math.abs(vx * uy - vy * ux);
          if (across <= w + 0.05) add(x, y);
        }
      }
      break;
    }
    case "cube": {
      const s = Math.max(1, Math.round(size));
      if (area.fromSelf) {
        if (point.x === caster.x && point.y === caster.y) break;
        // the cube sits against the caster, on the side they point to
        const sx = Math.sign(Math.round(ux * 1.6)), sy = Math.sign(Math.round(uy * 1.6));
        const lo = (c: number, sign: number) => (sign > 0 ? c + 1 : sign < 0 ? c - s : c - Math.floor((s - 1) / 2));
        const x0 = lo(caster.x, sx), y0 = lo(caster.y, sy);
        for (let y = y0; y < y0 + s; y++) for (let x = x0; x < x0 + s; x++) add(x, y);
        origin = caster;
      } else {
        const x0 = point.x - Math.floor((s - 1) / 2), y0 = point.y - Math.floor((s - 1) / 2);
        for (let y = y0; y < y0 + s; y++) for (let x = x0; x < x0 + s; x++) add(x, y);
        origin = point;
      }
      break;
    }
  }
  // total cover from the point of origin blocks the effect
  const reachR = Math.ceil(size) + 3;
  const seen = lineOfSight(b, origin, reachR);
  const cl = cells(b);
  return out.filter((s) => {
    const c = cl[idx(b, s.x, s.y)]!;
    if (c.opaque) return false;
    return seen.has(idx(b, s.x, s.y));
  });
}
