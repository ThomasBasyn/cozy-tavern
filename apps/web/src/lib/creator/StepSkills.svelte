<script lang="ts">
  import { creator } from "./state.svelte.ts";
  import Chips from "./Chips.svelte";

  const o = $derived(creator.options!);
  const b = $derived(creator.build);
  const c = $derived(creator.cls);
  const expertiseCount = $derived(c?.levels.filter((l) => l.level <= b.level).reduce((s, l) => s + l.expertise, 0) ?? 0);
  const proficientSkills = $derived(creator.sheet?.skills.filter((s) => s.proficient) ?? []);
  // skills you already have from other sources (to show while choosing class skills)
  const fromElsewhere = $derived(new Set([
    ...(b.background === "custom" ? b.customBackground?.skills ?? [] : creator.background?.skills ?? []),
    ...b.speciesSkills,
  ]));
</script>

<h2>Skills & languages</h2>

{#if c}
  {#each c.choices as g (g.key)}
    <span class="label">{c.name}: {g.desc}</span>
    <Chips items={g.options.map((x) => ({ ...x, note: fromElsewhere.has(x.index) ? "already have" : o.skills.find((s) => s.index === x.index)?.ability.toUpperCase() }))}
      max={g.choose} bind:selected={creator.build.classChoices[g.key]} onchange={() => creator.touch()} />
  {/each}
{:else}
  <p class="faint">Choose a class first.</p>
{/if}

{#if expertiseCount > 0}
  <h3>Expertise</h3>
  <p class="faint small">Double your proficiency bonus with {expertiseCount} skills you're proficient in.</p>
  <Chips items={[...proficientSkills.map((s) => ({ index: s.index, name: s.name })), ...(b.className === "rogue" ? [{ index: "tool-thieves-tools", name: "Thieves' Tools" }] : [])]}
    max={expertiseCount} bind:selected={creator.build.expertise} onchange={() => creator.touch()} />
{/if}

<h3>Languages</h3>
<p class="faint small">You know Common plus two more{b.className === "rogue" ? ", and Thieves' Cant" : ""}{b.className === "druid" ? ", and Druidic" : ""}.</p>
<Chips items={o.languages.filter((l) => !["common", "druidic", "thieves-cant"].includes(l.index)).map((l) => ({ index: l.index, name: l.name, note: l.rare ? "rare" : undefined }))}
  max={2} bind:selected={creator.build.languages} onchange={() => creator.touch()} />

{#if creator.sheet}
  <h3>All your proficiencies</h3>
  <table>
    <tbody>
      {#each creator.sheet.skills as s (s.index)}
        <tr class:dim={!s.proficient}><td>{s.proficient ? (s.expertise ? "◆◆" : "◆") : "·"}</td><td>{s.name} <span class="faint">({s.ability.toUpperCase()})</span></td><td class="num">{s.mod >= 0 ? "+" : ""}{s.mod}</td></tr>
      {/each}
    </tbody>
  </table>
  <p class="muted small" style="margin-top: 0.8rem">
    <strong>Tools:</strong> {creator.sheet.proficiencies.tools.join(", ") || "none"}<br />
    <strong>Armor & weapons:</strong> {creator.sheet.proficiencies.armorWeapons.join(", ") || "none"}
  </p>
{/if}

<style>
  .small { font-size: 0.9rem; }
  tr.dim { color: var(--ink-faint); }
  td:first-child { width: 2rem; color: var(--gold); }
</style>
