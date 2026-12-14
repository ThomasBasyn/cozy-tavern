/**
 * Everything that stands on the ground, drawn as vector art with soft shadows:
 * buildings with roofs, trees, furniture, props, and the icons of region/world maps.
 */
import type { Board, Obj } from "@cozytavern/board";
import { Noise, mulberry } from "./noise.ts";

type Ctx = CanvasRenderingContext2D;
const OUT = "#24180e";

function shadow(ctx: Ctx, blur = 8, ox = 3, oy = 4, a = 0.45) {
  ctx.shadowColor = `rgba(0,0,0,${a})`; ctx.shadowBlur = blur; ctx.shadowOffsetX = ox; ctx.shadowOffsetY = oy;
}
function noShadow(ctx: Ctx) { ctx.shadowColor = "transparent"; ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0; }
function rr(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function lerpColor(a: string, b: string, t: number) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const c = [16, 8, 0].map((s) => Math.round(((pa >> s) & 255) + ((((pb >> s) & 255) - ((pa >> s) & 255)) * t)));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

const ROOFS: Record<string, [string, string, string]> = {
  thatch: ["#b8944f", "#8c6c35", "#d7b56a"],
  red: ["#a8442e", "#7c2e1f", "#c8644a"],
  slate: ["#566170", "#3c4552", "#73808f"],
  wood: ["#7b5634", "#563b22", "#9a7048"],
  green: ["#5d7348", "#3f5232", "#7a9160"],
};

/* ---------------------------------------------------------------- local */

function building(ctx: Ctx, o: Obj, T: number, r: () => number) {
  const x = o.x * T, y = o.y * T, w = (o.w ?? 2) * T, h = (o.h ?? 2) * T;
  const roof = ROOFS[o.c ?? "thatch"] ?? ROOFS[(o.c ?? "").toLowerCase().includes("red") ? "red" : "thatch"]!;
  const horizontal = w >= h; // ridge runs along the long side
  shadow(ctx, 14, 6, 8, 0.55);
  ctx.fillStyle = roof[1];
  rr(ctx, x + 2, y + 2, w - 4, h - 4, 3); ctx.fill();
  noShadow(ctx);
  // two roof halves, lit from the top-left
  ctx.save();
  rr(ctx, x + 2, y + 2, w - 4, h - 4, 3); ctx.clip();
  if (horizontal) {
    let g = ctx.createLinearGradient(0, y, 0, y + h / 2);
    g.addColorStop(0, roof[2]); g.addColorStop(1, roof[0]);
    ctx.fillStyle = g; ctx.fillRect(x, y, w, h / 2);
    g = ctx.createLinearGradient(0, y + h / 2, 0, y + h);
    g.addColorStop(0, roof[1]); g.addColorStop(1, lerpColor(roof[1], "#000000", 0.25));
    ctx.fillStyle = g; ctx.fillRect(x, y + h / 2, w, h / 2);
  } else {
    let g = ctx.createLinearGradient(x, 0, x + w / 2, 0);
    g.addColorStop(0, roof[2]); g.addColorStop(1, roof[0]);
    ctx.fillStyle = g; ctx.fillRect(x, y, w / 2, h);
    g = ctx.createLinearGradient(x + w / 2, 0, x + w, 0);
    g.addColorStop(0, roof[1]); g.addColorStop(1, lerpColor(roof[1], "#000000", 0.25));
    ctx.fillStyle = g; ctx.fillRect(x + w / 2, y, w / 2, h);
  }
  // eaves: darker band around the edge
  ctx.strokeStyle = "rgba(0,0,0,0.28)"; ctx.lineWidth = Math.max(3, T * 0.12);
  rr(ctx, x + 2 + ctx.lineWidth / 2, y + 2 + ctx.lineWidth / 2, w - 4 - ctx.lineWidth, h - 4 - ctx.lineWidth, 2); ctx.stroke();
  // roof texture: rows of tiles / thatch strokes
  const thatch = (o.c ?? "thatch") === "thatch";
  if (!thatch) {
    // alternate shading per row of tiles
    const rowH = 7;
    for (let k = 0; horizontal ? y + k * rowH < y + h : x + k * rowH < x + w; k++) {
      ctx.fillStyle = k % 2 ? "rgba(0,0,0,0.07)" : "rgba(255,255,255,0.05)";
      if (horizontal) ctx.fillRect(x, y + k * rowH, w, rowH); else ctx.fillRect(x + k * rowH, y, rowH, h);
    }
  } else {
    for (let i = 0; i < (w * h) / 18; i++) {
      ctx.strokeStyle = r() < 0.5 ? "rgba(255,240,180,0.16)" : "rgba(60,40,10,0.2)"; ctx.lineWidth = 1;
      const sx = x + r() * w, sy = y + r() * h, len = 3 + r() * 5;
      ctx.beginPath();
      if (horizontal) { ctx.moveTo(sx, sy); ctx.lineTo(sx + (r() - 0.5) * 2, sy + len); } else { ctx.moveTo(sx, sy); ctx.lineTo(sx + len, sy + (r() - 0.5) * 2); }
      ctx.stroke();
    }
  }
  ctx.strokeStyle = "rgba(0,0,0,0.18)"; ctx.lineWidth = 1;
  const step = thatch ? 4 : 7;
  if (horizontal) {
    for (let yy = y + 4; yy < y + h; yy += step) {
      ctx.beginPath();
      for (let xx = x; xx < x + w; xx += thatch ? 3 : 9) {
        const j = thatch ? (r() - 0.5) * 2 : 0;
        ctx.moveTo(xx, yy + j); ctx.lineTo(xx + (thatch ? 2 : 9), yy + j);
        if (!thatch) { ctx.moveTo(xx, yy); ctx.lineTo(xx, yy - step); }
      }
      ctx.stroke();
    }
  } else {
    for (let xx = x + 4; xx < x + w; xx += step) {
      ctx.beginPath();
      for (let yy = y; yy < y + h; yy += thatch ? 3 : 9) {
        const j = thatch ? (r() - 0.5) * 2 : 0;
        ctx.moveTo(xx + j, yy); ctx.lineTo(xx + j, yy + (thatch ? 2 : 9));
        if (!thatch) { ctx.moveTo(xx, yy); ctx.lineTo(xx - step, yy); }
      }
      ctx.stroke();
    }
  }
  // ridge
  ctx.strokeStyle = lerpColor(roof[1], "#000000", 0.35); ctx.lineWidth = 3;
  ctx.beginPath();
  if (horizontal) { ctx.moveTo(x + 6, y + h / 2); ctx.lineTo(x + w - 6, y + h / 2); } else { ctx.moveTo(x + w / 2, y + 6); ctx.lineTo(x + w / 2, y + h - 6); }
  ctx.stroke();
  ctx.strokeStyle = roof[2]; ctx.lineWidth = 1;
  ctx.beginPath();
  if (horizontal) { ctx.moveTo(x + 6, y + h / 2 - 2); ctx.lineTo(x + w - 6, y + h / 2 - 2); } else { ctx.moveTo(x + w / 2 - 2, y + 6); ctx.lineTo(x + w / 2 - 2, y + h - 6); }
  ctx.stroke();
  ctx.restore();
  // chimney
  if (r() < 0.65) {
    const cx = x + w * (0.25 + r() * 0.5), cy = y + h * (horizontal ? 0.22 : 0.3 + r() * 0.4);
    shadow(ctx, 4, 2, 3, 0.5);
    ctx.fillStyle = "#6d6258"; ctx.fillRect(cx - T * 0.18, cy - T * 0.18, T * 0.36, T * 0.36);
    noShadow(ctx);
    ctx.fillStyle = "#2b2420"; ctx.fillRect(cx - T * 0.1, cy - T * 0.1, T * 0.2, T * 0.2);
  }
  ctx.strokeStyle = OUT; ctx.lineWidth = 1.5;
  rr(ctx, x + 2, y + 2, w - 4, h - 4, 3); ctx.stroke();
}

function tree(ctx: Ctx, o: Obj, T: number, r: () => number, pine = false) {
  const cx = (o.x + 0.5) * T + (r() - 0.5) * T * 0.3, cy = (o.y + 0.5) * T + (r() - 0.5) * T * 0.3;
  const R = T * (pine ? 0.55 : 0.62 + r() * 0.45) * (o.w ?? 1);
  // shadow on the ground
  ctx.fillStyle = "rgba(0,0,0,0.32)";
  ctx.beginPath(); ctx.ellipse(cx + R * 0.35, cy + R * 0.45, R * 0.95, R * 0.8, 0, 0, Math.PI * 2); ctx.fill();
  if (pine) {
    const tiers = 4;
    for (let i = 0; i < tiers; i++) {
      const rr2 = R * (1 - i * 0.2);
      const g = ctx.createRadialGradient(cx - rr2 * 0.3, cy - rr2 * 0.3, rr2 * 0.1, cx, cy, rr2);
      g.addColorStop(0, i === tiers - 1 ? "#5d8a4a" : "#3f6b3c"); g.addColorStop(1, "#1f3d24");
      ctx.fillStyle = g;
      ctx.beginPath();
      const spikes = 9;
      for (let s = 0; s <= spikes * 2; s++) {
        const a = (s / (spikes * 2)) * Math.PI * 2 + i * 0.3;
        const rad = s % 2 ? rr2 * 0.72 : rr2;
        ctx.lineTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
      }
      ctx.fill();
    }
    return;
  }
  // broadleaf: several overlapping puffs
  const puffs = 5 + Math.floor(r() * 4);
  const hue = r();
  const dark = hue < 0.3 ? "#2c4a1f" : hue < 0.7 ? "#33521f" : "#3f5520";
  const light = hue < 0.3 ? "#6a9440" : hue < 0.7 ? "#7aa046" : "#93a84a";
  for (let i = 0; i < puffs; i++) {
    const a = (i / puffs) * Math.PI * 2 + r();
    const d = R * 0.42;
    const px = cx + Math.cos(a) * d, py = cy + Math.sin(a) * d;
    const pr = R * (0.45 + r() * 0.15);
    const g = ctx.createRadialGradient(px - pr * 0.35, py - pr * 0.4, pr * 0.1, px, py, pr);
    g.addColorStop(0, light); g.addColorStop(1, dark);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2); ctx.fill();
  }
  const g = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.35, R * 0.05, cx, cy, R * 0.6);
  g.addColorStop(0, light); g.addColorStop(1, dark);
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R * 0.55, 0, Math.PI * 2); ctx.fill();
  // leaf speckles
  for (let i = 0; i < 18; i++) {
    const a = r() * Math.PI * 2, d = r() * R * 0.85;
    ctx.fillStyle = r() < 0.5 ? "rgba(255,255,200,0.12)" : "rgba(0,0,0,0.12)";
    ctx.beginPath(); ctx.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, T * 0.06 + r() * T * 0.05, 0, Math.PI * 2); ctx.fill();
  }
}

