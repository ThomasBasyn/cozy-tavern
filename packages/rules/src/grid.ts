/** Board geometry. 1 square = 5 ft. SRD 5.2: every square (also diagonal) costs 5 ft. */
export interface Point { x: number; y: number }

export const FEET_PER_SQUARE = 5;

export function distanceSquares(a: Point, b: Point): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

export function distanceFt(a: Point, b: Point): number {
  return distanceSquares(a, b) * FEET_PER_SQUARE;
}

/** Melee reach check (default 5 ft) or ranged (normal/long range). */
export function rangeCheck(a: Point, b: Point, range: { normal: number; long?: number }): "in_range" | "long_range" | "out_of_range" {
  const d = distanceFt(a, b);
  if (d <= range.normal) return "in_range";
  if (range.long !== undefined && d <= range.long) return "long_range";
  return "out_of_range";
}
