import type { Rng } from "./rng.js";

export type Advantage = "none" | "advantage" | "disadvantage";

/** One dice group, e.g. "4d6kh3" -> { count: 4, sides: 6, keep: { mode: "h", n: 3 } } */
export interface DiceTerm {
  kind: "dice";
  sign: 1 | -1;
  count: number;
  sides: number;
  keep?: { mode: "h" | "l"; n: number };
}
export interface ConstTerm { kind: "const"; sign: 1 | -1; value: number }
export type Term = DiceTerm | ConstTerm;

export interface RolledTerm {
  term: Term;
  rolls: number[];   // every die rolled
  kept: number[];    // dice that count
  value: number;     // signed contribution
}

export interface RollResult {
  formula: string;
  terms: RolledTerm[];
  dice: number[];    // all kept dice, flat
  modifier: number;  // sum of constants
  total: number;
}

const TERM_RE = /([+-]?)\s*(?:(\d*)d(\d+)(?:k([hl])(\d+))?|(\d+))/gy;
const MAX_DICE = 100;
const VALID_SIDES = new Set([2, 3, 4, 6, 8, 10, 12, 20, 100]);

/** Parse "2d6+1d4-1", "d20", "4d6kh3", "1d20+5". Throws on invalid input. */
export function parseFormula(formula: string): Term[] {
  const src = formula.replace(/\s+/g, "").toLowerCase();
  if (!src) throw new Error("Empty dice formula");
  const terms: Term[] = [];
  TERM_RE.lastIndex = 0;
  let pos = 0;
  while (pos < src.length) {
    TERM_RE.lastIndex = pos;
    const m = TERM_RE.exec(src);
    if (!m || m.index !== pos || m[0] === "") throw new Error(`Invalid dice formula: "${formula}"`);
    if (pos > 0 && !m[1]) throw new Error(`Missing operator in "${formula}"`);
    const sign: 1 | -1 = m[1] === "-" ? -1 : 1;
    if (m[6] !== undefined) {
      terms.push({ kind: "const", sign, value: Number(m[6]) });
    } else {
      const count = m[2] === "" || m[2] === undefined ? 1 : Number(m[2]);
      const sides = Number(m[3]);
      if (!VALID_SIDES.has(sides)) throw new Error(`Unsupported die d${sides}`);
      if (count < 1 || count > MAX_DICE) throw new Error(`Dice count must be 1-${MAX_DICE}`);
      const term: DiceTerm = { kind: "dice", sign, count, sides };
      if (m[4] && m[5]) {
        const n = Number(m[5]);
        if (n < 1 || n > count) throw new Error(`Keep count must be 1-${count}`);
        term.keep = { mode: m[4] as "h" | "l", n };
      }
      terms.push(term);
    }
    pos = TERM_RE.lastIndex;
  }
  return terms;
}

export interface RollOptions {
  /** Critical hit: roll every damage die twice (modifiers are not doubled). */
  critical?: boolean;
}

export function roll(formula: string, rng: Rng, opts: RollOptions = {}): RollResult {
  const terms = parseFormula(formula);
  const rolled: RolledTerm[] = terms.map((term) => {
    if (term.kind === "const") {
      return { term, rolls: [], kept: [], value: term.sign * term.value };
    }
    const count = opts.critical ? term.count * 2 : term.count;
    const rolls = Array.from({ length: count }, () => rng.die(term.sides));
    let kept = rolls;
    if (term.keep) {
      const n = opts.critical ? term.keep.n * 2 : term.keep.n;
      const sorted = [...rolls].sort((a, b) => (term.keep!.mode === "h" ? b - a : a - b));
      kept = sorted.slice(0, n);
    }
    const sum = kept.reduce((a, b) => a + b, 0);
    return { term, rolls, kept, value: term.sign * sum };
  });
  const modifier = rolled.filter((r) => r.term.kind === "const").reduce((a, r) => a + r.value, 0);
  return {
    formula,
    terms: rolled,
    dice: rolled.flatMap((r) => r.kept),
    modifier,
    total: rolled.reduce((a, r) => a + r.value, 0),
  };
}

export interface D20Result {
  rolls: number[];  // 1 or 2 dice
  natural: number;  // the die that counts
  advantage: Advantage;
}

/** Roll a d20 with advantage/disadvantage. */
export function rollD20(rng: Rng, advantage: Advantage = "none"): D20Result {
  if (advantage === "none") {
    const n = rng.die(20);
    return { rolls: [n], natural: n, advantage };
  }
  const a = rng.die(20);
  const b = rng.die(20);
  const natural = advantage === "advantage" ? Math.max(a, b) : Math.min(a, b);
  return { rolls: [a, b], natural, advantage };
}

/**
 * Combine sources: any advantage + any disadvantage cancel out (SRD),
 * no matter how many of each.
 */
export function resolveAdvantage(sources: { advantage?: number; disadvantage?: number }): Advantage {
  const adv = (sources.advantage ?? 0) > 0;
  const dis = (sources.disadvantage ?? 0) > 0;
  if (adv && !dis) return "advantage";
  if (dis && !adv) return "disadvantage";
  return "none";
}

/** Average of a formula (for fixed monster HP / fixed level-up HP). */
export function averageOf(formula: string): number {
  return parseFormula(formula).reduce((sum, t) => {
    if (t.kind === "const") return sum + t.sign * t.value;
    const n = t.keep ? t.keep.n : t.count;
    return sum + t.sign * n * ((t.sides + 1) / 2);
  }, 0);
}
