<script lang="ts">
  let { title, subtitle = "", selected = false, onclick, children }: { title: string; subtitle?: string; selected?: boolean; onclick?: () => void; children?: import("svelte").Snippet } = $props();
</script>

<button type="button" class="card" class:selected {onclick}>
  <span class="t">{title}</span>
  {#if subtitle}<span class="s">{subtitle}</span>{/if}
  {#if children}<span class="b">{@render children()}</span>{/if}
</button>

<style>
  .card {
    display: flex; flex-direction: column; align-items: flex-start; gap: 0.15rem; text-align: left; width: 100%;
    background: #120d0a; color: var(--ink); border: 1px solid var(--line); border-radius: 10px; padding: 0.7rem 0.85rem;
    font-family: var(--font-body); font-weight: 400; letter-spacing: 0; font-size: 1rem; cursor: pointer;
  }
  .card:hover { border-color: var(--gold-dim); filter: none; }
  .card.selected { border-color: var(--gold); box-shadow: 0 0 0 2px #d8b46a33, inset 0 0 30px #d8b46a10; }
  .t { font-family: var(--font-display); color: var(--gold); font-size: 0.95rem; letter-spacing: 0.04em; }
  .s { color: var(--ink-faint); font-size: 0.85rem; }
  .b { color: var(--ink-dim); font-size: 0.9rem; }
</style>
