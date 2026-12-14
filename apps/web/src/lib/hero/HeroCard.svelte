<script lang="ts">
  import Emblem from "./Emblem.svelte";
  let { id, name, level, className, classLabel, epithet, portrait = null }: { id: string; name: string; level: number; className: string; classLabel: string; epithet: string; portrait?: string | null } = $props();
</script>

<a class="card {className}" class:painted={!!portrait} href="/heroes/{id}" style={portrait ? `--pic: url("${portrait}")` : ""}>
  <span class="top"><span class="tag">{epithet}</span><span class="lvl">LVL {level}</span></span>
  <span class="art">{#if !portrait}<Emblem {name} {className} size={110} />{/if}</span>
  <span class="bottom"><small>{classLabel}</small><strong>{name}</strong></span>
</a>

<style>
  .card {
    position: relative; display: flex; flex-direction: column; justify-content: space-between; aspect-ratio: 3 / 4; padding: 0.7rem;
    border: 1px solid var(--line); border-radius: 12px; text-decoration: none; color: var(--ink); overflow: hidden;
    background: radial-gradient(circle at 50% 38%, #3a2a1a 0%, #18120c 65%), #18120c;
    box-shadow: 0 10px 28px #0008; transition: transform 0.15s, border-color 0.15s;
  }
  .card:hover { transform: translateY(-3px); border-color: var(--gold-dim); }
  .card.painted { background: linear-gradient(180deg, #0000 45%, #0d0907ee 88%), var(--pic) center 25% / cover no-repeat, #18120c; }
  .top { display: flex; justify-content: space-between; gap: 0.4rem; }
  .tag, .lvl { font-family: var(--font-display); font-size: 0.6rem; letter-spacing: 0.08em; text-transform: uppercase; border: 1px solid var(--gold-dim); border-radius: 6px; padding: 0.15rem 0.45rem; background: #000a; color: var(--gold); max-width: 70%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .lvl { border-radius: 99px; }
  .art { display: grid; place-items: center; flex: 1; }
  .bottom { display: flex; flex-direction: column; }
  .bottom small { font-family: var(--font-display); font-size: 0.62rem; letter-spacing: 0.08em; text-transform: uppercase; color: var(--gold-2); }
  .bottom strong { font-family: var(--font-display); font-size: 1.05rem; color: #fff4dc; }
</style>
