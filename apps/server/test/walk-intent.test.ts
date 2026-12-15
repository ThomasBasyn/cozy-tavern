import { describe, it, expect } from "vitest";
process.env.DATABASE_URL ??= "postgres://x@localhost/x";
process.env.SESSION_SECRET ??= "x".repeat(64);
process.env.ENCRYPTION_KEY ??= "0".repeat(64);
const { walkIntent } = await import("../src/game/turn.js");

describe("where the player walks", () => {
  it("finds the place", () => {
    expect(walkIntent("I head to the guildhall and look around.")).toBe("guildhall");
    expect(walkIntent("I walk over to The Rusty Anvil")).toBe("Rusty Anvil");
    expect(walkIntent("I go into the tavern, then order an ale")).toBe("tavern");
    expect(walkIntent("Toma heads toward the old chapel")).toBe("old chapel");
  });
  it("ignores talk and vague moves", () => {
    expect(walkIntent("I ask her about the toll")).toBeNull();
    expect(walkIntent("I go to sleep")).toBeNull();
    expect(walkIntent("I walk up to him")).toBeNull();
  });
});
