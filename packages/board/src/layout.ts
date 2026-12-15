/**
 * Layout -> Board. A layout is what the AI (or a fallback generator) describes in coarse
 * shapes: areas, paths, rooms, buildings, objects, scatter. The rasterizer turns it into
 * squares, then repairs it: everything stays inside the map, the spawn and exits are
 * walkable, and every exit, door and named spot can be reached from the spawn.
 */
import { FT_PER_TILE, cells, idx, inside, isTerrain, type Board, type Obj, type ObjKind, type Scale, type Spot, type Terrain } from "./types.js";
import { rng } from "./rng.js";

type XY = [number, number];

export interface Layout {
  scale: Scale;
  w: number;
  h: number;
  base: string;
  light?: "bright" | "dim" | "dark";
  areas?: { terrain: string; rect?: [number, number, number, number]; ellipse?: [number, number, number, number]; poly?: XY[] }[];
  paths?: { terrain: string; width?: number; points: XY[] }[];
  rooms?: { rect: [number, number, number, number]; floor?: string; wall?: string; doors?: XY[]; name?: string }[];
  buildings?: { rect: [number, number, number, number]; roof?: string; name?: string; kind?: string; door?: XY; link?: string | null }[];
  objects?: { t: string; x: number; y: number; w?: number; h?: number; r?: number; n?: string; c?: string; link?: string | null }[];
  scatter?: { t: string; area: [number, number, number, number]; density?: number }[];
  spawn?: XY;
  npcs?: Record<string, XY>;
  pois?: Record<string, XY>;
  exits?: Record<string, XY>;
  places?: { name: string; kind: string; x: number; y: number; link?: string | null }[];
}

const OBJ_KINDS = new Set<string>([
  "building", "tree", "pine", "bush", "rock", "boulder", "flowers", "tuft", "reeds", "crate", "barrel", "cart", "well", "fence", "wall_low", "table", "chair", "bench", "bed",
  "hearth", "bar", "shelf", "chest", "rug", "stairs", "door", "window", "lamp", "torch", "statue", "fountain", "stall", "tent", "campfire", "dock", "boat", "anvil", "forge",
  "haystack", "crops", "sign", "grave", "altar", "pillar", "debris", "log", "stump", "trapdoor", "cauldron", "sack", "weaponrack", "banner", "chain_post",
  "mountains", "hills", "forest", "city", "town", "village", "hamlet", "castle", "tower", "ruin", "cave", "camp", "label",
]);
const ALIASES: Record<string, ObjKind> = {
  house: "building", shop: "building", inn: "building", tavern: "building", church: "building", temple: "building", mill: "building", barn: "building", smithy: "building",
  oak: "tree", willow: "tree", fir: "pine", spruce: "pine", shrub: "bush", hedge: "bush", stone: "rock", counter: "bar", bookshelf: "shelf", bookcase: "shelf", fireplace: "hearth",
  stool: "chair", desk: "table", wagon: "cart", lantern: "lamp", brazier: "torch", ladder: "stairs", staircase: "stairs", carpet: "rug", jetty: "dock", pier: "dock", rowboat: "boat",
  market_stall: "stall", fire: "campfire", bonfire: "campfire", crate_stack: "crate", keg: "barrel", tombstone: "grave", gravestone: "grave", column: "pillar", rubble: "debris",
  hay: "haystack", field: "crops", signpost: "sign", post: "chain_post", wheat: "crops", vegetables: "crops", stall_awning: "stall", sacks: "sack", mountain: "mountains", hill: "hills",
  woods: "forest", capital: "city", keep: "castle", fortress: "castle", watchtower: "tower", ruins: "ruin", camp_site: "camp",
};
function kindOf(t: string): ObjKind | null {
  const k = t.trim().toLowerCase().replace(/\s+/g, "_");
  if (OBJ_KINDS.has(k)) return k as ObjKind;
  return ALIASES[k] ?? ALIASES[k.replace(/s$/, "")] ?? (OBJ_KINDS.has(k.replace(/s$/, "")) ? k.replace(/s$/, "") as ObjKind : null);
}
const TERRAIN_NAMES: Record<string, Terrain> = {
  grass: ".", meadow: ",", dirt: "d", path: "p", trail: "p", road: "r", cobble: "r", cobblestone: "r", street: "r", flagstone: "s", stone: "s", stone_floor: "s", floor: "w", wood: "w",
  planks: "w", wood_floor: "w", bridge: "b", water: "~", deep_water: "~", river: "~", lake: "~", sea: "~", ocean: "~", shallow_water: "-", shallows: "-", stream: "-", ford: "-",
  sand: "S", beach: "S", forest: "f", forest_floor: "f", farmland: "F", field: "F", fields: "F", marsh: "k", swamp: "k", bog: "k", snow: "n", hills: "h", mountain: "m", mountains: "m",
  rock: "x", rock_wall: "x", cave_wall: "x", cliff: "x", wall: "#", stone_wall: "#", timber_wall: "T", wooden_wall: "T", void: " ", nothing: " ",
};
function terrainOf(t: string | undefined, fallback: Terrain): Terrain {
  if (!t) return fallback;
  if (t.length === 1 && isTerrain(t)) return t;
  return TERRAIN_NAMES[t.trim().toLowerCase().replace(/\s+/g, "_")] ?? fallback;
}

