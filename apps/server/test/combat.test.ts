import { describe, it, expect } from "vitest";
process.env.DATABASE_URL ??= "postgres://x@localhost/x";
import { seededRng, fixedRng } from "@cozytavern/rules";
import { cells, areaSquares, coverBetween, type Board } from "@cozytavern/board";
import { autoComplete } from "../src/game/autocomplete.js";
import { deriveHeroSheet, initialState } from "../src/game/hero.js";
import { deriveSheet } from "../src/game/character.js";
import { findMonster, fromMonster, heroCombatant, npcStatBlock, parseAction } from "../src/game/combat/stats.js";
import { spellPlan, damageAt } from "../src/game/combat/spells.js";
import {
  advance, all, current, endHeroTurn, enemiesOf, heroAct, makeEnv, startEncounter, up, attackOdds,
} from "../src/game/combat/engine.js";

function flatBoard(w = 20, h = 14, extra: Partial<Board> = {}): Board {
  return { v: 1, scale: "interior", w, h, ftPerTile: 5, seed: 1, light: "bright", ground: "s".repeat(w * h), objects: [], spawn: { x: 1, y: 1 }, npcs: {}, pois: {}, exits: {}, places: [], ...extra };
}

function hero(className = "fighter", level = 1) {
  const build = autoComplete({ name: "Toma Vane", className, species: "human", level, background: "soldier" } as never);
  const state = initialState(build, deriveSheet(build));
  const sheet = deriveHeroSheet(build, state);
  return { build, state, sheet };
}

function setup(seed: number, foes: string[], heroAt = { x: 3, y: 6 }, className = "fighter") {
  const hh = hero(className);
  const board = flatBoard();
  const env = makeEnv(board, cells(board), seededRng(seed), hh, new Set());
  const h = heroCombatant(hh.build, hh.sheet, hh.state, { darkvisionFt: 0, carriedLightFt: 0 });
  h.x = heroAt.x; h.y = heroAt.y;
  const fs = foes.map((n, i) => { const c = fromMonster(findMonster(n)!, { side: "foe", name: `${n} ${i + 1}` }); c.x = 14; c.y = 4 + i * 2; return c; });
  const enc = startEncounter(env, "loc", [h, ...fs], null);
  return { env, enc, hh };
}

describe("monster stat blocks", () => {
  it("reads attacks, multiattack, riders and traits from the SRD", () => {
    const wolf = fromMonster(findMonster("Wolf")!, { side: "foe" });
    expect(wolf.attacks[0]).toMatchObject({ name: "Bite", melee: true, bonus: 4, reachFt: 5, prone: true });
    expect(wolf.traits).toContain("pack-tactics");
    expect(wolf.speed).toBe(40);
    const bear = fromMonster(findMonster("Brown Bear")!, { side: "foe" });
    expect(bear.multi).toEqual({ count: 2, fixed: ["Bite", "Claw"] });
    const scout = fromMonster(findMonster("Scout")!, { side: "foe" });
    expect(scout.multi).toEqual({ count: 2 });
    expect(scout.attacks.find((a) => a.name === "Longbow")?.range).toEqual({ normal: 150, long: 600 });
    const gob = fromMonster(findMonster("Goblin Warrior")!, { side: "foe" });
    expect(gob.attacks[0]!.damage[1]?.advOnly).toBe(true);
    expect(gob.traits).toContain("nimble-escape");
    const spider = fromMonster(findMonster("Giant Spider")!, { side: "foe" });
    const web = spider.attacks.find((a) => a.name === "Web");
    expect(web?.save).toMatchObject({ ab: "dex", dc: 13, condition: "restrained" });
    expect(web?.recharge).toBe(5);
    expect(fromMonster(findMonster("Zombie")!, { side: "foe" }).traits).toContain("undead-fortitude");
    expect(parseAction({ name: "x", desc: "Melee or Ranged Attack Roll: +3, reach 5 ft. or range 20/60 ft. Hit: 4 (1d6 + 1) Piercing damage.", attack_bonus: 3, damage: [{ damage_dice: "1d6+1", damage_type: { name: "Piercing" } }] }))
      .toMatchObject({ melee: true, ranged: true, range: { normal: 20, long: 60 } });
  });

  it("maps NPC roles to stat blocks", () => {
    expect(npcStatBlock("Captain of the town watch")).toBe("Knight");
    expect(npcStatBlock("a gruff barmaid")).toBe("Commoner");
    expect(npcStatBlock("Retired soldier, now a guard")).toBe("Guard");
    expect(npcStatBlock("hedge wizard")).toBe("Mage");
  });
});

