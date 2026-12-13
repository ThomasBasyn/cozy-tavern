<script lang="ts">
  import { creator, emptyFeat } from "./state.svelte.ts";
  import Card from "./Card.svelte";
  import Chips from "./Chips.svelte";
  import FeatPicker from "./FeatPicker.svelte";

  const o = $derived(creator.options!);
  const sp = $derived(creator.species);

  function choose(idx: string) {
    if (creator.build.species === idx) return;
    Object.assign(creator.build, { species: idx, lineage: null, size: null, lineageAbility: null, speciesSkills: [], speciesFeat: null });
    const s = o.species.find((x) => x.index === idx)!;
    if (s.originFeat) creator.build.speciesFeat = emptyFeat("skilled");
    creator.touch();
  }
</script>

<h2>Species</h2>
<div class="cards">
  {#each o.species as s (s.index)}
    <Card title={s.name} subtitle={`${s.size ?? s.sizeOptions.join(' or ')} · ${s.speed} ft`} selected={creator.build.species === s.index} onclick={() => choose(s.index)}>
      {s.traits.map((t) => t.name).join(", ")}
    </Card>
  {/each}
</div>

{#if sp}
  <div class="detail">
    <h3>{sp.name} traits</h3>
    {#each sp.traits as t (t.index)}
      <details><summary>{t.name}</summary><p class="desc">{t.description}</p></details>
    {/each}

    {#if sp.lineages.length}
      <h3 style="margin-top: 1rem">{sp.lineageLabel ?? "Lineage"}</h3>
      <div class="cards small">
        {#each sp.lineages as l (l.index)}
          <Card title={l.name} selected={creator.build.lineage === l.index} onclick={() => { creator.build.lineage = l.index; creator.touch(); }} />
        {/each}
      </div>
      {#if creator.build.lineage}<p class="desc">{sp.lineages.find((l) => l.index === creator.build.lineage)?.description}</p>{/if}
    {/if}

    {#if sp.lineageNeedsAbility}
      <label for="la">Spellcasting ability for {sp.lineageLabel ?? "your lineage"} spells</label>
      <select id="la" bind:value={creator.build.lineageAbility} onchange={() => creator.touch()}>
        <option value={null} disabled>Choose…</option><option value="int">Intelligence</option><option value="wis">Wisdom</option><option value="cha">Charisma</option>
      </select>
    {/if}

    {#if sp.sizeOptions.length}
      <label for="sz">Size</label>
      <select id="sz" bind:value={creator.build.size} onchange={() => creator.touch()}>
        <option value={null} disabled>Choose…</option>
        {#each sp.sizeOptions as s (s)}<option value={s}>{s}</option>{/each}
      </select>
    {/if}

    {#if sp.skillChoice}
      <span class="label">{sp.skillChoice.desc}</span>
      <Chips items={sp.skillChoice.options} max={sp.skillChoice.choose} bind:selected={creator.build.speciesSkills} onchange={() => creator.touch()} />
    {/if}

    {#if sp.originFeat}
      <FeatPicker bind:value={creator.build.speciesFeat} types={["origin"]} label="Versatile: Origin feat" />
    {/if}
  </div>
{/if}

<style>
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 0.6rem; }
  .cards.small { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
  .detail { margin-top: 1.2rem; border-top: 1px solid var(--line); padding-top: 1rem; }
  details { border-bottom: 1px solid #4a3a2855; padding: 0.35rem 0; }
  summary { cursor: pointer; color: var(--gold-2); font-family: var(--font-display); font-size: 0.85rem; letter-spacing: 0.04em; }
  .desc { white-space: pre-line; color: var(--ink-dim); font-size: 0.92rem; margin: 0.4rem 0; }
</style>
