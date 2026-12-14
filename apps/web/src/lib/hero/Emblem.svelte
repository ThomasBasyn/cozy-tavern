<script lang="ts">
  /** The hero's portrait: the painted one when there is one, otherwise class color + initials. */
  let { name = "", className = "", size = 72, portrait = null }: { name?: string; className?: string; size?: number; portrait?: string | null } = $props();
  const C: Record<string, [string, string]> = {
    barbarian: ["#7a2b1d", "#e08a5a"], bard: ["#5a2a5e", "#e0a0d6"], cleric: ["#6b5a1f", "#f1d77c"], druid: ["#2b4f25", "#9ad07a"],
    fighter: ["#4a3420", "#d6a86a"], monk: ["#2a4a52", "#86c9d6"], paladin: ["#5e4b1e", "#f0d68a"], ranger: ["#2f4528", "#a7d08c"],
    rogue: ["#2a2a33", "#a8a8c0"], sorcerer: ["#5a1e2a", "#f08a8a"], warlock: ["#3a1e50", "#c09af0"], wizard: ["#1e2f5a", "#8ab0f0"],
  };
  const [dark, light] = $derived(C[className] ?? ["#3a2a18", "#d8b46a"]);
  const initials = $derived(name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join(""));
  const id = $derived(`em-${className}-${size}`);
</script>

{#if portrait}
<img class="pic" src={portrait} alt={name} width={size} height={size} style="--b: {light}" />
{:else}
<svg viewBox="0 0 100 100" width={size} height={size} aria-label={name}>
  <defs>
    <radialGradient id={id} cx="50%" cy="35%" r="70%"><stop offset="0%" stop-color={light} stop-opacity="0.55" /><stop offset="100%" stop-color={dark} /></radialGradient>
  </defs>
  <circle cx="50" cy="50" r="48" fill="url(#{id})" stroke={light} stroke-opacity="0.7" stroke-width="2" />
  <circle cx="50" cy="50" r="40" fill="none" stroke={light} stroke-opacity="0.25" stroke-width="1" stroke-dasharray="2 4" />
  <text x="50" y="58" text-anchor="middle" font-family="Cinzel, Georgia, serif" font-weight="700" font-size="28" fill="#fff4dc">{initials}</text>
</svg>
{/if}

<style>
  .pic { border-radius: 50%; object-fit: cover; border: 2px solid color-mix(in srgb, var(--b) 70%, transparent); box-shadow: 0 2px 10px #0009; display: block; flex-shrink: 0; }
</style>
