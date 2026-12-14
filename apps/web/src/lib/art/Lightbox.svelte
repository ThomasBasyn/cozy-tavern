<script lang="ts">
  import { lightbox } from "./lightbox.svelte.ts";
  function close() { lightbox.src = null; }
</script>

<svelte:window onkeydown={(e) => { if (e.key === "Escape") close(); }} />
{#if lightbox.src}
  <div class="lb" role="presentation" onclick={close}>
    <figure>
      <img src={lightbox.src} alt={lightbox.caption} />
      {#if lightbox.caption}<figcaption>{lightbox.caption}</figcaption>{/if}
    </figure>
  </div>
{/if}

<style>
  .lb { position: fixed; inset: 0; z-index: 100; background: rgba(8,5,3,0.9); display: grid; place-items: center; padding: 1rem; cursor: zoom-out; animation: fade 0.18s ease-out; }
  @keyframes fade { from { opacity: 0; } }
  figure { margin: 0; max-width: min(1400px, 96vw); max-height: 92vh; display: flex; flex-direction: column; align-items: center; gap: 0.5rem; }
  img { max-width: 100%; max-height: 86vh; border-radius: 10px; box-shadow: 0 10px 40px #000; border: 1px solid var(--gold-dim); }
  figcaption { font-family: var(--font-display); color: var(--gold); letter-spacing: 0.04em; }
</style>