describe("spells", () => {
  it("turns SRD spell text into something the engine can resolve", () => {
    expect(spellPlan("fire-bolt")).toMatchObject({ kind: "attack", attack: "ranged", damage: "1d10", rangeFt: 120 });
    expect(spellPlan("burning-hands")).toMatchObject({ kind: "save", save: "dex", half: true, area: { shape: "cone", sizeFt: 15, fromSelf: true } });
    expect(spellPlan("fireball")).toMatchObject({ kind: "save", area: { shape: "sphere", sizeFt: 20, fromSelf: false }, rangeFt: 150 });
    expect(spellPlan("lightning-bolt")?.area).toMatchObject({ shape: "line", sizeFt: 100, widthFt: 5 });
    expect(spellPlan("thunderwave")?.area).toMatchObject({ shape: "cube", sizeFt: 15, fromSelf: true });
    expect(spellPlan("cure-wounds")).toMatchObject({ kind: "heal", damage: "2d8", addMod: true, rangeFt: 5 });
    expect(spellPlan("healing-word")).toMatchObject({ kind: "heal", time: "bonus" });
    expect(spellPlan("hold-person")).toMatchObject({ kind: "save", save: "wis", condition: "paralyzed", repeatSave: true, concentration: true });
    expect(spellPlan("magic-missile")?.kind).toBe("missile");
    expect(spellPlan("bless")).toMatchObject({ kind: "buff", buff: "bless" });
    expect(spellPlan("sacred-flame")).toMatchObject({ kind: "save", save: "dex", half: false });
    const fb = spellPlan("fireball")!;
    expect(damageAt(fb, 3, 5)).toBe("8d6");
    expect(damageAt(fb, 5, 9)).toBe("10d6");
    expect(damageAt(spellPlan("fire-bolt")!, 0, 5)).toBe("2d10");
    expect(damageAt(spellPlan("fire-bolt")!, 0, 17)).toBe("4d10");
  });

  it("draws areas on the grid", () => {
    const b = flatBoard();
    const cone = areaSquares(b, { shape: "cone", sizeFt: 15, fromSelf: true }, { x: 5, y: 5 }, { x: 9, y: 5 });
    expect(cone.length).toBeGreaterThanOrEqual(8);
    expect(cone.every((s) => s.x > 5)).toBe(true);
    const ball = areaSquares(b, { shape: "sphere", sizeFt: 20, fromSelf: false }, { x: 2, y: 2 }, { x: 10, y: 7 });
    expect(ball.some((s) => s.x === 10 && s.y === 7)).toBe(true);
    expect(ball.some((s) => s.x === 14 && s.y === 7)).toBe(true);
    expect(ball.some((s) => s.x === 15 && s.y === 7)).toBe(false);
    const line = areaSquares(b, { shape: "line", sizeFt: 30, widthFt: 5, fromSelf: true }, { x: 2, y: 2 }, { x: 12, y: 2 });
    expect(line.map((s) => s.x)).toEqual([3, 4, 5, 6, 7, 8]);
    const cube = areaSquares(b, { shape: "cube", sizeFt: 15, fromSelf: true }, { x: 5, y: 5 }, { x: 9, y: 5 });
    expect(cube).toHaveLength(9);
    // a wall blocks the area
    const g = "s".repeat(20 * 14).split("");
    for (let y = 0; y < 14; y++) g[y * 20 + 8] = "#";
    const walled = flatBoard(20, 14, { ground: g.join("") });
    const ball2 = areaSquares(walled, { shape: "sphere", sizeFt: 20, fromSelf: false }, { x: 2, y: 2 }, { x: 6, y: 7 });
    expect(ball2.some((s) => s.x > 8)).toBe(false);
  });

  it("gives cover behind low obstacles and creatures", () => {
    const b = flatBoard(20, 14, { objects: [{ t: "fence", x: 6, y: 5 }] });
    expect(coverBetween(b, { x: 2, y: 5 }, { x: 10, y: 5 }).level).toBe("half");
    expect(coverBetween(b, { x: 2, y: 5 }, { x: 10, y: 5 }, [{ x: 8, y: 5 }]).level).toBe("three-quarters");
    expect(coverBetween(b, { x: 2, y: 8 }, { x: 10, y: 8 }).level).toBe("none");
  });
});

