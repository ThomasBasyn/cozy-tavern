<script lang="ts">
  import type { CampaignView } from "./types.ts";
  import { clock } from "./types.ts";
  import { api } from "#lib/api.ts";
  import Avatar from "./Avatar.svelte";
  import { showImage } from "#lib/art/lightbox.svelte.ts";
  let { c, onAct, reload }: { c: CampaignView; onAct: (text: string) => void; reload?: () => void } = $props();
  const att = (a: number) => (a >= 3 ? "Friendly" : a >= 1 ? "Warm" : a <= -3 ? "Hostile" : a <= -1 ? "Wary" : "Neutral");

  let painting = $state<Record<string, boolean>>({});
  let error = $state("");
  async function paint(key: string, url: string, ask: boolean) {
    if (ask && !confirm("Paint a new picture? The current one is replaced (about $0.01-0.05).")) return;
    painting = { ...painting, [key]: true }; error = "";
    try { await api(url, { method: "POST" }); reload?.(); }
    catch (e) { error = (e as Error).message; }
    finally { painting = { ...painting, [key]: false }; }
  }
</script>

{#if c.location}
  {@const loc = c.location}
  <div class="place" class:empty={!loc.image}>
    {#if loc.image}
      <button class="shot" onclick={() => showImage(loc.image!, loc.name)} title="View"><img src={loc.image} alt={loc.name} /></button>
    {:else if loc.imagePending || painting.place}
      <div class="shot wait"><span>🖌 Painting {loc.name}…</span></div>
    {/if}
    <button class="ghost tiny paintbtn" disabled={painting.place || loc.imagePending} onclick={() => paint("place", `/api/campaigns/${c.id}/locations/${loc.id}/image`, !!loc.image)}>{loc.image ? "🎨" : "🎨 Paint this place"}</button>
  </div>
  {#if error}<p class="msg error small">{error}</p>{/if}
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
      {#each c.location.npcs as n (n.id)}
        <div class="npc">
          <button class="face" onclick={() => n.portrait && showImage(n.portrait, n.name)} disabled={!n.portrait} title={n.portrait ? "View" : ""}>
            <Avatar name={n.name} portrait={n.portrait} size={48} />
            {#if painting[n.id] || n.portraitPending}<span class="brush">🖌</span>{/if}
          </button>
          <div class="info">
            <strong>{n.name}</strong> <small class="att a{Math.sign(n.attitude)}">{att(n.attitude)}</small>
            <button class="ghost tiny re" title={n.portrait ? "Paint a new portrait" : "Paint a portrait"} disabled={painting[n.id] || n.portraitPending} onclick={() => paint(n.id, `/api/campaigns/${c.id}/npcs/${n.id}/portrait`, !!n.portrait)}>🎨</button>
            <br /><small class="faint">{n.appearance}</small>
          </div>
        </div>
      {/each}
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
  .npc { margin-bottom: 0.6rem; line-height: 1.25; display: grid; grid-template-columns: 48px 1fr; gap: 0.6rem; align-items: start; }
  .face { position: relative; padding: 0; border: 0; background: none; border-radius: 50%; cursor: zoom-in; }
  .face:disabled { cursor: default; opacity: 1; }
  .brush { position: absolute; inset: 0; display: grid; place-items: center; background: #0008; border-radius: 50%; animation: wiggle 1s ease-in-out infinite; }
  @keyframes wiggle { 50% { transform: rotate(-10deg); } }
  .re { padding: 0 0.3rem; font-size: 0.7rem; opacity: 0.6; vertical-align: middle; }
  .re:hover { opacity: 1; }
  .place { position: relative; margin: -0.2rem 0 0.8rem; }
  .place.empty { display: flex; justify-content: flex-end; margin-bottom: 0.2rem; }
  .shot { display: block; width: 100%; padding: 0; border: 1px solid var(--gold-dim); border-radius: 10px; overflow: hidden; background: #120d0a; cursor: zoom-in; aspect-ratio: 16 / 9; }
  .shot img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .shot.wait { display: grid; place-items: center; color: var(--ink-faint); font-style: italic; cursor: default; background: repeating-linear-gradient(135deg, #1e1712, #1e1712 10px, #241b14 10px, #241b14 20px); }
  .place:not(.empty) .paintbtn { position: absolute; right: 6px; bottom: 6px; background: rgba(18,12,8,0.8); }
  .tiny { padding: 0.15rem 0.5rem; font-size: 0.7rem; }
  .small { font-size: 0.8rem; }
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
