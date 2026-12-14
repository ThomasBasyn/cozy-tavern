<script lang="ts">
  import type { CampaignView } from "./types.ts";
  import { coins } from "./types.ts";
  import HeroPortrait from "#lib/art/HeroPortrait.svelte";
  let { c }: { c: CampaignView } = $props();
  const h = $derived(c.hero!);
  const s = $derived(h.state);
  const sh = $derived(h.sheet);
  const sign = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
  let showAll = $state(false);
</script>

<div class="top">
  <HeroPortrait heroId={h.id} name={h.name} className={h.build.className} portrait={h.portrait} size={72} onChange={(u) => (h.portrait = u)} />
  <div><h3>{h.name}</h3><small class="muted">{sh.summary.startsWith(`${h.name} · `) ? sh.summary.slice(h.name.length + 3) : sh.summary}</small></div>
</div>

{#if h.levelUp.canLevel}
  <a class="lvlup" href="/heroes/{h.id}/level-up?back=/campaigns/{c.id}">✦ Level up to {h.levelUp.nextLevel}</a>
{:else if c.xpMode === "xp" && h.levelUp.xpNext}
  <div class="xpbar" title={h.levelUp.reason}><div style="width: {Math.min(100, Math.round((h.levelUp.xp / h.levelUp.xpNext) * 100))}%"></div><small>{h.levelUp.xp} / {h.levelUp.xpNext} XP</small></div>
{/if}

<div class="hpbox" class:dying={s.hp === 0}>
  <div class="row" style="justify-content: space-between"><span class="lbl">Hit points</span><strong>{s.hp}<small>/{sh.hp.max}</small>{#if s.tempHp} <small class="temp">+{s.tempHp}</small>{/if}</strong></div>
  <div class="bar" class:blocked={s.hp <= sh.hp.max / 3}><div style="width: {Math.round((s.hp / sh.hp.max) * 100)}%"></div></div>
  {#if s.dead}<p class="msg error">Fallen.</p>
  {:else if s.hp === 0}<p class="msg warn">{s.stable ? "Unconscious but stable." : `Dying: ${s.deathSaves?.successes ?? 0} ✓ / ${s.deathSaves?.failures ?? 0} ✗`}</p>{/if}
</div>

<div class="stats">
  <div><span>AC</span><strong>{sh.ac.value}</strong></div>
  <div><span>Init</span><strong>{sign(sh.initiative)}</strong></div>
  <div><span>Speed</span><strong>{sh.speed}</strong></div>
  <div><span>Prof</span><strong>+{sh.profBonus}</strong></div>
  <div><span>Hit dice</span><strong>{sh.hitDice.count - (s.hitDiceUsed ?? 0)}<small>/{sh.hitDice.count}</small></strong></div>
  <div><span>Passive Perc.</span><strong>{sh.passivePerception}</strong></div>
</div>

<div class="abil">
  {#each Object.entries(sh.scores) as [k, v] (k)}<div><span>{k.toUpperCase()}</span><strong>{sign(sh.mods[k] ?? 0)}</strong><small>{v}</small></div>{/each}
</div>

{#if s.conditions?.length || s.exhaustion}<p><small>Conditions: {[...(s.conditions ?? []), s.exhaustion ? `Exhaustion ${s.exhaustion}` : ""].filter(Boolean).join(", ")}</small></p>{/if}

<h4>Attacks</h4>
{#each sh.attacks as a (a.name)}<div class="line"><span>{a.name}</span><small>{sign(a.toHit)} · {a.damage} {a.type}</small></div>{/each}

{#if sh.spellcasting}
  <h4>Spells</h4>
  <div class="line"><span>Save DC {sh.spellcasting.saveDc}</span><small>Attack {sign(sh.spellcasting.attack)}</small></div>
  <div class="slots">
    {#each Object.entries(sh.spellcasting.slots) as [lvl, n] (lvl)}
      <span class="slot"><small>L{lvl}</small>{#each Array(n) as _, i (i)}<i class:used={i < (s.slotsUsed?.[lvl] ?? 0)}></i>{/each}</span>
    {/each}
  </div>
  {#if sh.spellcasting.cantrips.length}<small class="muted">Cantrips: {sh.spellcasting.cantrips.join(", ")}</small><br />{/if}
  {#if sh.spellcasting.prepared.length}<small class="muted">Prepared: {sh.spellcasting.prepared.join(", ")}</small>{/if}
{/if}

<h4>Skills</h4>
<div class="skills">
  {#each sh.skills.filter((k) => showAll || k.proficient) as k (k.index)}<div class="line"><span class:prof={k.proficient}>{k.name}</span><small>{sign(k.mod)}</small></div>{/each}
</div>
<button class="ghost tiny" onclick={() => (showAll = !showAll)}>{showAll ? "Only proficient" : "All skills"}</button>

<h4>Pack</h4>
<div class="line"><span>Coins</span><small>{coins(s.coinsCp)}</small></div>
{#if c.xpMode === "xp"}<div class="line"><span>Experience</span><small>{s.xp ?? 0} XP</small></div>{/if}
<div class="inv">{#each s.inventory as i (i.id)}<span class:eq={!!i.slot}>{i.name}{i.qty > 1 ? ` ×${i.qty}` : ""}</span>{/each}</div>
<a class="full" href="/heroes/{h.id}">Full hero sheet →</a>

<style>
  .lvlup { display: block; text-align: center; margin-bottom: 0.8rem; padding: 0.55rem; border-radius: 10px; text-decoration: none; font-family: var(--font-display); letter-spacing: 0.06em; color: #2b1d0e; background: linear-gradient(180deg, #f3dc9e, #c89a4c); box-shadow: 0 0 16px #f0d68a66; animation: lv 1.8s ease-in-out infinite; }
  @keyframes lv { 50% { box-shadow: 0 0 26px #f0d68acc; } }
  .xpbar { position: relative; height: 1.1rem; border: 1px solid var(--line); border-radius: 99px; overflow: hidden; margin-bottom: 0.8rem; background: #120d0a; }
  .xpbar div { height: 100%; background: linear-gradient(90deg, #6d5427, var(--gold-dim)); }
  .xpbar small { position: absolute; inset: 0; display: grid; place-items: center; font-size: 0.7rem; color: var(--ink); }
  .top { display: flex; gap: 0.7rem; align-items: center; margin-bottom: 0.7rem; }
  h3 { margin: 0; }
  h4 { font-family: var(--font-display); font-size: 0.72rem; letter-spacing: 0.1em; text-transform: uppercase; color: var(--gold-2); margin: 1rem 0 0.35rem; font-weight: 600; }
  .hpbox .lbl { font-family: var(--font-display); font-size: 0.72rem; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-dim); }
  .hpbox strong { font-family: var(--font-display); color: var(--gold); font-size: 1.2rem; }
  .hpbox .bar { margin-top: 0.3rem; }
  .temp { color: #86b0c9; }
  .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.4rem; margin-top: 0.8rem; }
  .stats div, .abil div { display: flex; flex-direction: column; align-items: center; border: 1px solid var(--line); border-radius: 8px; padding: 0.25rem; background: #120d0a; }
  .stats span, .abil span { font-family: var(--font-display); font-size: 0.58rem; letter-spacing: 0.08em; color: var(--ink-faint); text-transform: uppercase; }
  .stats strong, .abil strong { font-family: var(--font-display); color: var(--gold); }
  .abil { display: grid; grid-template-columns: repeat(6, 1fr); gap: 0.3rem; margin-top: 0.5rem; }
  .abil small { font-size: 0.7rem; color: var(--ink-faint); }
  .line { display: flex; justify-content: space-between; gap: 0.5rem; font-size: 0.92rem; border-bottom: 1px dashed #4a3a2844; padding: 0.15rem 0; }
  .prof { color: var(--gold); }
  .slots { display: flex; flex-wrap: wrap; gap: 0.6rem; margin: 0.3rem 0; }
  .slot { display: inline-flex; align-items: center; gap: 0.2rem; }
  .slot i { width: 0.7rem; height: 0.7rem; border-radius: 50%; border: 1px solid var(--gold); background: var(--gold); }
  .slot i.used { background: transparent; opacity: 0.5; }
  .inv { display: flex; flex-wrap: wrap; gap: 0.3rem; margin-top: 0.4rem; }
  .inv span { font-size: 0.8rem; border: 1px solid var(--line); border-radius: 99px; padding: 0.05rem 0.5rem; }
  .inv span.eq { border-color: var(--gold-dim); color: var(--gold); }
  .tiny { padding: 0.2rem 0.6rem; font-size: 0.7rem; margin-top: 0.3rem; }
  .full { display: inline-block; margin-top: 0.8rem; font-size: 0.9rem; }
</style>
