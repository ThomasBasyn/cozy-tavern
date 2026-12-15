<script lang="ts">
  import Avatar from "./Avatar.svelte";
  import { showImage } from "#lib/art/lightbox.svelte.ts";
  import { goto } from "$app/navigation";
  import { api, usd } from "#lib/api.ts";
  import type { CampaignView } from "./types.ts";

  let { c, reload, busy }: { c: CampaignView; reload: () => Promise<void>; busy: boolean } = $props();

  let personas = $state<{ id: string; name: string }[]>([]);
  let msg = $state<{ kind: "ok" | "error"; text: string } | null>(null);
  let wish = $state("");
  let rulesText = $state("");
  let editingRules = $state(false);
  let ending = $state(false);
  let recap = $state("");

  $effect(() => { api<{ personas: { id: string; name: string }[] }>("/api/campaigns/options").then((o) => (personas = o.personas)).catch(() => {}); });

  const say = (kind: "ok" | "error", text: string) => { msg = { kind, text }; setTimeout(() => { if (msg?.text === text) msg = null; }, 4000); };

  async function addWish() {
    if (wish.trim().length < 2) return;
    try { await api(`/api/campaigns/${c.id}/steer`, { method: "POST", json: { text: wish.trim() } }); wish = ""; await reload(); }
    catch (e) { say("error", (e as Error).message); }
  }
  async function dropWish(id: string) { await api(`/api/campaigns/${c.id}/steer/${id}`, { method: "DELETE" }); await reload(); }

  function editRules() { rulesText = c.houseRules.map((r) => r.text).join("\n"); editingRules = true; }
  async function saveRules() {
    const rules = rulesText.split("\n").map((r) => r.trim()).filter(Boolean).slice(0, 20);
    try { await api(`/api/campaigns/${c.id}/house-rules`, { method: "PUT", json: { rules } }); editingRules = false; await reload(); say("ok", "House rules saved."); }
    catch (e) { say("error", (e as Error).message); }
  }

  let paintingDm = $state(false);
  async function paintDm() {
    if (!c.persona) return;
    if (c.persona.portrait && !confirm("Paint a new portrait of the DM? It's used in every campaign with this DM.")) return;
    paintingDm = true; msg = null;
    try {
      const r = await api<{ portrait: string }>(`/api/personas/${c.persona.id}/portrait`, { method: "POST" });
      c.persona.portrait = r.portrait;
    } catch (e) { msg = { kind: "error", text: (e as Error).message }; }
    finally { paintingDm = false; }
  }

  async function update(patch: Record<string, unknown>, okText = "Saved.") {
    try { await api(`/api/campaigns/${c.id}`, { method: "PUT", json: patch }); await reload(); say("ok", okText); }
    catch (e) { say("error", (e as Error).message); }
  }

  async function endSession() {
    ending = true;
    try { const r = await api<{ recap: string; next: number }>(`/api/campaigns/${c.id}/end-session`, { method: "POST" }); recap = r.recap; await reload(); }
    catch (e) { say("error", (e as Error).message); }
    ending = false;
  }

  // permanent delete with a typed word
  const WORDS = ["ember", "lantern", "goblin", "tavern", "dragon", "candle", "raven", "anvil", "thistle", "barrel", "harbor", "willow", "cinder", "falcon", "marble"];
  let delOpen = $state(false);
  let delWord = $state("");
  let delInput = $state("");
  let delError = $state("");
  function openDelete() { delWord = WORDS[Math.floor(Math.random() * WORDS.length)]!; delInput = ""; delError = ""; delOpen = true; }
  async function confirmDelete() {
    if (delInput.trim().toLowerCase() !== delWord) return;
    try { await api(`/api/campaigns/${c.id}`, { method: "DELETE", json: { confirm: true } }); goto("/campaigns"); }
    catch (e) { delError = (e as Error).message; }
  }
</script>

