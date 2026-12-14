/**
 * Heroes: finalized characters with a live state (HP, inventory with equipment slots, coins, deeds).
 * The build (all creator choices) is frozen; the sheet is derived from build + what is actually worn.
 */
import { randomUUID } from "node:crypto";
import { creatorOptions } from "./creator-options.js";
import { deriveSheet, inventory, type Build, type Sheet } from "./character.js";

export const SLOTS = ["head", "neck", "back", "body", "outfit", "mainHand", "offHand", "hands", "waist", "ring1", "ring2", "feet"] as const;
export type Slot = (typeof SLOTS)[number];

export interface InvItem { id: string; index?: string; name: string; qty: number; slot: Slot | null }
export interface Deed { title: string; text: string; at: string }
export interface HeroState {
  hp: number; tempHp: number; inventory: InvItem[]; coinsCp: number; deeds: Deed[];
  /* play state (added when the hero joins a campaign) */
  campaignId?: string | null;
  conditions?: string[];
  deathSaves?: { successes: number; failures: number };
  stable?: boolean;
  dead?: boolean;
  xp?: number;
  /** milestones reached that haven't been spent on a level-up yet */
  levelUps?: number;
  slotsUsed?: Record<string, number>;
  hitDiceUsed?: number;
  exhaustion?: number;
  /** uses of limited class features (Second Wind, Rage, Action Surge) since the last rest */
  featureUses?: Record<string, number>;
}

const opts = () => creatorOptions();
const itemDef = (index?: string) => (index ? opts().items.find((i) => i.index === index) : undefined);

const CLOTHES = /robe|clothes|costume|vestments/i;

/** Which slots an item can go in. Empty = can only be carried. */
export function slotsFor(index?: string, name = ""): Slot[] {
  const d = itemDef(index);
  const n = `${index ?? ""} ${name}`.toLowerCase();
  const cats = d?.categories ?? [];
  if (cats.includes("shields")) return ["offHand"];
  if (cats.some((c) => ["light-armor", "medium-armor", "heavy-armor"].includes(c))) return ["body"];
  if (cats.includes("weapons")) {
    if (cats.includes("ammunition")) return [];
    return d?.weapon?.properties.includes("two-handed") ? ["mainHand"] : ["mainHand", "offHand"];
  }
  if (cats.some((c) => ["arcane-foci", "druidic-foci", "holy-symbols"].includes(c))) {
    return /amulet|emblem/.test(n) ? ["neck", "offHand"] : ["offHand", "mainHand"];
  }
  if (CLOTHES.test(n)) return ["outfit"];
  if (/cloak|cape|mantle/.test(n)) return ["back"];
  if (/helm|hat|hood|circlet|crown/.test(n)) return ["head"];
  if (/amulet|necklace|periapt|medallion/.test(n)) return ["neck"];
  if (/glove|gauntlet|bracer/.test(n)) return ["hands"];
  if (/belt|girdle/.test(n)) return ["waist"];
  if (/ring\b|ring of/.test(n)) return ["ring1", "ring2"];
  if (/boot|slipper|shoe/.test(n)) return ["feet"];
  return [];
}

export function isTwoHanded(index?: string): boolean {
  return !!itemDef(index)?.weapon?.properties.includes("two-handed");
}

