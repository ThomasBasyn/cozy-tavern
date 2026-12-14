import { describe, it, expect } from "vitest";
import { rasterize, fallbackLayout, cells, idx, visibleSquares, lineOfSight, reach, pathTo, packBits, unpackBits, scaleOf, type Layout } from "../src/index.js";

const tavern: Layout = {
  scale: "interior", w: 20, h: 14, base: " ", light: "dim",
  rooms: [{ rect: [0, 0, 20, 14], floor: "planks", wall: "stone_wall", doors: [[10, 13]] }, { rect: [13, 0, 7, 7], floor: "planks", wall: "timber_wall", doors: [[13, 3]] }],
  objects: [{ t: "bar", x: 2, y: 2, h: 6 }, { t: "hearth", x: 6, y: 1, w: 3 }, { t: "table", x: 6, y: 8, w: 2 }, { t: "lamp", x: 3, y: 10 }],
  spawn: [10, 11], exits: { "Front door": [10, 13] }, npcs: { Marta: [3, 4] }, pois: { Hearth: [7, 2] },
};

describe("rasterize", () => {
  it("builds walls, floors and doors and keeps named spots walkable", () => {
    const b = rasterize(tavern, 42);
    expect(b.w).toBe(20);
    expect(b.ground[idx(b, 0, 0)]).toBe("#");
    expect(b.ground[idx(b, 5, 5)]).toBe("w");
    const c = cells(b);
    expect(c[idx(b, 10, 13)]!.block).toBe(false); // door
    expect(c[idx(b, 13, 3)]!.block).toBe(false);  // inner door
    expect(c[idx(b, b.npcs.Marta!.x, b.npcs.Marta!.y)]!.block).toBe(false);
    expect(c[idx(b, b.pois.Hearth!.x, b.pois.Hearth!.y)]!.block).toBe(false);
  });

  it("carves a way to exits that were walled off", () => {
    const L: Layout = { scale: "site", w: 20, h: 12, base: "grass", areas: [{ terrain: "rock_wall", rect: [0, 5, 20, 2] }], spawn: [10, 2], exits: { South: [10, 11] } };
    const b = rasterize(L, 1);
    const r = reach(b, b.spawn, 10_000);
    expect(r.cost.has(idx(b, b.exits.South!.x, b.exits.South!.y))).toBe(true);
  });

  it("is deterministic and survives nonsense", () => {
    const a = rasterize(tavern, 7), b = rasterize(tavern, 7);
    expect(a).toEqual(b);
    const junk = rasterize({ scale: "site", w: 999, h: -4, base: "lava", objects: [{ t: "spaceship", x: 3, y: 3 }, { t: "Oak", x: 500, y: 2 }] } as Layout, 3);
    expect(junk.w).toBeLessThanOrEqual(48);
    expect(junk.h).toBeGreaterThanOrEqual(10);
    expect(junk.objects.every((o) => o.x < junk.w && o.y < junk.h)).toBe(true);
  });
});

describe("vision", () => {
  it("walls block sight", () => {
    const b = rasterize(tavern, 42);
    const seen = lineOfSight(b, { x: 5, y: 5 }, 30);
    expect(seen.has(idx(b, 8, 8))).toBe(true);
    expect(seen.has(idx(b, 17, 5))).toBe(false); // inside the side room, behind the timber wall
  });

  it("in the dark you see only your light, darkvision and lit squares", () => {
    const b = { ...rasterize(tavern, 42), light: "dark" as const };
    const human = visibleSquares(b, { x: 10, y: 11 }, { darkvisionFt: 0, carriedLightFt: 0 });
    const dwarf = visibleSquares(b, { x: 10, y: 11 }, { darkvisionFt: 60, carriedLightFt: 0 });
    expect(dwarf.size).toBeGreaterThan(human.size);
    expect(human.has(idx(b, 3, 10))).toBe(true); // next to the lamp
    expect(human.has(idx(b, 9, 7))).toBe(false); // dark, not lit, out of reach
  });

  it("packs explored squares", () => {
    const s = new Set([0, 5, 99, 399]);
    expect(unpackBits(packBits(s, 400), 400)).toEqual(s);
  });
});

describe("movement", () => {
  it("costs 5 ft per square incl. diagonals, double in difficult terrain", () => {
    const b = rasterize({ scale: "site", w: 20, h: 20, base: "grass", areas: [{ terrain: "marsh", rect: [0, 10, 20, 10] }], spawn: [5, 5] }, 1);
    expect(pathTo(b, { x: 5, y: 5 }, { x: 11, y: 9 }, 30)!.costFt).toBe(30);
    expect(pathTo(b, { x: 5, y: 5 }, { x: 12, y: 9 }, 30)).toBeNull();
    expect(pathTo(b, { x: 5, y: 9 }, { x: 5, y: 12 }, 100)!.costFt).toBe(30);
  });

  it("can't walk through walls or other creatures", () => {
    const b = rasterize(tavern, 42);
    expect(pathTo(b, { x: 10, y: 11 }, { x: 0, y: 0 }, 1000)).toBeNull();
    const busy = new Set([idx(b, 11, 10)]);
    expect(pathTo(b, { x: 10, y: 11 }, { x: 11, y: 10 }, 30, busy)).toBeNull();
  });
});

describe("fallback layouts", () => {
  it("every kind of place gets a playable board", () => {
    for (const kind of ["tavern", "cave", "town", "forest clearing", "riverside landing", "farm", "region", "world", "temple", "road"]) {
      const L = fallbackLayout({ name: "X", kind, pois: ["Old well", "Notice board"], exits: ["North road", "Back door", "River path"], npcs: ["Halda", "Colm"], places: [{ name: "Ashwater", kind: "village" }, { name: "Draemhold", kind: "city" }] }, 99);
      expect(L.scale).toBe(scaleOf(kind));
      const b = rasterize(L, 99);
      const c = cells(b);
      expect(c[idx(b, b.spawn.x, b.spawn.y)]!.block, kind).toBe(false);
      if (b.scale !== "region" && b.scale !== "world") {
        const r = reach(b, b.spawn, 100_000);
        for (const e of Object.values(b.exits)) expect(r.cost.has(idx(b, e.x, e.y)), `${kind} exit`).toBe(true);
      }
    }
  });
});
