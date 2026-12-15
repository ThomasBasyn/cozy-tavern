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
import { campaignCharacters, campaigns, characters, dmPersonas, locations, npcs, turns } from "../db/schema.js";
import { ownerSettings } from "../ai/budget.js";
import { chat } from "../ai/openrouter.js";
import { generateImage } from "../ai/images.js";
import { genderFromStory, guessTraits, parseSpec, specGender, type Gender } from "../ai/voice.js";
import { BUILTIN_PERSONAS } from "./personas.js";
import { buildSchema, type Build } from "./character.js";
import { creatorOptions } from "./creator-options.js";

export type ImagesMode = "off" | "portraits" | "places" | "moments";

const SAFE = "A finished illustration with no text, letters, captions, frame, border or watermark. Tasteful: no gore, no nudity.";
const DEFAULT_STYLE = "dark fantasy oil painting, dramatic lighting, rich muted colors, painterly brushwork";

export async function artSettings(): Promise<{ mode: ImagesMode; style: string }> {
  const s = await ownerSettings();
  return { mode: (s?.imagesMode as ImagesMode | undefined) ?? "places", style: s?.artStylePrompt?.trim() || DEFAULT_STYLE };
}

const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 2_000_000_000;

/* ------------------------------------------------------------- looks */

const NOUN: Record<Gender, string> = { female: "woman", male: "man" };
/** "a man", "an old woman" */
const an = (w: string) => `${/^[aeiou]/i.test(w) ? "an" : "a"} ${w}`;

/** Man or woman from the hero's pronouns (they/them stays open). */
export function heroGender(build: Build): Gender | undefined {
  const p = (build.pronouns ?? "").toLowerCase();
  if (/\bshe\b|\bher\b/.test(p)) return "female";
  if (/\bhe\b|\bhim\b/.test(p)) return "male";
  return undefined;
}

/** How the hero looks, in words (from the character creator). Gender comes first, so the model can't miss it. */
export function heroLook(build: Build): string {
  const o = creatorOptions();
  const sp = o.species.find((x) => x.index === build.species);
  const lineage = build.lineage ? sp?.lineages?.find((l) => l.index === build.lineage)?.name : null;
  const species = (lineage ?? sp?.name ?? "human").toLowerCase();
  const cls = o.classes.find((x) => x.index === build.className)?.name ?? "";
  const g = heroGender(build);
  const who = `${species} ${g ? NOUN[g] : "adventurer"}`;
  const a = build.appearance;
  const parts = [
    a.age && `${a.age} years old`, a.build && `${a.build} build`, a.skin && `${a.skin} skin`, a.hair && `${a.hair} hair`, a.eyes && `${a.eyes} eyes`,
    a.distinguishing, a.attire && `wearing ${a.attire}`,
  ].filter(Boolean);
  return [`${build.name || "The hero"}, ${an(who)}${cls ? `, ${an(cls)}` : ""}`, parts.join(", "), build.portraitPrompt].filter(Boolean).join(". ");
}

/** Man or woman: what the DM said when creating them, then how the story talks about them, then their description. */
export async function npcGender(n: { name: string; appearance: string; personality: string; voiceId: string | null; campaignId: string }): Promise<Gender | undefined> {
  const spec = parseSpec(n.voiceId);
  if (spec?.sure) return specGender(spec);
  const stories = await db.select({ content: turns.content }).from(turns)
    .where(and(eq(turns.campaignId, n.campaignId), eq(turns.kind, "dm"))).orderBy(desc(turns.createdAt)).limit(80);
  const told = genderFromStory(n.name, stories.map((t) => t.content));
  if (told.gender) return told.gender;
  return (guessTraits(`${n.appearance} ${n.personality}`).gender as Gender | undefined) ?? (spec ? specGender(spec) : undefined);
}

/** "woman", "old man", "girl"… from gender and the age the description hints at. */
function personNoun(n: { appearance: string; personality: string }, g?: Gender): string {
  const age = guessTraits(`${n.appearance} ${n.personality}`).age;
  if (!g) return age === "young" ? "young person" : age === "old" ? "old person" : "person";
  if (age === "young") return /\b(boy|girl|child|kid)\b/i.test(n.appearance) ? (g === "female" ? "girl" : "boy") : `young ${NOUN[g]}`;
  return age === "old" ? `old ${NOUN[g]}` : NOUN[g];
}

function npcLook(n: { name: string; appearance: string; personality: string }, g?: Gender): string {
  const role = (n.personality.split(/[.!]/)[0] ?? "").trim();
  return `${n.name}, ${an(personNoun(n, g))}${role && role.length < 60 ? ` (${role.toLowerCase()})` : ""}: ${n.appearance}`;
}