function bush(ctx: Ctx, o: Obj, T: number, r: () => number) {
  const cx = (o.x + 0.5) * T, cy = (o.y + 0.5) * T, R = T * (0.32 + r() * 0.12);
  ctx.fillStyle = "rgba(0,0,0,0.28)"; ctx.beginPath(); ctx.ellipse(cx + 3, cy + 4, R * 1.1, R * 0.9, 0, 0, Math.PI * 2); ctx.fill();
  for (let i = 0; i < 4; i++) {
    const a = r() * Math.PI * 2, px = cx + Math.cos(a) * R * 0.4, py = cy + Math.sin(a) * R * 0.4, pr = R * (0.55 + r() * 0.2);
    const g = ctx.createRadialGradient(px - pr * 0.3, py - pr * 0.3, 1, px, py, pr);
    g.addColorStop(0, "#7d9d48"); g.addColorStop(1, "#2f4a22");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2); ctx.fill();
  }
}

function rock(ctx: Ctx, o: Obj, T: number, r: () => number, big = false) {
  const cx = (o.x + 0.5) * T, cy = (o.y + 0.5) * T, R = T * (big ? 0.48 : 0.2 + r() * 0.12);
  const pts = Array.from({ length: 7 }, (_, i) => { const a = (i / 7) * Math.PI * 2 + r() * 0.4; const d = R * (0.75 + r() * 0.3); return [cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.85] as const; });
  shadow(ctx, 5, 2, 3, 0.45);
  const g = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
  g.addColorStop(0, "#a49c8e"); g.addColorStop(1, "#4f4a43");
  ctx.fillStyle = g; ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill();
  noShadow(ctx);
  ctx.strokeStyle = "rgba(30,25,20,0.7)"; ctx.lineWidth = 1; ctx.stroke();
  ctx.strokeStyle = "rgba(255,255,255,0.2)"; ctx.beginPath(); ctx.moveTo(pts[4]![0], pts[4]![1]); ctx.lineTo(pts[5]![0], pts[5]![1]); ctx.stroke();
}

function flowers(ctx: Ctx, o: Obj, T: number, r: () => number) {
  const cols = ["#e8d24f", "#f2f2f2", "#d46a8a", "#9a7ad8", "#e08a3c"];
  const col = cols[Math.floor(r() * cols.length)]!;
  for (let i = 0; i < 9; i++) {
    ctx.fillStyle = r() < 0.75 ? col : "#ffffff";
    ctx.beginPath(); ctx.arc((o.x + r()) * T, (o.y + r()) * T, T * 0.045 + r() * T * 0.03, 0, Math.PI * 2); ctx.fill();
  }
}

function tuft(ctx: Ctx, o: Obj, T: number, r: () => number, reeds = false) {
  ctx.strokeStyle = reeds ? "#6e7d3a" : "rgba(40,60,20,0.75)"; ctx.lineWidth = reeds ? 1.6 : 1.2;
  const cx = (o.x + 0.5) * T + (r() - 0.5) * T * 0.4, cy = (o.y + 0.6) * T;
  ctx.beginPath();
  for (let i = 0; i < (reeds ? 9 : 7); i++) {
    const a = -Math.PI / 2 + (r() - 0.5) * 1.3, l = T * (reeds ? 0.45 : 0.22) * (0.6 + r() * 0.5);
    ctx.moveTo(cx + (r() - 0.5) * 6, cy); ctx.lineTo(cx + Math.cos(a) * l, cy + Math.sin(a) * l);
  }
  ctx.stroke();
}

function woodBox(ctx: Ctx, x: number, y: number, w: number, h: number, light = "#9b7046", dark = "#5c3e22") {
  shadow(ctx, 5, 2, 3, 0.5);
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, light); g.addColorStop(1, dark);
  ctx.fillStyle = g; rr(ctx, x, y, w, h, 2); ctx.fill();
  noShadow(ctx);
  ctx.strokeStyle = OUT; ctx.lineWidth = 1.2; rr(ctx, x, y, w, h, 2); ctx.stroke();
}

