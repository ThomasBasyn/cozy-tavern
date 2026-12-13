<script lang="ts">
  import type { CampaignView } from "./types.ts";
  let { c }: { c: CampaignView } = $props();
  const active = $derived(c.quests.filter((q) => q.status === "active").sort((a, b) => Number(b.current) - Number(a.current)));
  const closed = $derived(c.quests.filter((q) => q.status !== "active"));
  const KIND: Record<string, string> = { decision: "Decision", promise: "Promise", debt: "Debt", relationship: "Bond", lore: "Lore", lead: "Lead" };
  const att = (a: number) => (a >= 3 ? "friend" : a >= 1 ? "warm" : a <= -3 ? "enemy" : a <= -1 ? "wary" : "neutral");
</script>

<h4>Quests</h4>
{#each active as q (q.id)}<div class="q" class:cur={q.current}><strong>{q.title}</strong>{#if q.current}<small class="tag">Current</small>{/if}<br /><small class="muted">{q.description}</small></div>{/each}
{#if !active.length}<p class="faint">No open quests.</p>{/if}
{#each closed as q (q.id)}<div class="q done"><strong>{q.title}</strong> <small class="faint">({q.status})</small></div>{/each}

{#if c.facts.length}
  <h4>Threads & lore</h4>
  {#each c.facts as f (f.id)}<div class="fact"><small class="k">{KIND[f.kind] ?? f.kind}</small> {f.text}</div>{/each}
{/if}

{#if c.npcs.length}
  <h4>People you've met</h4>
  {#each c.npcs as n (n.id)}
    <div class="fact"><strong class:dead={!n.alive}>{n.name}</strong> <small class="faint">{n.alive ? att(n.attitude) : "dead"}{n.companion ? " · companion" : ""}</small></div>
  {/each}
{/if}

{#if c.places.length}
  <h4>Places</h4>
  <p class="muted places">{c.places.map((p) => p.name).join(" · ")}</p>
{/if}

{#if c.journal.length}
  <h4>Chronicle</h4>
  {#each c.journal as j (j.id)}<div class="fact"><small class="k">{j.kind === "recap" ? `Session ${j.session}` : "Milestone"}</small> {j.text}</div>{/each}
{/if}

<style>
  h4 { font-family: var(--font-display); font-size: 0.72rem; letter-spacing: 0.1em; text-transform: uppercase; color: var(--gold-2); margin: 1rem 0 0.4rem; font-weight: 600; }
  h4:first-child { margin-top: 0; }
  .q { border-left: 2px solid var(--line); padding: 0.2rem 0 0.2rem 0.6rem; margin-bottom: 0.5rem; }
  .q.cur { border-color: var(--gold); }
  .q strong { color: var(--ink); font-weight: 600; }
  .q.done { opacity: 0.6; }
  .tag { margin-left: 0.4rem; font-family: var(--font-display); font-size: 0.58rem; letter-spacing: 0.08em; text-transform: uppercase; color: var(--gold); border: 1px solid var(--gold-dim); border-radius: 99px; padding: 0 0.4rem; }
  .fact { font-size: 0.92rem; margin-bottom: 0.35rem; line-height: 1.35; }
  .k { font-family: var(--font-display); font-size: 0.58rem; letter-spacing: 0.08em; text-transform: uppercase; color: var(--gold-2); }
  .dead { text-decoration: line-through; opacity: 0.6; }
  .places { font-size: 0.9rem; }
</style>