const clampI = (v: unknown, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));

export function rasterize(layout: Layout, seed: number): Board {
  const scale = layout.scale;
  const big = scale === "region" || scale === "world";
  const W = clampI(layout.w, 12, big ? 72 : 48);
  const H = clampI(layout.h, 10, big ? 56 : 48);
  const base = terrainOf(layout.base, scale === "interior" ? " " : ".");
  const g: Terrain[] = new Array(W * H).fill(base);
  const set = (x: number, y: number, t: Terrain) => { if (x >= 0 && y >= 0 && x < W && y < H) g[y * W + x] = t; };
  const rand = rng(seed);
  const objects: Obj[] = [];

  // areas
  for (const a of layout.areas ?? []) {
    const t = terrainOf(a.terrain, base);
    if (a.rect) {
      const [x, y, w, h] = a.rect.map((v) => Math.round(v)) as [number, number, number, number];
      for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) set(i, j, t);
    } else if (a.ellipse) {
      const [cx, cy, rx, ry] = a.ellipse;
      for (let j = Math.floor(cy - ry - 1); j <= cy + ry + 1; j++) for (let i = Math.floor(cx - rx - 1); i <= cx + rx + 1; i++) {
        const d = ((i + 0.5 - cx) / Math.max(0.5, rx)) ** 2 + ((j + 0.5 - cy) / Math.max(0.5, ry)) ** 2;
        // slightly ragged edge
        if (d <= 1 + (rand() - 0.5) * 0.25) set(i, j, t);
      }
    } else if (a.poly && a.poly.length >= 3) {
      const pts = a.poly;
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      for (let j = Math.floor(Math.min(...ys)); j <= Math.ceil(Math.max(...ys)); j++) for (let i = Math.floor(Math.min(...xs)); i <= Math.ceil(Math.max(...xs)); i++) {
        if (pointInPoly(i + 0.5, j + 0.5, pts)) set(i, j, t);
      }
    }
  }

  // paths (roads, rivers, streams)
  for (const p of layout.paths ?? []) {
    const t = terrainOf(p.terrain, "p");
    const width = Math.max(1, Math.min(6, Math.round(p.width ?? 1)));
    for (let k = 0; k < p.points.length - 1; k++) {
      const [x0, y0] = p.points[k]!, [x1, y1] = p.points[k + 1]!;
      const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2));
      for (let s = 0; s <= steps; s++) {
        const cx = x0 + ((x1 - x0) * s) / steps, cy = y0 + ((y1 - y0) * s) / steps;
        const r = width / 2;
        for (let j = Math.floor(cy - r); j <= Math.ceil(cy + r); j++) for (let i = Math.floor(cx - r); i <= Math.ceil(cx + r); i++) {
          if (Math.hypot(i + 0.5 - cx, j + 0.5 - cy) <= r + 0.15) {
            // a road over water becomes a bridge
            const cur = g[j * W + i];
            set(i, j, (t === "r" || t === "p" || t === "d") && (cur === "~" || cur === "-") ? "b" : t);
          }
        }
      }
    }
  }

  // interiors: floor + walls + doors
  for (const r of layout.rooms ?? []) {
    const [x, y, w, h] = r.rect.map((v) => Math.round(v)) as [number, number, number, number];
    const floor = terrainOf(r.floor, "w");
    const wall = terrainOf(r.wall, "#");
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) {
      const edge = i === x || j === y || i === x + w - 1 || j === y + h - 1;
      // walls between two rooms stay walls, floors never overwrite a door
      set(i, j, edge ? wall : floor);
    }
    for (const d of r.doors ?? []) objects.push({ t: "door", x: Math.round(d[0]), y: Math.round(d[1]) });
  }
  // doors cut through walls
  for (const o of objects) if (o.t === "door" && inside({ w: W, h: H }, o.x, o.y)) {
    const neighbours = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => g[(o.y + dy!) * W + (o.x + dx!)]).filter((c) => c && c !== "#" && c !== "T" && c !== "x" && c !== " ");
    set(o.x, o.y, (neighbours[0] as Terrain | undefined) === "w" ? "w" : neighbours[0] === "s" ? "s" : "w");
  }

  // buildings (seen from outside)
  for (const b of layout.buildings ?? []) {
    const [x, y, w, h] = b.rect.map((v) => Math.round(v)) as [number, number, number, number];
    if (w < 2 || h < 2) continue;
    const k = b.kind && !/^(house|home|cottage|hut)$/i.test(b.kind) ? String(b.kind).toLowerCase().slice(0, 20) : undefined;
    objects.push({ t: "building", x, y, w, h, c: b.roof ?? (rand() < 0.5 ? "thatch" : "red"), n: b.name, ...(k ? { k } : {}), link: b.link ?? null });
    if (b.door) objects.push({ t: "door", x: Math.round(b.door[0]), y: Math.round(b.door[1]), n: b.name, link: b.link ?? null });
  }

  // objects
  for (const o of layout.objects ?? []) {
    const t = kindOf(o.t);
    if (!t) continue;
    objects.push({
      t, x: Math.round(o.x), y: Math.round(o.y),
      ...(o.w && o.w > 1 ? { w: Math.min(12, Math.round(o.w)) } : {}), ...(o.h && o.h > 1 ? { h: Math.min(12, Math.round(o.h)) } : {}),
      ...(o.r ? { r: ((Math.round(o.r) % 4) + 4) % 4 } : {}), ...(o.n ? { n: String(o.n).slice(0, 60) } : {}), ...(o.c ? { c: String(o.c).slice(0, 20) } : {}),
      ...(o.link ? { link: o.link } : {}),
    });
  }

  // scatter (trees, bushes, flowers…), never on roads, water, walls or other objects
  const taken = new Set<number>();
  for (const o of objects) for (let j = o.y; j < o.y + (o.h ?? 1); j++) for (let i = o.x; i < o.x + (o.w ?? 1); i++) taken.add(j * W + i);
  for (const s of layout.scatter ?? []) {
    const t = kindOf(s.t);
    if (!t) continue;
    const [x, y, w, h] = s.area.map((v) => Math.round(v)) as [number, number, number, number];
    const density = Math.max(0.02, Math.min(0.7, s.density ?? 0.25));
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) {
      if (!inside({ w: W, h: H }, i, j) || taken.has(j * W + i) || rand() > density) continue;
      const ground = g[j * W + i]!;
      if (!["." , ",", "f", "d", "S", "n", "h", "k", "F", "m"].includes(ground)) continue;
      objects.push({ t, x: i, y: j });
      taken.add(j * W + i);
    }
  }

  const toSpot = (p: XY | undefined): Spot | null => (p ? { x: clampI(p[0], 0, W - 1), y: clampI(p[1], 0, H - 1) } : null);
  const board: Board = {
    v: 1, scale, w: W, h: H, ftPerTile: FT_PER_TILE[scale], seed: seed >>> 0, light: layout.light ?? (scale === "interior" ? "dim" : "bright"),
    ground: g.join(""),
    objects: objects.filter((o) => inside({ w: W, h: H }, o.x, o.y)).map((o) => ({ ...o, ...(o.w ? { w: Math.min(o.w, W - o.x) } : {}), ...(o.h ? { h: Math.min(o.h, H - o.y) } : {}) })),
    spawn: toSpot(layout.spawn) ?? { x: Math.floor(W / 2), y: Math.floor(H / 2) },
    npcs: Object.fromEntries(Object.entries(layout.npcs ?? {}).map(([k, v]) => [k, toSpot(v)!])),
    pois: Object.fromEntries(Object.entries(layout.pois ?? {}).map(([k, v]) => [k, toSpot(v)!])),
    exits: Object.fromEntries(Object.entries(layout.exits ?? {}).map(([k, v]) => [k, toSpot(v)!])),
    places: (layout.places ?? []).map((p) => ({ name: String(p.name).slice(0, 60), kind: kindOf(p.kind) ?? "village", x: clampI(p.x, 0, W - 1), y: clampI(p.y, 0, H - 1), link: p.link ?? null })),
  };
  repair(board);
  return board;
}

