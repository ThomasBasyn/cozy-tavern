<script lang="ts">
  import { creator } from "#lib/creator/state.svelte.ts";
  import Creator from "#lib/creator/Creator.svelte";

  let ready = $state(false);
  $effect(() => {
    creator.loadOptions().then(() => { creator.reset(); ready = true; });
  });
</script>

<h1>New character</h1>
{#if ready}<Creator />{:else}<p class="faint">Unrolling the scrolls…</p>{/if}
