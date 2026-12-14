<script lang="ts">
  import { creator } from "./state.svelte.ts";
  import { api } from "../api.ts";
  import Card from "./Card.svelte";
  import Chips from "./Chips.svelte";

  const o = $derived(creator.options!);
  const c = $derived(creator.cls);
  const b = $derived(creator.build);
  const lvl = $derived(b.level as number);
  const row = $derived(c?.levels.find((l) => l.level === lvl));
  const rows = $derived(c?.levels.filter((l) => l.level <= lvl) ?? []);
  const styleCount = $derived(rows.filter((l) => l.fightingStyle).length + (b.subclass === "champion" && lvl >= 7 ? 1 : 0));

  function choose(idx: string) {
    if (b.className === idx) return;
    Object.assign(creator.build, {
      className: idx, subclass: null, classChoices: {}, order: null, fightingStyles: [], weaponMasteries: [], invocations: [], expertise: [],
      cantrips: [], spells: [], spellbook: [], asi: [], hpRolls: [],
      equipment: { ...b.equipment, classOption: null, picks: {} },
    });
    creator.touch();
  }

  const profs = $derived(new Set([...(c?.proficiencies.map((p) => p.index) ?? []), ...(b.order === "protector" || b.order === "warden" ? ["martial-weapons"] : [])]));
  const masteryItems = $derived(o.items.filter((i) => i.weapon?.mastery && (
    profs.has("martial-weapons") || (i.categories.includes("simple-weapons") && profs.has("simple-weapons")) ||
    (["rogue", "bard"].includes(b.className) && i.categories.includes("martial-weapons") && i.weapon.properties.some((p) => p === "finesse" || p === "light")) ||
    (b.className === "monk" && i.categories.includes("martial-melee-weapons") && i.weapon.properties.includes("light"))
  )).map((i) => ({ index: i.index, name: i.name, note: `${i.weapon!.mastery}` })));

  async function rollHp() {
    if (!c) return;
    const r = await api<{ rolls: number[] }>("/api/characters/roll", { method: "POST", json: { kind: "hp", die: c.hitDie, count: Math.max(1, lvl - 1) } });
    creator.build.hpRolls = r.rolls.slice(0, lvl - 1);
    creator.touch();
  }
</script>

