/**
 * Portraits and scene images: what to paint (prompts in one shared style) and when.
 *  - hero portrait: once (when a campaign starts, or by the button), from the creator's look
 *  - NPC portraits: when a new person is met
 *  - place images: when a new place is discovered
 *  - big moments: when the DM marks one (setting "moments") or when you press 🎨 on a turn
 * Faces stay the same by sending the existing portraits along as reference images.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "../db/client.js";
import { campaignCharacters, campaigns, characters, locations, npcs, turns } from "../db/schema.js";
import { ownerSettings } from "../ai/budget.js";
import { chat } from "../ai/openrouter.js";
import { generateImage } from "../ai/images.js";
import { buildSchema, deriveSheet, type Build } from "./character.js";

export type ImagesMode = "off" | "portraits" | "places" | "moments";

const SAFE = "A finished illustration with no text, letters, captions, frame, border or watermark. Tasteful: no gore, no nudity.";
const DEFAULT_STYLE = "dark fantasy oil painting, dramatic lighting, rich muted colors, painterly brushwork";

export async function artSettings(): Promise<{ mode: ImagesMode; style: string }> {
  const s = await ownerSettings();
  return { mode: (s?.imagesMode as ImagesMode | undefined) ?? "places", style: s?.artStylePrompt?.trim() || DEFAULT_STYLE };
}

const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 2_000_000_000;

/* ------------------------------------------------------------- looks */

/** How the hero looks, in words (from the character creator). */
export function heroLook(build: Build): string {
  const sheet = deriveSheet(build);
  const kind = sheet.summary.split(" · ")[1] ?? "";
  const a = build.appearance;
  const parts = [
    a.age && `${a.age} years old`, a.build && `${a.build} build`, a.skin && `${a.skin} skin`, a.hair && `${a.hair} hair`, a.eyes && `${a.eyes} eyes`,
    a.distinguishing, a.attire && `wearing ${a.attire}`,
  ].filter(Boolean);
  return [`${build.name || "the hero"}, a ${kind.replace(/\s+\d+$/, "")}`.trim(), build.pronouns ? `(${build.pronouns})` : "", parts.join(", "), build.portraitPrompt].filter(Boolean).join(". ");
}

function npcLook(n: { name: string; appearance: string; personality: string }): string {
  const role = n.personality.split(/[.!]/)[0] ?? "";
  return `${n.name}${role ? `, ${role.toLowerCase()}` : ""}: ${n.appearance}`;
}

/* ------------------------------------------------------------ paint */

const inflight = new Map<string, Promise<string | null>>();
function once(key: string, job: () => Promise<string | null>): Promise<string | null> {
  const running = inflight.get(key);
  if (running) return running;
  const p = job().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}
export const isPainting = (key: string) => inflight.has(key);

/** The hero's portrait (made once; `force` paints a new one). */
export function paintHero(heroId: string, opts: { force?: boolean; campaignId?: string | null } = {}): Promise<string | null> {
  return once(`hero:${heroId}`, async () => {
    const [h] = await db.select().from(characters).where(eq(characters.id, heroId));
    if (!h?.build) return null;
    if (h.portraitAssetId && !opts.force) return h.portraitAssetId;
    const build = buildSchema.parse(h.build);
    const { style } = await artSettings();
    const prompt = `Portrait of a fantasy adventurer: ${heroLook(build)}. Head and shoulders, three-quarter view, looking at the viewer, a characterful face, simple dark background. Style: ${style}. ${SAFE}`;
    const r = await generateImage({ campaignId: opts.campaignId ?? null, prompt, aspect: "1:1", seed: opts.force ? undefined : hash(heroId) });
    await db.update(characters).set({ portraitAssetId: r.assetId, updatedAt: new Date() }).where(eq(characters.id, heroId));
    return r.assetId;
  });
}

/** A person's portrait (made once; `force` paints a new one). */
export function paintNpc(npcId: string, opts: { force?: boolean } = {}): Promise<string | null> {
  return once(`npc:${npcId}`, async () => {
    const [n] = await db.select().from(npcs).where(eq(npcs.id, npcId));
    if (!n) return null;
    if (n.portraitAssetId && !opts.force) return n.portraitAssetId;
    const { style } = await artSettings();
    const [c] = await db.select({ setting: campaigns.settingPrompt }).from(campaigns).where(eq(campaigns.id, n.campaignId));
    const world = (c?.setting ?? "").replace(/\s+/g, " ").slice(0, 200);
    const prompt = `Portrait of a character from a fantasy world (${world}): ${npcLook(n)}. Head and shoulders, looking at the viewer, expressive face that shows their personality, simple dark background. Style: ${style}. ${SAFE}`;
    const r = await generateImage({ campaignId: n.campaignId, prompt, aspect: "1:1", seed: opts.force ? undefined : hash(npcId) });
    await db.update(npcs).set({ portraitAssetId: r.assetId, updatedAt: new Date() }).where(eq(npcs.id, npcId));
    return r.assetId;
  });
}

/** A place, seen as you arrive (made once; `force` paints a new one). */
export function paintPlace(locId: string, opts: { force?: boolean } = {}): Promise<string | null> {
  return once(`place:${locId}`, async () => {
    const [l] = await db.select().from(locations).where(eq(locations.id, locId));
    if (!l) return null;
    if (l.imageAssetId && !opts.force) return l.imageAssetId;
    const { style } = await artSettings();
    const amb = (l.baseData as { ambience?: string }).ambience ?? "";
    const changes = ((l.currentState as { changes?: { change: string }[] })?.changes ?? []).map((c) => c.change).slice(-3);
    const prompt = `A wide establishing view of ${l.name} (${l.kind}) in a fantasy world. ${l.canonicalDescription} ${amb}${changes.length ? ` Now: ${changes.join("; ")}.` : ""} Atmospheric, sense of place and depth, no characters in close-up. Style: ${style}. ${SAFE}`;
    const r = await generateImage({ campaignId: l.campaignId, prompt, aspect: "16:9", seed: opts.force ? undefined : hash(locId) });
    await db.update(locations).set({ imageAssetId: r.assetId, updatedAt: new Date() }).where(eq(locations.id, locId));
    return r.assetId;
  });
}

