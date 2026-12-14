/**
 * Ground painter: every pixel of the map, like a hand-painted battle map.
 * Soft terrains (grass, dirt, sand, water…) blend into each other along wobbly,
 * natural edges; built surfaces (planks, flagstones, cobbles, walls) stay crisp.
 */
import type { Board } from "@cozytavern/board";
import { Noise, hex, mix, shade, type RGB } from "./noise.ts";

const HARD = new Set(["w", "s", "r", "#", "T", "x", " ", "b"]);
const WATER = new Set(["~", "-"]);

const C = {
  grassA: hex("#4f6f2e"), grassB: hex("#6f8f3c"), grassC: hex("#86a04a"),
  meadowA: hex("#7a9a47"), meadowB: hex("#a3ad55"),
  forestA: hex("#344a24"), forestB: hex("#4b5f2c"), litter: hex("#6b5a30"),
  dirtA: hex("#7d5d3b"), dirtB: hex("#9b7a50"),
  pathA: hex("#9b7f55"), pathB: hex("#b89c6c"),
  sandA: hex("#c9ae74"), sandB: hex("#e0c993"),
  farmA: hex("#6b4f2f"), farmB: hex("#80653c"), crop: hex("#8ea347"),
  marshA: hex("#4a5a32"), marshW: hex("#4d6458"),
  snowA: hex("#dfe6ec"), snowB: hex("#f7fafc"),
  hillA: hex("#71883f"), hillB: hex("#95a656"),
  rockA: hex("#5f5a52"), rockB: hex("#837d72"),
  deepA: hex("#1f4a5e"), deepB: hex("#2f6a80"), shallowA: hex("#3f7f8a"), shallowB: hex("#6aa7a5"), foam: hex("#cfe6dc"),
  plankA: hex("#6e4a2b"), plankB: hex("#946640"), seam: hex("#2c1a0e"),
  flagA: hex("#6f6a60"), flagB: hex("#8d877b"), mortar: hex("#3a352f"),
  cobA: hex("#6e675c"), cobB: hex("#998f7e"), cobMortar: hex("#4a4237"),
  wallA: hex("#4b4640"), wallB: hex("#6d665c"), wallTop: hex("#8a8276"),
  timberA: hex("#3d2a1a"), timberB: hex("#5a3e25"),
  caveA: hex("#2e2925"), caveB: hex("#463e36"),
  voidC: hex("#120d0a"),
};

export function paintGround(b: Board, T: number): ImageData {
  const W = b.w * T, H = b.h * T;
  const img = new ImageData(W, H);
  const d = img.data;
  const n = new Noise(b.seed);
  const big = b.scale === "region" || b.scale === "world";
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= b.w || y >= b.h ? null : b.ground[y * b.w + x]!);
  // texture frequency in pixels: finer on local maps, broader on region maps
  const k = big ? 1 / 30 : 1 / 16;
  const jit = big ? 0.55 : 0.45;
  /** terrain at a fractional tile position, with the same wobble as the painted borders */
  const soft = (fx: number, fy: number, px: number, py: number) => {
    const ex = at(Math.floor(fx), Math.floor(fy));
    if (!ex || HARD.has(ex)) return ex;
    const ox = (n.fbm(px * k, py * k, 3) - 0.5) * 2 * jit, oy = (n.fbm(px * k + 51, py * k + 17, 3) - 0.5) * 2 * jit;
    // blend the four nearest square centres (bilinear vote) so stair-step edges become smooth curves
    const gx = fx + ox - 0.5, gy = fy + oy - 0.5;
    const x0 = Math.floor(gx), y0 = Math.floor(gy), u = gx - x0, v = gy - y0;
    let best: string | null = null, bw = -1;
    const votes: Record<string, number> = {};
    for (const [dx, dy, wgt] of [[0, 0, (1 - u) * (1 - v)], [1, 0, u * (1 - v)], [0, 1, (1 - u) * v], [1, 1, u * v]] as const) {
      const q = at(x0 + dx, y0 + dy);
      if (!q || HARD.has(q)) continue;
      votes[q] = (votes[q] ?? 0) + wgt;
      if (votes[q]! > bw) { bw = votes[q]!; best = q; }
    }
    return best ?? ex;
  };

  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const tx = Math.floor(px / T), ty = Math.floor(py / T);
      // wobbly natural borders between soft terrains
      let t = soft(px / T, py / T, px, py)!;
      if (big && (t === "p" || t === "r")) t = "."; // roads on big maps are drawn as lines
      let c = color(t, px, py, tx, ty, T, n, b, at, big);
      if (WATER.has(t)) {
        // shore: light shallows and foam where the wobbly land is close
        const d1 = 0.16, d2 = 0.34;
        const nearLand = (d: number) => [[d, 0], [-d, 0], [0, d], [0, -d]].some(([dx, dy]) => { const q = soft(px / T + dx!, py / T + dy!, px + dx! * T, py + dy! * T); return q !== null && !WATER.has(q) && q !== "b"; });
        if (nearLand(d1)) c = mix(c, C.foam, 0.55 + n.value(px / 3, py / 3) * 0.3);
        else if (nearLand(d2)) c = mix(c, C.shallowB, 0.45);
      } else if (!big && t !== "b") {
        // wet, darker earth right at the water's edge
        const q = [[0.12, 0], [-0.12, 0], [0, 0.12], [0, -0.12]].some(([dx, dy]) => { const r = soft(px / T + dx!, py / T + dy!, px, py); return r !== null && WATER.has(r); });
        if (q) c = shade(c, 0.82);
      }
      const i = (py * W + px) * 4;
      d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
    }
  }
  return img;
}

