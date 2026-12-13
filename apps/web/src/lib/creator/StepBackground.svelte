<script lang="ts">
  import { creator, emptyFeat } from "./state.svelte.ts";
  import Card from "./Card.svelte";
  import Chips from "./Chips.svelte";
  import FeatPicker from "./FeatPicker.svelte";

  const o = $derived(creator.options!);
  const b = $derived(creator.build);
  const bg = $derived(creator.background);
  const featInfo = $derived(b.background === "custom" ? { feat: b.customBackground?.feat ?? null, list: null }
    : bg ? { feat: bg.feat.index, list: (bg.feat.note ?? (bg.index === "sage" ? "Wizard" : "")).toLowerCase() || null } : { feat: null, list: null });

  function choose(idx: string) {
    if (b.background === idx) return;
    Object.assign(creator.build, {
      background: idx, backgroundChoices: {}, backgroundBonus: {}, backgroundFeat: null,
      customBackground: idx === "custom" ? { name: "", description: "", abilities: [], skills: [], tool: null, feat: null } : null,
      equipment: { ...b.equipment, backgroundOption: null },
    });
    const x = o.backgrounds.find((y) => y.index === idx);
    if (x) creator.build.backgroundFeat = emptyFeat(x.feat.index);
    creator.touch();
  }
  function setCustomFeat(idx: string) {
    creator.build.customBackground.feat = idx;
    creator.build.backgroundFeat = emptyFeat(idx);
    creator.touch();
  }
</script>

<h2>Background</h2>
<p class="faint">Your life before adventuring: ability bonuses, two skills, a tool and an Origin feat. Or build your own.</p>
<div class="cards">
  {#each o.backgrounds as x (x.index)}
    <Card title={x.name} subtitle={`${x.abilities.map((a) => a.toUpperCase()).join(' / ')}`} selected={b.background === x.index} onclick={() => choose(x.index)}>
      {x.skills.map((s) => o.skills.find((k) => k.index === s)?.name).join(", ")}{x.tools.length ? ` · ${x.tools.map((t) => t.name).join(", ")}` : ""} · {x.feat.name}{x.feat.note ? ` (${x.feat.note})` : ""}
    </Card>
  {/each}
  <Card title="Custom background" subtitle="Design your own" selected={b.background === "custom"} onclick={() => choose("custom")}>
    Pick 3 abilities, 2 skills, a tool and an Origin feat, and write who you were.
  </Card>
</div>

{#if b.background === "custom" && b.customBackground}
  <div class="detail">
    <div class="grid2">
      <div>
        <label for="cbn">Name</label>
        <input id="cbn" bind:value={creator.build.customBackground.name} oninput={() => creator.touch()} placeholder="Lighthouse Keeper, Smuggler's Child, Court Scribe…" />
      </div>
    </div>
    <label for="cbd">What did you do?</label>
    <textarea id="cbd" bind:value={creator.build.customBackground.description} oninput={() => creator.touch()}></textarea>
    <span class="label">Three abilities that can get a bonus</span>
    <Chips items={o.abilities.map((a) => ({ index: a, name: a.toUpperCase() }))} max={3} bind:selected={creator.build.customBackground.abilities} onchange={() => { creator.build.backgroundBonus = {}; creator.touch(); }} />
    <span class="label">Two skills</span>
    <Chips items={o.skills.map((s) => ({ index: s.index, name: s.name, note: s.ability.toUpperCase() }))} max={2} bind:selected={creator.build.customBackground.skills} onchange={() => creator.touch()} />
    <label for="cbt">Tool proficiency</label>
    <select id="cbt" bind:value={creator.build.customBackground.tool} onchange={() => creator.touch()}>
      <option value={null} disabled>Choose…</option>
      {#each o.tools as t (t.index)}<option value={t.index}>{t.name}</option>{/each}
    </select>
    <label for="cbf">Origin feat</label>
    <select id="cbf" value={b.customBackground.feat ?? ""} onchange={(e) => setCustomFeat((e.target as HTMLSelectElement).value)}>
      <option value="" disabled>Choose…</option>
      {#each o.feats.filter((f) => f.type === "origin") as f (f.index)}<option value={f.index}>{f.name}</option>{/each}
    </select>
    <p class="faint small">Starting equipment: 50 GP to spend in the Gear step.</p>
  </div>
{/if}

{#if bg}
  <div class="detail">
    {#each bg.choices as g (g.key)}
      <span class="label">{g.desc}</span>
      <Chips items={g.options} max={g.choose} bind:selected={creator.build.backgroundChoices[g.key]} onchange={() => creator.touch()} />
    {/each}
  </div>
{/if}

{#if featInfo.feat}
  <div class="detail">
    <FeatPicker bind:value={creator.build.backgroundFeat} types={["origin"]} fixed={featInfo.feat} defaultList={featInfo.list} label="Origin feat" />
  </div>
{/if}

<style>
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 0.6rem; }
  .detail { margin-top: 1.2rem; border-top: 1px solid var(--line); padding-top: 1rem; }
  .small { font-size: 0.9rem; }
</style>
