<script lang="ts">
  import { api } from "#lib/api.ts";

  interface Row { id: string; name: string; summary: string; level: number; complete: boolean; updatedAt: string }
  let rows = $state<Row[] | null>(null);
  let error = $state("");
  const load = () => api<Row[]>("/api/characters").then((r) => (rows = r)).catch((e) => (error = e.message));
  $effect(() => { load(); });

  async function copy(id: string) { await api(`/api/characters/${id}/copy`, { method: "POST" }); load(); }
  async function remove(r: Row) {
    if (!confirm(`Delete ${r.name}? This can't be undone.`)) return;
    try { await api(`/api/characters/${r.id}`, { method: "DELETE" }); load(); } catch (e) { error = (e as Error).message; }
  }
</script>

<div class="row" style="justify-content: space-between">
  <h1 style="margin: 0">Characters</h1>
  <a class="btn" href="/characters/new">New character</a>
</div>
{#if error}<div class="msg error">{error}</div>{/if}

{#if rows && !rows.length}
  <div class="panel" style="margin-top: 1rem">
    <p>No heroes yet. The tavern is quiet.</p>
    <a class="btn" href="/characters/new">Create your first character</a>
  </div>
{:else if rows}
  <div class="list">
    {#each rows as r (r.id)}
      <div class="panel char">
        <a href="/characters/{r.id}" class="name">{r.name}</a>
        <p class="muted">{r.summary.split(" · ").slice(1).join(" · ")}</p>
        <p class="faint small">{r.complete ? "Ready to adventure" : "Draft: some choices left"} · updated {new Date(r.updatedAt).toLocaleDateString()}</p>
        <div class="row">
          <a class="btn" href="/characters/{r.id}">Open</a>
          <button class="ghost" onclick={() => copy(r.id)}>Copy</button>
          <button class="danger" onclick={() => remove(r)}>Delete</button>
        </div>
      </div>
    {/each}
  </div>
{/if}

<style>
  .list { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 1rem; margin-top: 1rem; }
  .list .panel + .panel { margin-top: 0; }
  .name { font-family: var(--font-display); font-size: 1.2rem; color: var(--gold); text-decoration: none; }
  .small { font-size: 0.85rem; }
</style>
