/**
 * Turns a Board into pictures: the painted map (ground, shadows, objects, grid) and a
 * lighting layer. Painting takes a moment, so results are cached per board.
 */
import type { Board } from "@cozytavern/board";
import { lightSources } from "@cozytavern/board";
import { paintGround } from "./paint-ground.ts";
import { paintObjects } from "./paint-objects.ts";

export interface Painted { map: HTMLCanvasElement; light: HTMLCanvasElement | null; T: number }

const cache = new Map<string, Painted>();

const WALLS = new Set(["#", "T", "x", " "]);

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return c;
}

export function tileSize(b: Board) {
  return b.scale === "region" || b.scale === "world" ? 32 : 40;
}

export async function paint(b: Board, key: string): Promise<Painted> {
  const hit = cache.get(key);
  if (hit) return hit;
  const T = tileSize(b);
  const W = b.w * T, H = b.h * T;
  // let the browser show a "painting" state before the heavy work
  await new Promise((r) => requestAnimationFrame(() => r(null)));

  const ground = canvas(W, H);
  ground.getContext("2d")!.putImageData(paintGround(b, T), 0, 0);

  const map = canvas(W, H);
  const ctx = map.getContext("2d")!;
  ctx.drawImage(ground, 0, 0);

  // soft shadows cast by walls onto the floor (the shape is drawn far off-canvas, only its shadow lands)
  const big = b.scale === "region" || b.scale === "world";
  if (!big) {
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.55)"; ctx.shadowBlur = T * 0.35; ctx.shadowOffsetX = 100000 + T * 0.12; ctx.shadowOffsetY = T * 0.18;
    ctx.fillStyle = "#000";
    ctx.beginPath();
    for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) if (WALLS.has(b.ground[y * b.w + x]!)) ctx.rect(x * T - 100000, y * T, T, T);
    ctx.fill();
    ctx.restore();
    // walls themselves stay crisp on top of their own shadow
    for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) if (WALLS.has(b.ground[y * b.w + x]!)) ctx.drawImage(ground, x * T, y * T, T, T, x * T, y * T, T, T);
    // a lit rim on top of walls next to a floor
    ctx.strokeStyle = "rgba(255,240,210,0.13)"; ctx.lineWidth = 2;
    for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) {
      const g = b.ground[y * b.w + x]!;
      if (g !== "#" && g !== "T") continue;
      const below = b.ground[(y + 1) * b.w + x];
      if (below && !WALLS.has(below)) { ctx.beginPath(); ctx.moveTo(x * T, (y + 1) * T - 1); ctx.lineTo((x + 1) * T, (y + 1) * T - 1); ctx.stroke(); }
    }
  }

  paintObjects(ctx, b, T);

  // grid
  ctx.save();
  ctx.strokeStyle = big ? "rgba(40,30,15,0.12)" : "rgba(25,16,8,0.22)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= b.w; x++) { ctx.moveTo(x * T + 0.5, 0); ctx.lineTo(x * T + 0.5, H); }
  for (let y = 0; y <= b.h; y++) { ctx.moveTo(0, y * T + 0.5); ctx.lineTo(W, y * T + 0.5); }
  ctx.stroke();
  ctx.restore();

  // a gentle vignette so the edges feel like an old map
  const v = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
  v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, "rgba(20,10,0,0.35)");
  ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);

  // lighting: darkness with holes where lights burn
  let light: HTMLCanvasElement | null = null;
  if (!big && b.light !== "bright") {
    light = canvas(W, H);
    const l = light.getContext("2d")!;
    l.fillStyle = b.light === "dark" ? "rgba(6,5,14,0.72)" : "rgba(14,10,22,0.32)";
    l.fillRect(0, 0, W, H);
    l.globalCompositeOperation = "destination-out";
    for (const s of lightSources(b)) {
      const R = (s.ft / b.ftPerTile) * T * 1.5;
      const g = l.createRadialGradient((s.x + 0.5) * T, (s.y + 0.5) * T, T * 0.3, (s.x + 0.5) * T, (s.y + 0.5) * T, R);
      g.addColorStop(0, "rgba(0,0,0,1)"); g.addColorStop(0.6, "rgba(0,0,0,0.75)"); g.addColorStop(1, "rgba(0,0,0,0)");
      l.fillStyle = g; l.beginPath(); l.arc((s.x + 0.5) * T, (s.y + 0.5) * T, R, 0, Math.PI * 2); l.fill();
    }
    l.globalCompositeOperation = "source-over";
    // warm glow on top of the light holes
    for (const s of lightSources(b)) {
      const R = (s.ft / b.ftPerTile) * T * 1.1;
      const g = l.createRadialGradient((s.x + 0.5) * T, (s.y + 0.5) * T, 1, (s.x + 0.5) * T, (s.y + 0.5) * T, R);
      g.addColorStop(0, "rgba(255,170,70,0.16)"); g.addColorStop(1, "rgba(255,170,70,0)");
      l.fillStyle = g; l.beginPath(); l.arc((s.x + 0.5) * T, (s.y + 0.5) * T, R, 0, Math.PI * 2); l.fill();
    }
  }

  const out = { map, light, T };
  cache.set(key, out);
  if (cache.size > 8) cache.delete(cache.keys().next().value!);
  return out;
}
