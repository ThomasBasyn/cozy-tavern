<script lang="ts">
  /** Hand-drawn line icons for item categories (original artwork for Cozy Tavern). */
  let { index = "", name = "", categories = [], size = 40 }: { index?: string; name?: string; categories?: string[]; size?: number } = $props();

  const n = $derived(`${index} ${name}`.toLowerCase());
  const has = (c: string) => categories.includes(c);
  const kind = $derived.by(() => {
    if (has("shields")) return "shield";
    if (has("heavy-armor")) return "plate";
    if (has("medium-armor") || has("light-armor")) return "mail";
    if (has("ammunition") || /arrow|bolt|bullet|needle/.test(n)) return "ammo";
    if (/crossbow/.test(n)) return "crossbow";
    if (/bow\b|longbow|shortbow/.test(n)) return "bow";
    if (/dagger|knife|sickle/.test(n)) return "dagger";
    if (/axe|halberd|glaive/.test(n)) return "axe";
    if (/mace|hammer|club|maul|flail|morningstar|pick/.test(n)) return "mace";
    if (/staff|quarterstaff|wand|rod/.test(n)) return "staff";
    if (/spear|javelin|pike|trident|lance/.test(n)) return "spear";
    if (/sling|dart|whip|net|blowgun|pistol|musket/.test(n)) return "sling";
    if (has("weapons")) return "sword";
    if (has("holy-symbols") || /holy symbol|amulet|emblem|reliquary/.test(n)) return "holy";
    if (has("druidic-foci") || /mistletoe|totem|yew|wooden staff/.test(n)) return "leaf";
    if (has("arcane-foci") || /crystal|orb/.test(n)) return "orb";
    if (/robe|clothes|costume|vestment|cloak/.test(n)) return "robe";
    if (/potion|vial|flask|oil|acid|antitoxin|alchemist|holy water|perfume|ink/.test(n)) return "potion";
    if (/book|spellbook|parchment|paper|scroll|map/.test(n)) return "book";
    if (/torch|lamp|lantern|candle|tinderbox/.test(n)) return "flame";
    if (/rope|chain|grappling/.test(n)) return "rope";
    if (/ration|waterskin|food/.test(n)) return "food";
    if (/backpack|pack|sack|pouch|bag|quiver|case|chest/.test(n)) return "bag";
    if (has("tools") || has("artisans-tools") || has("gaming-sets") || has("musical-instruments") || /tools|kit|supplies|dice|cards|lute|flute|drum/.test(n)) return "tool";
    if (/bedroll|blanket|tent/.test(n)) return "bedroll";
    return "trinket";
  });
  const HUE: Record<string, string> = {
    sword: "#9fc3e6", dagger: "#9fc3e6", axe: "#c9a37a", mace: "#c9a37a", staff: "#b99be0", spear: "#9fc3e6", bow: "#a7d08c", crossbow: "#a7d08c", sling: "#a7d08c",
    ammo: "#a7d08c", shield: "#e0c27a", plate: "#d0d6dc", mail: "#c8b08a", holy: "#f1d77c", leaf: "#8fd18a", orb: "#86d7f0", robe: "#c99ad6",
    potion: "#e07a7a", book: "#e0c9a0", flame: "#f0a65a", rope: "#c9a37a", food: "#d6b87a", bag: "#c9a37a", tool: "#b8c0c8", bedroll: "#c9a37a", trinket: "#e0c27a",
  };
  const color = $derived(HUE[kind] ?? "#e0c27a");
</script>