function pointInPoly(x: number, y: number, pts: XY[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i]!, [xj, yj] = pts[j]!;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Nearest walkable square to p (breadth-first). */
export function nearestFree(b: Board, p: Spot, occupied: Set<number> = new Set()): Spot {
  const c = cells(b);
  const seen = new Set<number>();
  const q: Spot[] = [{ x: Math.max(0, Math.min(b.w - 1, p.x)), y: Math.max(0, Math.min(b.h - 1, p.y)) }];
  while (q.length) {
    const s = q.shift()!;
    const i = idx(b, s.x, s.y);
    if (seen.has(i)) continue;
    seen.add(i);
    if (!c[i]!.block && !occupied.has(i)) return s;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
      const nx = s.x + dx!, ny = s.y + dy!;
      if (inside(b, nx, ny) && !seen.has(idx(b, nx, ny))) q.push({ x: nx, y: ny });
    }
  }
  return p;
}

/** Squares reachable from `from`, ignoring cost. */
function reachable(b: Board, from: Spot): Set<number> {
  const c = cells(b);
  const seen = new Set<number>([idx(b, from.x, from.y)]);
  const q = [from];
  while (q.length) {
    const s = q.shift()!;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = s.x + dx!, ny = s.y + dy!;
      if (!inside(b, nx, ny)) continue;
      const i = idx(b, nx, ny);
      if (seen.has(i) || c[i]!.block) continue;
      seen.add(i); q.push({ x: nx, y: ny });
    }
  }
  return seen;
}

