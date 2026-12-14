/**
 * Narrator and character voices with self-hosted Kokoro (Kokoro-FastAPI, OpenAI-compatible).
 *
 * - The narrator uses the voice of the campaign's DM personality.
 * - Every NPC gets their own voice: a blend of two Kokoro voices with its own weights
 *   and speed, chosen from the NPC's gender, age, accent and timbre. Blends make
 *   hundreds of distinct voices out of the ~28 English base voices.
 * - Audio is cached on disk (DATA_DIR/audio) by hash, so replaying a turn is free.
 */
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { assets, ttsCache } from "../db/schema.js";
import { env } from "../env.js";

export type Gender = "male" | "female";
export interface BaseVoice { id: string; gender: Gender; accent: "american" | "british"; tags: string[] }

/** Kokoro v1.0 English voices. Tags describe roughly how they sound. */
export const BASE_VOICES: BaseVoice[] = [
  { id: "af_heart", gender: "female", accent: "american", tags: ["warm", "soft"] },
  { id: "af_bella", gender: "female", accent: "american", tags: ["warm", "bright"] },
  { id: "af_nicole", gender: "female", accent: "american", tags: ["soft", "young"] },
  { id: "af_sarah", gender: "female", accent: "american", tags: ["bright", "young"] },
  { id: "af_sky", gender: "female", accent: "american", tags: ["bright", "young"] },
  { id: "af_nova", gender: "female", accent: "american", tags: ["bright"] },
  { id: "af_river", gender: "female", accent: "american", tags: ["soft"] },
  { id: "af_jessica", gender: "female", accent: "american", tags: ["rough"] },
  { id: "af_kore", gender: "female", accent: "american", tags: ["deep"] },
  { id: "af_aoede", gender: "female", accent: "american", tags: ["warm"] },
  { id: "af_alloy", gender: "female", accent: "american", tags: ["deep"] },
  { id: "bf_emma", gender: "female", accent: "british", tags: ["warm"] },
  { id: "bf_isabella", gender: "female", accent: "british", tags: ["bright"] },
  { id: "bf_alice", gender: "female", accent: "british", tags: ["soft", "old"] },
  { id: "bf_lily", gender: "female", accent: "british", tags: ["young", "soft"] },
  { id: "am_michael", gender: "male", accent: "american", tags: ["warm", "deep"] },
  { id: "am_adam", gender: "male", accent: "american", tags: ["deep"] },
  { id: "am_onyx", gender: "male", accent: "american", tags: ["deep", "rough", "old"] },
  { id: "am_fenrir", gender: "male", accent: "american", tags: ["rough", "deep"] },
  { id: "am_eric", gender: "male", accent: "american", tags: ["bright"] },
  { id: "am_liam", gender: "male", accent: "american", tags: ["young", "bright"] },
  { id: "am_echo", gender: "male", accent: "american", tags: ["soft"] },
  { id: "am_puck", gender: "male", accent: "american", tags: ["bright", "young"] },
  { id: "am_santa", gender: "male", accent: "american", tags: ["warm", "old"] },
  { id: "bm_george", gender: "male", accent: "british", tags: ["deep", "warm", "old"] },
  { id: "bm_lewis", gender: "male", accent: "british", tags: ["deep", "rough"] },
  { id: "bm_daniel", gender: "male", accent: "british", tags: ["soft"] },
  { id: "bm_fable", gender: "male", accent: "british", tags: ["bright", "young"] },
];

export interface VoiceTraits {
  gender?: string; age?: string; accent?: string; timbre?: string;
}

/**
 * A voice = Kokoro voice expression + speed, stored as "bm_george(3)+am_onyx(1)@0.92".
 * A trailing "!" means the gender is certain (given by the DM or chosen by the player);
 * without it the voice was guessed and may be corrected once the story says more.
 */
export interface VoiceSpec { voice: string; speed: number; sure?: boolean }