function color(t: string, px: number, py: number, tx: number, ty: number, T: number, n: Noise, b: Board, at: (x: number, y: number) => string | null, big: boolean): RGB {
  const f = n.fbm(px / 26, py / 26, 3);
  const g = n.fbm(px / 7, py / 7, 2);
  const speck = n.value(px / 2.2, py / 2.2);
  switch (t) {
    case ".": {
      const patch = n.fbm(px / 140, py / 140, 2);
      let c = mix(C.grassA, C.grassB, f);
      c = mix(c, C.grassC, Math.max(0, g - 0.55) * 1.6);
      if (patch > 0.58) c = mix(c, hex("#8f8a48"), Math.min(0.45, (patch - 0.58) * 2.2)); // dry patches
      if (patch < 0.38) c = mix(c, hex("#3e5a26"), Math.min(0.4, (0.38 - patch) * 2)); // lush patches
      if (!big && n.fbm(px / 40 + 9, py / 40 + 3, 2) > 0.74) c = mix(c, C.dirtB, 0.45); // worn bare spots
      if (speck > 0.82) c = shade(c, 1.12);
      else if (speck < 0.16) c = shade(c, 0.84);
      return c;
    }
    case ",": {
      let c = mix(C.meadowA, C.meadowB, f);
      if (speck > 0.86) c = mix(c, hex("#d8c86a"), 0.5);
      return speck < 0.2 ? shade(c, 0.86) : c;
    }
    case "f": {
      let c = mix(C.forestA, C.forestB, f);
      if (g > 0.62) c = mix(c, C.litter, (g - 0.62) * 1.8);
      return speck < 0.22 ? shade(c, 0.8) : c;
    }
    case "d": case "p": {
      const [a, z] = t === "d" ? [C.dirtA, C.dirtB] : [C.pathA, C.pathB];
      let c = mix(a, z, f);
      if (speck > 0.85) c = shade(c, 1.15);
      if (speck < 0.12) c = shade(c, 0.78);
      // grass creeping into the edges of paths
      if (t === "p" && n.fbm(px / 9, py / 9, 2) > 0.66) c = mix(c, C.grassB, 0.55);
      return c;
    }
    case "S": {
      let c = mix(C.sandA, C.sandB, f);
      if (speck > 0.9) c = shade(c, 0.85);
      return mix(c, shade(c, 0.92), Math.sin((px + n.value(py / 20, px / 40) * 30) / 6) * 0.5 + 0.5);
    }
    case "F": {
      const row = (py + Math.floor(n.value(tx, ty) * 6)) % 10;
      let c = mix(C.farmA, C.farmB, f);
      if (row < 4) c = mix(c, C.crop, 0.5 + g * 0.4);
      return c;
    }
    case "k": {
      const wet = n.fbm(px / 14, py / 14, 2);
      return wet > 0.58 ? mix(C.marshW, C.shallowA, (wet - 0.58) * 2) : mix(C.marshA, C.forestB, g);
    }
    case "n": return speck > 0.85 ? shade(mix(C.snowA, C.snowB, f), 0.95) : mix(C.snowA, C.snowB, f);
    case "h": {
      const band = Math.sin((px + py * 0.6) / (T * 0.9) + f * 4) * 0.5 + 0.5;
      return mix(C.hillA, C.hillB, band * 0.7 + f * 0.3);
    }
    case "m": {
      const base = mix(C.rockA, C.rockB, f);
      const crack = n.value(px / 4, py / 13);
      return big ? mix(hex("#8b8f72"), hex("#a8a48a"), f) : crack < 0.15 ? shade(base, 0.7) : base;
    }
    case "x": {
      const c = mix(C.caveA, C.caveB, f);
      const edge = nearType(tx, ty, at, (s) => s !== "x" && s !== " ");
      return edge ? mix(c, hex("#6a5e50"), 0.35 + g * 0.2) : shade(c, 0.85 + g * 0.2);
    }
    case "~": case "-": {
      const deep = t === "~";
      let c = mix(deep ? C.deepA : C.shallowA, deep ? C.deepB : C.shallowB, f);
      const ripple = Math.sin((px * 0.7 + py * 0.25) / 3.2 + n.fbm(px / 30, py / 30) * 9);
      if (ripple > 0.93) c = mix(c, C.foam, 0.35);
      return c;
    }
    case "w": case "b": {
      // planks: horizontal boards (vertical on bridges over north–south rivers)
      const vertical = t === "b" && (at(tx, ty - 1) === "b" || at(tx, ty + 1) === "b") && !(at(tx - 1, ty) === "b" || at(tx + 1, ty) === "b");
      const u = vertical ? py : px, v = vertical ? px : py;
      const bh = Math.max(6, Math.round(T / 4));
      const row = Math.floor(v / bh);
      const len = T * (1.4 + n.cell(row, 3) * 1.6);
      const off = n.cell(row, 9) * len;
      const plank = Math.floor((u + off) / len);
      const tone = n.cell(row * 31 + plank, 5);
      let c = mix(C.plankA, C.plankB, tone * 0.8 + n.fbm(u / 40, row * 3.1) * 0.2);
      c = shade(c, 0.9 + n.value(u / 1.5, row * 7.7) * 0.2); // grain
      if (v % bh === 0 || Math.floor((u + off) % len) === 0) c = mix(c, C.seam, 0.75);
      if (t === "b" && (v % T < 2 || v % T > T - 3) && !vertical) c = shade(c, 0.7);
      return c;
    }
    case "s": {
      const sh = Math.round(T / 2);
      const row = Math.floor(py / sh);
      const off = row % 2 ? sh * 0.5 : 0;
      const col = Math.floor((px + off) / sh);
      const tone = n.cell(col * 13 + row, row);
      let c = mix(C.flagA, C.flagB, tone * 0.7 + f * 0.3);
      if (speck < 0.15) c = shade(c, 0.85);
      if (py % sh < 1.5 || (px + off) % sh < 1.5) c = mix(c, C.mortar, 0.8);
      return c;
    }
    case "r": {
      const [d1, d2, id] = n.voronoi(px / (T / 4.2), py / (T / 4.2));
      let c = mix(C.cobA, C.cobB, id * 0.75 + f * 0.25);
      c = shade(c, 1.08 - d1 * 0.35);
      if (d2 - d1 < 0.12) c = mix(c, C.cobMortar, 0.85);
      return c;
    }
    case "#": {
      // stone wall seen from above: blocks with a lit top
      const bh = Math.round(T / 3);
      const row = Math.floor(py / bh);
      const off = row % 2 ? T / 3 : 0;
      let c = mix(C.wallA, C.wallB, n.cell(Math.floor((px + off) / (T / 1.5)), row) * 0.7 + f * 0.3);
      if (py % bh < 1.5 || (px + off) % (T / 1.5) < 1.5) c = shade(c, 0.6);
      return mix(c, C.wallTop, 0.15);
    }
    case "T": {
      // timber wall: logs running along the wall
      const horiz = at(tx - 1, ty) === "T" || at(tx + 1, ty) === "T";
      const v = horiz ? py : px, u = horiz ? px : py;
      const lw = Math.max(5, Math.round(T / 4));
      const log = Math.floor(v / lw);
      let c = mix(C.timberA, C.timberB, n.cell(log, Math.floor(u / (T * 2))) * 0.6 + n.value(u / 6, log * 3) * 0.3);
      const e = (v % lw) / lw;
      c = shade(c, 0.75 + Math.sin(e * Math.PI) * 0.35);
      return c;
    }
    case " ": default:
      return shade(C.voidC, 0.9 + g * 0.2);
  }
}

function nearType(tx: number, ty: number, at: (x: number, y: number) => string | null, pred: (s: string) => boolean): boolean {
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const s = at(tx + dx!, ty + dy!);
    if (s && pred(s)) return true;
  }
  return false;
}