function crate(ctx: Ctx, o: Obj, T: number) {
  const p = T * 0.14, x = o.x * T + p, y = o.y * T + p, s = T - 2 * p;
  woodBox(ctx, x, y, s, s, "#a77a4a", "#6a4626");
  ctx.strokeStyle = "rgba(40,25,10,0.7)"; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(x + 3, y + 3); ctx.lineTo(x + s - 3, y + s - 3); ctx.moveTo(x + s - 3, y + 3); ctx.lineTo(x + 3, y + s - 3); ctx.stroke();
  ctx.strokeRect(x + 3, y + 3, s - 6, s - 6);
}

function barrel(ctx: Ctx, o: Obj, T: number) {
  const cx = (o.x + 0.5) * T, cy = (o.y + 0.5) * T, R = T * 0.34;
  shadow(ctx, 5, 2, 3, 0.5);
  const g = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.3, 1, cx, cy, R);
  g.addColorStop(0, "#a8784a"); g.addColorStop(1, "#5a3a1e");
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
  noShadow(ctx);
  ctx.strokeStyle = "#3a3632"; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.arc(cx, cy, R * 0.98, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(cx, cy, R * 0.62, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = "rgba(40,20,5,0.5)"; ctx.beginPath(); ctx.moveTo(cx - R * 0.6, cy); ctx.lineTo(cx + R * 0.6, cy); ctx.stroke();
}

function table(ctx: Ctx, o: Obj, T: number, r: () => number) {
  const w = (o.w ?? 1) * T, h = (o.h ?? 1) * T, p = T * 0.12;
  woodBox(ctx, o.x * T + p, o.y * T + p, w - 2 * p, h - 2 * p, "#9a6c3e", "#6a4524");
  ctx.strokeStyle = "rgba(40,20,5,0.35)"; ctx.lineWidth = 1;
  for (let yy = o.y * T + p + 5; yy < o.y * T + h - p; yy += 6) { ctx.beginPath(); ctx.moveTo(o.x * T + p + 2, yy); ctx.lineTo(o.x * T + w - p - 2, yy); ctx.stroke(); }
  // a few things on the table
  for (let i = 0; i < Math.max(1, Math.round((w * h) / (T * T))); i++) {
    const tx = o.x * T + p + 6 + r() * (w - 2 * p - 12), ty = o.y * T + p + 6 + r() * (h - 2 * p - 12);
    if (r() < 0.5) { ctx.fillStyle = "#d9d2c3"; ctx.beginPath(); ctx.arc(tx, ty, T * 0.09, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = "#7a705f"; ctx.stroke(); }
    else { ctx.fillStyle = "#c9a45a"; ctx.beginPath(); ctx.arc(tx, ty, T * 0.06, 0, Math.PI * 2); ctx.fill(); }
  }
}

function chair(ctx: Ctx, o: Obj, T: number) {
  const s = T * 0.42, x = (o.x + 0.5) * T - s / 2, y = (o.y + 0.5) * T - s / 2;
  woodBox(ctx, x, y, s, s, "#8a5f36", "#5a3b1f");
  ctx.fillStyle = "#4a2f18"; ctx.fillRect(x, y, s, s * 0.22);
}

function bench(ctx: Ctx, o: Obj, T: number) {
  const w = (o.w ?? 2) * T, h = (o.h ?? 1) * T;
  const hor = w >= h;
  woodBox(ctx, o.x * T + (hor ? 4 : T * 0.3), o.y * T + (hor ? T * 0.3 : 4), hor ? w - 8 : T * 0.4, hor ? T * 0.4 : h - 8, "#8f6338", "#5c3d20");
}

function bed(ctx: Ctx, o: Obj, T: number) {
  const w = (o.w ?? 1) * T, h = Math.max(2, o.h ?? 2) * T, x = o.x * T + 4, y = o.y * T + 4;
  woodBox(ctx, x, y, w - 8, h - 8, "#7a5230", "#4d321b");
  ctx.fillStyle = "#c9b28a"; rr(ctx, x + 4, y + 4, w - 16, h - 16, 3); ctx.fill();
  ctx.fillStyle = "#e8e0cf"; rr(ctx, x + 6, y + 6, w - 20, T * 0.35, 4); ctx.fill();
  ctx.fillStyle = "#6b3e3a"; ctx.fillRect(x + 4, y + h * 0.45, w - 16, h * 0.5 - 16);
}

function hearth(ctx: Ctx, o: Obj, T: number) {
  const w = (o.w ?? 2) * T, h = (o.h ?? 1) * T, x = o.x * T, y = o.y * T;
  shadow(ctx, 8, 3, 4, 0.55);
  ctx.fillStyle = "#6a625a"; rr(ctx, x + 2, y + 2, w - 4, h - 4, 4); ctx.fill();
  noShadow(ctx);
  ctx.strokeStyle = "#3a342e"; ctx.lineWidth = 1;
  for (let i = x + 8; i < x + w - 4; i += 10) { ctx.beginPath(); ctx.moveTo(i, y + 3); ctx.lineTo(i, y + h - 3); ctx.stroke(); }
  const fx = x + w / 2, fy = y + h / 2;
  const g = ctx.createRadialGradient(fx, fy, 1, fx, fy, Math.min(w, h) * 0.45);
  g.addColorStop(0, "#fff0a0"); g.addColorStop(0.35, "#ff9a2e"); g.addColorStop(1, "rgba(160,40,10,0.2)");
  ctx.fillStyle = "#1a1410"; rr(ctx, x + w * 0.2, y + h * 0.2, w * 0.6, h * 0.6, 3); ctx.fill();
  ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(fx, fy, w * 0.28, h * 0.28, 0, 0, Math.PI * 2); ctx.fill();
}

function bar(ctx: Ctx, o: Obj, T: number, r: () => number) {
  const w = (o.w ?? 1) * T, h = (o.h ?? 4) * T;
  woodBox(ctx, o.x * T + 3, o.y * T + 3, w - 6, h - 6, "#7a4e2a", "#4a2e16");
  ctx.fillStyle = "rgba(255,240,200,0.12)"; ctx.fillRect(o.x * T + 5, o.y * T + 5, w - 10, 3);
  for (let i = 0; i < Math.max(o.w ?? 1, o.h ?? 1) * 1.4; i++) {
    const mx = o.x * T + 8 + r() * (w - 16), my = o.y * T + 8 + r() * (h - 16);
    ctx.fillStyle = r() < 0.5 ? "#c8a050" : "#8c6a3c"; ctx.beginPath(); ctx.arc(mx, my, T * 0.07, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#3a2410"; ctx.lineWidth = 1; ctx.stroke();
  }
}

function shelf(ctx: Ctx, o: Obj, T: number, r: () => number) {
  const w = (o.w ?? 1) * T, h = (o.h ?? 1) * T;
  woodBox(ctx, o.x * T + 2, o.y * T + 2, w - 4, h - 4, "#6e4a2a", "#3e2814");
  const cols = ["#8a3a2a", "#2f4f6f", "#4f6a3a", "#a08040", "#5a3a6a"];
  const hor = w >= h;
  for (let i = 4; i < (hor ? w : h) - 4; i += 5) {
    ctx.fillStyle = cols[Math.floor(r() * cols.length)]!;
    if (hor) ctx.fillRect(o.x * T + i, o.y * T + 5, 3.5, h - 10); else ctx.fillRect(o.x * T + 5, o.y * T + i, w - 10, 3.5);
  }
}

function chest(ctx: Ctx, o: Obj, T: number) {
  const x = o.x * T + T * 0.15, y = o.y * T + T * 0.25, w = T * 0.7, h = T * 0.5;
  woodBox(ctx, x, y, w, h, "#8a5a2e", "#4a2e14");
  ctx.fillStyle = "#c9a24a"; ctx.fillRect(x, y + h * 0.4, w, 3); ctx.fillRect(x + w / 2 - 3, y + h * 0.3, 6, h * 0.35);
}

function rug(ctx: Ctx, o: Obj, T: number) {
  const x = o.x * T + 4, y = o.y * T + 4, w = (o.w ?? 2) * T - 8, h = (o.h ?? 2) * T - 8;
  const c = o.c && o.c.startsWith("#") ? o.c : "#7a2e2a";
  ctx.fillStyle = c; rr(ctx, x, y, w, h, 3); ctx.fill();
  ctx.strokeStyle = "rgba(230,200,120,0.55)"; ctx.lineWidth = 2; rr(ctx, x + 5, y + 5, w - 10, h - 10, 2); ctx.stroke();
  ctx.lineWidth = 1; rr(ctx, x + 10, y + 10, w - 20, h - 20, 2); ctx.stroke();
  ctx.fillStyle = "rgba(230,200,120,0.4)"; ctx.beginPath(); ctx.ellipse(x + w / 2, y + h / 2, w * 0.18, h * 0.18, 0, 0, Math.PI * 2); ctx.fill();
}

function stairs(ctx: Ctx, o: Obj, T: number) {
  const x = o.x * T, y = o.y * T, w = (o.w ?? 1) * T, h = (o.h ?? 1) * T;
  for (let i = 0; i < 5; i++) {
    ctx.fillStyle = `rgb(${110 - i * 14},${88 - i * 12},${66 - i * 10})`;
    ctx.fillRect(x + 2, y + 2 + (i * (h - 4)) / 5, w - 4, (h - 4) / 5);
    ctx.strokeStyle = "rgba(0,0,0,0.4)"; ctx.strokeRect(x + 2, y + 2 + (i * (h - 4)) / 5, w - 4, (h - 4) / 5);
  }
}

function door(ctx: Ctx, o: Obj, T: number, b: Board) {
  const x = o.x * T, y = o.y * T;
  // orient along the wall it sits in
  const at = (xx: number, yy: number) => b.ground[yy * b.w + xx];
  const wallLR = ["#", "T", "x"].includes(at(o.x - 1, o.y) ?? "") || ["#", "T", "x"].includes(at(o.x + 1, o.y) ?? "");
  const onBuilding = b.objects.some((q) => q.t === "building" && o.x >= q.x && o.y >= q.y && o.x < q.x + (q.w ?? 1) && o.y < q.y + (q.h ?? 1));
  ctx.fillStyle = "#5a3a1e";
  if (onBuilding) {
    // a door on the outside of a building: small wooden door + step
    ctx.fillStyle = "#4a2e16"; rr(ctx, x + T * 0.25, y + T * 0.55, T * 0.5, T * 0.42, 2); ctx.fill();
    ctx.fillStyle = "#8d8375"; ctx.fillRect(x + T * 0.2, y + T * 0.92, T * 0.6, T * 0.12);
    return;
  }
  if (wallLR) { ctx.fillRect(x + 2, y + T * 0.38, T - 4, T * 0.24); ctx.fillStyle = "#c9a24a"; ctx.fillRect(x + T * 0.7, y + T * 0.45, 3, 3); }
  else { ctx.fillRect(x + T * 0.38, y + 2, T * 0.24, T - 4); ctx.fillStyle = "#c9a24a"; ctx.fillRect(x + T * 0.45, y + T * 0.7, 3, 3); }
}

function glowLight(ctx: Ctx, cx: number, cy: number, R: number) {
  const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, R);
  g.addColorStop(0, "rgba(255,220,140,0.55)"); g.addColorStop(1, "rgba(255,180,80,0)");
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
}

function lamp(ctx: Ctx, o: Obj, T: number, torch = false) {
  const cx = (o.x + 0.5) * T, cy = (o.y + 0.5) * T;
  glowLight(ctx, cx, cy, T * 1.1);
  shadow(ctx, 4, 1, 2, 0.5);
  ctx.fillStyle = torch ? "#5a3a1e" : "#2e2a26"; ctx.beginPath(); ctx.arc(cx, cy, T * 0.16, 0, Math.PI * 2); ctx.fill();
  noShadow(ctx);
  ctx.fillStyle = torch ? "#ffb347" : "#ffe9a8"; ctx.beginPath(); ctx.arc(cx, cy, T * 0.08, 0, Math.PI * 2); ctx.fill();
}

function campfire(ctx: Ctx, o: Obj, T: number) {
  const cx = (o.x + 0.5) * T, cy = (o.y + 0.5) * T;
  glowLight(ctx, cx, cy, T * 1.6);
  for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; ctx.fillStyle = "#7d766c"; ctx.beginPath(); ctx.arc(cx + Math.cos(a) * T * 0.32, cy + Math.sin(a) * T * 0.32, T * 0.09, 0, Math.PI * 2); ctx.fill(); }
  const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, T * 0.25);
  g.addColorStop(0, "#fff2a0"); g.addColorStop(0.5, "#ff8a2a"); g.addColorStop(1, "#7a2010");
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, T * 0.24, 0, Math.PI * 2); ctx.fill();
}

