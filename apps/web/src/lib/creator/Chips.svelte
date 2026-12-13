<script lang="ts">
  /** Multi-select chips with a maximum. */
  interface Item { index: string; name: string; note?: string; disabled?: boolean }
  let { items, selected = $bindable([]), max, onchange }: { items: Item[]; selected: string[]; max: number; onchange?: () => void } = $props();

  function toggle(i: Item) {
    if (i.disabled) return;
    if (selected.includes(i.index)) selected = selected.filter((x) => x !== i.index);
    else if (max === 1) selected = [i.index];
    else if (selected.length < max) selected = [...selected, i.index];
    else return;
    onchange?.();
  }
</script>

<div class="chips">
  {#each items as i (i.index)}
    <button type="button" class="chip" class:on={selected.includes(i.index)} class:off={i.disabled || (!selected.includes(i.index) && selected.length >= max && max > 1)}
      onclick={() => toggle(i)} title={i.note ?? ""}>
      {i.name}{#if i.note}<small> · {i.note}</small>{/if}
    </button>
  {/each}
</div>
<small class="faint">{selected.length} / {max} chosen</small>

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
