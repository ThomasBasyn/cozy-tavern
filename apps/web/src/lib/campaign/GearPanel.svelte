<script lang="ts">
  import { untrack } from "svelte";
  import { api } from "#lib/api.ts";
  import Equipment from "#lib/hero/Equipment.svelte";
  import type { Hero } from "#lib/hero/types.ts";

  /** The hero's equipment and pack, usable during play. `onChange` refreshes the rest of the screen. */
  let { heroId, busy, onChange }: { heroId: string; busy: boolean; onChange: () => void } = $props();
  let hero = $state<Hero | null>(null);
  let error = $state("");
  let first = true;

  $effect(() => {
    heroId;
    api<Hero>(`/api/heroes/${heroId}`).then((h) => { first = true; hero = h; }).catch((e) => (error = e.message));
  });
  // after every equip/unequip: update AC, attacks etc. in the other tabs
  $effect(() => {
    hero?.state;
    if (first) { first = false; return; }
    untrack(onChange);
  });
</script>

{#if error}<p class="msg error">{error}</p>
{:else if !hero}<p class="faint">Opening your pack…</p>
{:else}
  {#if busy}<p class="msg warn small">The DM is busy. You can change gear once this turn is done.</p>{/if}
  <div class="gear" class:locked={busy}><Equipment bind:hero={hero} /></div>
  <p class="faint small">Drag items onto a slot, or tap an item for details. The DM sees what you wear and hold from your next turn.</p>
{/if}

<style>
  .small { font-size: 0.85rem; }
  .locked { pointer-events: none; opacity: 0.55; }
  .gear { container-type: inline-size; }
</style>