function well(ctx: Ctx, o: Obj, T: number) {
  const cx = (o.x + 0.5) * T, cy = (o.y + 0.5) * T, R = T * 0.44;
  shadow(ctx, 8, 3, 4, 0.5);
  ctx.fillStyle = "#8a8376"; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
  noShadow(ctx);
  ctx.strokeStyle = "#4a443c"; ctx.lineWidth = 1;
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * R * 0.66, cy + Math.sin(a) * R * 0.66); ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); ctx.stroke(); }
  const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, R * 0.62);
  g.addColorStop(0, "#0d1a22"); g.addColorStop(1, "#2e5a6a");
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R * 0.62, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#5a3a1e"; ctx.fillRect(cx - R, cy - 2, R * 2, 4);
}

function fence(ctx: Ctx, o: Obj, T: number, low = false) {
  const w = (o.w ?? 1) * T, h = (o.h ?? 1) * T;
  const hor = w >= h;
  const x0 = o.x * T, y0 = o.y * T;
  ctx.strokeStyle = low ? "#7d766c" : "#6a4a2a"; ctx.lineWidth = low ? T * 0.22 : 3;
  shadow(ctx, 3, 1, 2, 0.4);
  ctx.beginPath();
  if (hor) { ctx.moveTo(x0 + 2, y0 + T / 2); ctx.lineTo(x0 + w - 2, y0 + T / 2); } else { ctx.moveTo(x0 + T / 2, y0 + 2); ctx.lineTo(x0 + T / 2, y0 + h - 2); }
  ctx.stroke();
  noShadow(ctx);
  if (!low) {
    ctx.fillStyle = "#4a3018";
    const n = Math.max(2, Math.round((hor ? w : h) / (T * 0.5)));
    for (let i = 0; i <= n; i++) {
      const p = i / n;
      const px = hor ? x0 + 2 + p * (w - 4) : x0 + T / 2, py = hor ? y0 + T / 2 : y0 + 2 + p * (h - 4);
      ctx.fillRect(px - 2.5, py - 2.5, 5, 5);
    }
  }
}

