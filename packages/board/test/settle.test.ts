import { describe, it, expect } from "vitest";
import { rasterize, settlePlaces } from "../src/index.js";

describe("places on a region map", () => {
  it("a town drawn in a river ends up on the bank", () => {
    const b = rasterize({
      scale: "region", w: 40, h: 30, base: "grass",
      paths: [{ terrain: "deep_water", width: 2, points: [[20, 0], [20, 29]] }],
      places: [{ name: "Ashwater", kind: "town", x: 20, y: 15 }, { name: "Mill", kind: "hamlet", x: 21, y: 15 }],
    }, 7);
    for (const p of b.places) {
      expect(["~", "-"]).not.toContain(b.ground[p.y * b.w + p.x]);
      expect(Math.abs(p.x - 20)).toBeLessThanOrEqual(3);
    }
    const [a, m] = b.places;
    expect(Math.max(Math.abs(a!.x - m!.x), Math.abs(a!.y - m!.y))).toBeGreaterThan(1);
    expect(settlePlaces(b)).toBe(false);
  });
});
