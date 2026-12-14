import type { Sheet, Build } from "../creator/state.svelte.ts";

export type Slot = "head" | "neck" | "back" | "body" | "outfit" | "mainHand" | "offHand" | "hands" | "waist" | "ring1" | "ring2" | "feet";
export interface InvItem { id: string; index?: string; name: string; qty: number; slot: Slot | null }
export interface ItemInfo {
  slots: Slot[]; categories: string[]; weight: number | null; costCp: number | null; description: string;
  weapon: { damage: string | null; damageType: string | null; properties: string[]; mastery: string | null; range: { normal: number; long?: number } | null } | null;
  armor: { base: number; dexBonus: boolean; maxBonus: number | null; stealthDisadvantage: boolean; strMin: number } | null;
}
export interface Hero {
  portrait: string | null;
  id: string; templateId: string | null; archived: boolean; createdAt: string;
  build: Build;
  state: { hp: number; tempHp: number; inventory: InvItem[]; coinsCp: number; deeds: { title: string; text: string; at: string }[]; campaignId?: string | null; dead?: boolean };
  sheet: Sheet & { equipped: Partial<Record<Slot, string>>; weightLb: number };
  itemInfo: Record<string, ItemInfo>;
  skillSources: Record<string, string>;
}

export const SLOT_LABEL: Record<Slot, string> = {
  head: "Head", neck: "Neck", back: "Back", body: "Armor", outfit: "Clothes", mainHand: "Main hand", offHand: "Off hand",
  hands: "Hands", waist: "Waist", ring1: "Ring", ring2: "Ring", feet: "Feet",
};
/** Paper-doll layout, row by row. */
export const DOLL: Slot[][] = [
  ["back", "head", "neck"],
  ["mainHand", "body", "offHand"],
  ["hands", "outfit", "waist"],
  ["ring1", "feet", "ring2"],
];
