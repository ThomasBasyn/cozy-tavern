/**
 * Layouts made without AI: used when the AI layout is missing or broken, so a place
 * always gets a decent board. They follow the canon (names of exits, people and things).
 */
import type { Layout } from "./layout.js";
import type { Scale } from "./types.js";
import { rng } from "./rng.js";

export interface PlaceInfo {
  name: string;
  kind: string;
  pois: string[];
  exits: string[];
  npcs: string[];
  /** region/world: places to put on the map */
  places?: { name: string; kind: string; link?: string | null }[];
  /** town: buildings that are known locations */
  buildings?: { name: string; link?: string | null }[];
}

/** Which zoom level a kind of place lives on. */
export function scaleOf(kind: string): Scale {
  const k = kind.toLowerCase();
  if (/world|continent|realm/.test(k)) return "world";
  if (/region|valley|province|county|barony|kingdom|land|wilds|vale/.test(k)) return "region";
  if (/town|city|village|hamlet|settlement|port|capital/.test(k)) return "town";
  if (/tavern|inn|room|hall|house|shop|smithy|forge|temple|church|chapel|cellar|crypt|cave|dungeon|keep|tower|interior|library|manor|cottage|mill|barn|warehouse|tomb|mine|sewer|lair|vault|chamber|tent/.test(k)) return "interior";
  return "site";
}

const edge = (i: number, n: number, w: number, h: number): [number, number] => {
  // spread exits over the four sides: S, N, E, W
  const side = i % 4;
  const along = (k: number, len: number) => Math.round(((Math.floor(i / 4) + 1) * len) / (Math.ceil(n / 4) + 1)) + k * 0;
  if (side === 0) return [along(0, w), h - 1];
  if (side === 1) return [along(0, w), 0];
  if (side === 2) return [w - 1, along(0, h)];
  return [0, along(0, h)];
};

