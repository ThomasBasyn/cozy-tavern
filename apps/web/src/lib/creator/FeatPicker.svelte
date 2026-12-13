<script lang="ts">
  import { creator, emptyFeat, type FeatChoice } from "./state.svelte.ts";
  import Chips from "./Chips.svelte";

  let { value = $bindable(), types, fixed = null, defaultList = null, label = "Feat" }:
    { value: FeatChoice | null; types: string[]; fixed?: string | null; defaultList?: string | null; label?: string } = $props();

  const o = $derived(creator.options!);
  const featIndex = $derived(fixed ?? value?.feat ?? "");
  const feat = $derived(o.feats.find((f) => f.index === featIndex));
  const list = $derived(value?.spellList ?? defaultList);

  $effect(() => {
    if (fixed && (!value || value.feat !== fixed)) { value = { ...emptyFeat(fixed), ...(value ?? {}), feat: fixed }; }
  });

  function choose(idx: string) { value = emptyFeat(idx); creator.touch(); }
  function set<K extends keyof FeatChoice>(k: K, v: FeatChoice[K]) { if (value) { value = { ...value, [k]: v }; creator.touch(); } }
  const spellsOf = (lvl: number) => o.spells.filter((s) => list && s.classes.includes(list) && s.level === lvl).map((s) => ({ index: s.index, name: s.name, note: s.school }));
  const profItems = $derived([
    ...o.skills.map((s) => ({ index: s.index, name: s.name, note: s.ability.toUpperCase() })),
    ...o.tools.map((t) => ({ index: t.index, name: t.name, note: "tool" })),
  ]);
</script>

<div class="feat">
  {#if !fixed}
    <label for="feat-{label}">{label}</label>
    <select id="feat-{label}" value={featIndex} onchange={(e) => choose((e.target as HTMLSelectElement).value)}>
      <option value="" disabled>Choose…</option>
      {#each o.feats.filter((f) => types.includes(f.type)) as f (f.index)}<option value={f.index}>{f.name}{f.type === "epic-boon" ? " (Epic Boon)" : ""}</option>{/each}
    </select>
  {:else}
    <h3 style="margin: 0.6rem 0 0.2rem">{label}: {feat?.name}</h3>
  {/if}
  {#if feat}<p class="desc">{feat.description}</p>{/if}

  {#if value && featIndex === "magic-initiate"}
    <div class="grid2">
      <div>
        <label for="mi-list">Spell list</label>
        <select id="mi-list" value={list ?? ""} disabled={!!defaultList} onchange={(e) => set("spellList", (e.target as HTMLSelectElement).value as FeatChoice["spellList"])}>
          <option value="" disabled>Choose…</option><option value="cleric">Cleric</option><option value="druid">Druid</option><option value="wizard">Wizard</option>
        </select>
      </div>
      <div>
        <label for="mi-ab">Spellcasting ability</label>
        <select id="mi-ab" value={value.spellAbility ?? ""} onchange={(e) => set("spellAbility", (e.target as HTMLSelectElement).value as FeatChoice["spellAbility"])}>
          <option value="" disabled>Choose…</option><option value="int">Intelligence</option><option value="wis">Wisdom</option><option value="cha">Charisma</option>
        </select>
      </div>
    </div>
    {#if list}
      <span class="label">Two cantrips</span>
      <Chips items={spellsOf(0)} max={2} bind:selected={value.cantrips} onchange={() => creator.touch()} />
      <label for="mi-sp">One level 1 spell</label>
      <select id="mi-sp" value={value.spell ?? ""} onchange={(e) => set("spell", (e.target as HTMLSelectElement).value)}>
        <option value="" disabled>Choose…</option>
        {#each spellsOf(1) as s (s.index)}<option value={s.index}>{s.name}</option>{/each}
      </select>
    {/if}
  {/if}

  {#if value && featIndex === "skilled"}
    <span class="label">Three skills or tools</span>
    <Chips items={profItems} max={3} bind:selected={value.proficiencies} onchange={() => creator.touch()} />
  {/if}

  {#if value && (featIndex === "grappler" || feat?.type === "epic-boon")}
    <label for="fb">+1 to</label>
    <select id="fb" value={Object.keys(value.bonuses)[0] ?? ""} onchange={(e) => set("bonuses", { [(e.target as HTMLSelectElement).value]: 1 })}>
      <option value="" disabled>Choose…</option>
      {#each (featIndex === "grappler" ? ["str", "dex"] : o.abilities) as a (a)}<option value={a}>{a.toUpperCase()}</option>{/each}
    </select>
  {/if}
</div>

<style>
  .desc { white-space: pre-line; color: var(--ink-dim); font-size: 0.92rem; margin: 0.3rem 0; }
</style>