const WET = new Set(["~", "-", " "]);

/**
 * Region/world maps: towns and other places stand on dry land, never in a river or lake.
 * A place drawn on water moves to the nearest dry square (so a river town ends up on the
 * bank); places never share a square. Returns true when something moved.
 */
export function settlePlaces(b: Board): boolean {
  if (b.scale !== "region" && b.scale !== "world") return false;
  let moved = false;
  const taken = new Set<number>();
  const dry = (x: number, y: number) => inside(b, x, y) && !WET.has(b.ground[idx(b, x, y)]!) && b.ground[idx(b, x, y)] !== "m";
  for (const p of b.places) {
    let best: Spot | null = null;
    if (dry(p.x, p.y) && !taken.has(idx(b, p.x, p.y))) best = { x: p.x, y: p.y };
    for (let r = 1; !best && r < Math.max(b.w, b.h); r++) {
      let bestD = Infinity;
      for (let y = p.y - r; y <= p.y + r; y++) for (let x = p.x - r; x <= p.x + r; x++) {
        if (Math.max(Math.abs(x - p.x), Math.abs(y - p.y)) !== r || !dry(x, y) || taken.has(idx(b, x, y))) continue;
        const d = (x - p.x) ** 2 + (y - p.y) ** 2;
        if (d < bestD) { bestD = d; best = { x, y }; }
      }
    }
    if (best && (best.x !== p.x || best.y !== p.y)) { p.x = best.x; p.y = best.y; moved = true; }
    // keep a little room around each place so markers and names don't overlap
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (inside(b, p.x + dx, p.y + dy)) taken.add(idx(b, p.x + dx, p.y + dy));
  }
  if (moved || WET.has(b.ground[idx(b, b.spawn.x, b.spawn.y)]!)) {
    const first = b.places[0];
    if (first && WET.has(b.ground[idx(b, b.spawn.x, b.spawn.y)]!)) b.spawn = { x: first.x, y: first.y };
  }
  return moved;
}

