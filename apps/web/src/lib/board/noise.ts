/** Seeded value noise + fractal noise + cell noise, fast enough to paint a whole map per pixel. */

export function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Noise {
  private p = new Uint8Array(512);
  private v = new Float32Array(256);
  constructor(seed: number) {
    const r = mulberry(seed);
    const perm = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [perm[i], perm[j]] = [perm[j]!, perm[i]!]; }
    for (let i = 0; i < 512; i++) this.p[i] = perm[i & 255]!;
    for (let i = 0; i < 256; i++) this.v[i] = r();
  }
  private h(x: number, y: number) { return this.v[this.p[(this.p[x & 255]! + y) & 511]!]!; }
  /** smooth value noise in 0..1 */
  value(x: number, y: number): number {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), w = yf * yf * (3 - 2 * yf);
    const a = this.h(xi, yi), b = this.h(xi + 1, yi), c = this.h(xi, yi + 1), d = this.h(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * w + (a - b - c + d) * u * w;
  }
  /** fractal noise, 0..1 */
  fbm(x: number, y: number, oct = 3): number {
    let s = 0, amp = 0.5, f = 1, n = 0;
    for (let i = 0; i < oct; i++) { s += amp * this.value(x * f, y * f); n += amp; amp *= 0.5; f *= 2.03; }
    return s / n;
  }
  /** hash of an integer cell, 0..1 */
  cell(x: number, y: number) { return this.h(x, y); }
  /** Voronoi: distance to nearest and second-nearest feature point and the id of the nearest cell */
  voronoi(x: number, y: number): [number, number, number] {
    const xi = Math.floor(x), yi = Math.floor(y);
    let d1 = 9, d2 = 9, id = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const cx = xi + i, cy = yi + j;
      const fx = cx + 0.15 + this.h(cx, cy) * 0.7, fy = cy + 0.15 + this.h(cy + 17, cx + 31) * 0.7;
      const d = (x - fx) ** 2 + (y - fy) ** 2;
      if (d < d1) { d2 = d1; d1 = d; id = this.h(cx + 7, cy + 3); } else if (d < d2) d2 = d;
    }
    return [Math.sqrt(d1), Math.sqrt(d2), id];
  }
}

export type RGB = [number, number, number];
export const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const shade = (a: RGB, f: number): RGB => [a[0] * f, a[1] * f, a[2] * f];
export const hex = (h: string): RGB => {
  const n = parseInt(h.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
export const css = (c: RGB, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