export function formatSpec(s: VoiceSpec): string { return `${s.voice}@${s.speed.toFixed(2)}${s.sure ? "!" : ""}`; }
export function parseSpec(raw: string | null | undefined): VoiceSpec | null {
  if (!raw) return null;
  const sure = raw.endsWith("!");
  const [voice, sp] = raw.replace(/!$/, "").split("@");
  if (!voice || !/^[a-z_]+(\(\d+\))?(\+[a-z_]+(\(\d+\))?)*$/.test(voice)) return null;
  const speed = Number(sp ?? 1);
  return { voice, speed: Number.isFinite(speed) ? Math.min(1.4, Math.max(0.7, speed)) : 1, ...(sure ? { sure } : {}) };
}

/** Gender of a voice expression, from its main voice ("af_…"/"bf_…" = female). */
export function specGender(s: VoiceSpec): Gender {
  return /^[ab]f_/.test(s.voice) ? "female" : "male";
}

/**
 * How the story refers to someone: counts "she/her" vs "he/him/his" in the sentences that
 * mention them and in the sentence right after each mention.
 */
export function genderFromStory(name: string, texts: string[]): { gender?: Gender; strength: number } {
  const first = name.split(/\s+/)[0]!.toLowerCase();
  const forms = [name.toLowerCase(), ...(first.length > 2 && !/^(the|old|young|ser|sir|lady|lord|deacon|captain|brother|sister|mother|father)$/.test(first) ? [first] : [])];
  let fem = 0, mal = 0;
  for (const t of texts) {
    const sents = t.replace(/\n+/g, " ").match(/[^.!?]+[.!?]+["”']?|[^.!?]+$/g) ?? [];
    sents.forEach((s, i) => {
      const low = s.toLowerCase();
      if (!forms.some((f) => new RegExp(`\\b${f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(low))) return;
      const window = `${low} ${(sents[i + 1] ?? "").toLowerCase()}`.replace(/"[^"]*"|“[^”]*”/g, " ");
      fem += (window.match(/\b(she|her|hers|herself)\b/g) ?? []).length;
      mal += (window.match(/\b(he|him|his|himself)\b/g) ?? []).length;
    });
  }
  if (fem === mal) return { strength: 0 };
  return { gender: fem > mal ? "female" : "male", strength: Math.abs(fem - mal) };
}

function hashNum(s: string): number {
  return createHash("sha256").update(s).digest().readUInt32BE(0);
}

/** Guess traits from free text when the DM didn't give them (older NPCs). */
export function guessTraits(text: string): VoiceTraits {
  const t = ` ${text.toLowerCase()} `;
  const fem = (t.match(/\b(she|her|hers|woman|girl|lady|mother|sister|daughter|wife|queen|priestess|widow|matron|innkeeper's wife|baroness|duchess|maid)\b/g) ?? []).length;
  const mal = (t.match(/\b(he|him|his|man|boy|lord|father|brother|son|husband|king|priest|baron|duke|knight|sir|ser)\b/g) ?? []).length;
  const age = /\b(old|elder|elderly|aged|grey|gray|white-haired|wrinkled|ancient|grandmother|grandfather|crone|veteran)\b/.test(t) ? "old"
    : /\b(young|boy|girl|child|kid|teen|youth|lad|lass|apprentice)\b/.test(t) ? "young" : "adult";
  const timbre = /\b(gruff|rough|gravel|hoarse|scarred|brute|harsh)\b/.test(t) ? "rough"
    : /\b(deep|booming|big|huge|broad|giant|towering)\b/.test(t) ? "deep"
    : /\b(soft|quiet|shy|gentle|timid|whisper)\b/.test(t) ? "soft"
    : /\b(warm|kind|jolly|motherly|friendly)\b/.test(t) ? "warm" : undefined;
  return { gender: fem > mal ? "female" : mal > fem ? "male" : undefined, age, timbre };
}

/** Deterministic, distinct voice for an NPC (same seed -> same voice). */
export function pickVoice(traits: VoiceTraits, seed: string, avoid: string[] = []): VoiceSpec {
  const h = hashNum(seed);
  const gender: Gender = traits.gender === "female" ? "female" : traits.gender === "male" ? "male" : (h % 2 ? "female" : "male");
  const accent = traits.accent === "american" || traits.accent === "british" ? traits.accent : null;
  const want = [traits.timbre, traits.age].filter(Boolean) as string[];
  const pool = BASE_VOICES.filter((v) => v.gender === gender);
  const score = (v: BaseVoice) => want.reduce((n, w) => n + (v.tags.includes(w) ? 2 : 0), 0) + (accent && v.accent === accent ? 1 : 0) - (avoid.includes(v.id) ? 3 : 0);
  const ranked = [...pool].sort((a, b) => score(b) - score(a) || (hashNum(seed + a.id) - hashNum(seed + b.id)));
  const top = ranked.slice(0, 3);
  const main = top[h % top.length]!;
  const partner = ranked.filter((v) => v.id !== main.id)[(h >>> 3) % Math.max(1, ranked.length - 1)]!;
  const w = 2 + ((h >>> 7) % 3); // 2..4 : 1
  let speed = 1 + (((h >>> 11) % 9) - 4) * 0.02; // 0.92 .. 1.08
  if (traits.age === "old") speed -= 0.06;
  if (traits.age === "young") speed += 0.05;
  return { voice: `${main.id}(${w})+${partner.id}(1)`, speed: Math.round(speed * 100) / 100 };
}

/* ---------------------------------------------------------------- segments */

export interface Segment { text: string; speaker: { id: string; name: string } | null; quote?: boolean }
export interface Speaker { id: string; name: string }

const clean = (s: string) => s.replace(/\*\*?/g, "").replace(/\s+/g, " ").trim();

/** Split long narration into sentence groups so the first audio starts quickly. */
function chunk(text: string, max = 320): string[] {
  const sentences = text.match(/[^.!?…]+[.!?…]+["'”’)]*\s*|[^.!?…]+$/g) ?? [text];
  const out: string[] = [];
  let cur = "";
  for (const s of sentences) {
    if ((cur + s).length > max && cur) { out.push(cur.trim()); cur = ""; }
    cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

interface Part { kind: "n" | "q"; text: string; speaker: Speaker | null }

/**
 * Find quoted speech and who says it. A quote is attributed by
 * (1) the DM's own dialogue hints, (2) a name right after the quote ("..." Marta says),
 * (3) a name just before it (Marta leans in: "..."), (4) the previous speaker in the same paragraph.
 */
export function parseDialogue(text: string, npcs: Speaker[], hints: { speaker: string; first_words: string }[] = []): Part[][] {
  const names = npcs.flatMap((n) => {
    const first = n.name.split(/\s+/)[0]!;
    const forms = [n.name];
    if (first.length > 2 && !/^(the|old|young|ser|sir|lady|lord|brother|sister|mother|father|deacon|captain)$/i.test(first)) forms.push(first);
    return forms.map((f) => ({ form: f.toLowerCase(), npc: n }));
  }).sort((a, b) => b.form.length - a.form.length);

  const findName = (s: string, fromEnd: boolean): Speaker | null => {
    const low = s.toLowerCase();
    let best: { at: number; npc: Speaker } | null = null;
    for (const { form, npc } of names) {
      const re = new RegExp(`\\b${form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g");
      let m: RegExpExecArray | null;
      while ((m = re.exec(low))) {
        if (!best || (fromEnd ? m.index > best.at : m.index < best.at)) best = { at: m.index, npc };
      }
    }
    return best?.npc ?? null;
  };

  const hintFor = (quote: string): Speaker | null => {
    const q = quote.toLowerCase().replace(/[^a-z0-9 ]/g, "");
    for (const h of hints) {
      const fw = h.first_words.toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
      if (fw.length >= 3 && q.startsWith(fw.slice(0, 24))) return findName(h.speaker, false) ?? null;
    }
    return null;
  };

  return text.split(/\n{2,}/).map((para) => {
    const re = /["“]([^"”]{2,}?)["”]/g;
    let last = 0;
    let prevSpeaker: Speaker | null = null;
    let m: RegExpExecArray | null;
    const raw: { kind: "n" | "q"; text: string; start: number; end: number }[] = [];
    while ((m = re.exec(para))) {
      if (m.index > last) raw.push({ kind: "n", text: para.slice(last, m.index), start: last, end: m.index });
      raw.push({ kind: "q", text: m[1]!, start: m.index, end: m.index + m[0].length });
      last = m.index + m[0].length;
    }
    if (last < para.length) raw.push({ kind: "n", text: para.slice(last), start: last, end: para.length });
    return raw.map((p) => {
      if (p.kind === "n") return { kind: "n" as const, text: p.text, speaker: null };
      const after = para.slice(p.end, p.end + 70);
      const before = para.slice(Math.max(0, p.start - 140), p.start);
      const tagAfter = /^[,!?.\s—-]*/.test(after) ? findName(after.split(/[.!?]/)[0] ?? "", false) : null;
      const speaker: Speaker | null = hintFor(p.text) ?? tagAfter ?? findName(before.split(/["”]/).pop() ?? before, true) ?? prevSpeaker;
      prevSpeaker = speaker;
      return { kind: "q" as const, text: p.text, speaker };
    });
  });
}

/** Turn DM text into narrator and character lines for the voices. */
export function segmentNarration(text: string, npcs: Speaker[], hints: { speaker: string; first_words: string }[] = []): Segment[] {
  const out: Segment[] = [];
  for (const parts of parseDialogue(text, npcs, hints)) {
    for (const p of parts) {
      const t = clean(p.text);
      if (p.kind === "n") { if (t.replace(/[^a-z0-9]/gi, "").length > 1) for (const c of chunk(t)) out.push({ text: c, speaker: null }); }
      else if (t) for (const c of chunk(t)) out.push({ text: c, speaker: p.speaker, quote: true });
    }
  }
  // merge neighbours with the same voice to avoid choppy audio
  const merged: Segment[] = [];
  for (const s of out) {
    const prev = merged[merged.length - 1];
    if (prev && prev.speaker?.id === s.speaker?.id && !!prev.quote === !!s.quote && (prev.text.length + s.text.length) < 320) prev.text = `${prev.text} ${s.text}`;
    else merged.push({ ...s });
  }
  return merged;
}

/** A block of the story shown with one speaker's portrait: the DM (speaker null) or a character. */
export interface Block { speaker: Speaker | null; unknown?: boolean; parts: { kind: "n" | "q"; text: string }[] }

/**
 * Group the story for display. A paragraph without speech is the DM's. A paragraph with speech
 * goes to the character who speaks; the narration around their lines stays in their block, so
 * the text still reads as written. When a second character speaks in the same paragraph, a new
 * block starts at the narration right before their line.
 */
export function displayBlocks(text: string, npcs: Speaker[], hints: { speaker: string; first_words: string }[] = []): Block[] {
  const blocks: Block[] = [];
  const sentences = (t: string) => t.match(/[^.!?…]+[.!?…]+["'”’)]*\s*|[^.!?…]+$/g) ?? [t];
  const dm = (t: string) => {
    if (!t.trim()) return;
    const prev = blocks[blocks.length - 1];
    if (prev && !prev.speaker && !prev.unknown) prev.parts.push({ kind: "n", text: t });
    else blocks.push({ speaker: null, parts: [{ kind: "n", text: t }] });
  };
  const key = (sp: Speaker | null) => sp?.id ?? "?";

  for (const parts of parseDialogue(text, npcs, hints)) {
    if (!parts.some((p) => p.kind === "q")) {
      dm(parts.map((p) => p.text).join("").trim());
      // keep paragraphs apart
      if (blocks.length) blocks[blocks.length - 1]!.parts.push({ kind: "n", text: "\n\n" });
      continue;
    }
    let cur: Block | null = null;
    let pending = "";
    for (const p of parts) {
      if (p.kind === "n") { pending += p.text; continue; }
      if (!cur || key(cur.speaker) !== key(p.speaker)) {
        let lead = pending;
        // a short tag right after the previous speaker's line ("she says.") stays with them
        if (cur && lead.trim()) {
          const [tag, ...rest] = sentences(lead);
          if (tag && tag.trim().length <= 60) { cur.parts.push({ kind: "n", text: tag }); lead = rest.join(""); }
        }
        // scene-setting before someone speaks belongs to the DM; only the last sentence leads into their line
        const ss = sentences(lead).filter((x) => x.trim());
        if (ss.length > 1) { dm(ss.slice(0, -1).join("")); lead = ss[ss.length - 1]!; }
        cur = { speaker: p.speaker, unknown: !p.speaker, parts: lead.trim() ? [{ kind: "n", text: lead }] : [] };
        blocks.push(cur);
      } else if (pending) cur.parts.push({ kind: "n", text: pending });
      pending = "";
      cur.parts.push({ kind: "q", text: p.text });
    }
    if (cur && pending.trim()) {
      // after the last line: the tag stays, anything longer goes back to the DM
      const [tag, ...rest] = sentences(pending);
      if (tag && tag.trim().length <= 80) { cur.parts.push({ kind: "n", text: tag }); dm(rest.join("")); }
      else dm(pending);
    }
    if (blocks.length) {
      const lastB = blocks[blocks.length - 1]!;
      if (!lastB.speaker && !lastB.unknown) lastB.parts.push({ kind: "n", text: "\n\n" });
    }
  }
  for (const b of blocks) {
    b.parts = b.parts.filter((x) => x.text.trim() || x.text === "\n\n");
    while (b.parts.length && b.parts[b.parts.length - 1]!.text === "\n\n") b.parts.pop();
  }
  return blocks.filter((b) => b.parts.some((x) => x.text.trim()));
}

/* -------------------------------------------------------------- synthesis */

export class TtsError extends Error {}

const inflight = new Map<string, Promise<string>>();
const audioDir = () => path.join(env.DATA_DIR, "audio");

/** Returns the absolute file path of an mp3 for this line (cached). */
export async function synthesize(text: string, spec: VoiceSpec, userSpeed = 1): Promise<string> {
  const speed = Math.round(Math.min(2, Math.max(0.5, spec.speed * userSpeed)) * 100) / 100;
  const key = createHash("sha256").update(`kokoro|${spec.voice}|${speed}|${text}`).digest("hex");
  const [hit] = await db.select({ path: assets.path }).from(ttsCache).innerJoin(assets, eq(assets.id, ttsCache.assetId)).where(eq(ttsCache.hash, key));
  if (hit) {
    const abs = path.join(env.DATA_DIR, hit.path);
    try { await fs.access(abs); return abs; } catch { await db.delete(ttsCache).where(eq(ttsCache.hash, key)); }
  }
  const running = inflight.get(key);
  if (running) return running;
  const job = (async () => {
    let res: Response;
    try {
      res = await fetch(`${env.KOKORO_URL.replace(/\/$/, "")}/v1/audio/speech`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "kokoro", input: text, voice: spec.voice, speed, response_format: "mp3", stream: false }),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (e) {
      throw new TtsError(`The voice server (Kokoro) can't be reached: ${(e as Error).message}`);
    }
    if (!res.ok) throw new TtsError(`Kokoro answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 64) throw new TtsError("Kokoro returned empty audio.");
    await fs.mkdir(audioDir(), { recursive: true });
    const rel = path.join("audio", `${key}.mp3`);
    await fs.writeFile(path.join(env.DATA_DIR, rel), buf);
    const [a] = await db.insert(assets).values({ kind: "audio", path: rel, sha256: key, mime: "audio/mpeg", model: `kokoro:${spec.voice}` }).returning({ id: assets.id });
    await db.insert(ttsCache).values({ hash: key, assetId: a!.id }).onConflictDoNothing();
    return path.join(env.DATA_DIR, rel);
  })().finally(() => inflight.delete(key));
  inflight.set(key, job);
  return job;
}

export async function ttsStatus(): Promise<{ ok: boolean; voices: number; error?: string }> {
  try {
    const res = await fetch(`${env.KOKORO_URL.replace(/\/$/, "")}/v1/audio/voices`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return { ok: false, voices: 0, error: `HTTP ${res.status}` };
    const j = await res.json() as { voices?: unknown[] };
    return { ok: true, voices: j.voices?.length ?? 0 };
  } catch (e) {
    return { ok: false, voices: 0, error: (e as Error).message };
  }
}
