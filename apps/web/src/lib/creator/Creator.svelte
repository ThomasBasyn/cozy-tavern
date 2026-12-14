<script lang="ts">
  import { goto } from "$app/navigation";
  import { tick } from "svelte";
  import { creator, STEPS as ALL_STEPS, LEVELUP_STEPS } from "./state.svelte.ts";

  /** Called after a successful level-up (level-up mode only). */
  let { onLevelUp }: { onLevelUp?: (hpGain: number) => void } = $props();
  const STEPS = $derived(creator.mode === "levelup" ? ALL_STEPS.filter((s) => LEVELUP_STEPS.includes(s.key)) : [...ALL_STEPS]);
  import { api } from "../api.ts";
  import SheetView from "./SheetView.svelte";
  import StepConcept from "./StepConcept.svelte";
  import StepSpecies from "./StepSpecies.svelte";
  import StepClass from "./StepClass.svelte";
  import StepBackground from "./StepBackground.svelte";
  import StepAbilities from "./StepAbilities.svelte";
  import StepSkills from "./StepSkills.svelte";
  import StepSpells from "./StepSpells.svelte";
  import StepEquipment from "./StepEquipment.svelte";
  import StepStory from "./StepStory.svelte";

  let sheetOpen = $state(false);
  let saved = $state("");
  const idx = $derived(STEPS.findIndex((s) => s.key === creator.step));
  const issueCount = (step: string) => (creator.sheet?.issues ?? []).filter((i) => i.step === step).length;

  async function go(step: string) {
    creator.step = step;
    window.scrollTo({ top: 0, behavior: "smooth" });
    await tick();
    document.querySelector(".step.active")?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
  }
  async function createHero() {
    const id = creator.dirty || !creator.id ? await creator.save() : creator.id;
    if (!id) return;
    try {
      const r = await api<{ heroId: string }>(`/api/characters/${id}/finalize`, { method: "POST" });
      goto(`/heroes/${r.heroId}`);
    } catch (e) { creator.error = (e as Error).message; }
  }

  async function levelUp() {
    creator.busy = true; creator.error = "";
    try {
      const r = await api<{ hpGain: number }>(`/api/heroes/${creator.heroId}/level-up`, { method: "POST", json: { build: $state.snapshot(creator.build) } });
      onLevelUp?.(r.hpGain);
    } catch (e) { creator.error = (e as Error).message; } finally { creator.busy = false; }
  }

  async function save() {
    const wasNew = !creator.id;
    const id = await creator.save();
    if (!id) return;
    saved = creator.sheet?.complete ? "Saved. Your character is ready to adventure." : "Saved as draft. Fix the remaining items to make it ready.";
    if (wasNew) goto(`/characters/${id}`, { replaceState: true });
  }
</script>