describe("fights", () => {
  it("rolls initiative and plays until it's the hero's turn", () => {
    const { env, enc } = setup(7, ["Goblin Warrior", "Goblin Warrior"]);
    expect(enc.order).toHaveLength(3);
    advance(env, enc);
    expect(current(enc)?.id).toBe("hero");
    expect(enc.budget.action).toBe(true);
    expect(enc.log[0]!.text).toMatch(/^Initiative/);
  });

  it("walks within speed and provokes opportunity attacks when leaving reach", () => {
    const { env, enc } = setup(3, ["Goblin Warrior"]);
    const gob = all(enc).find((c) => c.kind === "foe")!;
    gob.x = 4; gob.y = 6;
    enc.turn = enc.order.indexOf("hero") - 1;
    advance(env, enc);
    expect(current(enc)?.id).toBe("hero");
    expect(heroAct(env, enc, { type: "move", x: 15, y: 6 })).toMatch(/can't get there/);
    const hp = gob.reaction;
    expect(hp).toBe(true);
    expect(heroAct(env, enc, { type: "move", x: 1, y: 6 })).toBeNull();
    expect(enc.budget.movedFt).toBe(10);
    expect(gob.reaction).toBe(false);
    expect(enc.log.some((l) => /Opportunity attack/.test(l.text))).toBe(true);
  });

  it("disengage avoids opportunity attacks, and attacks follow the action economy", () => {
    const { env, enc } = setup(5, ["Goblin Warrior"]);
    const gob = all(enc).find((c) => c.kind === "foe")!;
    gob.x = 4; gob.y = 6;
    enc.turn = enc.order.indexOf("hero") - 1;
    advance(env, enc);
    expect(heroAct(env, enc, { type: "disengage" })).toBeNull();
    expect(heroAct(env, enc, { type: "attack", attack: enc.cs.hero!.attacks[0]!.name, target: gob.id })).toMatch(/no attacks left/);
    expect(heroAct(env, enc, { type: "move", x: 1, y: 6 })).toBeNull();
    expect(gob.reaction).toBe(true);
  });

  it("ranged attacks next to an enemy have disadvantage; prone targets give advantage up close", () => {
    const { env, enc } = setup(5, ["Goblin Warrior"]);
    const gob = all(enc).find((c) => c.kind === "foe")!;
    const h = enc.cs.hero!;
    gob.x = 4; gob.y = 6;
    const bow = { name: "Bow", melee: false, ranged: true, bonus: 5, reachFt: 5, range: { normal: 80, long: 320 }, damage: [{ dice: "1d6", type: "Piercing" }] };
    expect(attackOdds(env, enc, h, gob, bow).advantage).toBe("disadvantage");
    gob.conditions.push({ name: "prone" });
    const sword = h.attacks[0]!;
    expect(attackOdds(env, enc, h, gob, sword).advantage).toBe("advantage");
  });

  it("plays whole fights to the end without errors", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { env, enc } = setup(seed, seed % 3 ? ["Goblin Warrior", "Goblin Warrior", "Bandit"] : ["Wolf", "Wolf"], { x: 3, y: 6 }, seed % 2 ? "fighter" : "rogue");
      advance(env, enc);
      for (let t = 0; t < 80 && enc.status === "active"; t++) {
        const h = enc.cs.hero!;
        const foes = enemiesOf(enc, h);
        const target = foes.sort((a, b) => Math.max(Math.abs(a.x - h.x), Math.abs(a.y - h.y)) - Math.max(Math.abs(b.x - h.x), Math.abs(b.y - h.y)))[0];
        if (target && up(h)) {
          // step next to the closest enemy, then attack
          for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]] as const) {
            if (Math.max(Math.abs(target.x - h.x), Math.abs(target.y - h.y)) <= 1) break;
            if (heroAct(env, enc, { type: "move", x: target.x + dx, y: target.y + dy }) === null) break;
          }
          const atk = h.attacks.find((a) => a.melee)!;
          if (up(h)) heroAct(env, enc, { type: "attack", attack: atk.name, target: target.id });
        }
        if (enc.status === "active") endHeroTurn(env, enc);
      }
      expect(["won", "lost", "ended"]).toContain(enc.status);
      if (enc.status === "won") expect(all(enc).filter((c) => c.side === "foe").every((c) => !up(c))).toBe(true);
    }
  });

  it("area spells hit everyone inside, friends too", () => {
    const { env, enc, hh } = setup(11, ["Goblin Warrior", "Goblin Warrior"], { x: 3, y: 6 }, "wizard");
    const sc = hh.sheet.spellcasting!;
    sc.prepared = [...new Set([...sc.prepared, "burning-hands"])];
    const [g1, g2] = all(enc).filter((c) => c.kind === "foe");
    g1!.x = 4; g1!.y = 6; g2!.x = 5; g2!.y = 7;
    enc.turn = enc.order.indexOf("hero") - 1;
    advance(env, enc);
    const err = heroAct(env, enc, { type: "cast", spell: "burning-hands", x: 6, y: 6 });
    expect(err).toBeNull();
    const last = enc.log[enc.log.length - 1]!;
    expect(last.text).toMatch(/Burning Hands/);
    expect(last.rolls.filter((r) => r.kind === "save")).toHaveLength(2);
    expect(hh.state.slotsUsed?.["1"]).toBe(1);
    expect(heroAct(env, enc, { type: "cast", spell: "burning-hands", x: 6, y: 6 })).toMatch(/action/);
  });

  it("allies fight on the hero's side", () => {
    const { env, enc } = setup(9, ["Goblin Warrior"]);
    const ally = fromMonster(findMonster("Guard")!, { side: "party", name: "Halda" });
    ally.x = 12; ally.y = 6;
    enc.cs[ally.id] = ally;
    enc.order = [ally.id, ...enc.order];
    enc.turn = -1;
    advance(env, enc);
    expect(enc.log.some((l) => l.actor === "Halda" && /attacks Goblin Warrior 1/.test(l.text))).toBe(true);
  });

  it("dodge and help change the odds", () => {
    const { env, enc } = setup(4, ["Goblin Warrior"]);
    const gob = all(enc).find((c) => c.kind === "foe")!;
    const h = enc.cs.hero!;
    gob.x = 4; gob.y = 6;
    enc.turn = enc.order.indexOf("hero") - 1;
    advance(env, enc);
    expect(heroAct(env, enc, { type: "dodge" })).toBeNull();
    expect(attackOdds(env, enc, gob, h, gob.attacks[0]!).dis).toContain("dodging");
    const ally = fromMonster(findMonster("Guard")!, { side: "party", name: "Halda" });
    ally.x = 5; ally.y = 6; enc.cs[ally.id] = ally;
    gob.conditions.push({ name: "helped", by: "hero" });
    expect(attackOdds(env, enc, ally, gob, ally.attacks[0]!).adv).toContain("helped");
  });

  it("death saves when the hero goes down, foes leave a fallen hero alone", () => {
    const { env, enc } = setup(2, ["Goblin Warrior"]);
    const h = enc.cs.hero!;
    h.hp = 0; h.down = true;
    enc.cs[enc.order.find((id) => id !== "hero")!]!.hp = 1;
    advance(env, enc);
    expect(enc.status).toBe("lost");
    void fixedRng;
  });
});
