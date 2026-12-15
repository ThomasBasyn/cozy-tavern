<script lang="ts">
  /**
   * The painted board: pan with a drag, zoom with the wheel or a pinch, tap a square to walk
   * there (within your movement), tap a door, exit, building or place for what you can do there.
   * Zooming out/in between map levels (room → town → region → world) is done by the buttons.
   */
  import { onMount, untrack, type Snippet } from "svelte";
  import { areaSquares, buildingUse, idx, pathTo, reach, unpackBits, visibleSquares, cells, type Spot } from "@cozytavern/board";
  import { paint, type Painted } from "./render.ts";
  import { COND_ICON, SCALE_LABEL, type BoardPayload, type Targeting, type Token } from "./types.ts";

  interface Action { label: string; run: () => void; primary?: boolean }
  let {
    data, onMove, onAction, onZoomOut, onZoomIn, onHome, zooming = false,
    targeting = null, onTarget, onStartFight, onQuickAttack, hud, sneak = false, onSneak, onLeave, motion = null,
  }: {
    data: BoardPayload;
    onMove: (to: Spot) => Promise<string | null>;
    onAction: (text: string) => void;
    onZoomOut: () => void;
    onZoomIn: (locationId: string) => void;
    onHome: () => void;
    zooming?: boolean;
    /** aiming an attack or a spell (fights) */
    targeting?: Targeting | null;
    onTarget?: (spot: Spot, token: Token | null) => void;
    /** attack someone on the map (starts a fight) */
    onStartFight?: (token: Token) => void;
    /** in a fight: attack this enemy with your best weapon */
    onQuickAttack?: (token: Token) => void;
    /** the fight controls, drawn over the map */
    hud?: Snippet;
    /** walking stealthily (outside fights) */
    sneak?: boolean;
    onSneak?: (on: boolean) => void;
    /** the hero stands on a way out and wants to leave */
    onLeave?: (at: Spot) => void;
    /** walks to show: token id -> the squares they went through (start included) */
    motion?: { paths: Record<string, Spot[]>; at: number } | null;
  } = $props();

  /* ---- people walking: tokens glide along their path instead of jumping ---- */
  const SQ_PER_SEC = 8;
  const anims = new Map<string, { path: Spot[]; start: number; dur: number }>();
  const lastPos = new Map<string, Spot>();
  let lastMotion = 0;
  function animate(id: string, path: Spot[]) {
    if (path.length < 2) return;
    const len = path.slice(1).reduce((n, s, i) => n + Math.max(Math.abs(s.x - path[i]!.x), Math.abs(s.y - path[i]!.y)), 0);
    anims.set(id, { path, start: performance.now(), dur: Math.min(3000, Math.max(250, (len / SQ_PER_SEC) * 1000)) });
  }
  /** Where a token is drawn right now (part way along its walk). */
  function shownAt(t: Token): Spot {
    const a = anims.get(t.id);
    if (!a) return t;
    const k = Math.min(1, (performance.now() - a.start) / a.dur);
    if (k >= 1) { anims.delete(t.id); return t; }
    const f = k * (a.path.length - 1);
    const i = Math.floor(f), r = f - i;
    const p = a.path[i]!, q = a.path[Math.min(a.path.length - 1, i + 1)]!;
    return { x: p.x + (q.x - p.x) * r, y: p.y + (q.y - p.y) * r };
  }
  $effect(() => {
    const toks = data.tokens;
    const m = motion;
    untrack(() => {
      if (m && m.at !== lastMotion) {
        lastMotion = m.at;
        for (const [id, path] of Object.entries(m.paths)) { animate(id, path); const end = path[path.length - 1]; if (end) lastPos.set(id, end); }
      }
      for (const t of toks) {
        const was = lastPos.get(t.id);
        // moved by the story (the DM walked them somewhere): a short straight glide
        if (was && (was.x !== t.x || was.y !== t.y) && !anims.has(t.id) && Math.max(Math.abs(was.x - t.x), Math.abs(was.y - t.y)) <= 10) animate(t.id, [was, { x: t.x, y: t.y }]);
        lastPos.set(t.id, { x: t.x, y: t.y });
      }
      schedule();
    });
  });

  let host = $state<HTMLDivElement | null>(null);
  let cv = $state<HTMLCanvasElement | null>(null);
  let painted = $state<Painted | null>(null);
  let painting = $state(true);
  let view = { s: 1, x: 0, y: 0 };
  let size = { w: 300, h: 300, dpr: 1 };
  let hover = $state<Spot | null>(null);
  /** who is drawn on the map: everyone, only your hero, or nobody (to see the map itself). Fights always show everyone. */
  type Show = "all" | "me" | "none";
  const SHOW_NEXT: Record<Show, Show> = { all: "me", me: "none", none: "all" };
  const SHOW_LABEL: Record<Show, string> = { all: "Showing everyone (tap: only you)", me: "Showing only you (tap: nobody)", none: "Characters hidden (tap: show everyone)" };
  let show = $state<Show>((() => { try { return (localStorage.getItem("ct.show") as Show) || "all"; } catch { return "all"; } })());
  function cycleShow() {
    show = SHOW_NEXT[show];
    try { localStorage.setItem("ct.show", show); } catch { /* private mode */ }
    schedule();
  }
  let selected = $state<{ spot: Spot; title: string; sub?: string; actions: Action[] } | null>(null);
  let message = $state("");
  let fittedKey = "";
  let userMoved = false; // keep refitting on resize until the player pans or zooms

  const b = $derived(data.board);
  const big = $derived(b.scale === "region" || b.scale === "world");
  const hero = $derived(data.tokens.find((t) => t.kind === "hero") ?? null);
  const fight = $derived(data.combat && data.combat.status === "active" ? data.combat : null);
  const shownTokens = $derived(fight || show === "all" ? data.tokens : show === "me" ? data.tokens.filter((t) => t.kind === "hero") : []);
  // in a fight you only move on your own turn
  const free = $derived(!fight && !!data.movement.free);
  const budget = $derived(fight && !fight.yourTurn ? 0 : free ? 100_000 : Math.max(0, data.movement.speedFt - data.movement.usedFt));
  const local = $derived(data.heroHere && !big);
  const occupied = $derived(new Set(data.tokens.filter((t) => t.kind !== "hero").map((t) => idx(b, t.x, t.y))));
  const reachable = $derived(local && hero && budget > 0 ? reach(b, hero, budget, occupied).cost : new Map<number, number>());
  const visible = $derived(local && hero ? visibleSquares(b, hero, data.senses) : null);
  const explored = $derived.by(() => {
    if (!local) return null;
    const e = unpackBits(data.explored, b.w * b.h);
    for (const i of visible ?? []) e.add(i);
    return e;
  });
  const linkName = (id: string | null | undefined) => data.links.find((l) => l.id === id)?.name ?? null;

  // paint when the board changes
  $effect(() => {
    const key = `${data.location.id}:${data.version}`;
    painting = true;
    paint(data.board, key).then((p) => {
      painted = p;
      painting = false;
      if (fittedKey !== data.location.id) { fittedKey = data.location.id; userMoved = false; message = ""; selected = null; untrack(() => fit(true)); }
      schedule();
    });
  });
  // redraw on any state change
  $effect(() => { data; hover; selected; reachable; explored; targeting; shownTokens; schedule(); });

  /** Squares of the spell area being aimed (hover, or the picked point). */
  const areaPreview = $derived.by(() => {
    if (!targeting || targeting.mode !== "spell" || !targeting.spell.area || !hero) return null;
    const a = targeting.spell.area;
    const aim = targeting.point ?? hover ?? (a.shape === "emanation" ? hero : null);
    if (!aim) return null;
    return areaSquares(b, a, hero, aim);
  });
  const areaSet = $derived(areaPreview ? new Set(areaPreview.map((s) => idx(b, s.x, s.y))) : null);

  let raf = 0;
  function schedule() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); }

  onMount(() => {
    const ro = new ResizeObserver(() => { resize(); if (!userMoved) fit(true); schedule(); });
    if (host) ro.observe(host);
    resize();
    return () => ro.disconnect();
  });

  function resize() {
    if (!host || !cv) return;
    const r = host.getBoundingClientRect();
    size = { w: Math.max(50, r.width), h: Math.max(50, r.height), dpr: Math.min(2, window.devicePixelRatio || 1) };
    cv.width = Math.round(size.w * size.dpr); cv.height = Math.round(size.h * size.dpr);
    cv.style.width = `${size.w}px`; cv.style.height = `${size.h}px`;
  }

  /** Fit the whole map, or zoom in around the hero on large local maps. */
  function fit(focusHero = false) {
    if (!painted || size.w < 60 || size.h < 60) return;
    const W = b.w * painted.T, H = b.h * painted.T;
    const s = Math.min(size.w / W, size.h / H) * 0.96;
    view.s = s;
    view.x = (size.w - W * s) / 2; view.y = (size.h - H * s) / 2;
    if (focusHero && hero && !big) {
      const minTile = 30; // squares should be big enough to tap
      if (s * painted.T < minTile) {
        view.s = minTile / painted.T;
        center(hero);
      }
    }
    schedule();
  }
  function center(p: Spot) {
    if (!painted) return;
    view.x = size.w / 2 - (p.x + 0.5) * painted.T * view.s;
    view.y = size.h / 2 - (p.y + 0.5) * painted.T * view.s;
    schedule();
  }
  function zoomBy(f: number, cx = size.w / 2, cy = size.h / 2) {
    if (!painted) return;
    userMoved = true;
    const ns = Math.max(0.12, Math.min(3, view.s * f));
    view.x = cx - ((cx - view.x) * ns) / view.s;
    view.y = cy - ((cy - view.y) * ns) / view.s;
    view.s = ns;
    schedule();
  }

  const toTile = (sx: number, sy: number): Spot | null => {
    if (!painted) return null;
    const x = Math.floor((sx - view.x) / (painted.T * view.s)), y = Math.floor((sy - view.y) / (painted.T * view.s));
    return x >= 0 && y >= 0 && x < b.w && y < b.h ? { x, y } : null;
  };

  /* ------------------------------------------------------------- drawing */

  function draw() {
    if (!cv || !painted) return;
    const ctx = cv.getContext("2d")!;
    const { T } = painted;
    ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
    ctx.fillStyle = "#0d0907"; ctx.fillRect(0, 0, size.w, size.h);
    ctx.save();
    ctx.translate(view.x, view.y); ctx.scale(view.s, view.s);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
    ctx.drawImage(painted.map, 0, 0);
    if (painted.light) ctx.drawImage(painted.light, 0, 0);

    // where you can walk this turn
    if (local && reachable.size > 1 && !targeting && !free) {
      ctx.fillStyle = "rgba(240,214,138,0.13)";
      for (const [i] of reachable) { if (explored && !explored.has(i)) continue; ctx.fillRect((i % b.w) * T + 1, Math.floor(i / b.w) * T + 1, T - 2, T - 2); }
    }

    // path preview
    if (local && hover && hero && !targeting) {
      const p = pathTo(b, hero, hover, budget, occupied);
      if (p && p.path.length) {
        ctx.strokeStyle = "rgba(255,230,150,0.9)"; ctx.lineWidth = 3; ctx.setLineDash([6, 6]);
        ctx.beginPath(); ctx.moveTo((hero.x + 0.5) * T, (hero.y + 0.5) * T);
        for (const s of p.path) ctx.lineTo((s.x + 0.5) * T, (s.y + 0.5) * T);
        ctx.stroke(); ctx.setLineDash([]);
        const end = p.path[p.path.length - 1]!;
        ctx.fillStyle = "rgba(20,12,4,0.8)"; ctx.fillRect((end.x + 0.5) * T - 20, (end.y) * T - 18, 40, 16);
        ctx.fillStyle = "#f0d68a"; ctx.font = "bold 11px 'EB Garamond', serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(`${p.costFt} ft`, (end.x + 0.5) * T, end.y * T - 10);
      }
    }
    // aiming: range of a spell, the area it would cover
    if (targeting?.mode === "spell" && hero && local) {
      const r = targeting.spell.area?.fromSelf ? 0 : Math.max(5, targeting.spell.rangeFt) / b.ftPerTile;
      if (r > 0 && r < 60) {
        ctx.strokeStyle = "rgba(140,190,255,0.55)"; ctx.lineWidth = 2; ctx.setLineDash([8, 6]);
        ctx.strokeRect((hero.x - r) * T, (hero.y - r) * T, (2 * r + 1) * T, (2 * r + 1) * T);
        ctx.setLineDash([]);
      }
      if (areaPreview) {
        ctx.fillStyle = targeting.spell.kind === "heal" || targeting.spell.kind === "buff" ? "rgba(120,220,140,0.28)" : "rgba(255,120,40,0.32)";
        for (const s of areaPreview) ctx.fillRect(s.x * T + 1, s.y * T + 1, T - 2, T - 2);
        ctx.strokeStyle = "rgba(255,170,80,0.9)"; ctx.lineWidth = 1.5;
        for (const s of areaPreview) ctx.strokeRect(s.x * T + 1.5, s.y * T + 1.5, T - 3, T - 3);
      }
    }
    if (hover) { ctx.strokeStyle = "rgba(255,240,200,0.75)"; ctx.lineWidth = 2; ctx.strokeRect(hover.x * T + 1, hover.y * T + 1, T - 2, T - 2); }
    if (selected) { ctx.strokeStyle = "#f0d68a"; ctx.lineWidth = 3; ctx.strokeRect(selected.spot.x * T + 1, selected.spot.y * T + 1, T - 2, T - 2); }

    // fog of war: a tiny canvas (one pixel per square) scaled up smoothly gives soft edges
    if (explored) {
      const f = document.createElement("canvas");
      f.width = b.w; f.height = b.h;
      const fc = f.getContext("2d")!;
      const img = fc.createImageData(b.w, b.h);
      for (let i = 0; i < b.w * b.h; i++) {
        const a = visible?.has(i) ? 0 : explored.has(i) ? 150 : 250;
        img.data[i * 4] = 12; img.data[i * 4 + 1] = 8; img.data[i * 4 + 2] = 6; img.data[i * 4 + 3] = a;
      }
      fc.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(f, 0, 0, b.w * T, b.h * T);
    }

    // ways out: a gold arrow on the edge pointing away, with the exit's name
    if (!big) for (const [label, e] of Object.entries(b.exits)) drawExit(ctx, label, e, T);

    // tokens
    for (const t of shownTokens) { const at = shownAt(t); drawToken(ctx, at === t ? t : { ...t, x: at.x, y: at.y }, T); }
    ctx.restore();

    // names of public buildings (tavern, smithy, temple...), readable at any zoom
    if (!big) drawBuildingNames(ctx, T);
    if (anims.size) schedule();

    // coordinates along the edges (like a real battle map)
    if (!big) rulers(ctx, T);
    // compass
    ctx.fillStyle = "rgba(240,214,138,0.9)"; ctx.font = "600 13px Cinzel, serif"; ctx.textAlign = "center"; ctx.textBaseline = "top";
    ctx.fillText("N", size.w / 2, 2);
  }

  // portraits on the tokens: loaded once, the map redraws when one arrives
  const pics = new Map<string, HTMLImageElement | null>();
  function portraitImg(url: string): HTMLImageElement | null {
    if (pics.has(url)) { const im = pics.get(url)!; return im && im.complete && im.naturalWidth ? im : null; }
    const im = new Image();
    im.onload = () => schedule();
    im.onerror = () => pics.set(url, null);
    im.src = url;
    pics.set(url, im);
    return null;
  }

  /** Is this token a valid pick for what the player is aiming? */
  function aimState(t: Token): "ok" | "no" | null {
    if (!targeting) return null;
    if (targeting.mode === "attack") { const v = targeting.valid.get(t.id); return v ? (v.ok ? "ok" : "no") : null; }
    if (targeting.mode === "help" || targeting.mode === "martial-arts") return t.kind === "foe" && hero && Math.max(Math.abs(t.x - hero.x), Math.abs(t.y - hero.y)) <= 1 ? "ok" : t.kind === "foe" ? "no" : null;
    if (targeting.mode === "spell") {
      const sp = targeting.spell;
      if (sp.area) return areaSet?.has(idx(b, t.x, t.y)) && !(sp.selective && t.side === "party") ? "ok" : null;
      const friendly = sp.kind === "heal" || sp.kind === "buff";
      if (friendly ? t.side !== "party" && t.kind !== "hero" : t.kind !== "foe") return null;
      if (!hero) return null;
      const d = Math.max(Math.abs(t.x - hero.x), Math.abs(t.y - hero.y)) * b.ftPerTile;
      return t.kind === "hero" || d <= Math.max(5, sp.rangeFt) ? "ok" : "no";
    }
    return null;
  }

  const USE_ICON: Record<string, string> = {
    tavern: "🍺", inn: "🛏", smithy: "⚒", temple: "⛪", market: "⚖", stable: "🐎", guard: "🛡", hall: "🏛", mill: "🌾",
    warehouse: "📦", healer: "⚕", library: "📜", dock: "⚓", shop: "🪙", place: "✦",
  };
  function drawBuildingNames(ctx: CanvasRenderingContext2D, T: number) {
    const step = T * view.s;
    if (step < 7) return;
    const fs = Math.max(10, Math.min(14, step * 0.55));
    ctx.font = `600 ${fs}px 'EB Garamond', serif`;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (const o of b.objects) {
      if (o.t !== "building" || !o.n) continue;
      const use = o.k ?? buildingUse(o);
      if (use === "house") continue;
      const text = `${USE_ICON[use] ?? "✦"} ${o.n}`;
      const left = view.x + o.x * step, right = view.x + (o.x + (o.w ?? 1)) * step;
      const sy = Math.max(fs + 16, view.y + o.y * step - fs * 0.2);
      if (right < 24 || left > size.w || sy > size.h + 20) continue;
      const w = ctx.measureText(text).width + 12;
      // keep the name on screen while any part of the building is
      const mid = (Math.max(left, 24) + Math.min(right, size.w)) / 2;
      const sx = Math.max(24 + w / 2, Math.min(size.w - w / 2, mid));
      ctx.fillStyle = "rgba(20,12,6,0.86)";
      ctx.strokeStyle = "rgba(240,214,138,0.55)"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(sx - w / 2, sy - fs * 0.8, w, fs * 1.6, fs * 0.8); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#f4e8cc"; ctx.fillText(text, sx, sy + 0.5);
    }
  }

  /** The free square in front of a building's door (where you stand to go in). */
  function doorSquare(o: (typeof b.objects)[number]): Spot | null {
    const c = cells(b);
    const door = b.objects.find((d) => d.t === "door" && d.x >= o.x - 1 && d.x <= o.x + (o.w ?? 1) && d.y >= o.y - 1 && d.y <= o.y + (o.h ?? 1));
    const at = door ? { x: door.x, y: door.y } : { x: o.x + Math.floor((o.w ?? 1) / 2), y: o.y + (o.h ?? 1) };
    if (!c[idx(b, at.x, at.y)]?.block) return at;
    let best: Spot | null = null, bd = Infinity;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = at.x + dx, y = at.y + dy;
      if (x < 0 || y < 0 || x >= b.w || y >= b.h || c[idx(b, x, y)]!.block) continue;
      const d = hero ? (x - hero.x) ** 2 + (y - hero.y) ** 2 : 0;
      if (d < bd) { bd = d; best = { x, y }; }
    }
    return best;
  }

  /** Which way an edge square leads off the map (null: not on the edge). */
  function edgeDir(s: Spot): { dx: number; dy: number } | null {
    if (s.y === 0) return { dx: 0, dy: -1 };
    if (s.y === b.h - 1) return { dx: 0, dy: 1 };
    if (s.x === 0) return { dx: -1, dy: 0 };
    if (s.x === b.w - 1) return { dx: 1, dy: 0 };
    return null;
  }

  function drawExit(ctx: CanvasRenderingContext2D, label: string, e: Spot, T: number) {
    const cx = (e.x + 0.5) * T, cy = (e.y + 0.5) * T;
    const d = edgeDir(e) ?? { dx: 0, dy: 1 };
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.atan2(d.dy, d.dx));
    ctx.shadowColor = "#f0d68a"; ctx.shadowBlur = 10;
    ctx.fillStyle = "rgba(240,214,138,0.9)";
    ctx.strokeStyle = "rgba(30,18,8,0.9)"; ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(T * 0.42, 0); ctx.lineTo(-T * 0.1, -T * 0.34); ctx.lineTo(-T * 0.1, -T * 0.14); ctx.lineTo(-T * 0.4, -T * 0.14);
    ctx.lineTo(-T * 0.4, T * 0.14); ctx.lineTo(-T * 0.1, T * 0.14); ctx.lineTo(-T * 0.1, T * 0.34); ctx.closePath();
    ctx.fill(); ctx.shadowBlur = 0; ctx.stroke();
    ctx.restore();
    // the name, pulled inward so it stays on the map
    const fs = Math.max(9, Math.min(13, T * 0.42));
    ctx.font = `600 ${fs}px 'EB Garamond', serif`;
    const text = label.length > 28 ? `${label.slice(0, 27)}…` : label;
    const w = ctx.measureText(text).width + 10;
    let lx = cx - d.dx * T * 1.1, ly = cy - d.dy * T * 1.1;
    lx = Math.max(w / 2 + 2, Math.min(b.w * T - w / 2 - 2, lx));
    ly = Math.max(fs, Math.min(b.h * T - fs, ly));
    ctx.fillStyle = "rgba(20,12,6,0.82)";
    ctx.beginPath(); ctx.roundRect(lx - w / 2, ly - fs * 0.75, w, fs * 1.5, fs * 0.6); ctx.fill();
    ctx.fillStyle = "#f0d68a"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(text, lx, ly + 0.5);
  }

  function drawToken(ctx: CanvasRenderingContext2D, t: Token, T: number) {
    const cx = (t.x + 0.5) * T, cy = (t.y + 0.5) * T, R = T * (big ? 0.7 : 0.42);
    const hue = [...t.name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7);
    const ring = t.kind === "hero" ? "#f0d68a" : t.kind === "foe" ? "#d0453a" : t.side === "party" ? "#6fc38a" : t.side === "neutral" ? "#8a9bb0" : "#7fb36b";
    const aim = aimState(t);
    if (t.current) {
      ctx.strokeStyle = "rgba(255,236,170,0.95)"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(cx, cy, R + 5, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = "#ffe9a8";
      ctx.beginPath(); ctx.moveTo(cx, cy - R - 7); ctx.lineTo(cx - 6, cy - R - 15); ctx.lineTo(cx + 6, cy - R - 15); ctx.closePath(); ctx.fill();
    }
    if (aim === "ok") {
      ctx.strokeStyle = "rgba(255,210,90,0.95)"; ctx.lineWidth = 3; ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.arc(cx, cy, R + 8, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.save();
    if (t.down || aim === "no") ctx.globalAlpha = 0.45;
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.6)"; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3;
    ctx.fillStyle = ring; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    const pic = t.portrait ? portraitImg(t.portrait) : null;
    if (pic) {
      // the painted portrait inside the ring
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, R * 0.84, 0, Math.PI * 2); ctx.clip();
      ctx.drawImage(pic, cx - R * 0.84, cy - R * 0.84, R * 1.68, R * 1.68);
      ctx.restore();
    } else {
      const g = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.35, 1, cx, cy, R * 0.85);
      g.addColorStop(0, `hsl(${hue} 35% 45%)`); g.addColorStop(1, `hsl(${hue} 40% 18%)`);
      ctx.fillStyle = t.kind === "hero" ? "#3a2a18" : g;
      ctx.beginPath(); ctx.arc(cx, cy, R * 0.82, 0, Math.PI * 2); ctx.fill();
      const initials = t.name.split(/\s+/).filter((w) => !/^(the|of|ser|sir)$/i.test(w)).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("");
      ctx.fillStyle = t.kind === "hero" ? "#f0d68a" : "#f4ead4"; ctx.font = `700 ${Math.round(R * 0.75)}px Cinzel, serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(initials, cx, cy + 1);
    }
    if (t.hpMax && t.kind !== "npc") {
      const w = R * 1.8, pct = Math.max(0, Math.min(1, (t.hp ?? 0) / t.hpMax));
      ctx.fillStyle = "rgba(0,0,0,0.7)"; ctx.fillRect(cx - w / 2, cy + R + 3, w, 5);
      ctx.fillStyle = pct > 0.5 ? "#7fa86b" : pct > 0.25 ? "#d99a3a" : "#c4553f"; ctx.fillRect(cx - w / 2, cy + R + 3, w * pct, 5);
    }
    if (view.s * T > 26) {
      ctx.font = `600 ${Math.max(9, Math.round(T * 0.24))}px 'EB Garamond', serif`;
      ctx.lineWidth = 3; ctx.strokeStyle = "rgba(10,6,2,0.85)";
      const ny = cy + R + (t.hpMax && t.kind !== "npc" ? 15 : 9);
      // "Goblin 2" keeps its number so you can tell them apart
      const label = /\s\d+$/.test(t.name) ? `${t.name.split(" ")[0]} ${t.name.match(/\d+$/)![0]}` : t.name.split(" ")[0]!;
      ctx.strokeText(label, cx, ny); ctx.fillStyle = "#f4ead4"; ctx.fillText(label, cx, ny);
    }
    if (t.down) {
      ctx.strokeStyle = "#e8d6c0"; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(cx - R * 0.5, cy - R * 0.5); ctx.lineTo(cx + R * 0.5, cy + R * 0.5); ctx.moveTo(cx + R * 0.5, cy - R * 0.5); ctx.lineTo(cx - R * 0.5, cy + R * 0.5); ctx.stroke();
    }
    ctx.restore();
    // conditions as small badges around the top of the token
    const conds = (t.conditions ?? []).filter((c) => COND_ICON[c]).slice(0, 4);
    conds.forEach((c, i) => {
      const a = -Math.PI / 2 + (i - (conds.length - 1) / 2) * 0.62 + (conds.length > 1 ? 0 : 0.7);
      const bx = cx + Math.cos(a) * R * 1.05, by = cy + Math.sin(a) * R * 1.05;
      const r = Math.max(6, T * 0.15);
      ctx.fillStyle = "rgba(18,12,8,0.92)"; ctx.beginPath(); ctx.arc(bx, by, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(240,214,138,0.7)"; ctx.lineWidth = 1; ctx.stroke();
      ctx.font = `${Math.round(r * 1.25)}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillStyle = "#f4ead4"; ctx.fillText(COND_ICON[c]!, bx, by + 1);
    });
  }

  function rulers(ctx: CanvasRenderingContext2D, T: number) {
    const step = view.s * T;
    if (step < 14) return;
    ctx.font = "10px 'EB Garamond', serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillStyle = "rgba(13,9,7,0.75)"; ctx.fillRect(0, 0, size.w, 14); ctx.fillRect(0, 0, 18, size.h);
    ctx.fillStyle = "#b89a5e";
    for (let x = 0; x < b.w; x++) { const sx = view.x + (x + 0.5) * step; if (sx > 20 && sx < size.w) ctx.fillText(String(x), sx, 7); }
    for (let y = 0; y < b.h; y++) { const sy = view.y + (y + 0.5) * step; if (sy > 16 && sy < size.h) ctx.fillText(String(y), 9, sy); }
  }

  /* -------------------------------------------------------- interaction */

  const pointers = new Map<number, { x: number; y: number }>();
  let dragged = false, start = { x: 0, y: 0 }, pinch = 0;

  function down(e: PointerEvent) {
    cv?.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    dragged = false; start = { x: e.offsetX, y: e.offsetY };
    if (pointers.size === 2) { const [a, z] = [...pointers.values()]; pinch = Math.hypot(a!.x - z!.x, a!.y - z!.y); }
  }
  function move(e: PointerEvent) {
    const prev = pointers.get(e.pointerId);
    if (!prev) { hover = e.pointerType === "mouse" ? toTile(e.offsetX, e.offsetY) : null; schedule(); return; }
    if (pointers.size === 2) {
      pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      const [a, z] = [...pointers.values()];
      const d = Math.hypot(a!.x - z!.x, a!.y - z!.y);
      if (pinch) zoomBy(d / pinch, (a!.x + z!.x) / 2, (a!.y + z!.y) / 2);
      pinch = d; dragged = true;
      return;
    }
    const dx = e.offsetX - prev.x, dy = e.offsetY - prev.y;
    if (Math.hypot(e.offsetX - start.x, e.offsetY - start.y) > 6) dragged = true;
    if (dragged) { userMoved = true; view.x += dx; view.y += dy; schedule(); }
    pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
  }
  function up(e: PointerEvent) {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = 0;
    if (!dragged && pointers.size === 0) tap(e.offsetX, e.offsetY);
  }
  function wheel(e: WheelEvent) {
    e.preventDefault();
    zoomBy(Math.exp(-e.deltaY * 0.0015), e.offsetX, e.offsetY);
  }

  async function tap(sx: number, sy: number) {
    const s = toTile(sx, sy);
    message = "";
    if (!s) { selected = null; return; }
    if (targeting && onTarget) {
      onTarget(s, data.tokens.find((t) => t.x === s.x && t.y === s.y) ?? null);
      selected = null;
      return;
    }
    const i = idx(b, s.x, s.y);
    const actions: Action[] = [];
    let title = "", sub = "";

    // what is here?
    const token = shownTokens.find((t) => t.x === s.x && t.y === s.y);
    const exit = Object.entries(b.exits).find(([, p]) => p.x === s.x && p.y === s.y);
    const poi = Object.entries(b.pois).find(([, p]) => p.x === s.x && p.y === s.y);
    const place = b.places.find((p) => Math.abs(p.x - s.x) <= (p.kind === "city" ? 1 : 0) && Math.abs(p.y - s.y) <= (p.kind === "city" ? 1 : 0));
    const obj = b.objects.find((o) => (o.t === "building" || o.t === "door") && s.x >= o.x && s.y >= o.y && s.x < o.x + (o.w ?? 1) && s.y < o.y + (o.h ?? 1));
    const link = place?.link ?? obj?.link ?? null;

    if (token && token.kind !== "hero") {
      title = token.name;
      sub = token.kind === "foe" ? (token.down ? "Down" : "Enemy") : token.side === "party" ? "Ally" : "";
      if (token.conditions?.length) sub += `${sub ? " · " : ""}${token.conditions.join(", ")}`;
      const first = token.name.split(" ")[0];
      if (data.heroHere && fight) {
        if (token.kind === "foe" && fight.yourTurn && !token.down && onQuickAttack) actions.push({ label: `Attack ${token.name}`, run: () => onQuickAttack(token), primary: true });
        if (token.kind !== "foe") actions.push({ label: `Say something to ${first}`, run: () => onAction(`I call out to ${token.name}: "`) });
      } else if (data.heroHere) {
        if (token.kind === "foe") actions.push({ label: `Attack ${first}`, run: () => onAction(`I attack ${token.name}.`), primary: true });
        else {
          actions.push({ label: `Talk to ${first}`, run: () => onAction(`I go over to ${token.name} and talk to them.`), primary: true });
          if (onStartFight) actions.push({ label: `Attack ${first}…`, run: () => onStartFight(token) });
        }
      }
    } else if (token?.kind === "hero") {
      title = token.name; sub = data.heroHere ? (free ? "Tap anywhere to walk there" : `${budget} ft of movement left this turn`) : "You are here";
      const nearExit = Object.values(b.exits).some((e) => Math.abs(e.x - s.x) <= 1 && Math.abs(e.y - s.y) <= 1);
      if (data.heroHere && !fight && onLeave && (nearExit || (edgeDir(s) && b.scale !== "interior"))) actions.push({ label: `Leave ${data.location.name}…`, run: () => { selected = null; onLeave(s); }, primary: true });
      if (token.conditions?.length) sub += ` · ${token.conditions.join(", ")}`;
    }
    if (exit) {
      title ||= exit[0]; sub ||= "Way out";
      if (data.heroHere && hero && !fight && onLeave && Math.abs(hero.x - s.x) <= 1 && Math.abs(hero.y - s.y) <= 1) actions.push({ label: `Go through: ${exit[0]}`, run: () => { selected = null; onLeave(hero); }, primary: true });
      else if (data.heroHere) actions.push({ label: `Go through: ${exit[0]}`, run: () => onAction(`I go through: ${exit[0]}.`), primary: true });
    }
    if (place) {
      title ||= place.name; sub ||= place.kind;
      if (link) actions.push({ label: "Zoom in", run: () => onZoomIn(link), primary: true });
      if (data.current.onPath.includes(place.link ?? "")) sub = `${place.kind} · you are here`;
      else actions.push({ label: `Travel to ${place.name}`, run: () => onAction(`I set out for ${place.name}.`) });
    } else if (obj) {
      const name = obj.n ?? linkName(obj.link);
      const use = obj.t === "building" ? (obj.k ?? buildingUse(obj)) : "";
      title ||= name ?? "A building"; sub ||= `${use && use !== "place" ? `${use[0]!.toUpperCase()}${use.slice(1)}` : ""}${use && use !== "place" && !link ? " · " : ""}${link ? "" : "You haven't been inside"}`;
      if (link) actions.push({ label: "Look inside", run: () => onZoomIn(link), primary: !actions.length });
      if (data.heroHere && obj.t === "building" && !fight) {
        // walk up to its door on the map, then say what you do there
        const b0 = obj;
        actions.push({ label: name ? `Go to ${name}` : "Go to this building", primary: !link, run: async () => {
          selected = null;
          const d = doorSquare(b0);
          const err = d ? await onMove(d) : null;
          if (err) { message = err; return; }
          onAction(name ? `I go into ${name}.` : "I knock on the door in front of me.");
        } });
      }
    }
    if (poi && !title) { title = poi[0]; actions.push({ label: `Look at the ${poi[0].toLowerCase()}`, run: () => onAction(`I take a closer look at the ${poi[0].toLowerCase()}.`) }); }

    // plain square: walk there
    if (local && hero && !token && reachable.has(i) && !(hero.x === s.x && hero.y === s.y)) {
      if (!title) {
        const err = await onMove(s);
        if (err) message = err;
        selected = null;
        return;
      }
      actions.unshift({ label: free ? `${sneak ? "Sneak" : "Walk"} here (${reachable.get(i)} ft)` : `Walk here (${reachable.get(i)} ft)`, run: async () => { const err = await onMove(s); if (err) message = err; selected = null; }, primary: true });
    } else if (local && !title && !cells(b)[i]!.block && hero) {
      message = fight && !fight.yourTurn ? "Wait for your turn." : budget <= 0 ? (fight ? "No movement left. Dash for more, or end your turn." : "No movement left this turn. Send your next action to move again.") : "Too far for the movement you have left this turn.";
    }
    selected = title ? { spot: s, title, sub, actions } : null;
  }