<div class="creator">
  <nav class="steps">
    {#each STEPS as s, i (s.key)}
      <button class="step" class:active={creator.step === s.key} onclick={() => go(s.key)}>
        <span class="n">{i + 1}</span>{s.label}{#if issueCount(s.key)}<span class="dot" title="{issueCount(s.key)} to do">{issueCount(s.key)}</span>{/if}
      </button>
    {/each}
  </nav>

  <div class="body">
    <section class="panel main">
      {#if creator.step === "concept"}<StepConcept />
      {:else if creator.step === "species"}<StepSpecies />
      {:else if creator.step === "class"}<StepClass />
      {:else if creator.step === "background"}<StepBackground />
      {:else if creator.step === "abilities"}<StepAbilities />
      {:else if creator.step === "skills"}<StepSkills />
      {:else if creator.step === "spells"}<StepSpells />
      {:else if creator.step === "equipment"}<StepEquipment />
      {:else if creator.step === "story"}<StepStory />
      {:else}
        <h2>Review</h2>
        {#if creator.sheet}
          {#if creator.sheet.issues.length}
            <div class="msg warn">
              <strong>Still to do ({creator.sheet.issues.length}):</strong>
              <ul>{#each creator.sheet.issues as i, n (n)}<li><button class="link" onclick={() => go(i.step === "languages" ? "skills" : i.step)}>{i.message}</button></li>{/each}</ul>
              <button class="ghost" onclick={() => creator.autocomplete()} disabled={creator.busy}>Fill these in for me</button>
            </div>
          {:else if creator.mode === "levelup"}
            <div class="msg ok">Everything checks out for level {creator.build.level}.
              <div class="row" style="margin-top: 0.6rem">
                <button onclick={levelUp} disabled={creator.busy}>{creator.busy ? "Levelling up…" : `Become level ${creator.build.level}`}</button>
                <span class="small">This can't be undone.</span>
              </div>
            </div>
          {:else}
            <div class="msg ok">Everything checks out. This character follows the SRD 5.2 rules.
              <div class="row" style="margin-top: 0.6rem">
                <button onclick={createHero} disabled={creator.busy}>Create character</button>
                <span class="small">Turns this template into a playable hero. The template stays for reuse.</span>
              </div>
            </div>
          {/if}
          <div style="margin-top: 1rem"><SheetView sheet={creator.sheet} full /></div>
        {/if}
      {/if}

      {#if creator.locked.length}<div class="msg warn">When you level up you can't change {creator.locked.join(", ")}. Those keep their old value.</div>{/if}
      {#if creator.error}<div class="msg error">{creator.error}</div>{/if}
      {#if saved}<div class="msg ok">{saved}</div>{/if}

      <div class="nav row">
        <button class="ghost" disabled={idx === 0} onclick={() => go(STEPS[idx - 1]!.key)}>Back</button>
        {#if idx < STEPS.length - 1}<button class="ghost" onclick={() => go(STEPS[idx + 1]!.key)}>Next</button>{/if}
        <span style="flex: 1"></span>
        {#if creator.mode === "levelup"}
          {#if idx < STEPS.length - 1}<button onclick={() => go("review")}>Review</button>{/if}
        {:else}
        <button onclick={save} disabled={creator.busy || !creator.build.name?.trim()}>{creator.id ? "Save changes" : "Save character"}</button>
        {/if}
      </div>
    </section>

    <aside class="side" class:open={sheetOpen}>
      <div class="panel">
        <div class="row" style="justify-content: space-between"><h3 style="margin: 0">Character sheet</h3>
          <button class="ghost xs mobile-only" onclick={() => (sheetOpen = false)}>Close</button></div>
        {#if creator.sheet}
          <SheetView sheet={creator.sheet} full={sheetOpen} />
          <p class="faint small">{creator.sheet.issues.length ? `${creator.sheet.issues.length} choices left` : "Complete ✓"}</p>
        {:else}<p class="faint">Make some choices to see your sheet.</p>{/if}
      </div>
    </aside>
  </div>

  {#if creator.sheet}
    <button class="sheet-bar mobile-only" onclick={() => (sheetOpen = true)}>
      HP {creator.sheet.hp.max} · AC {creator.sheet.ac.value} · {creator.sheet.issues.length ? `${creator.sheet.issues.length} left` : "complete ✓"} <span>Sheet ▴</span>
    </button>
  {/if}
</div>

<style>
  .steps { display: flex; gap: 0.3rem; overflow-x: auto; padding-bottom: 0.5rem; margin-bottom: 0.8rem; scrollbar-width: thin; }
  .step {
    flex: 0 0 auto; background: transparent; color: var(--ink-dim); border: 1px solid var(--line); font-size: 0.75rem; padding: 0.4rem 0.7rem; position: relative;
  }
  .step.active { color: #1b130c; background: linear-gradient(180deg, #e6c47c, #b58c45); border-color: #f0d49a; }
  .step .n { opacity: 0.6; margin-right: 0.15rem; }
  .dot { position: absolute; top: -6px; right: -6px; background: var(--red); color: white; border-radius: 99px; font-size: 0.6rem; min-width: 1rem; height: 1rem; display: grid; place-items: center; padding: 0 0.2rem; font-family: var(--font-body); }
  .body { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 1rem; align-items: start; }
  .side { position: sticky; top: 4.5rem; max-height: calc(100vh - 5rem); overflow: auto; }
  .nav { margin-top: 1.6rem; padding-top: 1rem; border-top: 1px solid var(--line); }
  .small { font-size: 0.85rem; margin-top: 0.6rem; }
  button.xs { padding: 0.15rem 0.5rem; font-size: 0.7rem; }
  button.link { background: none; border: none; color: inherit; padding: 0; font: inherit; text-decoration: underline; text-align: left; letter-spacing: 0; font-weight: 400; }
  ul { margin: 0.4rem 0 0.6rem; padding-left: 1.2rem; }
  .mobile-only { display: none; }
  @media (max-width: 900px) {
    .body { grid-template-columns: 1fr; }
    .side { display: none; position: fixed; inset: 0; top: auto; max-height: 85vh; z-index: 30; padding: 0.5rem; background: #000a; }
    .side.open { display: block; }
    .side .panel { max-height: 82vh; overflow: auto; }
    .mobile-only { display: inline-flex; }
    .sheet-bar {
      position: fixed; left: 0.6rem; right: 0.6rem; bottom: calc(0.6rem + env(safe-area-inset-bottom)); z-index: 20;
      justify-content: space-between; font-size: 0.8rem; box-shadow: 0 8px 30px #000a;
    }
    .creator { padding-bottom: 4rem; }
  }
</style>