{#if msg}<p class="msg {msg.kind}">{msg.text}</p>{/if}

<h4>Steer the story</h4>
<p class="faint small">Wishes the DM weaves in gently, without breaking the story.</p>
{#each c.steering as s (s.id)}<div class="pill"><span>{s.text}</span><button class="ghost x" aria-label="Remove wish" onclick={() => dropWish(s.id)}>✕</button></div>{/each}
<div class="row nowrap">
  <input maxlength="300" bind:value={wish} placeholder="e.g. More intrigue, less combat" onkeydown={(e) => { if (e.key === "Enter") addWish(); }} />
  <button class="ghost" onclick={addWish} disabled={wish.trim().length < 2}>Add</button>
</div>

<h4>House rules</h4>
{#if editingRules}
  <textarea rows="5" bind:value={rulesText} placeholder="One rule per line"></textarea>
  <div class="row" style="margin-top: 0.4rem"><button onclick={saveRules}>Save</button><button class="ghost" onclick={() => (editingRules = false)}>Cancel</button></div>
{:else}
  {#if c.houseRules.length}<ul>{#each c.houseRules as r (r.id)}<li>{r.text}</li>{/each}</ul>{:else}<p class="faint small">None. Standard SRD 5.2 rules.</p>{/if}
  <button class="ghost tiny" onclick={editRules}>Edit house rules</button>
{/if}

<h4>Dungeon Master</h4>
<div class="dm">
  <button class="face" onclick={() => c.persona?.portrait && showImage(c.persona.portrait, c.persona.name)} disabled={!c.persona?.portrait}>
    <Avatar name="DM" kind="dm" portrait={c.persona?.portrait} size={56} />
    {#if paintingDm || c.persona?.portraitPending}<span class="brush">🖌</span>{/if}
  </button>
  <div class="dmside">
    <select value={c.persona?.id ?? ""} onchange={(e) => update({ personaId: (e.currentTarget as HTMLSelectElement).value || null }, "DM style changed.")}>
      {#each personas as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
    </select>
    {#if c.persona}<button class="ghost tiny" disabled={paintingDm} onclick={paintDm}>{paintingDm ? "Painting…" : c.persona.portrait ? "🎨 Repaint the DM" : "🎨 Paint the DM"}</button>{/if}
  </div>
</div>
<label for="rating">Content</label>
<select id="rating" value={c.contentRating} onchange={(e) => update({ contentRating: (e.currentTarget as HTMLSelectElement).value }, "Content rating changed.")}>
  <option value="cozy">Cozy</option><option value="standard">Standard</option><option value="mature">Mature</option>
</select>

<h4>Session {c.session}</h4>
<p class="faint small">Ending a session writes a recap to the chronicle and tidies the DM's memory. Good to do when you stop for the day.</p>
<button class="ghost" onclick={endSession} disabled={ending || busy || !c.started}>{ending ? "Writing the recap…" : "End session"}</button>
{#if recap}<p class="recap"><em>{recap}</em></p>{/if}

<h4>Campaign</h4>
<p class="small">Spent on AI so far: <strong>{usd(c.costUsd, 4)}</strong></p>
<div class="row">
  {#if c.status === "finished"}
    <button class="ghost" onclick={() => update({ status: "active" }, "Campaign reopened.")}>Reopen</button>
  {:else}
    <button class="ghost" onclick={() => update({ status: "finished" }, "The tale is closed. Your hero is free for new adventures.")}>Finish campaign</button>
  {/if}
  <button class="danger" onclick={openDelete}>Delete…</button>
</div>

{#if delOpen}
  <div class="modal-back" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) delOpen = false; }}>
    <div class="modal panel" role="dialog" aria-modal="true" aria-labelledby="del-title">
      <h2 id="del-title">Delete "{c.name}"?</h2>
      <p>This permanently erases the whole story, its places and its people. Your hero survives and keeps what they gained.</p>
      <label for="delw">Type <strong class="word">{delWord}</strong> to confirm</label>
      <input id="delw" bind:value={delInput} autocomplete="off" autocapitalize="off" spellcheck="false" />
      {#if delError}<p class="msg error">{delError}</p>{/if}
      <div class="row" style="margin-top: 1rem; justify-content: flex-end">
        <button class="ghost" onclick={() => (delOpen = false)}>Cancel</button>
        <button class="danger solid" disabled={delInput.trim().toLowerCase() !== delWord} onclick={confirmDelete}>Delete forever</button>
      </div>
    </div>
  </div>
{/if}

<style>
  h4 { font-family: var(--font-display); font-size: 0.72rem; letter-spacing: 0.1em; text-transform: uppercase; color: var(--gold-2); margin: 1.1rem 0 0.4rem; font-weight: 600; }
  h4:first-of-type { margin-top: 0; }
  .small { font-size: 0.88rem; }
  .nowrap { flex-wrap: nowrap; }
  .pill { display: flex; justify-content: space-between; align-items: center; gap: 0.4rem; border: 1px solid var(--line); border-radius: 8px; padding: 0.25rem 0.5rem; margin-bottom: 0.35rem; font-size: 0.92rem; background: #120d0a; }
  .x { padding: 0.15rem 0.45rem; }
  .tiny { padding: 0.2rem 0.6rem; font-size: 0.7rem; }
  ul { margin: 0 0 0.4rem; padding-left: 1.1rem; font-size: 0.92rem; }
  .recap { font-size: 0.92rem; border-left: 2px solid var(--gold-dim); padding-left: 0.6rem; margin-top: 0.6rem; }
  .modal-back { position: fixed; inset: 0; background: #000b; display: grid; place-items: center; z-index: 50; padding: 1rem; }
  .modal { max-width: 440px; width: 100%; }
  .word { color: var(--red); font-family: var(--font-mono); }
  .danger.solid:not(:disabled) { background: var(--red); color: #fff; }
  .dm { display: flex; gap: 0.7rem; align-items: center; }
  .dmside { flex: 1; display: flex; flex-direction: column; gap: 0.3rem; align-items: flex-start; }
  .face { position: relative; padding: 0; border: 0; background: none; border-radius: 50%; cursor: zoom-in; }
  .face:disabled { cursor: default; opacity: 1; }
  .brush { position: absolute; inset: 0; display: grid; place-items: center; background: #0008; border-radius: 50%; }
</style>
