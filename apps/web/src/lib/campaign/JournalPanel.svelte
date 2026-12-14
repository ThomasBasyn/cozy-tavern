<script lang="ts">
  import type { CampaignView } from "./types.ts";
  import { api } from "#lib/api.ts";
  import { narrator } from "./narrator.svelte.ts";
  let { c }: { c: CampaignView } = $props();
  let previewing = $state<string | null>(null);
  let voiceErr = $state("");
  const LINES = ["Well met, traveller.", "You'd best keep your voice down around here.", "Coin first. Then we talk.", "I knew your family, once."];
  function preview(n: CampaignView["npcs"][number]) {
    if (!n.voice) return;
    narrator.stop();
    previewing = n.id; voiceErr = "";
    const line = `${LINES[n.name.length % LINES.length]} The name's ${n.name.split(" ")[0]}.`;
    const a = new Audio(`/api/tts/preview?voice=${encodeURIComponent(n.voice)}&text=${encodeURIComponent(line)}`);
    a.volume = narrator.volume;
    a.onended = () => (previewing = null);
    a.onerror = () => { previewing = null; voiceErr = "The voice server didn't answer."; };
    a.play().catch(() => (previewing = null));
  }
  async function setVoice(n: CampaignView["npcs"][number], voice: "auto" | "female" | "male") {
    try { const r = await api<{ voice: string }>(`/api/campaigns/${c.id}/npcs/${n.id}/voice`, { method: "PUT", json: { voice } }); n.voice = r.voice; preview(n); }
    catch (e) { voiceErr = (e as Error).message; }
  }
  const isFemale = (v: string | null) => !!v && /^[ab]f_/.test(v);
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
  {#if voiceErr}<p class="msg error">{voiceErr}</p>{/if}
  {#each c.npcs as n (n.id)}
    <div class="fact npc">
      <span><strong class:dead={!n.alive}>{n.name}</strong> <small class="faint">{n.alive ? att(n.attitude) : "dead"}{n.companion ? " · companion" : ""}</small></span>
      {#if n.alive}
        <span class="vbtns">
          {#if n.voice}<button class="ghost v" title="Hear their voice" onclick={() => preview(n)}>{previewing === n.id ? "…" : "🔊"}</button>{/if}
          <button class="ghost v" class:on={isFemale(n.voice)} title="Female voice" onclick={() => setVoice(n, "female")}>♀</button>
          <button class="ghost v" class:on={!!n.voice && !isFemale(n.voice)} title="Male voice" onclick={() => setVoice(n, "male")}>♂</button>
          <button class="ghost v" title="Another voice (same gender)" onclick={() => setVoice(n, "auto")}>↻</button>
        </span>
      {/if}
    </div>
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
  .npc { display: flex; justify-content: space-between; align-items: center; gap: 0.4rem; }
  .vbtns { display: inline-flex; gap: 0.25rem; flex-shrink: 0; }
  .v { padding: 0.1rem 0.45rem; font-size: 0.75rem; }
  .v.on { color: var(--gold); border-color: var(--gold); }
  .dead { text-decoration: line-through; opacity: 0.6; }
  .places { font-size: 0.9rem; }
</style>
