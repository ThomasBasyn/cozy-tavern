<script lang="ts">
  import Emblem from "#lib/hero/Emblem.svelte";
  import { usd } from "#lib/api.ts";
  interface C { id: string; name: string; status: string; session: number; lastPlayedAt: string | null; createdAt: string; location: string | null; turns: number; costUsd: number;
    hero: { name: string; className: string; summary: string; hp: number; hpMax: number; portrait?: string | null } | null }
  let { c }: { c: C } = $props();
  const when = $derived.by(() => {
    const d = new Date(c.lastPlayedAt ?? c.createdAt);
    const days = Math.floor((Date.now() - d.getTime()) / 86400000);
    return days <= 0 ? "today" : days === 1 ? "yesterday" : days < 30 ? `${days} days ago` : d.toLocaleDateString();
  });
</script>

<a class="cc" class:done={c.status === "finished"} href="/campaigns/{c.id}">
  {#if c.hero}<Emblem name={c.hero.name} className={c.hero.className} size={56} portrait={c.hero.portrait} />{/if}
  <span class="body">
    <strong>{c.name}</strong>
    <small>{c.hero?.name ?? "No hero"}{c.location ? ` · ${c.location}` : ""}</small>
    <small class="faint">
      {c.status === "finished" ? "Finished" : c.status === "paused" ? "Paused" : c.turns ? `Session ${c.session}` : "Not started"} · {when}{c.costUsd ? ` · ${usd(c.costUsd, 3)}` : ""}
    </small>
  </span>
  {#if c.hero && c.status !== "finished"}<span class="hp" class:low={c.hero.hp <= c.hero.hpMax / 3}>{c.hero.hp}/{c.hero.hpMax}</span>{/if}
</a>

<style>
  .cc { min-width: 0; display: flex; align-items: center; gap: 0.8rem; padding: 0.7rem 0.9rem; border: 1px solid var(--line); border-radius: 12px; text-decoration: none; color: var(--ink); background: #120d0a88; transition: border-color 0.15s, transform 0.15s; }
  .cc:hover { border-color: var(--gold-dim); transform: translateY(-2px); }
  .cc.done { opacity: 0.65; }
  .body { display: flex; flex-direction: column; flex: 1; min-width: 0; }
  strong { font-family: var(--font-display); color: var(--gold); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  small { font-size: 0.85rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hp { font-family: var(--font-display); font-size: 0.75rem; border: 1px solid #7fa86b66; color: #c8e0bb; border-radius: 99px; padding: 0.15rem 0.55rem; }
  .hp.low { border-color: #c4553f66; color: #f0b3a6; }
</style>