function cart(ctx: Ctx, o: Obj, T: number) {
  const w = Math.max(2, o.w ?? 2) * T, h = (o.h ?? 1) * T, x = o.x * T, y = o.y * T;
  ctx.fillStyle = "#2a1d12";
  ctx.fillRect(x + w * 0.2, y + 2, T * 0.14, h - 4); ctx.fillRect(x + w * 0.7, y + 2, T * 0.14, h - 4);
  woodBox(ctx, x + 6, y + h * 0.2, w * 0.82, h * 0.6, "#9a6c3e", "#5c3d20");
  ctx.strokeStyle = "#5c3d20"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x + w * 0.85, y + h / 2); ctx.lineTo(x + w - 2, y + h / 2); ctx.stroke();
  ctx.fillStyle = "#c8b07a"; ctx.beginPath(); ctx.ellipse(x + w * 0.42, y + h / 2, w * 0.2, h * 0.2, 0, 0, Math.PI * 2); ctx.fill();
}

function stall(ctx: Ctx, o: Obj, T: number, r: () => number) {
  const w = Math.max(2, o.w ?? 2) * T, h = Math.max(1, o.h ?? 1) * T, x = o.x * T, y = o.y * T;
  const cols = [["#b8442e", "#efe2c0"], ["#2f5a7a", "#e8dcc0"], ["#4f7a3a", "#efe2c0"], ["#8a5a9a", "#eee"]][Math.floor(r() * 4)]!;
  shadow(ctx, 8, 3, 4, 0.5);
  ctx.fillStyle = cols[0]; ctx.fillRect(x + 2, y + 2, w - 4, h - 4);
  noShadow(ctx);
  ctx.fillStyle = cols[1];
  for (let i = 0; i < w; i += 12) ctx.fillRect(x + 2 + i, y + 2, 6, h - 4);
  ctx.strokeStyle = OUT; ctx.lineWidth = 1.2; ctx.strokeRect(x + 2, y + 2, w - 4, h - 4);
}

function tent(ctx: Ctx, o: Obj, T: number) {
  const w = Math.max(2, o.w ?? 2) * T, h = Math.max(2, o.h ?? 2) * T, x = o.x * T, y = o.y * T;
  shadow(ctx, 10, 4, 5, 0.5);
  ctx.fillStyle = "#c8b88e"; ctx.beginPath(); ctx.moveTo(x + w / 2, y + 2); ctx.lineTo(x + w - 2, y + h / 2); ctx.lineTo(x + w / 2, y + h - 2); ctx.lineTo(x + 2, y + h / 2); ctx.closePath(); ctx.fill();
  noShadow(ctx);
  ctx.fillStyle = "#a89870"; ctx.beginPath(); ctx.moveTo(x + w / 2, y + 2); ctx.lineTo(x + w - 2, y + h / 2); ctx.lineTo(x + w / 2, y + h - 2); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = OUT; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(x + w / 2, y + 2); ctx.lineTo(x + w / 2, y + h - 2); ctx.stroke();
}

function dock(ctx: Ctx, o: Obj, T: number) {
  const w = (o.w ?? 1) * T, h = (o.h ?? 3) * T, x = o.x * T, y = o.y * T;
  shadow(ctx, 6, 2, 4, 0.5);
  ctx.fillStyle = "#8a6440"; ctx.fillRect(x + 2, y + 2, w - 4, h - 4);
  noShadow(ctx);
  ctx.strokeStyle = "#3e2a16"; ctx.lineWidth = 1;
  const hor = w >= h;
  for (let i = 0; i < (hor ? w : h); i += 7) { ctx.beginPath(); if (hor) { ctx.moveTo(x + i, y + 2); ctx.lineTo(x + i, y + h - 2); } else { ctx.moveTo(x + 2, y + i); ctx.lineTo(x + w - 2, y + i); } ctx.stroke(); }
  ctx.fillStyle = "#3e2a16";
  for (const [px, py] of [[x + 3, y + 3], [x + w - 8, y + 3], [x + 3, y + h - 8], [x + w - 8, y + h - 8]]) ctx.fillRect(px!, py!, 5, 5);
}

function boat(ctx: Ctx, o: Obj, T: number) {
  const w = Math.max(2, o.w ?? 2) * T, h = (o.h ?? 1) * T, x = o.x * T, y = o.y * T;
  shadow(ctx, 8, 3, 4, 0.45);
  ctx.fillStyle = "#6e4a2a";
  ctx.beginPath(); ctx.moveTo(x + 4, y + h / 2); ctx.quadraticCurveTo(x + w * 0.2, y + 3, x + w * 0.75, y + 4); ctx.lineTo(x + w - 3, y + h / 2); ctx.lineTo(x + w * 0.75, y + h - 4); ctx.quadraticCurveTo(x + w * 0.2, y + h - 3, x + 4, y + h / 2); ctx.fill();
  noShadow(ctx);
  ctx.fillStyle = "#a07a4e"; ctx.beginPath(); ctx.ellipse(x + w * 0.48, y + h / 2, w * 0.32, h * 0.25, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#5a3a1e"; ctx.fillRect(x + w * 0.35, y + h * 0.3, 3, h * 0.4); ctx.fillRect(x + w * 0.6, y + h * 0.3, 3, h * 0.4);
}

function anvil(ctx: Ctx, o: Obj, T: number) {
  const cx = (o.x + 0.5) * T, cy = (o.y + 0.5) * T;
  shadow(ctx, 4, 2, 3, 0.5);
  ctx.fillStyle = "#4a4a4e"; ctx.beginPath(); ctx.moveTo(cx - T * 0.35, cy - T * 0.12); ctx.lineTo(cx + T * 0.2, cy - T * 0.12); ctx.lineTo(cx + T * 0.38, cy); ctx.lineTo(cx + T * 0.2, cy + T * 0.12); ctx.lineTo(cx - T * 0.35, cy + T * 0.12); ctx.closePath(); ctx.fill();
  noShadow(ctx);
  ctx.fillStyle = "rgba(255,255,255,0.25)"; ctx.fillRect(cx - T * 0.3, cy - T * 0.1, T * 0.45, 2);
}

function forge(ctx: Ctx, o: Obj, T: number) {
  hearth(ctx, { ...o, w: o.w ?? 2, h: o.h ?? 2 }, T);
}

function haystack(ctx: Ctx, o: Obj, T: number, r: () => number) {
  const cx = (o.x + (o.w ?? 1) / 2) * T, cy = (o.y + (o.h ?? 1) / 2) * T, R = T * 0.45 * (o.w ?? 1);
  shadow(ctx, 8, 3, 4, 0.45);
  const g = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.3, 1, cx, cy, R);
  g.addColorStop(0, "#e6c870"); g.addColorStop(1, "#9a7a32");
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
  noShadow(ctx);
  ctx.strokeStyle = "rgba(120,90,30,0.6)"; ctx.lineWidth = 1;
  for (let i = 0; i < 20; i++) { const a = r() * Math.PI * 2; ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * R * 0.3, cy + Math.sin(a) * R * 0.3); ctx.lineTo(cx + Math.cos(a) * R * 0.95, cy + Math.sin(a) * R * 0.95); ctx.stroke(); }
}