/** Make sure the map is playable. Changes the board in place. */
export function repair(b: Board): void {
  const big = b.scale === "region" || b.scale === "world";
  if (big) settlePlaces(b);
  b.spawn = nearestFree(b, b.spawn);
  for (const group of [b.npcs, b.pois]) for (const k of Object.keys(group)) group[k] = nearestFree(b, group[k]!);
  // exits sit on the edge of the map when they can
  for (const k of Object.keys(b.exits)) b.exits[k] = nearestFree(b, b.exits[k]!);
  if (big) return;

  // carve a way from the spawn to every exit, door and named spot that can't be reached
  const floorFor = (x: number, y: number): Terrain => {
    if (b.scale === "interior") return "w";
    const around = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => b.ground[idx(b, x + dx!, y + dy!)]).filter(Boolean);
    return around.includes("r") ? "r" : around.includes("p") ? "p" : "d";
  };
  const targets: Spot[] = [...Object.values(b.exits), ...Object.values(b.pois), ...Object.values(b.npcs), ...b.objects.filter((o) => o.t === "door")];
  for (const t of targets) {
    const reach = reachable(b, b.spawn);
    if (reach.has(idx(b, t.x, t.y))) continue;
    // walk from the target toward the spawn until we hit reachable ground
    let x = t.x, y = t.y;
    const g = b.ground.split("");
    for (let n = 0; n < b.w + b.h; n++) {
      if (reach.has(idx(b, x, y))) break;
      const i = idx(b, x, y);
      const isBuilding = b.objects.some((o) => o.t === "building" && x >= o.x && y >= o.y && x < o.x + (o.w ?? 1) && y < o.y + (o.h ?? 1));
      if (!isBuilding && ["~", "x", "#", "T", " ", "m"].includes(g[i]!)) g[i] = g[i] === "~" ? "b" : floorFor(x, y);
      b.objects = b.objects.filter((o) => !(o.t !== "building" && o.t !== "door" && x >= o.x && y >= o.y && x < o.x + (o.w ?? 1) && y < o.y + (o.h ?? 1) && ["boulder", "rock", "bush", "tree", "pine", "crate", "barrel", "fence", "wall_low", "debris", "log"].includes(o.t)));
      if (Math.abs(b.spawn.x - x) > Math.abs(b.spawn.y - y)) x += Math.sign(b.spawn.x - x); else y += Math.sign(b.spawn.y - y);
      b.ground = g.join("");
    }
  }
}
