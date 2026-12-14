<script lang="ts">
  import { api, type Budget } from "#lib/api.ts";
  import { session } from "#lib/session.svelte.ts";
  import BudgetBar from "#lib/BudgetBar.svelte";
  import HeroCard from "#lib/hero/HeroCard.svelte";
  import CampaignCard from "#lib/campaign/CampaignCard.svelte";

  let budget = $state<Budget | null>(null);
  let hasKey = $state(true);
  let chars = $state<{ id: string; name: string; summary: string; complete: boolean }[]>([]);
  let campaigns = $state<any[]>([]);
  let heroes = $state<{ id: string; name: string; level: number; className: string; classLabel: string; epithet: string; portrait?: string | null }[]>([]);

  $effect(() => {
    api<Budget>("/api/budget").then((b) => (budget = b)).catch(() => {});
    api<{ hasKey: boolean }>("/api/settings").then((s) => (hasKey = s.hasKey)).catch(() => {});
    api<typeof chars>("/api/characters").then((r) => (chars = r)).catch(() => {});
    api<typeof heroes>("/api/heroes").then((r) => (heroes = r)).catch(() => {});
    api<any[]>("/api/campaigns").then((r) => (campaigns = r.filter((c) => c.status !== "finished"))).catch(() => {});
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
  <div class="row" style="justify-content: space-between"><h2 style="margin: 0">Campaigns</h2><a href="/campaigns">All campaigns →</a></div>
  {#if campaigns.length}
    <div class="camps">{#each campaigns.slice(0, 3) as c (c.id)}<CampaignCard {c} />{/each}</div>
    <a class="btn" style="margin-top: 0.9rem" href="/campaigns/new">New campaign</a>
  {:else}
    <p class="faint" style="margin-top: 0.6rem">{heroes.length ? "Your heroes are waiting by the fire. Start a tale!" : "Create a hero first, then start a campaign."}</p>
    {#if heroes.length}<a class="btn" href="/campaigns/new">New campaign</a>{/if}
  {/if}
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
  .camps { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.6rem; margin-top: 0.8rem; }
  .herocards { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 0.8rem; margin-top: 0.8rem; }
</style>
