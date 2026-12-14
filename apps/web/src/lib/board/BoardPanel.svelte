<script lang="ts">
  /** Loads the board of the place the hero is in (or one they zoomed to) and keeps it fresh. */
  import { api } from "#lib/api.ts";
  import BoardView from "./BoardView.svelte";
  import type { BoardPayload } from "./types.ts";

  let { campaignId, refresh, onAction }: { campaignId: string; refresh: number; onAction: (text: string) => void } = $props();

  let viewing = $state<string | null>(null); // null = where the hero is
  let data = $state<BoardPayload | null>(null);
  let drawing = $state<string | null>(null);
  let error = $state("");
  let zooming = $state(false);
  let none = $state(false);
  let timer: ReturnType<typeof setTimeout> | null = null;

  async function load() {
    if (timer) { clearTimeout(timer); timer = null; }
    try {
      const q = viewing ? `?location=${viewing}` : "";
      const r = await api<BoardPayload | { status: "drawing"; location: { id: string; name: string } } | { status: "none" }>(`/api/campaigns/${campaignId}/board${q}`);
      if (r.status === "none") { none = true; data = null; return; }
      none = false;
      if (r.status === "drawing") {
        drawing = r.location.name;
        timer = setTimeout(load, 2500);
        return;
      }
      drawing = null; error = "";
      data = r;
    } catch (e) {
      error = (e as Error).message;
    }
  }

  // reload after every turn, and when the viewed place changes
  $effect(() => { refresh; viewing; campaignId; load(); return () => { if (timer) clearTimeout(timer); }; });

  async function move(to: { x: number; y: number }) {
    try {
      const r = await api<{ path: { x: number; y: number }[]; usedFt: number; speedFt: number; explored: string }>(`/api/campaigns/${campaignId}/board/move`, { method: "POST", json: to });
      if (data) {
        const hero = data.tokens.find((t) => t.kind === "hero");
        if (hero) { hero.x = to.x; hero.y = to.y; }
        data.movement.usedFt = r.usedFt;
        data.explored = r.explored;
        data = { ...data, tokens: [...data.tokens] };
      }
      // tokens that come into view: refresh quietly
      load();
      return null;
    } catch (e) { return (e as Error).message; }
  }

  async function zoomOut() {
    if (!data) return;
    if (data.parent) { viewing = data.parent.id === data.current.id ? null : data.parent.id; return; }
    zooming = true;
    try {
      const r = await api<{ locationId: string }>(`/api/campaigns/${campaignId}/board/zoom-out`, { method: "POST", json: { from: data.location.id } });
      viewing = r.locationId === data.current.id ? null : r.locationId;
    } catch (e) { error = (e as Error).message; } finally { zooming = false; }
  }
</script>

<div class="panel-board">
  {#if data}
    <BoardView
      {data} {zooming}
      onMove={move}
      onAction={onAction}
      onZoomOut={zoomOut}
      onZoomIn={(id) => (viewing = id === data?.current.id ? null : id)}
      onHome={() => (viewing = null)}
    />
  {/if}
  {#if drawing || (!data && !none && !error)}
    <div class="state"><div class="quill">✒</div><p>{drawing ? `Drawing the map of ${drawing}…` : "Unrolling the map…"}</p><small>The first time a place is mapped this takes a little while. After that it stays the same.</small></div>
  {:else if none}
    <div class="state"><p>Begin the tale to see where you are.</p></div>
  {/if}
  {#if error}<div class="err">{error} <button class="ghost tiny" onclick={() => { error = ""; load(); }}>Retry</button></div>{/if}
</div>

<style>
  .panel-board { position: relative; width: 100%; height: 100%; min-height: 0; border: 1px solid var(--line); border-radius: 14px; overflow: hidden; background: #0d0907; }
  .state { position: absolute; inset: 0; display: grid; place-content: center; text-align: center; padding: 1rem; color: var(--ink-dim); background: rgba(13,9,7,0.75); }
  .state p { font-style: italic; margin: 0.4rem 0; }
  .state small { color: var(--ink-faint); max-width: 22rem; }
  .quill { font-size: 2rem; color: var(--gold); animation: write 1.4s ease-in-out infinite; }
  @keyframes write { 50% { transform: translate(6px, -3px) rotate(-8deg); } }
  .err { position: absolute; top: 60px; left: 50%; transform: translateX(-50%); background: rgba(40,14,10,0.92); border: 1px solid #c4553f88; color: #f0b3a6; border-radius: 8px; padding: 0.35rem 0.7rem; font-size: 0.85rem; }
  .tiny { padding: 0.1rem 0.5rem; font-size: 0.65rem; margin-left: 0.4rem; }
</style>