/** Build the starting state: unpack equipment packs, then equip sensible defaults. */
export function initialState(build: Build, sheet: Sheet): HeroState {
  const o = opts();
  const raw = inventory(build).items;
  const expanded: { index?: string; name: string; qty: number }[] = [];
  for (const it of raw) {
    const d = itemDef(it.index);
    if (d?.contents?.length) {
      for (let k = 0; k < it.qty; k++) for (const c of d.contents) {
        const cd = o.items.find((x) => x.index === c.index);
        expanded.push({ index: c.index, name: cd?.name ?? c.index, qty: c.qty });
      }
    } else expanded.push(it);
  }
  // merge duplicates
  const merged = new Map<string, { index?: string; name: string; qty: number }>();
  for (const it of expanded) {
    const k = it.index ?? it.name;
    const cur = merged.get(k);
    if (cur) cur.qty += it.qty; else merged.set(k, { ...it });
  }
  // stackable vs. individual: armor/weapons/shields get one entry per piece so each can be equipped
  const inv: InvItem[] = [];
  for (const it of merged.values()) {
    const cats = itemDef(it.index)?.categories ?? [];
    const individual = cats.some((c) => ["armor", "shields"].includes(c)) || (cats.includes("weapons") && !cats.includes("ammunition"));
    if (individual && it.qty > 1 && it.qty <= 10) {
      for (let k = 0; k < it.qty; k++) inv.push({ id: randomUUID(), index: it.index, name: it.name, qty: 1, slot: null });
    } else inv.push({ id: randomUUID(), index: it.index, name: it.name, qty: it.qty, slot: null });
  }

  const state: HeroState = { hp: sheet.hp.max, tempHp: 0, inventory: inv, coinsCp: Math.max(0, inventory(build).goldCp), deeds: [] };

  // default equipment: the armor the sheet chose, a shield if allowed, best weapon, a focus, clothes
  const armorName = sheet.ac.source.split(" + ")[0];
  const armor = inv.find((i) => i.name === armorName && slotsFor(i.index, i.name).includes("body"));
  if (armor) armor.slot = "body";
  if (sheet.ac.source.includes("Shield")) {
    const sh = inv.find((i) => slotsFor(i.index, i.name).includes("offHand") && itemDef(i.index)?.categories.includes("shields"));
    if (sh) sh.slot = "offHand";
  }
  const weapons = inv.filter((i) => itemDef(i.index)?.weapon?.damage && slotsFor(i.index).includes("mainHand"));
  const best = weapons
    .map((w) => ({ w, a: sheet.attacks.find((a) => a.name === w.name) }))
    .filter((x) => x.a && !x.a.notes.includes("not proficient"))
    .sort((x, y) => {
      const melee = (i: InvItem) => (itemDef(i.index)?.categories.includes("melee-weapons") ? 1 : 0);
      return melee(y.w) - melee(x.w) || (y.a!.toHit - x.a!.toHit);
    })[0];
  if (best) best.w.slot = "mainHand";
  const offFree = !inv.some((i) => i.slot === "offHand") && !(best && isTwoHanded(best.w.index));
  if (offFree) {
    const focus = inv.find((i) => !i.slot && slotsFor(i.index, i.name).includes("offHand") && !itemDef(i.index)?.weapon);
    if (focus) focus.slot = "offHand";
  }
  const clothes = inv.find((i) => slotsFor(i.index, i.name).includes("outfit"));
  if (clothes) { if (clothes.qty > 1) { clothes.qty -= 1; inv.push({ ...clothes, id: randomUUID(), qty: 1, slot: "outfit" }); } else clothes.slot = "outfit"; }
  return state;
}

/** Equip an item to a slot (or unequip with slot = null). Throws with a readable message. */
export function equip(state: HeroState, itemId: string, slot: Slot | null): HeroState {
  const s: HeroState = structuredClone(state);
  const item = s.inventory.find((i) => i.id === itemId);
  if (!item) throw new Error("Item not found");
  if (slot === null) { item.slot = null; return s; }
  const allowed = slotsFor(item.index, item.name);
  if (!allowed.includes(slot)) {
    const LABEL: Record<Slot, string> = { head: "head", neck: "neck", back: "back", body: "armor", outfit: "clothes", mainHand: "main hand", offHand: "off hand", hands: "hands", waist: "waist", ring1: "ring", ring2: "ring", feet: "feet" };
    throw new Error(allowed.length ? `${item.name} goes in the ${[...new Set(allowed.map((a) => LABEL[a]))].join(" or ")} slot` : `${item.name} can't be equipped, it stays in your pack`);
  }
  // split a stack: equip one, keep the rest in the bag
  let target = item;
  if (item.qty > 1) {
    item.qty -= 1;
    target = { ...item, id: randomUUID(), qty: 1, slot: null };
    s.inventory.push(target);
  }
  // free the slot (and both hands for two-handed weapons)
  const clear = (sl: Slot) => s.inventory.forEach((i) => { if (i.slot === sl && i.id !== target.id) i.slot = null; });
  clear(slot);
  if (isTwoHanded(target.index)) clear("offHand");
  if (slot === "offHand") {
    const main = s.inventory.find((i) => i.slot === "mainHand");
    if (main && isTwoHanded(main.index)) main.slot = null;
  }
  target.slot = slot;
  return s;
}

/** Sheet based on what the hero actually wears and carries. */
export function deriveHeroSheet(build: Build, state: HeroState): Sheet & { equipped: Partial<Record<Slot, string>>; weightLb: number } {
  const body = state.inventory.find((i) => i.slot === "body");
  const shield = state.inventory.find((i) => i.slot === "offHand" && itemDef(i.index)?.categories.includes("shields"));
  const b: Build = structuredClone(build);
  b.equipment.armor = body?.index ?? "none";
  b.equipment.shield = !!shield;
  const sheet = deriveSheet(b);
  const equipped: Partial<Record<Slot, string>> = {};
  for (const i of state.inventory) if (i.slot) equipped[i.slot] = i.id;
  const weightLb = Math.round(state.inventory.reduce((w, i) => w + (itemDef(i.index)?.weight ?? 0) * (i.qty / (itemDef(i.index)?.bundle ?? 1)), 0) * 10) / 10;
  return {
    ...sheet,
    inventory: state.inventory.map((i) => ({ name: i.name, qty: i.qty })),
    gold: { gp: Math.floor(state.coinsCp / 100), sp: Math.floor((state.coinsCp % 100) / 10), cp: state.coinsCp % 10 },
    equipped,
    weightLb,
  };
}
