import { describe, it, expect } from "vitest";
import { autoComplete } from "../src/game/autocomplete.js";

// the picture modules talk to the database: give them a (never used) configuration first
process.env.DATABASE_URL ??= "postgres://x@localhost/x";
process.env.SESSION_SECRET ??= "x".repeat(64);
process.env.ENCRYPTION_KEY ??= "0".repeat(64);
const { imageSize } = await import("../src/ai/images.js");
const { heroLook } = await import("../src/game/art.js");

describe("pictures", () => {
  it("reads the size of PNG and JPEG pictures", () => {
    const png = Buffer.alloc(32);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    png.writeUInt32BE(640, 16); png.writeUInt32BE(480, 20);
    expect(imageSize(png)).toEqual({ width: 640, height: 480 });
    // JPEG: SOI, an APP0 segment, then SOF0 with height 300 and width 400
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x2c, 0x01, 0x90, 0x03]);
    expect(imageSize(jpg)).toEqual({ width: 400, height: 300 });
    expect(imageSize(Buffer.from("not an image at all"))).toBeNull();
  });

  it("describes the hero's look from the character creator", () => {
    const b = autoComplete({ name: "Toma Vane", className: "fighter", species: "human", level: 3, background: "soldier", pronouns: "he/him" } as never);
    b.appearance = { ...b.appearance, hair: "black, tied back", eyes: "grey", distinguishing: "a burn scar on his left cheek", attire: "a worn blue cloak" };
    const look = heroLook(b);
    expect(look).toMatch(/Toma Vane/);
    expect(look).toMatch(/a human man, a Fighter/);
    expect(look).toMatch(/black, tied back hair/);
    expect(look).toMatch(/burn scar/);
    expect(look).toMatch(/wearing a worn blue cloak/);
    expect(heroLook({ ...b, pronouns: "she/her" })).toMatch(/a human woman/);
    expect(heroLook({ ...b, pronouns: "they/them" })).toMatch(/a human adventurer/);
  });
});
