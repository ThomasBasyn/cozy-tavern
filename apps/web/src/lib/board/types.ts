import type { Board, Scale, Senses } from "@cozytavern/board";

export interface Token { id: string; kind: "hero" | "npc" | "foe"; name: string; x: number; y: number; hp?: number; hpMax?: number }

export interface BoardPayload {
  status: "ready";
  location: { id: string; name: string; kind: string; scale: Scale };
  current: { id: string; onPath: string[] };
  board: Board;
  version: number;
  explored: string | null;
  senses: Senses;
  heroHere: boolean;
  tokens: Token[];
  parent: { id: string; name: string } | null;
  canZoomOut: boolean;
  links: { id: string; name: string }[];
  movement: { speedFt: number; usedFt: number; inFight: boolean };
  busy: boolean;
}

export const SCALE_LABEL: Record<Scale, string> = {
  interior: "Inside", site: "Area", town: "Town", region: "Region", world: "World",
};
