<script lang="ts">
  import { api } from "#lib/api.ts";
  import CampaignCard from "#lib/campaign/CampaignCard.svelte";
  let list = $state<any[] | null>(null);
  let showDone = $state(false);
  let error = $state("");
  $effect(() => { api<any[]>("/api/campaigns").then((r) => (list = r)).catch((e) => (error = e.message)); });
  const open = $derived((list ?? []).filter((c) => c.status !== "finished"));
  const done = $derived((list ?? []).filter((c) => c.status === "finished"));
</script>

<div class="row" style="justify-content: space-between; margin-bottom: 1rem">
  <h1 style="margin: 0">Campaigns</h1>
  <a class="btn" href="/campaigns/new">New campaign</a>
</div>
{#if error}<p class="msg error">{error}</p>{/if}

{#if list === null}
  <p class="faint">Unrolling the maps…</p>
{:else if !list.length}
  <div class="panel empty">
    <h2>No tales yet</h2>
    <p class="muted">Pick a hero, describe the world you want, and the Dungeon Master builds the rest.</p>
    <a class="btn" href="/campaigns/new">Start your first campaign</a>
  </div>
{:else}
  <div class="list">{#each open as c (c.id)}<CampaignCard {c} />{/each}</div>
  {#if !open.length}<p class="faint">No running campaigns.</p>{/if}
  {#if done.length}
    <button class="ghost" style="margin-top: 1.2rem" onclick={() => (showDone = !showDone)}>{showDone ? "Hide" : "Show"} finished ({done.length})</button>
    {#if showDone}<div class="list" style="margin-top: 0.8rem">{#each done as c (c.id)}<CampaignCard {c} />{/each}</div>{/if}
  {/if}
{/if}

<style>
  .list { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 0.8rem; }
  @media (max-width: 400px) { .list { grid-template-columns: minmax(0, 1fr); } }
  .empty { text-align: center; padding: 2.5rem 1rem; }
</style>
