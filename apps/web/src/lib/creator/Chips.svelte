<script lang="ts">
  /** Multi-select chips with a maximum. */
  interface Item { index: string; name: string; note?: string; disabled?: boolean }
  // No fallback value on purpose: Svelte 5 forbids bind:selected={undefined} on a prop with a fallback,
  // and a choice that hasn't been made yet is undefined in the build.
  let { items, selected = $bindable(), max, onchange }: { items: Item[]; selected: string[] | undefined; max: number; onchange?: () => void } = $props();
  const sel = $derived(selected ?? []);

  function toggle(i: Item) {
    if (i.disabled) return;
    if (sel.includes(i.index)) selected = sel.filter((x) => x !== i.index);
    else if (max === 1) selected = [i.index];
    else if (sel.length < max) selected = [...sel, i.index];
    else return;
    onchange?.();
  }
</script>

<div class="chips">
  {#each items as i (i.index)}
    <button type="button" class="chip" class:on={sel.includes(i.index)} class:off={i.disabled || (!sel.includes(i.index) && sel.length >= max && max > 1)}
      onclick={() => toggle(i)} title={i.note ?? ""}>
      {i.name}{#if i.note}<small> · {i.note}</small>{/if}
    </button>
  {/each}
</div>
<small class="faint">{sel.length} / {max} chosen</small>

<style>
  .chips { display: flex; flex-wrap: wrap; gap: 0.4rem; margin: 0.4rem 0 0.2rem; }
  .chip {
    font-family: var(--font-body); font-weight: 400; letter-spacing: 0; font-size: 0.95rem;
    background: #120d0a; color: var(--ink-dim); border: 1px solid var(--line); border-radius: 99px; padding: 0.3rem 0.75rem;
  }
  .chip.on { background: linear-gradient(180deg, #e6c47c, #b58c45); color: #1b130c; border-color: #f0d49a; }
  .chip.off { opacity: 0.45; }
  .chip small { opacity: 0.75; }
</style>
