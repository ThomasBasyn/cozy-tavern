<script lang="ts">
  import { api, type Budget } from "#lib/api.ts";
  import { session } from "#lib/session.svelte.ts";
  import BudgetBar from "#lib/BudgetBar.svelte";

  let budget = $state<Budget | null>(null);
  let hasKey = $state(true);
  let chars = $state<{ id: string; name: string; summary: string; complete: boolean }[]>([]);

  $effect(() => {
    api<Budget>("/api/budget").then((b) => (budget = b)).catch(() => {});
    api<{ hasKey: boolean }>("/api/settings").then((s) => (hasKey = s.hasKey)).catch(() => {});
    api<typeof chars>("/api/characters").then((r) => (chars = r)).catch(() => {});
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
  <div class="row" style="justify-content: space-between"><h2 style="margin: 0">Characters</h2><a class="btn" href="/characters/new">New character</a></div>
  {#if chars.length}
    <ul class="chars">{#each chars.slice(0, 5) as c (c.id)}<li><a href="/characters/{c.id}">{c.name}</a> <span class="faint">· {c.summary.split(" · ").slice(1).join(" · ")}{c.complete ? "" : " · draft"}</span></li>{/each}</ul>
    <a href="/characters">All characters →</a>
  {:else}
    <p class="faint" style="margin-top: 0.6rem">No heroes yet. Create one to start your first adventure.</p>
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
  .chars { list-style: none; padding: 0; margin: 0.8rem 0; }
  .chars li { padding: 0.25rem 0; border-bottom: 1px solid #4a3a2844; }
</style>
