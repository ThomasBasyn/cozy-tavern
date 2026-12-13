<script lang="ts">
  import type { CampaignView } from "./types.ts";
  import { clock } from "./types.ts";
  let { c, onAct }: { c: CampaignView; onAct: (text: string) => void } = $props();
  const att = (a: number) => (a >= 3 ? "Friendly" : a >= 1 ? "Warm" : a <= -3 ? "Hostile" : a <= -1 ? "Wary" : "Neutral");
</script>

{#if c.location}
  <div class="sec">
    <small class="faint">{clock(c.inGameTime)} · {c.location.kind}</small>
    <h3>{c.location.name}</h3>
    <p class="desc">{c.location.description}</p>
    {#if c.location.ambience}<p class="faint amb"><em>{c.location.ambience}</em></p>{/if}
  </div>
  {#if c.foes.length}
    <div class="sec">
      <h4>Foes</h4>
      {#each c.foes as f (f.id)}
        <div class="foe"><span>{f.name}</span><span class="bar small"><div style="width: {Math.round((f.hp / f.hpMax) * 100)}%"></div></span><small>AC {f.ac}</small></div>
      {/each}
    </div>
  {/if}
  {#if c.location.npcs.length}
    <div class="sec">
      <h4>People here</h4>
      {#each c.location.npcs as n (n.id)}<div class="npc"><strong>{n.name}</strong> <small class="att a{Math.sign(n.attitude)}">{att(n.attitude)}</small><br /><small class="faint">{n.appearance}</small></div>{/each}
    </div>
  {/if}
  {#if c.location.pointsOfInterest.length}
    <div class="sec">
      <h4>Things you notice</h4>
      {#each c.location.pointsOfInterest as p (p.name)}<button class="link" onclick={() => onAct(`I take a closer look at the ${p.name.toLowerCase()}.`)}>{p.name}</button>{/each}
    </div>
  {/if}
  <div class="sec">
    <h4>Ways out</h4>
    {#each c.location.exits as e (e.label)}
      <button class="link exit" disabled={!!e.blocked} title={e.blocked ?? ""} onclick={() => onAct(`I go through: ${e.label}.`)}>
        {e.label}{#if e.leadsTo}<small class="faint">&nbsp;→ {e.leadsTo}</small>{/if}{#if e.blocked}<small class="blk">&nbsp;(blocked)</small>{/if}
      </button>
    {/each}
  </div>
  {#if c.location.changes.length}
    <div class="sec">
      <h4>Changed since you first came</h4>
      <ul>{#each c.location.changes as ch, i (i)}<li><small>{ch.change}</small></li>{/each}</ul>
    </div>
  {/if}
{:else}
  <p class="faint">The world hasn't been drawn yet. Begin the tale to see where you are.</p>
{/if}

<style>
  .sec + .sec { margin-top: 1rem; }
  h3 { margin: 0.1rem 0 0.4rem; }
  h4 { font-family: var(--font-display); font-size: 0.72rem; letter-spacing: 0.1em; text-transform: uppercase; color: var(--gold-2); margin: 0 0 0.4rem; font-weight: 600; }
  .desc { font-size: 0.95rem; line-height: 1.45; }
  .amb { font-size: 0.9rem; }
  .npc { margin-bottom: 0.45rem; line-height: 1.25; }
  .att { font-size: 0.7rem; border: 1px solid var(--line); border-radius: 99px; padding: 0 0.4rem; }
  .a1 { color: #c8e0bb; border-color: #7fa86b66; } .a-1 { color: #f0b3a6; border-color: #c4553f66; }
  .link { display: block; width: 100%; text-align: left; background: none; border: 0; border-bottom: 1px dashed #4a3a2866; border-radius: 0; color: var(--ink); font-family: var(--font-body); font-weight: 400; letter-spacing: 0; font-size: 0.95rem; padding: 0.3rem 0; }
  .link:hover:not(:disabled) { color: var(--gold); }
  .blk { color: var(--red); }
  .foe { display: grid; grid-template-columns: 1fr 90px auto; gap: 0.5rem; align-items: center; font-size: 0.9rem; margin-bottom: 0.3rem; }
  .bar.small { height: 7px; }
  .bar.small > div { background: linear-gradient(90deg, #8e3527, var(--red)); }
  ul { margin: 0; padding-left: 1.1rem; }
</style>
