/**
 * Movement: cheapest paths over the grid. SRD 5.2: every square costs one square of
 * movement, diagonals too; difficult terrain costs double. You can't cut a corner
 * between two blocked squares, and you can't end on an occupied square.
 */
import { cells, idx, inside, type Board, type Spot } from "./types.js";

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

export interface Reach { cost: Map<number, number>; prev: Map<number, number> }

/** All squares reachable from `from` within `budgetFt`, with their cost in feet. */
export function reach(b: Board, from: Spot, budgetFt: number, occupied: Set<number> = new Set()): Reach {
  const c = cells(b);
  const step = b.ftPerTile;
  const start = idx(b, from.x, from.y);
  const cost = new Map<number, number>([[start, 0]]);
  const prev = new Map<number, number>();
  // small grids: a simple priority list is plenty
  const open: number[] = [start];
  while (open.length) {
    open.sort((a, z) => cost.get(a)! - cost.get(z)!);
    const cur = open.shift()!;
    const cx = cur % b.w, cy = Math.floor(cur / b.w);
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      if (!inside(b, nx, ny)) continue;
      const ni = idx(b, nx, ny);
      const cell = c[ni]!;
      if (cell.block || (occupied.has(ni) && ni !== start)) continue;
      if (dx !== 0 && dy !== 0 && (c[idx(b, cx + dx, cy)]!.block || c[idx(b, cx, cy + dy)]!.block)) continue;
      const nc = cost.get(cur)! + step * (cell.difficult ? 2 : 1);
      if (nc > budgetFt) continue;
      if (nc < (cost.get(ni) ?? Infinity)) {
        cost.set(ni, nc);
        prev.set(ni, cur);
        if (!open.includes(ni)) open.push(ni);
      }
    }
  }
  return { cost, prev };
}

/** Path to `to` (list of squares, without the start), or null if it costs more than the budget. */
export function pathTo(b: Board, from: Spot, to: Spot, budgetFt: number, occupied: Set<number> = new Set()): { path: Spot[]; costFt: number } | null {
  const r = reach(b, from, budgetFt, occupied);
  const target = idx(b, to.x, to.y);
  if (!r.cost.has(target) || (occupied.has(target) && target !== idx(b, from.x, from.y))) return null;
  const path: Spot[] = [];
  let cur = target;
  while (r.prev.has(cur)) { path.unshift({ x: cur % b.w, y: Math.floor(cur / b.w) }); cur = r.prev.get(cur)!; }
  return { path, costFt: r.cost.get(target)! };
}