export function fallbackLayout(info: PlaceInfo, seed: number): Layout {
  const r = rng(seed);
  const scale = scaleOf(info.kind);
  const k = info.kind.toLowerCase();

  if (scale === "interior") {
    const cave = /cave|mine|lair|tomb|crypt|dungeon|sewer/.test(k);
    const w = 22 + Math.floor(r() * 6), h = 16 + Math.floor(r() * 4);
    const L: Layout = { scale, w, h, base: cave ? "x" : " ", light: cave ? "dark" : "dim", rooms: [], objects: [], exits: {}, pois: {}, npcs: {} };
    if (cave) {
      L.areas = [{ terrain: "dirt", ellipse: [w / 2, h / 2, w / 2 - 2, h / 2 - 2] }, { terrain: "dirt", ellipse: [w * 0.3, h * 0.4, 4, 3] }, { terrain: "shallow_water", ellipse: [w * 0.7, h * 0.65, 2.5, 1.8] }];
      L.scatter = [{ t: "rock", area: [2, 2, w - 4, h - 4], density: 0.06 }, { t: "debris", area: [2, 2, w - 4, h - 4], density: 0.03 }];
      L.spawn = [Math.floor(w / 2), h - 3];
    } else {
      const main = { rect: [1, 1, w - 2, h - 2] as [number, number, number, number], floor: "planks", wall: /temple|church|crypt|keep|tower/.test(k) ? "stone_wall" : "timber_wall", doors: [[Math.floor(w / 2), h - 2]] as [number, number][] };
      L.rooms!.push(main);
      const sideW = Math.floor(w * 0.3);
      L.rooms!.push({ rect: [w - 1 - sideW, 1, sideW, Math.floor(h / 2)], floor: "planks", wall: main.wall, doors: [[w - 1 - sideW, Math.floor(h / 4)]] });
      if (/tavern|inn/.test(k)) {
        L.objects!.push({ t: "bar", x: 3, y: 3, w: 1, h: 6 }, { t: "shelf", x: 2, y: 2, w: 1, h: 4 }, { t: "hearth", x: Math.floor(w / 2) - 1, y: 1, w: 3, h: 1 });
        for (let i = 0; i < 4; i++) {
          const tx = 7 + (i % 2) * 6, ty = 6 + Math.floor(i / 2) * 4;
          L.objects!.push({ t: "table", x: tx, y: ty, w: 2, h: 1 }, { t: "chair", x: tx - 1, y: ty }, { t: "chair", x: tx + 2, y: ty }, { t: "chair", x: tx, y: ty + 1 });
        }
        L.objects!.push({ t: "barrel", x: 2, y: h - 4 }, { t: "barrel", x: 3, y: h - 4 }, { t: "rug", x: Math.floor(w / 2) - 2, y: 3, w: 4, h: 2, c: "#7a2e2a" }, { t: "lamp", x: 6, y: 2 }, { t: "lamp", x: 6, y: h - 3 });
      } else {
        L.objects!.push({ t: "table", x: Math.floor(w / 2) - 1, y: Math.floor(h / 2), w: 3, h: 2 }, { t: "shelf", x: 2, y: 2, w: 3, h: 1 }, { t: "chest", x: w - 4, y: h - 3 }, { t: "lamp", x: 3, y: h - 3 }, { t: "rug", x: Math.floor(w / 2) - 2, y: Math.floor(h / 2) - 1, w: 5, h: 4, c: "#5a3d6b" });
      }
      L.spawn = [Math.floor(w / 2), h - 3];
    }
    info.exits.forEach((e, i) => { L.exits![e] = i === 0 ? [Math.floor(w / 2), h - 2] : edge(i, info.exits.length, w, h); });
    info.pois.forEach((p, i) => { L.pois![p] = [3 + ((i * 5) % (w - 6)), 3 + ((i * 3) % (h - 6))]; });
    info.npcs.forEach((n, i) => { L.npcs![n] = [5 + i * 3, Math.floor(h / 2) + (i % 2)]; });
    return L;
  }

  if (scale === "town") {
    const w = 40, h = 34;
    const L: Layout = { scale, w, h, base: "grass", light: "bright", buildings: [], objects: [], exits: {}, pois: {}, npcs: {} };
    L.paths = [{ terrain: "cobble", width: 2, points: [[0, h / 2], [w, h / 2 + 2]] }, { terrain: "cobble", width: 2, points: [[w / 2, 0], [w / 2 - 2, h]] }];
    L.areas = [{ terrain: "cobble", ellipse: [w / 2 - 1, h / 2 + 1, 4, 3] }];
    if (r() < 0.6) L.paths.push({ terrain: "river", width: 3, points: [[0, 4], [w * 0.4, 7], [w, 5]] });
    L.objects!.push({ t: "well", x: Math.floor(w / 2) - 1, y: Math.floor(h / 2) });
    const names = [...(info.buildings ?? [])];
    const slots: [number, number][] = [];
    for (let y = 2; y < h - 5; y += 7) for (let x = 2; x < w - 6; x += 8) slots.push([x, y]);
    slots.sort(() => r() - 0.5);
    let n = 0;
    for (const [x, y] of slots) {
      if (Math.abs(x + 2 - w / 2) < 5 && Math.abs(y + 2 - h / 2) < 5) continue;
      const bw = 4 + Math.floor(r() * 3), bh = 3 + Math.floor(r() * 2);
      const named = names[n++];
      L.buildings!.push({ rect: [x, y, bw, bh], roof: ["thatch", "red", "slate", "wood"][Math.floor(r() * 4)]!, name: named?.name, link: named?.link ?? null, door: [x + Math.floor(bw / 2), y + bh - 1] });
    }
    L.scatter = [{ t: "tree", area: [0, 0, w, 3], density: 0.25 }, { t: "tree", area: [0, h - 3, w, 3], density: 0.25 }, { t: "bush", area: [0, 0, w, h], density: 0.03 }, { t: "flowers", area: [0, 0, w, h], density: 0.03 }];
    L.spawn = [Math.floor(w / 2) + 2, Math.floor(h / 2) + 2];
    info.exits.forEach((e, i) => { L.exits![e] = edge(i, info.exits.length, w, h); });
    info.pois.forEach((p, i) => { L.pois![p] = [Math.floor(w / 2) - 4 + i * 2, Math.floor(h / 2) - 3]; });
    info.npcs.forEach((p, i) => { L.npcs![p] = [Math.floor(w / 2) + i, Math.floor(h / 2) + 3]; });
    return L;
  }

  if (scale === "region" || scale === "world") {
    const w = scale === "world" ? 64 : 56, h = scale === "world" ? 48 : 42;
    const L: Layout = { scale, w, h, base: scale === "world" ? "deep_water" : "grass", light: "bright", areas: [], paths: [], scatter: [], places: [] };
    if (scale === "world") {
      L.areas!.push({ terrain: "grass", ellipse: [w * 0.45, h * 0.5, w * 0.34, h * 0.36] }, { terrain: "grass", ellipse: [w * 0.75, h * 0.35, w * 0.14, h * 0.18] }, { terrain: "snow", ellipse: [w * 0.45, h * 0.18, w * 0.2, h * 0.08] }, { terrain: "sand", ellipse: [w * 0.5, h * 0.78, w * 0.16, h * 0.08] });
    }
    L.areas!.push({ terrain: "forest", ellipse: [w * 0.25, h * 0.35, w * 0.12, h * 0.15] }, { terrain: "mountain", ellipse: [w * 0.7, h * 0.25, w * 0.12, h * 0.1] }, { terrain: "hills", ellipse: [w * 0.65, h * 0.6, w * 0.1, h * 0.12] });
    if (scale === "region") L.areas!.push({ terrain: "farmland", ellipse: [w * 0.45, h * 0.6, w * 0.1, h * 0.08] }, { terrain: "lake", ellipse: [w * 0.2, h * 0.75, 4, 3] });
    L.paths!.push({ terrain: "river", width: 2, points: [[w * 0.7, h * 0.2], [w * 0.55, h * 0.45], [w * 0.4, h * 0.7], [w * 0.3, h]] });
    L.scatter!.push({ t: "tree", area: [0, 0, w, h], density: 0.04 });
    const places = info.places ?? [];
    places.forEach((p, i) => {
      const a = (i / Math.max(1, places.length)) * Math.PI * 2 + r();
      const rad = i === 0 ? 0 : 6 + r() * Math.min(w, h) * 0.3;
      L.places!.push({ name: p.name, kind: p.kind, link: p.link ?? null, x: Math.round(w / 2 + Math.cos(a) * rad), y: Math.round(h / 2 + Math.sin(a) * rad * 0.8) });
    });
    for (let i = 1; i < L.places!.length; i++) {
      const a = L.places![0]!, b = L.places![i]!;
      L.paths!.push({ terrain: "path", width: 1, points: [[a.x, a.y], [Math.round((a.x + b.x) / 2 + (r() - 0.5) * 6), Math.round((a.y + b.y) / 2 + (r() - 0.5) * 6)], [b.x, b.y]] });
    }
    L.spawn = [L.places![0]?.x ?? w / 2, L.places![0]?.y ?? h / 2];
    return L;
  }

  // site: an outdoor spot (road, clearing, farm, riverside, square…)
  const w = 30 + Math.floor(r() * 6), h = 26 + Math.floor(r() * 4);
  const forest = /forest|wood|clearing|grove|glade/.test(k);
  const L: Layout = { scale, w, h, base: forest ? "forest" : "grass", light: "bright", paths: [], objects: [], buildings: [], exits: {}, pois: {}, npcs: {} };
  L.paths!.push({ terrain: forest ? "path" : "dirt", width: 2, points: [[Math.floor(w / 2), 0], [Math.floor(w / 2) + 3, h / 2], [Math.floor(w / 2) - 1, h]] });
  if (forest) L.areas = [{ terrain: "grass", ellipse: [w / 2, h / 2, w / 4, h / 4] }];
  if (/river|ford|ferry|bridge|dock|harbor|harbour|shore|lake/.test(k)) L.paths!.push({ terrain: "river", width: 4, points: [[0, h * 0.35], [w * 0.5, h * 0.42], [w, h * 0.3]] });
  if (/farm|mill|field/.test(k)) L.areas = [...(L.areas ?? []), { terrain: "farmland", rect: [2, 2, Math.floor(w / 3), Math.floor(h / 3)] }];
  if (/street|square|market|village|landing|crossroad/.test(k)) {
    L.buildings!.push({ rect: [3, 4, 6, 4], roof: "thatch", door: [6, 7] }, { rect: [w - 10, 5, 6, 4], roof: "red", door: [w - 7, 8] }, { rect: [4, h - 9, 5, 4], roof: "slate", door: [6, h - 9] });
  }
  L.scatter = [{ t: forest ? "pine" : "tree", area: [0, 0, w, h], density: forest ? 0.2 : 0.06 }, { t: "bush", area: [0, 0, w, h], density: 0.05 }, { t: "rock", area: [0, 0, w, h], density: 0.02 }, { t: "flowers", area: [0, 0, w, h], density: 0.04 }, { t: "tuft", area: [0, 0, w, h], density: 0.08 }];
  L.spawn = [Math.floor(w / 2) + 2, Math.floor(h / 2)];
  info.exits.forEach((e, i) => { L.exits![e] = edge(i, info.exits.length, w, h); });
  info.pois.forEach((p, i) => { L.pois![p] = [Math.floor(w / 2) - 5 + i * 3, Math.floor(h / 2) - 4]; });
  info.npcs.forEach((p, i) => { L.npcs![p] = [Math.floor(w / 2) + 3 + i, Math.floor(h / 2) + 2]; });
  return L;
}
