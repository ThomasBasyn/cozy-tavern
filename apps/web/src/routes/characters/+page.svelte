<script lang="ts">
  import { goto } from "$app/navigation";
  import { api } from "#lib/api.ts";
  import HeroCard from "#lib/hero/HeroCard.svelte";

  interface Tpl { id: string; name: string; summary: string; level: number; complete: boolean; updatedAt: string }
  interface HeroRow { id: string; name: string; level: number; className: string; classLabel: string; epithet: string; portrait?: string | null }
  let templates = $state<Tpl[] | null>(null);
  let heroes = $state<HeroRow[] | null>(null);
  let showArchived = $state(false);
  let error = $state("");

  const load = () => {
    api<Tpl[]>("/api/characters").then((r) => (templates = r)).catch((e) => (error = e.message));
    api<HeroRow[]>(`/api/heroes${showArchived ? "?archived=1" : ""}`).then((r) => (heroes = r)).catch((e) => (error = e.message));
  };
  $effect(() => { showArchived; load(); });

  async function create(t: Tpl) {
    try {
      const r = await api<{ heroId: string }>(`/api/characters/${t.id}/finalize`, { method: "POST" });
      goto(`/heroes/${r.heroId}`);
    } catch (e) { error = (e as Error).message; }
  }
  async function copy(id: string) { await api(`/api/characters/${id}/copy`, { method: "POST" }); load(); }
  async function remove(t: Tpl) {
    if (!confirm(`Delete the template ${t.name}? Heroes made from it are kept.`)) return;
    try { await api(`/api/characters/${t.id}`, { method: "DELETE" }); load(); } catch (e) { error = (e as Error).message; }
  }
</script>

<div class="row" style="justify-content: space-between">
  <h1 style="margin: 0">My characters</h1>
  <a class="btn" href="/characters/new">+ New template</a>
</div>
{#if error}<div class="msg error">{error}</div>{/if}

<div class="row sub">
  <h2>Heroes</h2>
  <label class="inline"><input type="checkbox" bind:checked={showArchived} /> show archived</label>
</div>
{#if heroes && heroes.length}
  <div class="cards">
    {#each heroes as h (h.id)}<HeroCard {...h} />{/each}
  </div>
{:else if heroes}
  <p class="faint">{showArchived ? "No archived heroes." : "No heroes yet. Finish a template below and press Create character."}</p>
{/if}

<div class="row sub"><h2>Templates</h2><span class="faint small">Build and tweak here. "Create character" turns a finished template into a hero; the template stays for reuse.</span></div>
{#if templates && !templates.length}
  <div class="panel"><p>No templates yet.</p><a class="btn" href="/characters/new">Create your first template</a></div>
{:else if templates}
  <div class="list">
    {#each templates as t (t.id)}
      <div class="panel tpl">
        <a href="/characters/{t.id}" class="name">{t.name}</a>
        <p class="muted">{t.summary.split(" · ").slice(1).join(" · ")}</p>
        <p class="faint small">{t.complete ? "Complete" : "Draft: some choices left"} · updated {new Date(t.updatedAt).toLocaleDateString()}</p>
        <div class="row">
          <button disabled={!t.complete} title={t.complete ? "" : "Finish the template first"} onclick={() => create(t)}>Create character</button>
          <a class="btn ghostlink" href="/characters/{t.id}">Edit</a>
          <button class="ghost" onclick={() => copy(t.id)}>Copy</button>
          <button class="danger" onclick={() => remove(t)}>Delete</button>
        </div>
      </div>
    {/each}
  </div>
{/if}

<style>
  .sub { justify-content: space-between; align-items: baseline; margin: 1.6rem 0 0.6rem; }
  .sub h2 { margin: 0; }
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 1rem; }
  .list { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 1rem; }
  .list .panel + .panel { margin-top: 0; }
  .name { font-family: var(--font-display); font-size: 1.15rem; color: var(--gold); text-decoration: none; }
  .small { font-size: 0.85rem; }
  label.inline { display: inline-flex; gap: 0.4rem; align-items: center; margin: 0; }
  label.inline input { width: auto; }
  .ghostlink { background: transparent; color: var(--gold); border-color: var(--line); }
</style>
