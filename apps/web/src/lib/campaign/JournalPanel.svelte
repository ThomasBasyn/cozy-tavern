<script lang="ts">
  import type { CampaignView } from "./types.ts";
  import { api } from "#lib/api.ts";
  import { narrator } from "./narrator.svelte.ts";
  let { c, onAction }: { c: CampaignView; onAction?: (text: string) => void } = $props();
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
  const closed = $derived(c.quests.filter((q) => q.status !== "active" && q.status !== "available"));
  /** side jobs offered around the world, by place (the place you're in first) */
  const jobs = $derived.by(() => {
    const open = c.quests.filter((q) => q.status === "available");
    const byPlace = new Map<string, typeof open>();
    for (const q of open) { const k = q.placeId ?? ""; byPlace.set(k, [...(byPlace.get(k) ?? []), q]); }
    return [...byPlace.entries()]
      .map(([id, list]) => ({ place: c.places.find((p) => p.id === id) ?? null, here: id === c.location?.id || (c.around ?? []).includes(id), list }))
      .sort((a, b) => Number(b.here) - Number(a.here) || (a.place?.name ?? "").localeCompare(b.place?.name ?? ""));
  });
  const heardOf = $derived(c.places.filter((p) => p.heardOf && !c.quests.some((q) => q.status === "available" && q.placeId === p.id)));
  const visited = $derived(c.places.filter((p) => !p.heardOf && !p.big));
  const first = (name: string | null) => (name ?? "them").split(",")[0]!.split(" ")[0]!;
  function ask(q: CampaignView["quests"][number], here: boolean) {
    if (!onAction) return;
    onAction(here
      ? `I look for ${first(q.giver)} and ask about the job: ${q.title}.`
      : `I want to travel to ${q.place ?? "that place"}: ${q.giver ? q.giver.split(",")[0] : "someone"} there needs help (${q.title}).`);
  }
  const KIND: Record<string, string> = { decision: "Decision", promise: "Promise", debt: "Debt", relationship: "Bond", lore: "Lore", lead: "Lead" };
  const att = (a: number) => (a >= 3 ? "friend" : a >= 1 ? "warm" : a <= -3 ? "enemy" : a <= -1 ? "wary" : "neutral");
</script>

<h4>Quests</h4>
{#each active as q (q.id)}<div class="q" class:cur={q.current}><strong>{q.title}</strong>{#if q.current}<small class="tag">Current</small>{/if}<br /><small class="muted">{q.description}</small></div>{/each}
{#if !active.length}<p class="faint">No open quests.</p>{/if}
{#each closed as q (q.id)}<div class="q done"><strong>{q.title}</strong> <small class="faint">({q.status})</small></div>{/each}

{#if jobs.length || heardOf.length}
  <h4>Jobs & rumours</h4>
  <p class="faint hint">Things to do besides the main story. Ask around in the places below, or travel there.</p>
  {#each jobs as g (g.place?.id ?? "x")}
    <div class="place">
      <div class="ph"><strong>{g.place?.name ?? "Somewhere"}</strong>{#if g.here}<small class="tag">You are here</small>{:else if g.place?.where}<small class="faint"> · {g.place.where}</small>{/if}</div>
      {#if g.place?.rumour}<p class="rumour">“{g.place.rumour}”</p>{/if}
      {#each g.list as q (q.id)}
        <div class="job">
          <div class="jt"><strong>{q.title}</strong>{#if q.reward}<small class="pay">💰 {q.reward}</small>{/if}</div>
          <small class="muted">{q.description}{#if q.giver}{" "}<em>— {q.giver}</em>{/if}</small>
          {#if onAction}<button class="ghost tiny" onclick={() => ask(q, g.here)}>{g.here ? "Ask about it" : "Go there"}</button>{/if}
        </div>
      {/each}
    </div>
  {/each}
  {#each heardOf as p (p.id)}
    <div class="place quiet">
      <div class="ph"><strong>{p.name}</strong> <small class="faint">{p.kind}{p.where ? ` · ${p.where}` : ""}</small></div>
      {#if p.rumour}<p class="rumour">“{p.rumour}”</p>{/if}
      {#if onAction}<button class="ghost tiny" onclick={() => onAction?.(`I want to travel to ${p.name}.`)}>Go there</button>{/if}
    </div>
  {/each}
{/if}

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

{#if visited.length}
  <h4>Places you've been</h4>
  <p class="muted places">{visited.map((p) => p.name).join(" · ")}</p>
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
  .hint { font-size: 0.82rem; margin: -0.2rem 0 0.5rem; }
  .place { border: 1px solid var(--line); border-radius: 10px; padding: 0.5rem 0.6rem; margin-bottom: 0.5rem; background: #1a120c; }
  .place.quiet { background: transparent; }
  .ph strong { font-family: var(--font-display); color: var(--gold); font-weight: 600; letter-spacing: 0.03em; }
  .rumour { font-style: italic; color: var(--ink-dim); font-size: 0.88rem; margin: 0.25rem 0 0.35rem; }
  .job { border-top: 1px dashed var(--line); padding: 0.35rem 0 0.15rem; display: flex; flex-direction: column; gap: 0.2rem; align-items: flex-start; }
  .jt { display: flex; gap: 0.5rem; align-items: baseline; flex-wrap: wrap; }
  .pay { color: var(--gold-2); font-size: 0.78rem; }
  .tiny { padding: 0.1rem 0.55rem; font-size: 0.75rem; }
  .fact { font-size: 0.92rem; margin-bottom: 0.35rem; line-height: 1.35; }
  .k { font-family: var(--font-display); font-size: 0.58rem; letter-spacing: 0.08em; text-transform: uppercase; color: var(--gold-2); }
  .npc { display: flex; justify-content: space-between; align-items: center; gap: 0.4rem; }
  .vbtns { display: inline-flex; gap: 0.25rem; flex-shrink: 0; }
  .v { padding: 0.1rem 0.45rem; font-size: 0.75rem; }
  .v.on { color: var(--gold); border-color: var(--gold); }
  .dead { text-decoration: line-through; opacity: 0.6; }
  .places { font-size: 0.9rem; }
</style>
