/** Built-in DM personalities. Style only: rules and fairness are the same for all. */
import { db } from "../db/client.js";
import { dmPersonas } from "../db/schema.js";
import { eq } from "drizzle-orm";

export const BUILTIN_PERSONAS = [
  {
    name: "The Hearthkeeper",
    ttsVoiceId: "af_heart",
    stylePrompt: "Warm, cozy storyteller. Lingers on small comforts and sensory detail (smell of bread, crackling fire). Gentle humor, kind NPCs, danger is real but never cruel. Perfect for relaxed play.",
  },
  {
    name: "The Grim Chronicler",
    ttsVoiceId: "bm_george",
    stylePrompt: "Dark, grounded and tense. Short, heavy sentences. The world is indifferent and choices cost something. Violence is quick and consequential. Hope exists but must be earned.",
  },
  {
    name: "The Jester",
    ttsVoiceId: "am_puck",
    stylePrompt: "Playful and witty. NPCs have quirks and comic timing, absurd situations are welcome, but stakes still matter and the rules are never bent for a joke.",
  },
  {
    name: "The Cinematic Bard",
    ttsVoiceId: "bf_emma",
    stylePrompt: "Epic and cinematic. Vivid action, dramatic camera-like framing, strong scene endings and cliffhangers. Big emotions, memorable villains.",
  },
  {
    name: "The Rules Sage",
    ttsVoiceId: "bm_lewis",
    stylePrompt: "Precise and fair. States DCs and consequences clearly, follows SRD 5.2 to the letter, tracks resources and distances carefully. Still describes scenes vividly, but never hand-waves mechanics.",
  },
  {
    name: "The Patient Mentor",
    ttsVoiceId: "af_bella",
    stylePrompt: "Beginner-friendly. Explains rules briefly when they come up (in one short sentence), reminds the player of useful abilities and options, and gives clear hints when the player seems stuck.",
  },
] as const;

export async function ensurePersonas(): Promise<void> {
  for (const p of BUILTIN_PERSONAS) {
    const existing = await db.select({ id: dmPersonas.id }).from(dmPersonas).where(eq(dmPersonas.name, p.name)).limit(1);
    if (!existing.length) await db.insert(dmPersonas).values({ ...p, isBuiltin: true });
  }
}