<svg viewBox="0 0 48 48" width={size} height={size} fill="none" stroke={color} stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  {#if kind === "sword"}
    <path d="M34 8l6 0 0 6-18 18-6-6z" /><path d="M14 26l8 8" /><path d="M11 29l8 8" /><path d="M12 36l-4 4" />
  {:else if kind === "dagger"}
    <path d="M30 10l8 0 0 8-12 12-8-8z" /><path d="M16 24l8 8" /><path d="M18 30l-8 8" />
  {:else if kind === "axe"}
    <path d="M12 40l20-24" /><path d="M28 10c6 0 12 6 12 12l-8 2-6-6z" />
  {:else if kind === "mace"}
    <path d="M12 40l16-16" /><circle cx="32" cy="16" r="7" /><path d="M32 6v3M42 16h-3M32 26v-3M22 16h3" />
  {:else if kind === "staff"}
    <path d="M12 42l22-30" /><circle cx="36" cy="10" r="4" /><path d="M30 14l-2-4M40 16l-4-2" />
  {:else if kind === "spear"}
    <path d="M10 40l24-24" /><path d="M30 12l10-4-4 10z" />
  {:else if kind === "bow"}
    <path d="M14 8c16 4 22 16 26 30" /><path d="M14 8l26 30" /><path d="M10 30l16-16" /><path d="M24 12l2 2 2-6z" />
  {:else if kind === "crossbow"}
    <path d="M8 18c10-6 22-6 32 0" /><path d="M24 12v28" /><path d="M8 18l16 6 16-6" /><path d="M20 40h8" />
  {:else if kind === "sling"}
    <path d="M10 12c6 10 6 16 14 20" /><path d="M38 12c-6 10-6 16-14 20" /><circle cx="24" cy="34" r="4" />
  {:else if kind === "ammo"}
    <path d="M12 38l22-22M18 40l20-20M10 32l20-20" /><path d="M32 12l6-2-2 6M36 16l6-2-2 6" />
  {:else if kind === "shield"}
    <path d="M24 6l14 5v11c0 9-6 16-14 20-8-4-14-11-14-20V11z" /><path d="M24 12v26M16 20h16" />
  {:else if kind === "plate"}
    <path d="M14 10l10 4 10-4 6 6-4 6v18H12V22l-4-6z" /><path d="M24 14v26M14 26h20" />
  {:else if kind === "mail"}
    <path d="M16 8l8 4 8-4 6 8-4 4v20H14V20l-4-4z" /><path d="M18 24h12M18 30h12M18 36h12" />
  {:else if kind === "holy"}
    <circle cx="24" cy="24" r="10" /><path d="M24 8v8M24 32v8M8 24h8M32 24h8" /><circle cx="24" cy="24" r="3" />
  {:else if kind === "leaf"}
    <path d="M12 38c0-16 10-26 26-28 0 16-10 26-26 28z" /><path d="M12 38l18-18" />
  {:else if kind === "orb"}
    <circle cx="24" cy="20" r="11" /><path d="M16 36h16M18 32l-2 4M30 32l2 4" /><path d="M19 16c2-3 5-4 8-3" />
  {:else if kind === "robe"}
    <path d="M18 8h12l10 10-6 4v18H14V22l-6-4z" /><path d="M24 8v32" />
  {:else if kind === "potion"}
    <path d="M20 8h8M21 8v8l-8 12a8 8 0 0 0 7 12h8a8 8 0 0 0 7-12l-8-12V8" /><path d="M16 30h16" />
  {:else if kind === "book"}
    <path d="M10 12c6-2 10-2 14 2 4-4 8-4 14-2v26c-6-2-10-2-14 2-4-4-8-4-14-2z" /><path d="M24 14v26" />
  {:else if kind === "flame"}
    <path d="M24 6c4 8 10 10 10 20a10 10 0 0 1-20 0c0-6 4-8 4-14 2 2 3 4 3 6 2-4 3-8 3-12z" /><path d="M20 42h8" />
  {:else if kind === "rope"}
    <circle cx="24" cy="24" r="12" /><circle cx="24" cy="24" r="6" /><path d="M36 24c4 4 4 10 0 14" />
  {:else if kind === "food"}
    <path d="M10 26h28c0 8-6 14-14 14s-14-6-14-14z" /><path d="M18 18c0-4 4-4 4-8M26 18c0-4 4-4 4-8" />
  {:else if kind === "bag"}
    <path d="M16 14c0-4 4-6 8-6s8 2 8 6" /><path d="M10 18h28l-2 22H12z" /><path d="M18 26h12" />
  {:else if kind === "tool"}
    <path d="M12 36l14-14" /><path d="M26 14a8 8 0 0 0 10 10l-4 4-10-10z" /><path d="M10 38l4 0 0-4" />
  {:else if kind === "bedroll"}
    <rect x="8" y="16" width="32" height="16" rx="8" /><path d="M16 16v16M32 16v16" />
  {:else}
    <path d="M24 8l12 10-12 22-12-22z" /><path d="M12 18h24M24 8v32" />
  {/if}
</svg>
