/**
 * The board model. One board per location, at one of five zoom levels:
 *
 *   interior  rooms, halls, caves        5 ft per square
 *   site      a street, farm, clearing   5 ft per square
 *   town      a whole village or city    10 ft per square
 *   region    the land around a town     1 mile per square
 *   world     the known world            10 miles per square
 *
 * A board is created once from a layout and then stays canon, like the location itself.
 */

export type Scale = "interior" | "site" | "town" | "region" | "world";

export const FT_PER_TILE: Record<Scale, number> = {
  interior: 5, site: 5, town: 10, region: 5280, world: 52800,
};

/** Ground of one square, one character per square. */
export const TERRAIN = {
  ".": "grass",
  ",": "meadow",
  "d": "dirt",
  "p": "path",
  "r": "cobble",
  "s": "flagstone",
  "w": "planks",
  "b": "bridge",
  "~": "deep water",
  "-": "shallow water",
  "S": "sand",
  "f": "forest floor",
  "F": "farmland",
  "k": "marsh",
  "n": "snow",
  "h": "hills",
  "m": "mountain",
  "x": "rock wall",
  "#": "stone wall",
  "T": "timber wall",
  " ": "void",
} as const;
export type Terrain = keyof typeof TERRAIN;

export const isTerrain = (c: string): c is Terrain => c in TERRAIN;

/** Things on the board. Positions are in squares; w/h default to 1. */
export type ObjKind =
  // local
  | "building" | "tree" | "pine" | "bush" | "rock" | "boulder" | "flowers" | "tuft" | "reeds"
  | "crate" | "barrel" | "cart" | "well" | "fence" | "wall_low" | "table" | "chair" | "bench" | "bed"
  | "hearth" | "bar" | "shelf" | "chest" | "rug" | "stairs" | "door" | "window" | "lamp" | "torch"
  | "statue" | "fountain" | "stall" | "tent" | "campfire" | "dock" | "boat" | "anvil" | "forge"
  | "haystack" | "crops" | "sign" | "grave" | "altar" | "pillar" | "debris" | "log" | "stump"
  | "trapdoor" | "cauldron" | "sack" | "weaponrack" | "banner" | "chain_post"
  // region / world
  | "mountains" | "hills" | "forest" | "city" | "town" | "village" | "hamlet" | "castle" | "tower"
  | "ruin" | "cave" | "camp" | "label";

export interface Obj {
  t: ObjKind;
  x: number;
  y: number;
  w?: number;
  h?: number;
  /** rotation in quarter turns (0..3) */
  r?: number;
  /** name shown on hover / label text */
  n?: string;
  /** colour hint (roof colour, rug colour, banner) */
  c?: string;
  /** a location this object leads to (zoom in / enter) */
  link?: string | null;
  /** buildings: what it is used for (tavern, smithy, temple, shop...); public ones get a label */
  k?: string;
}

/** What a building is for, from its kind or name ("" for an ordinary house). */
export function buildingUse(o: { k?: string; n?: string }): string {
  if (o.k === "house") return "house";
  const s = `${o.k ?? ""} ${o.n ?? ""}`.toLowerCase();
  const pick: [RegExp, string][] = [
    [/tavern|alehouse|taproom|pub\b/, "tavern"], [/\binn\b|lodg|hostel|rest\b/, "inn"], [/smith|forge|anvil|farrier/, "smithy"],
    [/temple|church|chapel|shrine|abbey|sanctum/, "temple"], [/market|bazaar|stalls/, "market"], [/stable|livery/, "stable"],
    [/guard|watch|barrack|garrison|jail|gaol/, "guard"], [/guild|hall|council|mayor|reeve|moot/, "hall"], [/mill/, "mill"],
    [/warehouse|store ?house|granary|barn/, "warehouse"], [/healer|apothec|herbal|physick/, "healer"], [/library|archive|scriptor/, "library"],
    [/dock|harbou?r|ferry|wharf/, "dock"], [/shop|store|merchant|trader|goods|outfitter|bakery|baker|butcher|tailor|cobbler|chandler|bowyer|fletcher|jewel/, "shop"],
  ];
  for (const [re, use] of pick) if (re.test(s)) return use;
  return o.n ? "place" : "";
}

