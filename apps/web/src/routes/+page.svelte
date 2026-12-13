<script lang="ts">
  import { api, type Budget } from "#lib/api.ts";
  import { session } from "#lib/session.svelte.ts";
  import BudgetBar from "#lib/BudgetBar.svelte";

  let budget = $state<Budget | null>(null);
  let hasKey = $state(true);

  $effect(() => {
    api<Budget>("/api/budget").then((b) => (budget = b)).catch(() => {});
    api<{ hasKey: boolean }>("/api/settings").then((s) => (hasKey = s.hasKey)).catch(() => {});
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
  <h2>Characters</h2>
  <p class="faint">Coming in step 1d: the character creator.</p>
</div>

{#if budget}
  <div class="panel">
    <h2>Purse</h2>
    <BudgetBar {budget} />
  </div>
{/if}

<style>
  .hero { margin: 1rem 0 1.5rem; }
</style>
