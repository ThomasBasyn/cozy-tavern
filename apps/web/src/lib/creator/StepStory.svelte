<script lang="ts">
  import { creator, pick } from "./state.svelte.ts";
  import { SUGGEST } from "./suggestions.ts";

  const o = $derived(creator.options!);
  const b = $derived(creator.build);
  const P = [
    ["traits", "Personality traits", SUGGEST.traits], ["ideals", "Ideals", SUGGEST.ideals],
    ["bonds", "Bonds", SUGGEST.bonds], ["flaws", "Flaws", SUGGEST.flaws],
  ] as const;
  const A = [
    ["age", "Age"], ["height", "Height"], ["weight", "Weight"], ["build", "Build"],
    ["eyes", "Eyes"], ["hair", "Hair"], ["skin", "Skin / scales / fur"],
  ] as const;
  function inspire(field: string, list: readonly string[]) { creator.build.personality[field] = pick([...list]); creator.touch(); }
</script>

<h2>Story & looks</h2>

<div class="grid2">
  <div>
    <label for="al">Alignment</label>
    <select id="al" bind:value={creator.build.alignment} onchange={() => creator.touch()}>
      <option value="">Unspecified</option>
      {#each o.alignments as a (a)}<option value={a}>{a}</option>{/each}
    </select>
  </div>
  <div>
    <label for="fa">Faith or philosophy</label>
    <input id="fa" bind:value={creator.build.faith} oninput={() => creator.touch()} placeholder="A god, a code, a grudge, nothing at all…" />
  </div>
</div>

<h3>Personality</h3>
{#each P as [key, label, list] (key)}
  <div class="lbl"><label for="p-{key}">{label}</label><button class="ghost xs" onclick={() => inspire(key, list)}>Inspire me</button></div>
  <textarea id="p-{key}" bind:value={creator.build.personality[key]} oninput={() => creator.touch()} rows="2"></textarea>
{/each}
<div class="grid2">
  <div><label for="mn">Mannerisms</label><input id="mn" bind:value={creator.build.personality.mannerisms} oninput={() => creator.touch()} placeholder="Taps the table twice before speaking" /></div>
  <div><label for="vo">Voice</label><input id="vo" bind:value={creator.build.personality.voice} oninput={() => creator.touch()} placeholder="Low, slow, a northern burr" /></div>
  <div><label for="fe">Fears</label><input id="fe" bind:value={creator.build.personality.fears} oninput={() => creator.touch()} /></div>
  <div><label for="go">Goals</label><input id="go" bind:value={creator.build.personality.goals} oninput={() => creator.touch()} /></div>
</div>
<div class="lbl"><label for="qu">Quirks</label><button class="ghost xs" onclick={() => { creator.build.personality.quirks = pick(SUGGEST.quirks); creator.touch(); }}>Inspire me</button></div>
<input id="qu" bind:value={creator.build.personality.quirks} oninput={() => creator.touch()} />

<h3>Appearance</h3>
<div class="grid3">
  {#each A as [key, label] (key)}
    <div><label for="a-{key}">{label}</label><input id="a-{key}" bind:value={creator.build.appearance[key]} oninput={() => creator.touch()} /></div>
  {/each}
</div>
<label for="dist">Distinguishing features</label>
<textarea id="dist" bind:value={creator.build.appearance.distinguishing} oninput={() => creator.touch()} rows="2" placeholder="Scars, tattoos, a missing finger, eyes that catch the light…"></textarea>
<label for="att">Clothing & style</label>
<textarea id="att" bind:value={creator.build.appearance.attire} oninput={() => creator.touch()} rows="2"></textarea>

<div class="lbl"><label for="tr">Trinket</label><button class="ghost xs" onclick={() => { creator.build.trinket = pick(SUGGEST.trinkets); creator.touch(); }}>Random trinket</button></div>
<input id="tr" bind:value={creator.build.trinket} oninput={() => creator.touch()} />

<h3>Backstory</h3>
<textarea id="bs" bind:value={creator.build.backstory} oninput={() => creator.touch()} rows="9" placeholder="Where you come from, what you lost, what you want. The DM reads this and will weave it into your story."></textarea>
<small class="faint">{b.backstory.length} / 6000</small>

<h3>Portrait description</h3>
<textarea bind:value={creator.build.portraitPrompt} oninput={() => creator.touch()} rows="3" placeholder="Used in phase 3 to paint your portrait: face, clothing, pose, mood."></textarea>

<style>
  .lbl { display: flex; justify-content: space-between; align-items: flex-end; gap: 0.5rem; }
  .lbl label { margin-bottom: 0.25rem; }
  button.xs { padding: 0.15rem 0.55rem; font-size: 0.7rem; margin-bottom: 0.25rem; }
  .grid3 { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 0 0.8rem; }
</style>