</script>

<div class="board" bind:this={host}>
  <canvas
    bind:this={cv}
    onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up}
    onpointerleave={() => { hover = null; schedule(); }}
    onwheel={wheel}
    aria-label="Map of {data.location.name}"
  ></canvas>

  <div class="top">
    <div class="crumb">
      <small>{SCALE_LABEL[b.scale]}</small>
      <strong>{data.location.name}</strong>
    </div>
    <div class="zoom">
      <button class="ghost sq" title="Zoom out to a bigger map" disabled={!data.canZoomOut || zooming} onclick={onZoomOut}>{zooming ? "…" : "⤢"}</button>
      {#if !data.heroHere}<button class="ghost sq" title="Back to where you are" onclick={onHome}>⌂</button>{/if}
      <button class="ghost sq" title="Zoom in" onclick={() => zoomBy(1.3)}>+</button>
      <button class="ghost sq" title="Zoom out" onclick={() => zoomBy(1 / 1.3)}>−</button>
      <button class="ghost sq" title="Show the whole map" onclick={() => { fit(); userMoved = true; }}>▢</button>
      {#if hero}<button class="ghost sq" title="Center on your hero" onclick={() => center(hero!)}>◎</button>{/if}
      {#if !fight && data.tokens.length}<button class="ghost sq who" class:off={show !== "all"} title={SHOW_LABEL[show]} aria-label={SHOW_LABEL[show]} onclick={cycleShow}>{show === "all" ? "👥" : show === "me" ? "👤" : "🚫"}</button>{/if}
    </div>
  </div>

  {#if local && !fight}
    {#if free}
      <div class="move freebar">
        <span>{sneak ? "Sneaking" : "Free to roam"}</span>
        <button class="sneak" class:on={sneak} onclick={() => onSneak?.(!sneak)} title="Sneak: a Stealth roll against the Perception of hostile people who could see you">🤫 Sneak</button>
      </div>
    {:else}
      <div class="move" class:none={budget <= 0}>
        {data.movement.inFight ? "Fight · " : ""}Movement {budget}/{data.movement.speedFt} ft
      </div>
    {/if}
  {/if}
  {#if hud}{@render hud()}{/if}

  {#if painting}<div class="painting">Painting the map…</div>{/if}
  {#if message}<div class="msg-b">{message}</div>{/if}

  {#if selected}
    <div class="card">
      <div class="row" style="justify-content: space-between; flex-wrap: nowrap">
        <div><strong>{selected.title}</strong>{#if selected.sub}<small> · {selected.sub}</small>{/if}</div>
        <button class="ghost x" aria-label="Close" onclick={() => (selected = null)}>✕</button>
      </div>
      {#if selected.actions.length}
        <div class="acts">{#each selected.actions as a (a.label)}<button class:ghost={!a.primary} onclick={() => { a.run(); if (!a.label.startsWith("Walk")) selected = null; }}>{a.label}</button>{/each}</div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .board { position: relative; width: 100%; height: 100%; min-height: 240px; overflow: hidden; border-radius: 12px; background: #0d0907; touch-action: none; user-select: none; }
  canvas { display: block; touch-action: none; cursor: grab; }
  canvas:active { cursor: grabbing; }
  .top { position: absolute; top: 18px; left: 24px; right: 8px; display: flex; justify-content: space-between; align-items: flex-start; gap: 0.5rem; pointer-events: none; }
  .crumb { pointer-events: auto; background: rgba(18,12,8,0.82); border: 1px solid var(--line); border-radius: 10px; padding: 0.25rem 0.65rem; display: flex; flex-direction: column; max-width: 55%; }
  .crumb small { font-family: var(--font-display); font-size: 0.55rem; letter-spacing: 0.12em; text-transform: uppercase; color: var(--gold-2); }
  .crumb strong { font-family: var(--font-display); color: var(--gold); font-size: 0.85rem; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .zoom { pointer-events: auto; display: flex; gap: 0.25rem; flex-wrap: wrap; justify-content: flex-end; }
  .sq { width: 2rem; height: 2rem; padding: 0; justify-content: center; background: rgba(18,12,8,0.85); font-size: 0.95rem; letter-spacing: 0; }
  .move { position: absolute; left: 24px; bottom: 10px; background: rgba(18,12,8,0.85); border: 1px solid var(--gold-dim); color: var(--gold); border-radius: 99px; padding: 0.2rem 0.7rem; font-size: 0.8rem; }
  .who { font-size: 0.95rem; }
  .who.off { border-color: var(--gold-dim); background: #2c2119; }
  .move.none { border-color: var(--line); color: var(--ink-faint); }
  .freebar { display: flex; align-items: center; gap: 0.5rem; padding: 0.15rem 0.2rem 0.15rem 0.7rem; }
  .sneak { padding: 0.1rem 0.55rem; font-size: 0.72rem; background: #2c2119; color: var(--ink-dim); border: 1px solid var(--line); border-radius: 99px; }
  .sneak.on { background: #3a2e52; color: #e3d6ff; border-color: #8a78c0; }
  .painting { position: absolute; inset: 0; display: grid; place-items: center; color: var(--gold-dim); font-style: italic; background: rgba(13,9,7,0.6); }
  .msg-b { position: absolute; left: 50%; transform: translateX(-50%); bottom: var(--msg-bottom, 44px); z-index: 6; background: rgba(18,12,8,0.92); border: 1px solid var(--line); border-radius: 8px; padding: 0.35rem 0.7rem; font-size: 0.85rem; color: #f0b3a6; max-width: 90%; text-align: center; }
  .card { position: absolute; left: 50%; transform: translateX(-50%); bottom: var(--card-bottom, 10px); z-index: 6; width: min(380px, calc(100% - 20px)); background: rgba(24,17,12,0.96); border: 1px solid var(--gold-dim); border-radius: 12px; padding: 0.55rem 0.7rem; box-shadow: 0 8px 24px #000a; }
  .card strong { font-family: var(--font-display); color: var(--gold); font-weight: 600; }
  .card small { color: var(--ink-faint); }
  .acts { display: flex; flex-wrap: wrap; gap: 0.35rem; margin-top: 0.45rem; }
  .acts button { font-size: 0.7rem; padding: 0.35rem 0.7rem; }
  .x { padding: 0.1rem 0.45rem; font-size: 0.7rem; }
</style>
