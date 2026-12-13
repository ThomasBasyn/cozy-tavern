<script lang="ts">
  import { page } from "$app/state";
  import { api } from "#lib/api.ts";
  import { creator, type Build } from "#lib/creator/state.svelte.ts";
  import Creator from "#lib/creator/Creator.svelte";

  let ready = $state(false);
  let error = $state("");
  let loadedId = "";

  $effect(() => {
    const id = page.params.id!;
    if (id === loadedId || creator.id === id) { ready = true; return; }
    loadedId = id;
    ready = false;
    Promise.all([creator.loadOptions(), api<{ id: string; build: Build }>(`/api/characters/${id}`)])
      .then(([, r]) => { creator.reset(r.build, r.id); creator.step = "review"; ready = true; })
      .catch((e) => (error = e.message));
  });
</script>

<div class="row" style="justify-content: space-between">
  <h1 style="margin: 0">{creator.build.name || "Character"}</h1>
  <a href="/characters" class="faint">← All characters</a>
</div>
{#if error}<div class="msg error">{error}</div>{:else if ready}<div style="margin-top: 1rem"><Creator /></div>{:else}<p class="faint">Unrolling the scrolls…</p>{/if}
