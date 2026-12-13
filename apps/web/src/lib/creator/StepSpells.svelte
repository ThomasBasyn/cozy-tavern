<script lang="ts">
  import { creator } from "./state.svelte.ts";

  const o = $derived(creator.options!);
  const b = $derived(creator.build);
  const c = $derived(creator.cls);
  const row = $derived(c?.levels.find((l) => l.level === b.level));
  const extraCantrip = $derived((b.order === "thaumaturge" || b.order === "magician") && (row?.cantrips ?? 0) > 0 ? 1 : 0);
  const nCantrips = $derived((row?.cantrips ?? 0) + extraCantrip);
  const nPrepared = $derived(row?.prepared ?? 0);
  const maxLevel = $derived(Math.max(0, ...Object.keys(row?.slots ?? {}).map(Number)));
  const nBook = $derived(c?.spellbook ? 6 + 2 * (b.level - 1) : 0);

  let q = $state("");
  let levelFilter = $state<number | "all">("all");
  let open = $state<string | null>(null);

  const list = $derived(o.spells.filter((s) => c && s.classes.includes(c.index)));
  const match = (s: (typeof o.spells)[number]) => (!q || s.name.toLowerCase().includes(q.toLowerCase()) || s.school.toLowerCase().includes(q.toLowerCase()));

  function toggle(field: "cantrips" | "spells" | "spellbook", idx: string, max: number) {
    const cur: string[] = creator.build[field];
    if (cur.includes(idx)) {
      creator.build[field] = cur.filter((x) => x !== idx);
      if (field === "spellbook") creator.build.spells = b.spells.filter((x: string) => x !== idx);
    } else if (cur.length < max) creator.build[field] = [...cur, idx];
    creator.touch();
  }
</script>

<h2>Spells</h2>
{#if !c}
  <p class="faint">Choose a class first.</p>
{:else if !nCantrips && !nPrepared}
  <p class="muted">{c.name}s don't cast spells at level {b.level}.{#if c.index === "paladin" || c.index === "ranger"} Spells start at level 1 for 2024 rules, check your level.{/if}</p>
  <p class="faint">Spells from feats (like Magic Initiate) or your lineage are chosen in those steps.</p>
{:else}
  <p class="muted">
    {#if nCantrips}<strong>{b.cantrips.length}/{nCantrips}</strong> cantrips · {/if}
    {#if c.spellbook}<strong>{b.spellbook.length}/{nBook}</strong> in spellbook · {/if}
    <strong>{b.spells.length}/{nPrepared}</strong> prepared · up to level {maxLevel}
  </p>
  <div class="row filters">
    <input placeholder="Search name or school…" bind:value={q} style="flex: 1; min-width: 180px" />
    <select bind:value={levelFilter} style="width: auto">
      <option value="all">All levels</option>
      {#each Array.from({ length: maxLevel + 1 }, (_, i) => i) as l (l)}<option value={l}>{l === 0 ? "Cantrips" : `Level ${l}`}</option>{/each}
    </select>
  </div>

  {#each Array.from({ length: maxLevel + 1 }, (_, i) => i).filter((l) => levelFilter === "all" || levelFilter === l) as lvl (lvl)}
    {@const spells = list.filter((s) => s.level === lvl && match(s))}
    {#if spells.length && (lvl > 0 || nCantrips)}
      <h3>{lvl === 0 ? "Cantrips" : `Level ${lvl}`}</h3>
      <div class="spells">
        {#each spells as s (s.index)}
          {@const isCantrip = s.level === 0}
          {@const inBook = b.spellbook.includes(s.index)}
          {@const chosen = isCantrip ? b.cantrips.includes(s.index) : b.spells.includes(s.index)}
          <div class="spell" class:on={chosen || inBook}>
            <button class="name" onclick={() => (open = open === s.index ? null : s.index)}>
              {s.name} <small>{s.school}{s.concentration ? " · C" : ""}{s.ritual ? " · R" : ""}</small>
            </button>
            <div class="acts">
              {#if isCantrip}
                <button class:ghost={!chosen} onclick={() => toggle("cantrips", s.index, nCantrips)}>{chosen ? "Known" : "Learn"}</button>
              {:else if c.spellbook}
                <button class:ghost={!inBook} onclick={() => toggle("spellbook", s.index, nBook)}>{inBook ? "In book" : "Copy"}</button>
                {#if inBook}<button class:ghost={!chosen} onclick={() => toggle("spells", s.index, nPrepared)}>{chosen ? "Prepared" : "Prepare"}</button>{/if}
              {:else}
                <button class:ghost={!chosen} onclick={() => toggle("spells", s.index, nPrepared)}>{chosen ? "Prepared" : "Prepare"}</button>
              {/if}
            </div>
            {#if open === s.index}
              <div class="desc">
                <p class="faint">{s.castingTime} · {s.range} · {s.components.join(", ")} · {s.duration}</p>
                <p>{s.description}</p>
              </div>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  {/each}
{/if}

<style>
  .filters { margin: 0.6rem 0; }
  .spells { display: grid; gap: 0.35rem; }
  .spell { display: grid; grid-template-columns: 1fr auto; gap: 0.4rem; align-items: center; border: 1px solid #4a3a2877; border-radius: 8px; padding: 0.35rem 0.5rem; background: #120d0a; }
  .spell.on { border-color: var(--gold-dim); }
  .name { background: none; border: none; color: var(--ink); text-align: left; font-family: var(--font-body); font-size: 1rem; letter-spacing: 0; padding: 0.2rem; font-weight: 400; }
  .name small { color: var(--ink-faint); }
  .acts { display: flex; gap: 0.3rem; }
  .acts button { padding: 0.3rem 0.6rem; font-size: 0.75rem; }
  .desc { grid-column: 1 / -1; font-size: 0.92rem; white-space: pre-line; color: var(--ink-dim); padding: 0.2rem 0.3rem 0.4rem; }
</style>