function crops(ctx: Ctx, o: Obj, T: number) {
  const w = (o.w ?? 1) * T, h = (o.h ?? 1) * T;
  ctx.fillStyle = "#6b4f2f"; ctx.fillRect(o.x * T + 1, o.y * T + 1, w - 2, h - 2);
  ctx.fillStyle = "#86a043";
  for (let yy = o.y * T + 4; yy < o.y * T + h - 2; yy += 7) for (let xx = o.x * T + 4; xx < o.x * T + w - 2; xx += 5) { ctx.beginPath(); ctx.arc(xx, yy, 2.2, 0, Math.PI * 2); ctx.fill(); }
}

function statue(ctx: Ctx, o: Obj, T: number) {
  const cx = (o.x + 0.5) * T, cy = (o.y + 0.5) * T;
  shadow(ctx, 8, 3, 5, 0.55);
  ctx.fillStyle = "#8a857c"; ctx.fillRect(cx - T * 0.4, cy - T * 0.4, T * 0.8, T * 0.8);
  noShadow(ctx);
  const g = ctx.createRadialGradient(cx - 4, cy - 4, 1, cx, cy, T * 0.3);
  g.addColorStop(0, "#d8d3c8"); g.addColorStop(1, "#7a756c");
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, T * 0.27, 0, Math.PI * 2); ctx.fill();
}

function fountain(ctx: Ctx, o: Obj, T: number) {
  const s = Math.max(2, o.w ?? 2);
  const cx = (o.x + s / 2) * T, cy = (o.y + s / 2) * T, R = (s / 2) * T - 4;
  shadow(ctx, 8, 3, 4, 0.5);
  ctx.fillStyle = "#9a9488"; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
  noShadow(ctx);
  const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, R * 0.8);
  g.addColorStop(0, "#9fd0d6"); g.addColorStop(1, "#3c7a8a");
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R * 0.8, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#c8c2b5"; ctx.beginPath(); ctx.arc(cx, cy, R * 0.18, 0, Math.PI * 2); ctx.fill();
}

function simpleIcon(ctx: Ctx, o: Obj, T: number, kind: string, r: () => number) {
  const cx = (o.x + 0.5) * T, cy = (o.y + 0.5) * T;
  switch (kind) {
    case "sign": shadow(ctx, 3, 1, 2, 0.5); ctx.fillStyle = "#7a5432"; ctx.fillRect(cx - T * 0.3, cy - T * 0.12, T * 0.6, T * 0.24); noShadow(ctx); ctx.fillStyle = "#3a2410"; ctx.fillRect(cx - 2, cy - 2, 4, 4); break;
    case "grave": shadow(ctx, 3, 1, 2, 0.5); ctx.fillStyle = "#8a857c"; rr(ctx, cx - T * 0.18, cy - T * 0.28, T * 0.36, T * 0.5, 6); ctx.fill(); noShadow(ctx); ctx.fillStyle = "rgba(70,90,40,0.5)"; ctx.fillRect(cx - T * 0.2, cy + T * 0.22, T * 0.4, T * 0.15); break;
    case "altar": woodBox(ctx, o.x * T + 4, o.y * T + T * 0.2, (o.w ?? 1) * T - 8, T * 0.6, "#b8b2a6", "#6e6a62"); ctx.fillStyle = "#e8d080"; ctx.fillRect(cx - 2, cy - T * 0.15, 4, 4); break;
    case "pillar": shadow(ctx, 6, 3, 4, 0.55); ctx.fillStyle = "#9a948a"; ctx.beginPath(); ctx.arc(cx, cy, T * 0.36, 0, Math.PI * 2); ctx.fill(); noShadow(ctx); ctx.strokeStyle = "#5a554e"; ctx.beginPath(); ctx.arc(cx, cy, T * 0.26, 0, Math.PI * 2); ctx.stroke(); break;
    case "debris": for (let i = 0; i < 6; i++) { ctx.fillStyle = r() < 0.5 ? "#6a645a" : "#4a443c"; ctx.fillRect((o.x + r() * 0.8) * T, (o.y + r() * 0.8) * T, 3 + r() * 6, 3 + r() * 5); } break;
    case "log": shadow(ctx, 4, 2, 3, 0.45); ctx.fillStyle = "#6a4a2a"; rr(ctx, o.x * T + 2, cy - T * 0.16, ((o.w ?? 2)) * T - 4, T * 0.32, T * 0.16); ctx.fill(); noShadow(ctx); ctx.fillStyle = "#a07a50"; ctx.beginPath(); ctx.arc(o.x * T + T * 0.2, cy, T * 0.13, 0, Math.PI * 2); ctx.fill(); break;
    case "stump": shadow(ctx, 3, 1, 2, 0.45); ctx.fillStyle = "#6a4a2a"; ctx.beginPath(); ctx.arc(cx, cy, T * 0.25, 0, Math.PI * 2); ctx.fill(); noShadow(ctx); ctx.strokeStyle = "#a07a50"; ctx.beginPath(); ctx.arc(cx, cy, T * 0.15, 0, Math.PI * 2); ctx.stroke(); break;
    case "trapdoor": ctx.fillStyle = "#4a2e16"; ctx.fillRect(o.x * T + 5, o.y * T + 5, T - 10, T - 10); ctx.strokeStyle = "#2a1a0a"; ctx.strokeRect(o.x * T + 5, o.y * T + 5, T - 10, T - 10); ctx.fillStyle = "#8a8a8a"; ctx.fillRect(cx + 4, cy - 2, 6, 4); break;
    case "cauldron": glowLight(ctx, cx, cy, T * 0.6); shadow(ctx, 4, 2, 3, 0.5); ctx.fillStyle = "#26262a"; ctx.beginPath(); ctx.arc(cx, cy, T * 0.34, 0, Math.PI * 2); ctx.fill(); noShadow(ctx); ctx.fillStyle = "#5a8a3a"; ctx.beginPath(); ctx.arc(cx, cy, T * 0.24, 0, Math.PI * 2); ctx.fill(); break;
    case "sack": shadow(ctx, 3, 1, 2, 0.45); ctx.fillStyle = "#b8a072"; ctx.beginPath(); ctx.ellipse(cx, cy, T * 0.25, T * 0.2, r(), 0, Math.PI * 2); ctx.fill(); noShadow(ctx); break;
    case "weaponrack": woodBox(ctx, o.x * T + 3, cy - T * 0.12, (o.w ?? 1) * T - 6, T * 0.24, "#7a5232", "#4a2e16"); ctx.strokeStyle = "#b8bcc4"; ctx.lineWidth = 2; for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(o.x * T + 8 + i * 9, cy - T * 0.3); ctx.lineTo(o.x * T + 8 + i * 9, cy + T * 0.3); ctx.stroke(); } break;
    case "banner": ctx.fillStyle = o.c && o.c.startsWith("#") ? o.c : "#7a2e2a"; ctx.fillRect(cx - T * 0.3, cy - T * 0.1, T * 0.6, T * 0.2); ctx.fillStyle = "#c9a24a"; ctx.fillRect(cx - T * 0.3, cy - T * 0.12, T * 0.6, 2); break;
    case "chain_post": shadow(ctx, 4, 2, 3, 0.5); ctx.fillStyle = "#5a4a3a"; ctx.beginPath(); ctx.arc(cx, cy, T * 0.2, 0, Math.PI * 2); ctx.fill(); noShadow(ctx); ctx.strokeStyle = "#8a8a8e"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(cx, cy, T * 0.3, 0, Math.PI * 1.2); ctx.stroke(); break;
    case "window": ctx.fillStyle = "rgba(180,210,230,0.7)"; ctx.fillRect(cx - T * 0.3, cy - 3, T * 0.6, 6); break;
    default: break;
  }
}