/** How each built-in DM looks; custom DMs get a look from their style. */
const DM_LOOKS: Record<string, string> = {
  "The Hearthkeeper": "a kindly middle-aged woman storyteller by a tavern hearth, rosy cheeks, a knitted shawl, a steaming mug in her hands, warm firelight",
  "The Grim Chronicler": "a weathered old man chronicler with a grey beard and a hooded dark coat, scarred hands on a heavy leather tome, a quill, cold candlelight",
  "The Jester": "a grinning young man, a jester-bard in patched motley with a feathered cap and mischievous eyes, juggling dice",
  "The Cinematic Bard": "a striking woman bard in a deep crimson cloak with a lute over her shoulder, wind in her hair, dramatic backlight",
  "The Rules Sage": "an elderly man sage with small round spectacles and a neat white beard, scholar's robes, an open rulebook and dice on the desk",
  "The Patient Mentor": "a gentle middle-aged woman teacher with spectacles on a chain and a warm smile, maps and a lantern behind her",
};

/* ------------------------------------------------------------ paint *//* ------------------------------------------------------------ paint */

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
    const g = heroGender(build);
    const prompt = `Portrait of ${g ? `a ${NOUN[g]}` : "a fantasy adventurer"}: ${heroLook(build)}. Head and shoulders, three-quarter view, looking at the viewer, a characterful face, simple dark background. Style: ${style}. ${SAFE}`;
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
    const g = await npcGender(n);
    const prompt = `Portrait of ${an(personNoun(n, g))} from a fantasy world (${world}): ${npcLook(n, g)}. Head and shoulders, looking at the viewer, expressive face that shows their personality, simple dark background. Style: ${style}. ${SAFE}`;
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

/** The DM's portrait (shared by every campaign with that DM). */
export function paintPersona(personaId: string, opts: { force?: boolean; campaignId?: string | null } = {}): Promise<string | null> {
  return once(`dm:${personaId}`, async () => {
    const [p] = await db.select().from(dmPersonas).where(eq(dmPersonas.id, personaId));
    if (!p) return null;
    if (p.portraitAssetId && !opts.force) return p.portraitAssetId;
    const { style } = await artSettings();
    const g: Gender = /^[ab]f_/.test(p.ttsVoiceId ?? "") ? "female" : "male";
    const look = DM_LOOKS[p.name] ?? `a ${NOUN[g]} storyteller whose manner is: ${p.stylePrompt.split(/[.!]/)[0]}`;
    const prompt = `Portrait of the narrator of a fantasy tale, ${p.name}: ${look}. Head and shoulders, looking at the viewer as if about to tell a story, simple dark background. Style: ${style}. ${SAFE}`;
    const r = await generateImage({ campaignId: opts.campaignId ?? null, prompt, aspect: "1:1", seed: opts.force ? undefined : hash(personaId) });
    await db.update(dmPersonas).set({ portraitAssetId: r.assetId, updatedAt: new Date() }).where(eq(dmPersonas.id, personaId));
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
      const genders = await Promise.all(inIt.map((n) => npcGender(n)));
      const looks = [build ? `The hero (seen as "you" in the story): ${heroLook(build)}` : "", ...inIt.map((n, i) => npcLook(n, genders[i]))].filter(Boolean);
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

/** Portraits still being painted per campaign (so a turn can wait until new faces are ready). */
const facesPending = new Map<string, Set<Promise<unknown>>>();
function track(campaignId: string | undefined, p: Promise<unknown>) {
  if (!campaignId) return;
  const set = facesPending.get(campaignId) ?? new Set();
  set.add(p);
  facesPending.set(campaignId, set);
  void p.finally(() => { set.delete(p); if (!set.size) facesPending.delete(campaignId); });
}

/** Wait (at most `ms`) until the portraits started for this campaign are done. */
export async function facesReady(campaignId: string, ms = 45000): Promise<void> {
  const set = facesPending.get(campaignId);
  if (!set?.size) return;
  await Promise.race([Promise.allSettled([...set]), new Promise((r) => setTimeout(r, ms))]);
}
export const facesBusy = (campaignId: string) => !!facesPending.get(campaignId)?.size;

/**
 * Paint what the settings ask for by themselves. Portraits are tracked per campaign so the
 * turn that introduces someone can wait for their face; places and moments run in the background.
 */
export async function autoPaint(job: { campaignId?: string; hero?: string; persona?: string | null; npcs?: string[]; place?: string; moment?: { campaignId: string; turnId: string; hint: string } }) {
  const { mode } = await artSettings().catch(() => ({ mode: "off" as ImagesMode }));
  if (mode === "off") return;
  const cid = job.campaignId ?? job.moment?.campaignId;
  const faces: Promise<unknown>[] = [];
  if (job.hero) faces.push(quiet(paintHero(job.hero, { campaignId: cid }), "hero portrait"));
  if (job.persona) faces.push(quiet(paintPersona(job.persona, { campaignId: cid }), "DM portrait"));
  for (const id of job.npcs ?? []) faces.push(quiet(paintNpc(id), "portrait"));
  for (const f of faces) track(cid, f);
  if (job.place && (mode === "places" || mode === "moments")) void quiet(paintPlace(job.place), "place image");
  // moments use the portraits as references: wait for them first
  if (job.moment && mode === "moments") void Promise.allSettled(faces).then(() => quiet(paintMoment(job.moment!.campaignId, job.moment!.turnId, job.moment!.hint), "moment"));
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
