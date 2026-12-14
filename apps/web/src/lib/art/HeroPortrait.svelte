<script lang="ts">
  /**
   * The hero's portrait with its buttons: paint it (with the AI, in the style from Settings)
   * or use your own picture.
   */
  import { api } from "#lib/api.ts";
  import Emblem from "#lib/hero/Emblem.svelte";
  import { showImage } from "./lightbox.svelte.ts";

  let { heroId, name, className, portrait = null, size = 84, onChange }: {
    heroId: string; name: string; className: string; portrait?: string | null; size?: number; onChange?: (url: string) => void;
  } = $props();

  let busy = $state(false);
  let error = $state("");
  let file = $state<HTMLInputElement | null>(null);
  let current = $state<string | null>(null);
  const pic = $derived(current ?? portrait);

  async function paint() {
    if (pic && !confirm("Paint a new portrait? The current one is replaced (a picture costs about $0.01-0.05).")) return;
    busy = true; error = "";
    try {
      const r = await api<{ portrait: string }>(`/api/heroes/${heroId}/portrait`, { method: "POST" });
      current = r.portrait; onChange?.(r.portrait);
    } catch (e) { error = (e as Error).message; } finally { busy = false; }
  }
  async function upload(f: File) {
    if (f.size > 8 * 1024 * 1024) { error = "That picture is bigger than 8 MB."; return; }
    busy = true; error = "";
    try {
      const res = await fetch(`/api/heroes/${heroId}/portrait`, { method: "PUT", credentials: "same-origin", headers: { "Content-Type": f.type }, body: f });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
      current = j.portrait; onChange?.(j.portrait);
    } catch (e) { error = (e as Error).message; } finally { busy = false; }
  }
</script>

<div class="hp">
  <button class="pic" class:painting={busy} title={pic ? "View" : ""} onclick={() => pic && showImage(pic, name)} disabled={!pic}>
    <Emblem {name} {className} {size} portrait={pic} />
    {#if busy}<span class="brush">🖌</span>{/if}
  </button>
  <div class="btns">
    <button class="ghost tiny" disabled={busy} onclick={paint}>{busy ? "Painting…" : pic ? "🎨 Repaint" : "🎨 Paint portrait"}</button>
    <button class="ghost tiny" disabled={busy} onclick={() => file?.click()}>⬆ Own picture</button>
    <input bind:this={file} type="file" accept="image/jpeg,image/png,image/webp" hidden onchange={(e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) upload(f); (e.target as HTMLInputElement).value = ""; }} />
  </div>
  {#if error}<small class="err">{error}</small>{/if}
</div>

<style>
  .hp { display: flex; flex-direction: column; align-items: center; gap: 0.35rem; }
  .pic { position: relative; padding: 0; border: 0; background: none; border-radius: 50%; cursor: zoom-in; }
  .pic:disabled { cursor: default; opacity: 1; }
  .pic.painting :global(svg), .pic.painting :global(img) { filter: brightness(0.55) blur(1px); }
  .brush { position: absolute; inset: 0; display: grid; place-items: center; font-size: 1.6rem; animation: wiggle 1s ease-in-out infinite; }
  @keyframes wiggle { 50% { transform: rotate(-14deg) translateX(4px); } }
  .btns { display: flex; gap: 0.3rem; flex-wrap: wrap; justify-content: center; }
  .tiny { padding: 0.15rem 0.5rem; font-size: 0.66rem; }
  .err { color: #f0b3a6; max-width: 16rem; text-align: center; font-size: 0.75rem; }
</style>