/* ----------------------------------------------------- region / world */

function mountainsAt(ctx: Ctx, x: number, y: number, T: number, r: () => number, snow: boolean) {
  const cx = x + T * (0.3 + r() * 0.4), base = y + T * 0.95, hgt = T * (0.85 + r() * 0.5), half = T * (0.55 + r() * 0.2);
  ctx.fillStyle = "rgba(0,0,0,0.25)";
  ctx.beginPath(); ctx.moveTo(cx - half, base); ctx.lineTo(cx + half * 1.6, base + 2); ctx.lineTo(cx + half * 0.2, base - hgt * 0.4); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#9a9384"; ctx.beginPath(); ctx.moveTo(cx - half, base); ctx.lineTo(cx, base - hgt); ctx.lineTo(cx + half, base); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#6a645a"; ctx.beginPath(); ctx.moveTo(cx, base - hgt); ctx.lineTo(cx + half, base); ctx.lineTo(cx + half * 0.1, base); ctx.closePath(); ctx.fill();
  if (snow) { ctx.fillStyle = "#f2f4f6"; ctx.beginPath(); ctx.moveTo(cx, base - hgt); ctx.lineTo(cx - half * 0.32, base - hgt * 0.66); ctx.lineTo(cx + half * 0.1, base - hgt * 0.72); ctx.lineTo(cx + half * 0.32, base - hgt * 0.66); ctx.closePath(); ctx.fill(); }
  ctx.strokeStyle = "rgba(40,35,30,0.7)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(cx - half, base); ctx.lineTo(cx, base - hgt); ctx.lineTo(cx + half, base); ctx.stroke();
}

function hillAt(ctx: Ctx, x: number, y: number, T: number, r: () => number) {
  const cx = x + T * (0.3 + r() * 0.4), cy = y + T * 0.75;
  ctx.fillStyle = "rgba(60,80,30,0.45)"; ctx.beginPath(); ctx.ellipse(cx + 3, cy + 2, T * 0.5, T * 0.28, 0, Math.PI, 0); ctx.fill();
  ctx.strokeStyle = "rgba(50,60,25,0.85)"; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.ellipse(cx, cy, T * 0.48, T * 0.32, 0, Math.PI, 0); ctx.stroke();
}

function forestAt(ctx: Ctx, x: number, y: number, T: number, r: () => number) {
  for (let i = 0; i < 3; i++) {
    const cx = x + r() * T, cy = y + r() * T, R = T * (0.22 + r() * 0.14);
    ctx.fillStyle = "rgba(0,0,0,0.25)"; ctx.beginPath(); ctx.arc(cx + 2, cy + 2, R, 0, Math.PI * 2); ctx.fill();
    const g = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.3, 1, cx, cy, R);
    g.addColorStop(0, "#5d8a3c"); g.addColorStop(1, "#244020");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
  }
}

function houseIcon(ctx: Ctx, x: number, y: number, s: number, roof: string) {
  ctx.fillStyle = "#e8dcc0"; ctx.fillRect(x - s * 0.5, y - s * 0.1, s, s * 0.6);
  ctx.fillStyle = roof; ctx.beginPath(); ctx.moveTo(x - s * 0.62, y - s * 0.08); ctx.lineTo(x, y - s * 0.62); ctx.lineTo(x + s * 0.62, y - s * 0.08); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = OUT; ctx.lineWidth = 1; ctx.strokeRect(x - s * 0.5, y - s * 0.1, s, s * 0.6);
}

function placeIcon(ctx: Ctx, p: { kind: string; x: number; y: number }, T: number, r: () => number) {
  const cx = (p.x + 0.5) * T, cy = (p.y + 0.5) * T;
  shadow(ctx, 6, 2, 3, 0.5);
  switch (p.kind) {
    case "city": {
      ctx.fillStyle = "#8a8376"; ctx.beginPath(); ctx.arc(cx, cy, T * 1.05, 0, Math.PI * 2); ctx.fill();
      noShadow(ctx);
      ctx.fillStyle = "#b8ae98"; ctx.beginPath(); ctx.arc(cx, cy, T * 0.88, 0, Math.PI * 2); ctx.fill();
      for (let i = 0; i < 9; i++) houseIcon(ctx, cx + (r() - 0.5) * T * 1.1, cy + (r() - 0.5) * T * 1.0, T * 0.4, r() < 0.5 ? "#a8442e" : "#566170");
      for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; ctx.fillStyle = "#6a645a"; ctx.beginPath(); ctx.arc(cx + Math.cos(a) * T, cy + Math.sin(a) * T, T * 0.16, 0, Math.PI * 2); ctx.fill(); }
      break;
    }
    case "town": noShadow(ctx); for (let i = 0; i < 5; i++) houseIcon(ctx, cx + (r() - 0.5) * T * 1.1, cy + (r() - 0.5) * T * 0.8, T * 0.45, r() < 0.5 ? "#a8442e" : "#b8944f"); break;
    case "village": noShadow(ctx); for (let i = 0; i < 3; i++) houseIcon(ctx, cx + (i - 1) * T * 0.4, cy + (r() - 0.5) * T * 0.4, T * 0.42, "#b8944f"); break;
    case "hamlet": noShadow(ctx); houseIcon(ctx, cx, cy, T * 0.5, "#b8944f"); break;
    case "castle": ctx.fillStyle = "#8a8376"; ctx.fillRect(cx - T * 0.6, cy - T * 0.5, T * 1.2, T); noShadow(ctx); ctx.fillStyle = "#a8a092"; for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) ctx.fillRect(cx + dx! * T * 0.6 - T * 0.18, cy + dy! * T * 0.5 - T * 0.18, T * 0.36, T * 0.36); ctx.fillStyle = "#566170"; ctx.fillRect(cx - T * 0.2, cy - T * 0.2, T * 0.4, T * 0.4); break;
    case "tower": ctx.fillStyle = "#8a8376"; ctx.beginPath(); ctx.arc(cx, cy, T * 0.36, 0, Math.PI * 2); ctx.fill(); noShadow(ctx); ctx.fillStyle = "#566170"; ctx.beginPath(); ctx.arc(cx, cy, T * 0.22, 0, Math.PI * 2); ctx.fill(); break;
    case "ruin": noShadow(ctx); ctx.strokeStyle = "#6a645a"; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(cx - T * 0.5, cy + T * 0.3); ctx.lineTo(cx - T * 0.5, cy - T * 0.3); ctx.lineTo(cx + T * 0.1, cy - T * 0.3); ctx.moveTo(cx + T * 0.4, cy - T * 0.1); ctx.lineTo(cx + T * 0.4, cy + T * 0.3); ctx.stroke(); break;
    case "cave": ctx.fillStyle = "#6a645a"; ctx.beginPath(); ctx.arc(cx, cy, T * 0.42, Math.PI, 0); ctx.fill(); noShadow(ctx); ctx.fillStyle = "#14100c"; ctx.beginPath(); ctx.arc(cx, cy + 2, T * 0.22, Math.PI, 0); ctx.fill(); break;
    case "camp": noShadow(ctx); tent(ctx, { t: "tent", x: p.x, y: p.y, w: 1, h: 1 }, T); break;
    default: noShadow(ctx); houseIcon(ctx, cx, cy, T * 0.5, "#b8944f");
  }
  noShadow(ctx);
}

