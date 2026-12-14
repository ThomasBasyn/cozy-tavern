<script lang="ts">
  /** Speaker portrait: a painted portrait when there is one, otherwise initials on a colored seal. */
  let { name, portrait = null, kind = "npc", size = 44 }: { name: string; portrait?: string | null; kind?: "npc" | "dm" | "unknown"; size?: number } = $props();
  const initials = $derived(kind === "dm" ? "DM" : kind === "unknown" ? "?" : name.split(/\s+/).filter((w) => !/^(the|of|ser|sir|lady|lord)$/i.test(w)).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?");
  const hue = $derived([...name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7));
</script>

<span class="av {kind}" style="--s: {size}px; --h: {hue}" aria-hidden="true">
  {#if portrait}<img src={portrait} alt="" />{:else}{initials}{/if}
</span>

<style>
  .av {
    width: var(--s); height: var(--s); flex-shrink: 0; border-radius: 50%; display: inline-grid; place-items: center; overflow: hidden;
    font-family: var(--font-display); font-weight: 700; font-size: calc(var(--s) * 0.34); letter-spacing: 0.02em;
    color: hsl(var(--h) 40% 88%);
    background: radial-gradient(circle at 35% 30%, hsl(var(--h) 32% 38%), hsl(var(--h) 38% 16%));
    border: 2px solid hsl(var(--h) 35% 55% / 0.7); box-shadow: 0 2px 8px #0008;
  }
  .av.dm { color: #2b1d0e; background: radial-gradient(circle at 35% 30%, #f3dc9e, #b8893e); border-color: #f0d68a; }
  .av.unknown { color: var(--ink-dim); background: #2c2119; border-color: var(--line); border-style: dashed; }
  img { width: 100%; height: 100%; object-fit: cover; }
</style>