{#if creator.mode === "levelup"}
  <h2>{c?.name} level {lvl}</h2>
  <p class="muted">New at this level: {row?.features.map((f) => f.name).join(", ") || "more hit points"}.</p>
{:else}
<h2>Class</h2>
<div class="cards">
  {#each o.classes as k (k.index)}
    <Card title={k.name} subtitle={`d${k.hitDie} · ${k.primaryAbilities.map((a) => a.toUpperCase()).join('/')}${k.spellcastingAbility ? ' · caster' : ''}`} selected={b.className === k.index} onclick={() => choose(k.index)} />
  {/each}
</div>
{/if}

{#if c && row}
  <div class="detail">
    <p class="muted">Hit die d{c.hitDie} · Saving throws {c.saves.map((s) => s.toUpperCase()).join(", ")} · {c.proficiencies.map((p) => p.name).join(", ")}</p>

    {#if c.order}
      <h3>{c.order.label}</h3>
      <div class="cards two">
        {#each c.order.options as x (x.index)}
          <Card title={x.name} selected={b.order === x.index} onclick={() => { creator.build.order = x.index; creator.touch(); }}>{x.description}</Card>
        {/each}
      </div>
    {/if}

    {#if lvl >= c.subclassLevel}
      <h3>Subclass</h3>
      <div class="cards two">
        {#each c.subclasses as s (s.index)}
          <Card title={s.name} selected={b.subclass === s.index} onclick={() => { creator.build.subclass = s.index; creator.touch(); }}>{s.description.slice(0, 220)}{s.description.length > 220 ? "…" : ""}</Card>
        {/each}
      </div>
    {:else}
      <p class="faint">Subclass: chosen at level {c.subclassLevel} ({c.subclasses.map((s) => s.name).join(", ")}).</p>
    {/if}

    {#if styleCount > 0}
      <h3>Fighting Style{styleCount > 1 ? "s" : ""}</h3>
      <Chips items={o.feats.filter((f) => f.type === "fighting-style").map((f) => ({ index: f.index, name: f.name }))} max={styleCount} bind:selected={creator.build.fightingStyles} onchange={() => creator.touch()} />
      {#each b.fightingStyles as fs (fs)}<p class="desc">{o.feats.find((f) => f.index === fs)?.description}</p>{/each}
    {/if}

    {#if row.weaponMasteries > 0}
      <h3>Weapon Mastery</h3>
      <p class="faint small">Pick weapons whose mastery property you can use.</p>
      <Chips items={masteryItems} max={row.weaponMasteries} bind:selected={creator.build.weaponMasteries} onchange={() => creator.touch()} />
    {/if}

    {#if row.invocations > 0}
      <h3>Eldritch Invocations</h3>
      <Chips items={o.invocations.map((i) => ({ index: i.index, name: i.name, note: i.minLevel > lvl ? `level ${i.minLevel}` : undefined, disabled: i.minLevel > lvl }))} max={row.invocations} bind:selected={creator.build.invocations} onchange={() => creator.touch()} />
      {#each b.invocations as iv (iv)}<p class="desc"><strong>{o.invocations.find((i) => i.index === iv)?.name}:</strong> {o.invocations.find((i) => i.index === iv)?.description}</p>{/each}
    {/if}

    {#if creator.mode === "levelup"}
    <h3>Hit points</h3>
    <p class="muted">{b.hpMethod === "roll" ? `You roll a d${c.hitDie} + CON when you confirm the level-up.` : `You gain ${c.hitDie / 2 + 1} + your CON modifier.`}</p>
    {:else}
    <h3>Hit points</h3>
    <div class="row">
      <label class="inline"><input type="radio" name="hp" value="fixed" bind:group={creator.build.hpMethod} onchange={() => creator.touch()} /> Fixed (average)</label>
      <label class="inline"><input type="radio" name="hp" value="roll" bind:group={creator.build.hpMethod} onchange={() => { if (!b.hpRolls.length && lvl > 1) rollHp(); else creator.touch(); }} /> Roll</label>
      {#if b.hpMethod === "roll" && lvl > 1}<button class="ghost" onclick={rollHp}>Reroll</button>{/if}
    </div>
    {#if b.hpMethod === "roll" && lvl > 1}<p class="faint small">Rolls (levels 2–{lvl}): {b.hpRolls.join(", ") || "–"}</p>{/if}
    {/if}

    <h3>What you get</h3>
    {#each rows as r (r.level)}
      {@const feats = [...r.features.filter((f) => !/-subclass$|ability-score-improvement/.test(f.index)), ...(b.subclass ? r.subclassFeatures[b.subclass] ?? [] : [])]}
      {#if feats.length}
        <div class="lvl"><span class="badge">{r.level}</span>
          <div>{#each feats as f (f.index)}<details><summary>{f.name}</summary><p class="desc">{f.description}</p></details>{/each}</div>
        </div>
      {/if}
    {/each}
  </div>
{/if}

<style>
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 0.6rem; }
  .cards.two { grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); }
  .detail { margin-top: 1.2rem; border-top: 1px solid var(--line); padding-top: 1rem; }
  h3 { margin-top: 1.2rem; }
  .desc { white-space: pre-line; color: var(--ink-dim); font-size: 0.9rem; margin: 0.35rem 0; }
  .small { font-size: 0.9rem; }
  label.inline { display: inline-flex; gap: 0.4rem; align-items: center; margin: 0; color: var(--ink); }
  label.inline input { width: auto; }
  .lvl { display: grid; grid-template-columns: 2rem 1fr; gap: 0.5rem; padding: 0.3rem 0; border-bottom: 1px solid #4a3a2844; }
  .badge { font-family: var(--font-display); color: var(--gold); text-align: center; }
  details summary { cursor: pointer; color: var(--ink); }
</style>
