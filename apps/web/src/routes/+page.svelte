<script lang="ts">
  import { api, type Budget } from "#lib/api.ts";
  import { session } from "#lib/session.svelte.ts";
  import BudgetBar from "#lib/BudgetBar.svelte";
  import HeroCard from "#lib/hero/HeroCard.svelte";

  let budget = $state<Budget | null>(null);
  let hasKey = $state(true);
  let chars = $state<{ id: string; name: string; summary: string; complete: boolean }[]>([]);
  let heroes = $state<{ id: string; name: string; level: number; className: string; classLabel: string; epithet: string }[]>([]);

  $effect(() => {
    api<Budget>("/api/budget").then((b) => (budget = b)).catch(() => {});
    api<{ hasKey: boolean }>("/api/settings").then((s) => (hasKey = s.hasKey)).catch(() => {});
    api<typeof chars>("/api/characters").then((r) => (chars = r)).catch(() => {});
    api<typeof heroes>("/api/heroes").then((r) => (heroes = r)).catch(() => {});
  });
</script>

<section class="hero">
  <h1>Welcome back, {session.user?.displayName}</h1>
  <p class="muted"><em>The hearth crackles. The tavern keeper polishes a mug and nods at an empty table by the fire.</em></p>
</section>

{#if !hasKey}
  <div class="panel">
    <h2>One thing first</h2>
    <p>Add your OpenRouter API key so the Dungeon Master can speak.</p>
    <a class="btn" href="/settings">Open Settings</a>
  </div>
{/if}

<div class="panel">
  <h2>Campaigns</h2>
  <p class="faint">Coming in step 1e: create a campaign from a prompt and start playing.</p>
</div>

<div class="panel">
  <div class="row" style="justify-content: space-between"><h2 style="margin: 0">Heroes</h2><a href="/characters">All characters →</a></div>
  {#if heroes.length}
    <div class="herocards">{#each heroes.slice(0, 4) as h (h.id)}<HeroCard {...h} />{/each}</div>
  {:else}
    <p class="faint" style="margin-top: 0.6rem">No heroes yet. {chars.length ? "Finish a template and press Create character." : "Start with a template."}</p>
    <a class="btn" href={chars.length ? "/characters" : "/characters/new"}>{chars.length ? "Go to templates" : "New template"}</a>
  {/if}
</div>

{#if budget}
  <div class="panel">
    <h2>Purse</h2>
    <BudgetBar {budget} />
  </div>
{/if}

<style>
  .hero { margin: 1rem 0 1.5rem; }
  .herocards { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 0.8rem; margin-top: 0.8rem; }
</style>
