<script lang="ts">
  import { creator } from "./state.svelte.ts";
  let idea = $state("");
  let note = $state("");

  async function generate(surprise = false) {
    if (creator.build.name && !confirm("Replace your current choices with an AI-generated character?")) return;
    note = "";
    const cost = await creator.quick(surprise ? "" : idea);
    if (cost !== null) note = `Done (cost ${cost < 0.0001 ? "<$0.0001" : "$" + cost.toFixed(4)}). Everything below can still be changed.`;
  }
</script>

<h2>Who are you?</h2>
<div class="grid2">
  <div>
    <label for="nm">Name</label>
    <input id="nm" bind:value={creator.build.name} oninput={() => creator.touch()} placeholder="e.g. Maren Ashgrove" />
  </div>
  <div>
    <label for="pr">Pronouns <span class="faint">(optional)</span></label>
    <input id="pr" bind:value={creator.build.pronouns} oninput={() => creator.touch()} placeholder="she/her, he/him, they/them…" />
  </div>
</div>
<label for="lv">Starting level: <strong>{creator.build.level}</strong></label>
<input id="lv" type="range" min="1" max="20" bind:value={creator.build.level} oninput={() => creator.touch()} />
<p class="faint small">Level 1 is the classic start. Higher levels unlock subclass, feats and more spells, and you choose all of them.</p>

<div class="quick">
  <h3>Quick character with AI</h3>
  <p class="faint small">Describe an idea in one sentence. The AI picks species, class, background and abilities and writes a personality, look and backstory. Then you fine-tune everything.</p>
  <textarea bind:value={idea} maxlength="600" placeholder="A retired lighthouse keeper who hears the sea whisper secrets, now hunting the smugglers who drowned her brother"></textarea>
  <div class="row" style="margin-top: 0.6rem">
    <button onclick={() => generate(false)} disabled={creator.busy || !idea.trim()}>{creator.busy ? "Imagining…" : "Generate"}</button>
    <button class="ghost" onclick={() => generate(true)} disabled={creator.busy}>Surprise me</button>
  </div>
  {#if note}<div class="msg ok">{note}</div>{/if}
</div>

<div class="row" style="margin-top: 1rem">
  <button class="ghost" onclick={() => creator.autocomplete()} disabled={creator.busy}>Fill in what's missing</button>
  <span class="faint small">Keeps everything you chose, fills the rest with sensible defaults.</span>
</div>

<style>
  .quick { margin-top: 1.4rem; padding: 1rem; border: 1px dashed var(--gold-dim); border-radius: 10px; background: #d8b46a08; }
  .small { font-size: 0.9rem; }
</style>