const MOMENT = `You turn a moment of a fantasy story into the description of ONE illustration. Write 40-80 words: who is in it and what they look like (use the given looks), what they are doing, where, the light and the mood. Show one frozen instant. No dialogue, no names of real people, no camera jargon. Plain text only.`;

/** Paint a moment of the story (a DM turn). The hero's and the people's portraits are references. */
export function paintMoment(campaignId: string, turnId: string, hint?: string): Promise<string | null> {
  return once(`turn:${turnId}`, async () => {
    const [t] = await db.select().from(turns).where(and(eq(turns.id, turnId), eq(turns.campaignId, campaignId)));
    if (!t || t.kind !== "dm") return null;
    const delta = (t.stateDelta ?? {}) as Record<string, unknown>;
    await db.update(turns).set({ stateDelta: { ...delta, imagePending: true } }).where(eq(turns.id, turnId));
    try {
      const { style } = await artSettings();
      // who is in the picture
      const [link] = await db.select().from(campaignCharacters).where(eq(campaignCharacters.campaignId, campaignId)).limit(1);
      const [heroRow] = link ? await db.select().from(characters).where(eq(characters.id, link.characterId)) : [];
      const build = heroRow?.build ? buildSchema.parse(heroRow.build) : null;
      const people = await db.select().from(npcs).where(eq(npcs.campaignId, campaignId));
      const text = `${hint ?? ""}\n${t.content}`;
      const inIt = people.filter((n) => text.includes(n.name.split(" ")[0]!)).slice(0, 2);
      const [place] = t.locationId ? await db.select().from(locations).where(eq(locations.id, t.locationId)) : [];
      const looks = [build ? `The hero (seen as "you" in the story): ${heroLook(build)}` : "", ...inIt.map((n) => npcLook(n))].filter(Boolean);
      let scene = hint?.trim() ?? "";
      if (!scene) {
        const res = await chat({
          task: "summary", campaignId,
          messages: [
            { role: "system", content: MOMENT },
            { role: "user", content: `PLACE: ${place ? `${place.name}: ${place.canonicalDescription.slice(0, 400)}` : "unknown"}\n\nPEOPLE:\n${looks.join("\n")}\n\nSTORY MOMENT:\n${t.content.slice(0, 2500)}` },
          ],
        });
        scene = res.content.trim();
      }
      const refs = [heroRow?.portraitAssetId, ...inIt.map((n) => n.portraitAssetId)].filter((x): x is string => !!x);
      const prompt = `${scene}\n${looks.length ? `Characters: ${looks.join(" | ")}. ` : ""}${refs.length ? "Keep the faces of the people in the reference portraits. " : ""}${place ? `Setting: ${place.name}. ` : ""}Style: ${style}. ${SAFE}`;
      const r = await generateImage({ campaignId, prompt, aspect: "16:9", refs });
      await db.update(turns).set({ stateDelta: { ...delta, image: r.assetId, imagePending: false } }).where(eq(turns.id, turnId));
      return r.assetId;
    } catch (e) {
      await db.update(turns).set({ stateDelta: { ...delta, imagePending: false, imageError: (e as Error).message.slice(0, 200) } }).where(eq(turns.id, turnId));
      throw e;
    }
  });
}

/* ------------------------------------------------------- automatic */

const quiet = (p: Promise<unknown>, what: string) => p.catch((e) => console.warn(`${what} not painted: ${(e as Error).message}`));

/** Paint what the settings ask for by themselves, in the background (never blocks the story). */
export async function autoPaint(job: { hero?: string; npcs?: string[]; place?: string; moment?: { campaignId: string; turnId: string; hint: string } }) {
  const { mode } = await artSettings().catch(() => ({ mode: "off" as ImagesMode }));
  if (mode === "off") return;
  // portraits first: places and moments look better with them as references
  if (job.hero) await quiet(paintHero(job.hero), "hero portrait");
  for (const id of job.npcs ?? []) void quiet(paintNpc(id), "portrait");
  if (job.place && (mode === "places" || mode === "moments")) void quiet(paintPlace(job.place), "place image");
  if (job.moment && mode === "moments") void quiet(paintMoment(job.moment.campaignId, job.moment.turnId, job.moment.hint), "moment");
}

/** How many DM turns ago the last story moment was painted (to keep them special). */
export async function turnsSinceMoment(campaignId: string): Promise<number> {
  const rows = await db.select({ d: turns.stateDelta }).from(turns).where(and(eq(turns.campaignId, campaignId), eq(turns.kind, "dm"))).orderBy(desc(turns.createdAt)).limit(12);
  const i = rows.findIndex((r) => !!(r.d as { image?: string } | null)?.image);
  return i < 0 ? 99 : i;
}

/** NPC ids of a campaign without a portrait (for painting the cast that exists already). */
export async function unpaintedNpcs(campaignId: string, ids?: string[]): Promise<string[]> {
  const rows = await db.select({ id: npcs.id, p: npcs.portraitAssetId }).from(npcs).where(ids?.length ? and(eq(npcs.campaignId, campaignId), inArray(npcs.id, ids)) : eq(npcs.campaignId, campaignId));
  return rows.filter((r) => !r.p).map((r) => r.id);
}
