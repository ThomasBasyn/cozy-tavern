import { randomInt } from "node:crypto";

/** Source of randomness. Returns an integer in [1, sides]. */
export interface Rng {
  die(sides: number): number;
}

/** Real dice: cryptographically secure, used in the game. */
export const cryptoRng: Rng = {
  die: (sides) => randomInt(1, sides + 1),
};

/** Deterministic dice for tests and replayable scenarios (mulberry32). */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { die: (sides) => 1 + Math.floor(next() * sides) };
}

/** Fixed sequence of results, for exact unit tests. Throws when exhausted. */
export function fixedRng(results: number[]): Rng {
  const queue = [...results];
  return {
    die: (sides) => {
      const v = queue.shift();
      if (v === undefined) throw new Error("fixedRng exhausted");
      if (v < 1 || v > sides) throw new Error(`fixedRng value ${v} invalid for d${sides}`);
      return v;
    },
  };
}