export interface Spot { x: number; y: number }

export interface Board {
  v: 1;
  scale: Scale;
  w: number;
  h: number;
  ftPerTile: number;
  seed: number;
  /** "bright" (daylight / well lit), "dim" (dusk, candles) or "dark" (needs a light or darkvision) */
  light: "bright" | "dim" | "dark";
  /** w*h characters, row by row */
  ground: string;
  objects: Obj[];
  spawn: Spot;
  /** where named things are: NPCs, points of interest, exits (by connection label) */
  npcs: Record<string, Spot>;
  pois: Record<string, Spot>;
  exits: Record<string, Spot>;
  /** region/world: settlements and sites, possibly linked to locations */
  places: { name: string; kind: ObjKind; x: number; y: number; link?: string | null }[];
}

/* ---------------------------------------------------------- properties */

const BLOCKING_GROUND = new Set<Terrain>(["~", "x", "#", "T", " "]);
const OPAQUE_GROUND = new Set<Terrain>(["x", "#", "T", " "]);
const DIFFICULT_GROUND = new Set<Terrain>(["-", "k", "f", "n", "h"]);

const BLOCKING_OBJ = new Set<ObjKind>(["building", "boulder", "well", "bar", "shelf", "hearth", "forge", "statue", "fountain", "stall", "tent", "boat", "haystack", "cart", "pillar", "wall_low", "fence", "anvil", "weaponrack", "altar", "chain_post"]);
const OPAQUE_OBJ = new Set<ObjKind>(["building", "pillar", "tent", "stall", "haystack", "shelf"]);
const DIFFICULT_OBJ = new Set<ObjKind>(["table", "chair", "bench", "bed", "crate", "barrel", "debris", "log", "stump", "bush", "crops", "sack", "cauldron", "chest", "rock", "reeds"]);

export interface Cell { block: boolean; opaque: boolean; difficult: boolean }

/** Movement/vision properties of every square, from ground + objects. */
export function cells(b: Board): Cell[] {
  const out: Cell[] = new Array(b.w * b.h);
  for (let i = 0; i < b.w * b.h; i++) {
    const g = (b.ground[i] ?? " ") as Terrain;
    // at region/world scale mountains and water are travel obstacles, not walls
    const big = b.scale === "region" || b.scale === "world";
    out[i] = {
      block: big ? g === "~" || g === " " : BLOCKING_GROUND.has(g) || g === "m",
      opaque: big ? false : OPAQUE_GROUND.has(g) || g === "m",
      difficult: DIFFICULT_GROUND.has(g) || (big && g === "m"),
    };
  }
  for (const o of b.objects) {
    const w = o.w ?? 1, h = o.h ?? 1;
    for (let y = o.y; y < o.y + h; y++) for (let x = o.x; x < o.x + w; x++) {
      if (x < 0 || y < 0 || x >= b.w || y >= b.h) continue;
      const c = out[y * b.w + x]!;
      if (o.t === "door" || o.t === "stairs" || o.t === "trapdoor" || o.t === "rug") { c.block = false; c.opaque = false; continue; }
      if (BLOCKING_OBJ.has(o.t)) c.block = true;
      if (OPAQUE_OBJ.has(o.t)) c.opaque = true;
      if (DIFFICULT_OBJ.has(o.t)) c.difficult = true;
    }
  }
  return out;
}

/** Squares that give off light, with radius in feet (bright light). */
export function lightSources(b: Board): { x: number; y: number; ft: number }[] {
  const RAD: Partial<Record<ObjKind, number>> = { hearth: 25, forge: 20, lamp: 15, torch: 20, campfire: 25, cauldron: 5 };
  return b.objects.filter((o) => RAD[o.t]).map((o) => ({ x: o.x + Math.floor((o.w ?? 1) / 2), y: o.y + Math.floor((o.h ?? 1) / 2), ft: RAD[o.t]! }));
}

export const idx = (b: { w: number }, x: number, y: number) => y * b.w + x;
export const inside = (b: { w: number; h: number }, x: number, y: number) => x >= 0 && y >= 0 && x < b.w && y < b.h;
