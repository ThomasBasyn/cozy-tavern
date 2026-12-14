import { describe, it, expect } from "vitest";
process.env.DATABASE_URL ??= "postgres://x@localhost/x";
process.env.SESSION_SECRET ??= "x".repeat(64);
process.env.ENCRYPTION_KEY ??= "0".repeat(64);
const { segmentNarration, displayBlocks, pickVoice, parseSpec, formatSpec, guessTraits } = await import("../src/ai/voice.js");

const npcs = [{ id: "m", name: "Marta Quill" }, { id: "p", name: "Pip the courier" }, { id: "h", name: "Ser Hollis" }];

describe("narration segments", () => {
  it("splits narrator and character lines and attributes speakers", () => {
    const text = `Rain lashes the windows. Marta leans over the bar. "You look half-drowned, love," she says. "Sit by the fire."\n\nThe door bangs open. "Please, someone help!" Pip cries, clutching a letter.\n\n"Nobody moves," Ser Hollis growls.`;
    const segs = segmentNarration(text, npcs);
    const lines = segs.map((s) => [s.speaker?.name ?? (s.quote ? "?" : "N"), s.text]);
    expect(lines[0]![0]).toBe("N");
    expect(lines.find((l) => l[1].startsWith("You look"))![0]).toBe("Marta Quill");
    expect(lines.find((l) => l[1].startsWith("Sit by"))![0]).toBe("Marta Quill");
    expect(lines.find((l) => l[1].startsWith("Please"))![0]).toBe("Pip the courier");
    expect(lines.find((l) => l[1].startsWith("Nobody"))![0]).toBe("Ser Hollis");
    expect(segs.every((s) => !s.text.includes('"'))).toBe(true);
  });

  it("uses the DM's dialogue hints first and marks unknown speakers", () => {
    const segs = segmentNarration(`A voice from the dark: "Turn back."`, npcs, [{ speaker: "Ser Hollis", first_words: "Turn back" }]);
    expect(segs.find((s) => s.quote)!.speaker?.name).toBe("Ser Hollis");
    const unknown = segmentNarration(`A voice from the dark: "Turn back."`, npcs);
    expect(unknown.find((s) => s.quote)!.speaker).toBeNull();
  });

  it("strips markdown and splits long narration into short pieces", () => {
    const long = Array.from({ length: 12 }, (_, i) => `This is **sentence** number ${i} of a long description.`).join(" ");
    const segs = segmentNarration(long, npcs);
    expect(segs.length).toBeGreaterThan(1);
    expect(segs.every((s) => s.text.length <= 340 && !s.text.includes("*"))).toBe(true);
  });
});

describe("display blocks", () => {
  it("gives scene-setting to the DM and each speaker their own block", () => {
    const text = `Rain lashes the windows. Marta leans over the bar. "You look half-drowned," she says.\n\nThe door bangs open. "Please, help!" Pip cries. The fire gutters.\n\nThe room falls quiet.`;
    const b = displayBlocks(text, npcs);
    expect(b.map((x) => x.speaker?.name ?? "DM")).toEqual(["DM", "Marta Quill", "Pip the courier", "DM"]);
    expect(b[0]!.parts.map((p) => p.text).join("")).toContain("Rain lashes");
    expect(b[1]!.parts.some((p) => p.kind === "q" && p.text.startsWith("You look"))).toBe(true);
    expect(b[3]!.parts.map((p) => p.text).join("")).toContain("The fire gutters.");
    expect(b[3]!.parts.map((p) => p.text).join("")).toContain("The room falls quiet.");
  });
});

describe("voices", () => {
  it("are deterministic, distinct and respect gender", () => {
    const a = pickVoice({ gender: "female", age: "old", timbre: "warm" }, "c1:Marta");
    expect(pickVoice({ gender: "female", age: "old", timbre: "warm" }, "c1:Marta")).toEqual(a);
    expect(a.voice).toMatch(/^[ab]f_/);
    expect(a.speed).toBeLessThan(1.03);
    const set = new Set(Array.from({ length: 40 }, (_, i) => formatSpec(pickVoice({ gender: "male" }, `c1:npc${i}`))));
    expect(set.size).toBeGreaterThan(30);
    expect(parseSpec(formatSpec(a))).toEqual(a);
    expect(parseSpec("rm -rf /@1")).toBeNull();
  });

  it("guesses traits from descriptions", () => {
    expect(guessTraits("A broad, gruff old blacksmith; he never smiles").gender).toBe("male");
    expect(guessTraits("A gentle young priestess, she hums while she works")).toMatchObject({ gender: "female", age: "young" });
  });
});

describe("gender from the story", () => {
  it("reads pronouns around a character's name", async () => {
    const { genderFromStory } = await import("../src/ai/voice.js");
    const turns = [
      `Halda Kreel appears in the smithy mouth, wiping her hands. "Toll riders," she says, flat.`,
      `Halda spits into the forge. She doesn't look at you.`,
      `Colm Voss hauls the chain. His shoulders burn.`,
    ];
    expect(genderFromStory("Halda Kreel", turns)).toMatchObject({ gender: "female" });
    expect(genderFromStory("Halda Kreel", turns).strength).toBeGreaterThanOrEqual(2);
    expect(genderFromStory("Colm Voss", turns).gender).toBe("male");
    expect(genderFromStory("Deacon Wren", turns).gender).toBeUndefined();
  });
});
