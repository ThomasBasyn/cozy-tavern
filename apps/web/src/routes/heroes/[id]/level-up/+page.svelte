<script lang="ts">
  import { page } from "$app/state";
  import { api } from "#lib/api.ts";
  import { creator, type Build, type Sheet } from "#lib/creator/state.svelte.ts";
  import Creator from "#lib/creator/Creator.svelte";

  interface Status { canLevel: boolean; nextLevel: number; reason: string; xp: number; xpNext: number | null; pending: number }
  let status = $state<Status | null>(null);
  let ready = $state(false);
  let error = $state("");
  let done = $state<{ level: number; hpGain: number } | null>(null);
  const id = $derived(page.params.id!);
  const back = $derived(page.url.searchParams.get("back") || `/heroes/${id}`);
  const backLabel = $derived(back.startsWith("/campaigns/") ? "Back to the adventure" : "Back to your hero");

  $effect(() => {
    id;
    ready = false; done = null; error = "";
    Promise.all([creator.loadOptions(), api<{ status: Status; build?: Build; sheet?: Sheet }>(`/api/heroes/${id}/level-up`)])
      .then(([, r]) => {
        status = r.status;
        if (r.status.canLevel && r.build && r.sheet) creator.startLevelUp(id, r.build, r.sheet);
        ready = true;
      })
      .catch((e) => (error = e.message));
  });

  function finished(hpGain: number) {
    done = { level: creator.build.level, hpGain };
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
</script>

<div class="row" style="justify-content: space-between">
  <h1 style="margin: 0">Level up{creator.build.name && creator.mode === "levelup" ? `: ${creator.build.name}` : ""}</h1>
  <a href={back} class="faint">← {backLabel}</a>
</div>

{#if error}
  <div class="msg error">{error}</div>
{:else if !ready}
  <p class="faint">Counting the scars and lessons…</p>
{:else if done}
  <div class="panel done">
    <div class="burst">✦</div>
    <h2>Level {done.level}!</h2>
    <p>{creator.build.name} grows stronger: +{done.hpGain} maximum hit points{creator.sheet?.features?.length ? " and new abilities" : ""}.</p>
    <a class="btn" href={back}>{backLabel}</a>
  </div>
{:else if status && !status.canLevel}
  <div class="panel"><p>{status.reason}</p><a class="btn" href={back}>{backLabel}</a></div>
{:else}
  {#if status?.reason}<p class="muted" style="margin-top: 0.6rem">{status.reason} Pick what's new at level {status.nextLevel}; everything else about your hero stays the same.</p>{/if}
  <div style="margin-top: 1rem"><Creator onLevelUp={finished} /></div>
{/if}

<style>
  .done { text-align: center; padding: 2.5rem 1rem; margin-top: 1rem; }
  .burst { font-size: 3rem; color: var(--gold); animation: glow 1.6s ease-in-out infinite; }
  @keyframes glow { 50% { text-shadow: 0 0 24px #f0d68a; transform: scale(1.1); } }
</style>
