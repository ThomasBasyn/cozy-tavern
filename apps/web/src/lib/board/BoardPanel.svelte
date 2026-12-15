<script lang="ts">
  /**
   * Loads the board of the place the hero is in (or one they zoomed to) and keeps it fresh.
   * In a fight it also runs the fight controls: aiming attacks and spells, your turn's actions,
   * and ending your turn (the enemies' moves and the DM's narration stream in via the page).
   */
  import { untrack } from "svelte";
  import { api } from "#lib/api.ts";
  import { gridDist, type Spot } from "@cozytavern/board";
  import BoardView from "./BoardView.svelte";
  import CombatHud from "./CombatHud.svelte";
  import type { BoardPayload, CombatSpell, CombatView, Targeting, Token } from "./types.ts";

  let {
    campaignId, refresh, onAction, onSend, onStream, live = null, onCombat, streaming = false,
  }: {
    campaignId: string;
    refresh: number;
    onAction: (text: string) => void;
    /** send an action to the DM right away (leaving the map) */
    onSend: (text: string) => void;
    /** run a fight request whose answer streams (enemy moves + the DM's narration) */
    onStream: (url: string, body?: unknown, status?: string) => Promise<void>;
    /** live fight updates while something streams */
    live?: { combat: CombatView | null; tokens: Token[] } | null;
    onCombat?: (c: CombatView | null) => void;
    streaming?: boolean;
  } = $props();

  let viewing = $state<string | null>(null); // null = where the hero is
  let data = $state<BoardPayload | null>(null);
  let drawing = $state<string | null>(null);
  let error = $state("");
  let zooming = $state(false);
  let none = $state(false);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let targeting = $state<Targeting | null>(null);
  let aimNote = $state("");
  let acting = $state(false);
  let confirmFight = $state<Token | null>(null);
  let sneak = $state(false);
  let motion = $state<{ paths: Record<string, Spot[]>; at: number } | null>(null);

  // time passes on the map: every few seconds the people here go about their business
  $effect(() => {
    const t = setInterval(async () => {
      if (!data || fight || streaming || moving || document.hidden || data.board.scale === "region" || data.board.scale === "world" || !data.heroHere) return;
      try {
        const r = await api<{ paths: Record<string, Spot[]> }>(`/api/campaigns/${campaignId}/board/tick`, { method: "POST", json: {} });
        const ids = Object.keys(r.paths);
        if (!ids.length || !data) return;
        motion = { paths: r.paths, at: Date.now() };
        data = { ...data, tokens: data.tokens.map((t) => { const p = r.paths[t.id]; const end = p?.[p.length - 1]; return end ? { ...t, x: end.x, y: end.y } : t; }) };
      } catch { /* the next tick tries again */ }
    }, 7000);
    return () => clearInterval(t);
  });
  /** standing on a way out: offer to leave */
  let leaving = $state<{ exit: string | null; dir: string | null } | null>(null);

  const DIRS: Record<string, string> = { n: "north", s: "south", e: "east", w: "west" };
  /** Is this square a way off the map? An exit, or the open edge of an outdoor map. */
  function wayOut(at: { x: number; y: number }): { exit: string | null; dir: string | null } | null {
    if (!data) return null;
    const b = data.board;
    if (b.scale === "region" || b.scale === "world") return null;
    const exit = Object.entries(b.exits).find(([, p]) => Math.abs(p.x - at.x) <= 1 && Math.abs(p.y - at.y) <= 1)?.[0] ?? null;
    const edge = at.y === 0 ? "n" : at.y === b.h - 1 ? "s" : at.x === 0 ? "w" : at.x === b.w - 1 ? "e" : null;
    // inside a building the walls are the edge: only real exits lead out
    const dir = edge && b.scale !== "interior" ? DIRS[edge]! : null;
    return exit || dir ? { exit, dir } : null;
  }

  function leave(text: string) {
    leaving = null;
    onSend(text);
  }
  let spotted = $state("");

  const fight = $derived(data?.combat && data.combat.status === "active" && data.heroHere ? data.combat : null);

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
      if (!r.combat) targeting = null;
      onCombat?.(r.heroHere ? r.combat : null);
    } catch (e) {
      error = (e as Error).message;
    }
  }

  // reload after every turn, and when the viewed place changes
  $effect(() => { refresh; viewing; campaignId; load(); return () => { if (timer) clearTimeout(timer); }; });

  // live fight updates (enemy turns while the round streams)
  $effect(() => {
    const l = live;
    if (!l) return;
    untrack(() => {
      if (!data || !data.heroHere) return;
      const neutral = data.tokens.filter((t) => t.side === "neutral" || (t.kind === "npc" && !t.side && !l.tokens.some((x) => x.id === t.id)));
      data = {
        ...data, combat: l.combat, tokens: [...l.tokens, ...neutral.filter((n) => !l.tokens.some((x) => x.id === n.id))],
        movement: l.combat ? { speedFt: l.combat.budget.speedFt, usedFt: l.combat.budget.movedFt, inFight: true } : data.movement,
      };
      onCombat?.(l.combat);
    });
  });

  function applyFight(r: { combat: CombatView; tokens: Token[]; explored?: string }) {
    if (!data) return;
    const neutral = data.tokens.filter((t) => t.side === "neutral");
    data = {
      ...data, combat: r.combat, tokens: [...r.tokens, ...neutral.filter((n) => !r.tokens.some((x) => x.id === n.id))],
      explored: r.explored ?? data.explored,
      movement: { speedFt: r.combat.budget.speedFt, usedFt: r.combat.budget.movedFt, inFight: true },
    };
    onCombat?.(r.combat);
  }

  let moving = false;
  async function move(to: { x: number; y: number }) {
    moving = true;
    try {
      const r = await api<{ path: { x: number; y: number }[]; end?: { x: number; y: number }; usedFt: number; speedFt: number; explored: string; combat?: CombatView; ended?: boolean; spotted?: { names: string[] } | null; paths?: Record<string, Spot[]> }>(`/api/campaigns/${campaignId}/board/move`, { method: "POST", json: { ...to, sneak } });
      if (r.combat) {
        await load();
        if (r.ended) endTurn();
        return null;
      }
      if (r.paths) motion = { paths: r.paths, at: Date.now() };
      if (data) {
        const hero = data.tokens.find((t) => t.kind === "hero");
        const end = r.end ?? to;
        if (hero) { hero.x = end.x; hero.y = end.y; }
        data.movement.usedFt = r.usedFt;
        data.explored = r.explored;
        data = { ...data, tokens: [...data.tokens] };
      }
      // tokens that come into view: refresh quietly
      load();
      // walked onto a way out: offer to leave (unless someone just spotted you)
      if (!r.spotted && !fight) leaving = wayOut(r.end ?? to);
      // someone hostile saw you: you stop there and the DM reacts
      if (r.spotted) {
        spotted = `${r.spotted.names.join(" and ")} ${r.spotted.names.length > 1 ? "spot" : "spots"} you!`;
        setTimeout(() => (spotted = ""), 6000);
        onStream(`/api/campaigns/${campaignId}/turn`, { kind: "event" }, "Someone has seen you…").then(load);
      }
      return null;
    } catch (e) { return (e as Error).message; } finally { moving = false; }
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

  /* ---------------------------------------------------------------- fight */

  async function act(a: Record<string, unknown>): Promise<boolean> {
    if (acting) return false;
    acting = true; aimNote = ""; error = "";
    try {
      const r = await api<{ combat: CombatView; tokens: Token[]; explored: string; ended: boolean }>(`/api/campaigns/${campaignId}/combat/act`, { method: "POST", json: a });
      applyFight(r);
      if (r.ended) { targeting = null; endTurn(); }
      return true;
    } catch (e) {
      aimNote = (e as Error).message;
      if (!targeting) error = aimNote;
      return false;
    } finally { acting = false; }
  }

  async function aimAttack(attack: string, opts: { smite?: number; offhand?: boolean } = {}) {
    aimNote = "";
    try {
      const r = await api<{ targets: { id: string; ok: boolean; reason: string; why?: string; advantage?: string; ac?: number; toHit?: number }[] }>(`/api/campaigns/${campaignId}/combat/preview?attack=${encodeURIComponent(attack)}`);
      targeting = { mode: "attack", attack, ...opts, valid: new Map(r.targets.map((t) => [t.id, t])) };
      if (!r.targets.some((t) => t.ok)) aimNote = r.targets[0]?.reason ?? "No enemy in reach. Move closer first.";
    } catch (e) { error = (e as Error).message; }
  }

  function aimSpell(spell: CombatSpell, slot: number) {
    aimNote = "";
    const s = spell;
    // spells without a target or area: cast right away
    if (s.kind === "utility" && !s.area) { act({ type: "cast", spell: s.index, slot: s.level ? slot : undefined }); return; }
    targeting = { mode: "spell", spell: s, slot, picked: [], point: null };
  }

  function confirmSpell() {
    if (!targeting || targeting.mode !== "spell") return;
    const t = targeting;
    act({ type: "cast", spell: t.spell.index, slot: t.spell.level ? t.slot : undefined, targets: t.picked.length ? t.picked : undefined, ...(t.point ? { x: t.point.x, y: t.point.y } : {}) })
      .then((ok) => { if (ok) targeting = null; });
  }

  async function onTarget(spot: Spot, token: Token | null) {
    const t = targeting;
    if (!t || !data) return;
    aimNote = "";
    if (t.mode === "attack") {
      if (!token || token.kind !== "foe") { aimNote = "Tap an enemy."; return; }
      const v = t.valid.get(token.id);
      if (v && !v.ok) { aimNote = v.reason; return; }
      const ok = await act({ type: t.offhand ? "offhand" : "attack", attack: t.attack, target: token.id, smite: t.smite });
      // keep aiming while Extra Attack leaves attacks this turn
      if (ok && data.combat && data.combat.budget.attacksLeft > 0 && !t.offhand) aimAttack(t.attack, { smite: t.smite });
      else if (ok) targeting = null;
      return;
    }
    if (t.mode === "help" || t.mode === "martial-arts") {
      if (!token || token.kind !== "foe") { aimNote = "Tap an enemy next to you."; return; }
      const ok = await act(t.mode === "help" ? { type: "help", target: token.id } : { type: "feature", feature: "martial-arts", target: token.id });
      if (ok) targeting = null;
      return;
    }
    // spells
    const s = t.spell;
    if (s.area) {
      if (s.area.shape === "emanation") return;
      const hero = data.tokens.find((x) => x.kind === "hero");
      if (hero && !s.area.fromSelf && gridDist(hero, spot) * data.board.ftPerTile > s.rangeFt) { aimNote = `Out of range (${s.rangeFt} ft).`; return; }
      targeting = { ...t, point: spot };
      return;
    }
    const friendly = s.kind === "heal" || s.kind === "buff";
    if (!token) { aimNote = friendly ? "Tap yourself or an ally." : "Tap a target."; return; }
    if (friendly) {
      if (token.kind === "foe") { aimNote = "Pick yourself or an ally."; return; }
      if (s.kind === "heal" || s.maxTargets <= 1) {
        const ok = await act({ type: "cast", spell: s.index, slot: s.level ? t.slot : undefined, targets: [token.id] });
        if (ok) targeting = null;
        return;
      }
      const picked = t.picked.includes(token.id) ? t.picked.filter((x) => x !== token.id) : [...t.picked, token.id];
      targeting = { ...t, picked };
      return;
    }
    if (token.kind !== "foe") { aimNote = "Pick an enemy."; return; }
    if (s.kind === "missile" || (s.kind === "save" && s.maxTargets > 1)) {
      targeting = { ...t, picked: [...t.picked, token.id] };
      return;
    }
    const ok = await act({ type: "cast", spell: s.index, slot: s.level ? t.slot : undefined, targets: [token.id] });
    if (ok) targeting = null;
  }

  /** Tap an enemy -> attack with whatever reaches. */
  async function quickAttack(token: Token) {
    if (!data?.combat || !data.combat.yourTurn) return;
    const hero = data.tokens.find((t) => t.kind === "hero");
    if (!hero) return;
    const d = gridDist(hero, token) * data.board.ftPerTile;
    const a = data.combat.attacks.find((x) => x.melee && d <= x.reachFt) ?? data.combat.attacks.find((x) => x.ranged && x.range && d <= x.range.long);
    if (!a) { error = `Nothing reaches ${token.name} from here (${d} ft). Move closer first.`; return; }
    const ok = await act({ type: "attack", attack: a.name, target: token.id });
    if (ok && data.combat && data.combat.budget.attacksLeft > 0) aimAttack(a.name);
  }

  async function endTurn() {
    targeting = null; aimNote = "";
    await onStream(`/api/campaigns/${campaignId}/combat/end-turn`);
    await load();
  }

  async function yieldFight() {
    if (!confirm("Yield? You throw down your weapon and the enemy decides what happens to you.")) return;
    targeting = null;
    await onStream(`/api/campaigns/${campaignId}/combat/yield`);
    await load();
  }

  async function startFight(token: Token) {
    confirmFight = null;
    await onStream(`/api/campaigns/${campaignId}/combat/start`, { target: token.id });
    await load();
  }
</script>

<div class="panel-board" class:fighting={!!fight}>
  {#if data}
    <BoardView
      {data} {zooming}
      targeting={fight?.yourTurn ? targeting : null}
      onMove={move}
      onAction={onAction}
      onZoomOut={zoomOut}
      onZoomIn={(id) => (viewing = id === data?.current.id ? null : id)}
      onHome={() => (viewing = null)}
      {onTarget}
      onStartFight={(t) => (confirmFight = t)}
      onQuickAttack={quickAttack}
      {sneak}
      onSneak={(v) => (sneak = v)}
      onLeave={(at) => (leaving = wayOut(at))}
      {motion}
    >
      {#snippet hud()}
        {#if fight}
          <CombatHud
            combat={fight} busy={streaming || acting} {targeting} {aimNote}
            onAct={(a) => act(a)}
            onAimAttack={aimAttack}
            onAimSpell={aimSpell}
            onAim={(t) => { targeting = t; aimNote = ""; }}
            onConfirmSpell={confirmSpell}
            onEndTurn={endTurn}
            onYield={yieldFight}
          />
        {/if}
      {/snippet}
    </BoardView>
  {/if}
  {#if confirmFight}
    <div class="confirm">
      <p><strong>Attack {confirmFight.name}?</strong></p>
      <p class="small">A fight starts on the map. They don't see it coming, so they're slow to react (initiative with disadvantage). People remember who drew steel first.</p>
      <div class="row"><button class="danger" onclick={() => startFight(confirmFight!)}>⚔ Attack</button><button class="ghost" onclick={() => (confirmFight = null)}>Never mind</button></div>
    </div>
  {/if}
  {#if leaving && data && !fight}
    <div class="confirm leave">
      <p><strong>Leave {data.location.name}?</strong></p>
      <p class="small">{leaving.exit ? `This way leads out: ${leaving.exit}.` : `The ${leaving.dir === "north" || leaving.dir === "south" ? "road" : "land"} goes on to the ${leaving.dir}.`} The DM takes you to wherever it leads.</p>
      <div class="opts">
        {#if leaving.exit}<button onclick={() => leave(`I go through: ${leaving!.exit}.`)}>➜ {leaving.exit}</button>{/if}
        {#if leaving.dir && !leaving.exit}<button onclick={() => leave(`I leave ${data!.location.name} and head ${leaving!.dir}.`)}>➜ Head {leaving.dir}</button>{/if}
        {#if data.canZoomOut}<button class="ghost" onclick={() => { leaving = null; zoomOut(); }}>🗺 Pick a place on the bigger map</button>{/if}
        <button class="ghost" onclick={() => (leaving = null)}>Stay here</button>
      </div>
    </div>
  {/if}
  {#if drawing || (!data && !none && !error)}
    <div class="state"><div class="quill">✒</div><p>{drawing ? `Drawing the map of ${drawing}…` : "Unrolling the map…"}</p><small>The first time a place is mapped this takes a little while. After that it stays the same.</small></div>
  {:else if none}
    <div class="state"><p>Begin the tale to see where you are.</p></div>
  {/if}
  {#if spotted}<div class="spotted">👁 {spotted}</div>{/if}
  {#if error}<div class="err">{error} <button class="ghost tiny" onclick={() => { error = ""; load(); }}>✕</button></div>{/if}
</div>

<style>
  .panel-board { position: relative; width: 100%; height: 100%; min-height: 0; border: 1px solid var(--line); border-radius: 14px; overflow: hidden; background: #0d0907; }
  .panel-board.fighting { border-color: #c4553f88; box-shadow: 0 0 24px #c4553f22 inset; --card-bottom: 100px; --msg-bottom: 104px; }
  .state { position: absolute; inset: 0; display: grid; place-content: center; text-align: center; padding: 1rem; color: var(--ink-dim); background: rgba(13,9,7,0.75); }
  .state p { font-style: italic; margin: 0.4rem 0; }
  .state small { color: var(--ink-faint); max-width: 22rem; }
  .quill { font-size: 2rem; color: var(--gold); animation: write 1.4s ease-in-out infinite; }
  @keyframes write { 50% { transform: translate(6px, -3px) rotate(-8deg); } }
  .err { position: absolute; top: 100px; left: 50%; transform: translateX(-50%); z-index: 8; background: rgba(40,14,10,0.94); border: 1px solid #c4553f88; color: #f0b3a6; border-radius: 8px; padding: 0.35rem 0.7rem; font-size: 0.85rem; max-width: 90%; }
  .spotted { position: absolute; top: 100px; left: 50%; transform: translateX(-50%); z-index: 8; background: rgba(60,20,12,0.95); border: 1px solid #e0704f; color: #ffd8c8; border-radius: 10px; padding: 0.4rem 0.9rem; font-family: var(--font-display); letter-spacing: 0.04em; box-shadow: 0 0 18px #e0704f55; animation: pop 0.25s ease-out; }
  @keyframes pop { from { transform: translateX(-50%) scale(0.85); opacity: 0; } }
  .tiny { padding: 0.1rem 0.5rem; font-size: 0.65rem; margin-left: 0.4rem; }
  .confirm { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); z-index: 9; width: min(360px, calc(100% - 24px)); background: rgba(24,17,12,0.98); border: 1px solid #c4553f; border-radius: 12px; padding: 0.8rem 0.9rem; box-shadow: 0 10px 30px #000c; }
  .confirm p { margin: 0 0 0.5rem; }
  .confirm.leave { border-color: var(--gold-dim); top: auto; bottom: 56px; transform: translateX(-50%); }
  .confirm .opts { display: flex; flex-direction: column; gap: 0.35rem; }
  .confirm .opts button { width: 100%; text-align: left; }
  .confirm strong { font-family: var(--font-display); color: var(--gold); }
  .confirm .small { font-size: 0.85rem; color: var(--ink-dim); }
  .row { display: flex; gap: 0.5rem; }
</style>