function label(ctx: Ctx, text: string, x: number, y: number, size: number, italic = false, color = "#2a1d10", halo = "rgba(240,228,200,0.85)") {
  ctx.font = `${italic ? "italic " : ""}600 ${size}px Cinzel, "EB Garamond", serif`;
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.lineWidth = Math.max(3, size / 4); ctx.strokeStyle = halo; ctx.lineJoin = "round";
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color; ctx.fillText(text, x, y);
}

/* ------------------------------------------------------------------ all */

const ORDER: Record<string, number> = { rug: 0, crops: 0, flowers: 1, tuft: 1, reeds: 1, debris: 1, door: 2, trapdoor: 2, stairs: 2, dock: 2, building: 5, tree: 8, pine: 8 };

export function paintObjects(ctx: Ctx, b: Board, T: number) {
  const r = mulberry(b.seed ^ 0x9e3779b9);
  const big = b.scale === "region" || b.scale === "world";
  const noise = new Noise(b.seed + 7);

  if (big) {
    // terrain icons, back to front
    for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) {
      const g = b.ground[y * b.w + x];
      const n = noise.cell(x, y);
      if (g === "m" && n < 0.85) mountainsAt(ctx, x * T, y * T, T, r, noise.cell(y, x) < 0.35 || b.ground.includes("n"));
      else if (g === "h" && n < 0.55) hillAt(ctx, x * T, y * T, T, r);
      else if (g === "f" && n < 0.9) forestAt(ctx, x * T, y * T, T, r);
      else if (g === "n" && n < 0.1) mountainsAt(ctx, x * T, y * T, T, r, true);
    }
  }

  if (big) {
    // roads as winding lines from tile to tile
    const road = (x: number, y: number) => x >= 0 && y >= 0 && x < b.w && y < b.h && (b.ground[y * b.w + x] === "p" || b.ground[y * b.w + x] === "r");
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    for (const [col, wdt] of [["rgba(60,40,20,0.55)", T * 0.2], ["#b8935a", T * 0.11]] as const) {
      ctx.strokeStyle = col; ctx.lineWidth = wdt;
      ctx.beginPath();
      for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) {
        if (!road(x, y)) continue;
        const jx = (noise.cell(x, y) - 0.5) * T * 0.3, jy = (noise.cell(y + 5, x) - 0.5) * T * 0.3;
        for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [-1, 1]]) {
          if (!road(x + dx!, y + dy!)) continue;
          // skip diagonals when a straight neighbour already connects
          if (dx !== 0 && dy !== 0 && (road(x + dx!, y) || road(x, y + dy!))) continue;
          const nx = x + dx!, ny = y + dy!;
          const kx = (noise.cell(nx, ny) - 0.5) * T * 0.3, ky = (noise.cell(ny + 5, nx) - 0.5) * T * 0.3;
          ctx.moveTo((x + 0.5) * T + jx, (y + 0.5) * T + jy); ctx.lineTo((nx + 0.5) * T + kx, (ny + 0.5) * T + ky);
        }
      }
      ctx.stroke();
    }
  }

  const objs = [...b.objects].sort((a, z) => (ORDER[a.t] ?? 4) - (ORDER[z.t] ?? 4) || a.y - z.y);
  for (const o of objs) {
    switch (o.t) {
      case "building": building(ctx, o, T, r); break;
      case "tree": if (big) forestAt(ctx, o.x * T, o.y * T, T * 0.7, r); else tree(ctx, o, T, r); break;
      case "pine": if (big) forestAt(ctx, o.x * T, o.y * T, T * 0.7, r); else tree(ctx, o, T, r, true); break;
      case "forest": forestAt(ctx, o.x * T, o.y * T, T, r); break;
      case "mountains": mountainsAt(ctx, o.x * T, o.y * T, T, r, false); break;
      case "hills": hillAt(ctx, o.x * T, o.y * T, T, r); break;
      case "bush": bush(ctx, o, T, r); break;
      case "rock": rock(ctx, o, T, r); break;
      case "boulder": rock(ctx, o, T, r, true); break;
      case "flowers": flowers(ctx, o, T, r); break;
      case "tuft": tuft(ctx, o, T, r); break;
      case "reeds": tuft(ctx, o, T, r, true); break;
      case "crate": crate(ctx, o, T); break;
      case "barrel": barrel(ctx, o, T); break;
      case "table": table(ctx, o, T, r); break;
      case "chair": chair(ctx, o, T); break;
      case "bench": bench(ctx, o, T); break;
      case "bed": bed(ctx, o, T); break;
      case "hearth": hearth(ctx, o, T); break;
      case "forge": forge(ctx, o, T); break;
      case "bar": bar(ctx, o, T, r); break;
      case "shelf": shelf(ctx, o, T, r); break;
      case "chest": chest(ctx, o, T); break;
      case "rug": rug(ctx, o, T); break;
      case "stairs": stairs(ctx, o, T); break;
      case "door": door(ctx, o, T, b); break;
      case "lamp": lamp(ctx, o, T); break;
      case "torch": lamp(ctx, o, T, true); break;
      case "campfire": campfire(ctx, o, T); break;
      case "well": well(ctx, o, T); break;
      case "fence": fence(ctx, o, T); break;
      case "wall_low": fence(ctx, o, T, true); break;
      case "cart": cart(ctx, o, T); break;
      case "stall": stall(ctx, o, T, r); break;
      case "tent": tent(ctx, o, T); break;
      case "dock": dock(ctx, o, T); break;
      case "boat": boat(ctx, o, T); break;
      case "anvil": anvil(ctx, o, T); break;
      case "haystack": haystack(ctx, o, T, r); break;
      case "crops": crops(ctx, o, T); break;
      case "statue": statue(ctx, o, T); break;
      case "fountain": fountain(ctx, o, T); break;
      case "label": break;
      case "city": case "town": case "village": case "hamlet": case "castle": case "tower": case "ruin": case "cave": case "camp":
        placeIcon(ctx, { kind: o.t, x: o.x, y: o.y }, T, r); break;
      default: simpleIcon(ctx, o, T, o.t, r);
    }
  }

  if (big) {
    for (const p of b.places) placeIcon(ctx, p, T, r);
    for (const p of b.places) label(ctx, p.name, (p.x + 0.5) * T, (p.y + 0.5) * T + T * (p.kind === "city" ? 1.7 : 1.15), Math.round(T * (p.kind === "city" ? 0.95 : p.kind === "town" ? 0.8 : 0.7)));
    for (const o of b.objects.filter((x) => x.t === "label" && x.n)) label(ctx, o.n!, (o.x + 0.5) * T, (o.y + 0.5) * T, Math.round(T * 0.9), true, "#3a2e1e", "rgba(240,228,200,0.55)");
  } else {
    // names of buildings that are known places
    for (const o of b.objects) if (o.t === "building" && o.n) label(ctx, o.n, (o.x + (o.w ?? 1) / 2) * T, (o.y + (o.h ?? 1) / 2) * T, Math.round(T * 0.32), false, "#f4e8cc", "rgba(20,12,6,0.75)");
  }
}

export { label as drawLabel };
