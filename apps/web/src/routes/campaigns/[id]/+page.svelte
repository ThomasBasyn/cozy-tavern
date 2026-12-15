<script lang="ts">
  import { page } from "$app/state";
  import { tick } from "svelte";
  import { api } from "#lib/api.ts";
  import { postStream } from "#lib/campaign/stream.ts";
  import { MOODS, inline, prose, type Block, type CampaignView, type Roll, type Turn } from "#lib/campaign/types.ts";
  import Avatar from "#lib/campaign/Avatar.svelte";
  import Emblem from "#lib/hero/Emblem.svelte";
  import RollCard from "#lib/campaign/RollCard.svelte";
  import ScenePanel from "#lib/campaign/ScenePanel.svelte";
  import HeroPanel from "#lib/campaign/HeroPanel.svelte";
  import JournalPanel from "#lib/campaign/JournalPanel.svelte";
  import TablePanel from "#lib/campaign/TablePanel.svelte";
  import GearPanel from "#lib/campaign/GearPanel.svelte";
  import BoardPanel from "#lib/board/BoardPanel.svelte";
  import type { CombatView, Token } from "#lib/board/types.ts";
  import { narrator } from "#lib/campaign/narrator.svelte.ts";
  import { showImage } from "#lib/art/lightbox.svelte.ts";

  const id = $derived(page.params.id!);

  let c = $state<CampaignView | null>(null);
  let turns = $state<Turn[]>([]);
  let more = $state(false);
  let loadError = $state("");
  let tab = $state<"scene" | "hero" | "gear" | "journal" | "table">("scene");
  let sheetOpen = $state(false); // side panel as a drawer (smaller screens)
  let mapMode = $state(false);   // phones: show the map instead of the story
  let boardTick = $state(0);     // bump to reload the board
  let boardLive = $state<{ combat: CombatView | null; tokens: Token[] } | null>(null); // fight updates while streaming
  let fightView = $state<CombatView | null>(null);

  let input = $state("");
  let ooc = $state(false);
  let error = $state("");
  let live = $state<null | { kind: "dm" | "ooc"; text: string; rolls: Roll[]; status: string; changes: string[] }>(null);
  let scroller = $state<HTMLDivElement | null>(null);
  let box = $state<HTMLTextAreaElement | null>(null);

  const busy = $derived(!!live);
  let autoRead = $state(false);
  $effect(() => {
    api<{ voiceOn: boolean; voiceVolume: number }>("/api/settings").then((st) => { autoRead = st.voiceOn; narrator.volume = st.voiceVolume; }).catch(() => {});
    return () => narrator.stop();
  });
  const voiceName = (b: Block) => b.speaker?.name ?? (b.unknown ? "Someone" : "Narrator");
  const speaking = (t: Turn, b: Block) => narrator.turnId === t.id && !narrator.loading && narrator.speaker === voiceName(b);
  function toggleRead(turnId: string) {
    narrator.unlock();
    if (narrator.turnId === turnId) narrator.stop();
    else narrator.play(id, turnId);
  }
  const mood = $derived(MOODS[[...turns].reverse().find((t) => t.kind === "dm")?.mood ?? ""] ?? "#8a6e3a");
  const hero = $derived(c?.hero);
  const dead = $derived(!!hero?.state.dead);

  async function loadCampaign() {
    try { c = await api<CampaignView>(`/api/campaigns/${id}`); } catch (e) { loadError = (e as Error).message; }
  }
  async function loadTurns() {
    const r = await api<{ more: boolean; turns: Turn[] }>(`/api/campaigns/${id}/turns?limit=40`);
    turns = r.turns; more = r.more;
  }
  async function loadOlder() {
    if (!turns.length) return;
    const h = scroller?.scrollHeight ?? 0;
    const r = await api<{ more: boolean; turns: Turn[] }>(`/api/campaigns/${id}/turns?limit=40&before=${encodeURIComponent(turns[0]!.at)}`);
    turns = [...r.turns, ...turns]; more = r.more;
    await tick();
    if (scroller) scroller.scrollTop = scroller.scrollHeight - h;
  }

  $effect(() => {
    id;
    c = null; turns = []; loadError = "";
    Promise.all([loadCampaign(), loadTurns()]).then(() => toBottom(true));
  });

  function nearBottom() { return !scroller || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 160; }
  async function toBottom(force = false) {
    if (!force && !nearBottom()) return;
    await tick();
    scroller?.scrollTo({ top: scroller.scrollHeight, behavior: force ? "instant" : "smooth" });
  }

  async function send(kind: "start" | "player" | "ooc", text = "") {
    if (busy) return;
    narrator.unlock();
    narrator.stop();
    error = "";
    const tmpId = `tmp-${Date.now()}`;
    if (kind !== "start") {
      turns = [...turns, { id: tmpId, kind: kind === "ooc" ? "ooc" : "player", content: text, mood: null, at: new Date().toISOString(), ooc: kind === "ooc", oocAnswer: false, changes: [], rolls: [], blocks: [] }];
    }
    live = { kind: kind === "ooc" ? "ooc" : "dm", text: "", rolls: [], status: kind === "start" ? "The Dungeon Master gathers their notes…" : "", changes: [] };
    input = "";
    toBottom(true);
    let failed = false;
    let moved = false;
    try {
      await postStream(`/api/campaigns/${id}/turn`, { kind, text }, (ev, d) => {
        if (!live) return;
        if (ev === "text") { live.text += d.text; live.status = ""; toBottom(); }
        else if (ev === "status") live.status = d.text;
        else if (ev === "roll") { live.rolls = [...live.rolls, d]; toBottom(); }
        else if (ev === "hero" && c?.hero) Object.assign(c.hero.state, d);
        else if (ev === "foes" && c) c.foes = (d as CampaignView["foes"]).filter((f) => !f.down);
        else if (ev === "location") moved = true;
        else if (ev === "board") boardTick++;
        else if (ev === "combat") boardLive = d;
        else if (ev === "status") live.status = d.text;
        else if (ev === "board") boardTick++;
        else if (ev === "done") live.changes = d.changes?.lines ?? [];
        else if (ev === "error") { failed = true; error = d.error; }
      });
    } catch (e) {
      failed = true; error = (e as Error).message || "Connection lost.";
    }
    if (failed) {
      // undo the optimistic bubble and give the text back
      turns = turns.filter((t) => t.id !== tmpId);
      if (kind !== "start") input = text;
      live = null;
      // the server may still have finished the turn (e.g. connection dropped): resync
      await Promise.all([loadTurns(), loadCampaign()]);
      return;
    }
    await Promise.all([loadTurns(), loadCampaign()]);
    live = null;
    boardLive = null;
    boardTick++;
    // new people and places get painted in the background: refresh when they're likely done
    setTimeout(() => { if (!live) { loadCampaign(); loadTurns(); boardTick++; } }, 9000);
    if (moved && tab !== "scene" && window.innerWidth > 900) tab = "scene";
    toBottom(true);
    box?.focus();
    if (autoRead && kind !== "ooc") {
      const last = [...turns].reverse().find((t) => t.kind === "dm");
      if (last) narrator.play(id, last.id);
    }
  }

  /* -------------------------------------------------------------- pictures */
  let painting = $state<Record<string, boolean>>({});
  async function paintTurn(t: Turn) {
    painting = { ...painting, [t.id]: true }; error = "";
    try {
      const r = await api<{ image: string }>(`/api/campaigns/${id}/turns/${t.id}/image`, { method: "POST" });
      t.image = r.image;
      turns = [...turns];
    } catch (e) { error = (e as Error).message; }
    finally { painting = { ...painting, [t.id]: false }; }
  }
  // pictures painted in the background (portraits, places, big moments): look again until they're there
  const waiting = $derived(!!c && (turns.some((t) => t.imagePending) || !!c.location?.imagePending || !!c.hero?.portraitPending || !!c.persona?.portraitPending || !!c.location?.npcs.some((n) => n.portraitPending)));
  $effect(() => {
    if (!waiting || live) return;
    const timer = setInterval(() => { if (!live) { loadTurns(); loadCampaign(); boardTick++; } }, 5000);
    const stop = setTimeout(() => clearInterval(timer), 180000);
    return () => { clearInterval(timer); clearTimeout(stop); };
  });

  /** Fight requests that stream: the enemies act on the map, then the DM tells the round. */
  async function streamFight(url: string, body: unknown = {}, status = "The enemies make their moves…") {
    if (busy) return;
    narrator.unlock();
    narrator.stop();
    error = "";
    live = { kind: "dm", text: "", rolls: [], status, changes: [] };
    toBottom(true);
    try {
      await postStream(url, body, (ev, d) => {
        if (!live) return;
        if (ev === "text") { live.text += d.text; live.status = ""; toBottom(); }
        else if (ev === "roll") { live.rolls = [...live.rolls, d]; toBottom(); }
        else if (ev === "hero" && c?.hero) Object.assign(c.hero.state, d);
        else if (ev === "combat") boardLive = d;
        else if (ev === "status") live.status = d.text;
        else if (ev === "board") boardTick++;
        else if (ev === "done") live.changes = d.changes?.lines ?? [];
        else if (ev === "error") error = d.error;
      });
    } catch (e) {
      error = (e as Error).message || "Connection lost.";
    }
    await Promise.all([loadTurns(), loadCampaign()]);
    live = null;
    boardLive = null;
    toBottom(true);
    if (autoRead) {
      const last = [...turns].reverse().find((t) => t.kind === "dm");
      if (last) narrator.play(id, last.id);
    }
  }

  function submit() {
    const t = input.trim();
    if (!t || busy) return;
    send(ooc ? "ooc" : "player", t);
  }
  function keydown(e: KeyboardEvent) {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
  }
  function act(text: string) { input = text; sheetOpen = false; mapMode = false; setTimeout(() => box?.focus(), 50); }

  const TABS = [["scene", "Scene"], ["hero", "Hero"], ["gear", "Gear"], ["journal", "Journal"], ["table", "Table"]] as const;
</script>

<svelte:head><title>{c?.name ?? "Campaign"} · Cozy Tavern</title></svelte:head>

{#if loadError}
  <div class="panel"><p class="msg error">{loadError}</p><a href="/campaigns">Back to campaigns</a></div>
{:else if !c}
  <p class="faint" style="text-align: center; margin-top: 25vh">Lighting the candles…</p>
{:else}
  <div class="play" class:mapmode={mapMode} style="--mood: {mood}">
    <section class="story">
      <div class="bar-top">
        <a class="back" href="/campaigns" aria-label="All campaigns">‹</a>
        <div class="title"><strong>{c.name}</strong><small>{c.location?.name ?? "Somewhere unknown"}{c.persona ? ` · ${c.persona.name}` : ""}</small></div>
        {#if hero?.levelUp.canLevel}<a class="lv-pill" href="/heroes/{hero.id}/level-up?back=/campaigns/{c.id}">✦ Level up</a>{/if}
        {#if hero}<button class="hp-pill" class:low={hero.state.hp <= hero.sheet.hp.max / 3} onclick={() => { tab = "hero"; sheetOpen = true; }}>♥ {hero.state.hp}/{hero.sheet.hp.max}</button>{/if}
      </div>

      <div class="log" bind:this={scroller}>
        {#if more}<button class="ghost older" onclick={loadOlder}>Earlier in the tale…</button>{/if}

        {#if !c.started && !live}
          <div class="begin">
            <h2>{c.name}</h2>
            <p class="muted"><em>{c.settingPrompt}</em></p>
            {#if hero}<p>Starring <strong>{hero.name}</strong>, {hero.sheet.summary}.</p>{/if}
            <button class="big" onclick={() => send("start")} disabled={c.status === "finished"}>Begin the tale</button>
            <p class="faint small">The DM first writes the world and the place you start. That takes a few seconds.</p>
          </div>
        {/if}

        {#each turns as t (t.id)}
          {#if t.kind === "player"}
            <div class="you">
              <p>{t.content}</p>
              {#if hero}<div class="who"><Emblem name={hero.name} className={hero.build.className} size={40} portrait={hero.portrait} /><small>{hero.name.split(" ")[0]}</small></div>{/if}
            </div>
          {:else if t.kind === "ooc"}
            <div class="ooc" class:answer={t.oocAnswer}><small>{t.oocAnswer ? "DM (out of character)" : "You (out of character)"}</small><p>{t.content}</p></div>
          {:else if t.kind === "dm"}
            <article class="dm" class:reading={narrator.turnId === t.id}>
              <button class="speak" class:on={narrator.turnId === t.id} onclick={() => toggleRead(t.id)} aria-label={narrator.turnId === t.id ? "Stop reading" : "Read aloud"} title={narrator.turnId === t.id ? "Stop" : "Read aloud"}>{narrator.turnId === t.id ? "■" : "▶"}</button>
              {#if !t.image && !t.imagePending && !painting[t.id]}<button class="speak paint" onclick={() => paintTurn(t)} title="Paint this moment" aria-label="Paint this moment">🎨</button>{/if}
              {#if t.image}
                <button class="scene" onclick={() => showImage(t.image!, "")} title="View"><img src={t.image} alt="A painted moment of the story" loading="lazy" /></button>
              {:else if t.imagePending || painting[t.id]}
                <div class="scene wait"><span>🖌 Painting this moment…</span></div>
              {/if}
              {#if t.rolls.length}<div class="rolls">{#each t.rolls as r (r.id)}<RollCard roll={r} />{/each}</div>{/if}
              {#if t.blocks?.length}
                {#each t.blocks as b, bi (bi)}
                  <div class="line" class:npc={!!b.speaker || b.unknown} class:speaking={speaking(t, b)}>
                    <div class="who">
                      <Avatar name={b.speaker?.name ?? (b.unknown ? "Someone" : "DM")} portrait={b.speaker ? b.speaker.portrait : b.unknown ? null : c.persona?.portrait} kind={b.speaker ? "npc" : b.unknown ? "unknown" : "dm"} />
                      <small>{b.speaker?.name ?? (b.unknown ? "Someone" : "DM")}</small>
                    </div>
                    <p class="said">{#each b.parts as part, pi (pi)}{#if part.kind === "q"}<span class="q">“{@html inline(part.text)}”</span>{:else}<span class="n">{@html inline(part.text)}</span>{/if}{/each}</p>
                  </div>
                {/each}
              {:else}
                {#each prose(t.content) as p, i (i)}<p>{@html p}</p>{/each}
              {/if}
              {#if t.changes.length}<div class="changes">{#each t.changes as ch, i (i)}<span>{ch}</span>{/each}</div>{/if}
            </article>
          {/if}
        {/each}

        {#if live}
          <article class="dm live" class:oocl={live.kind === "ooc"}>
            {#if live.rolls.length}<div class="rolls">{#each live.rolls as r (r.id)}<RollCard roll={r} />{/each}</div>{/if}
            <div class="line">
              <div class="who"><Avatar name="DM" kind="dm" portrait={c.persona?.portrait} /><small>DM</small></div>
              <div class="said">
                {#each prose(live.text) as p, i (i)}<p>{@html p}</p>{/each}
                {#if live.status || !live.text}<p class="status"><span class="dots"><i></i><i></i><i></i></span> {live.status || (live.rolls.length ? "The dice settle…" : "The DM considers…")}</p>{/if}
              </div>
            </div>
          </article>
        {/if}

        {#if dead}<div class="msg error fallen">{hero?.name} has fallen. The tale is over, but you can still ask the DM questions out of character.</div>{/if}
        {#if c.status === "finished"}<div class="msg warn fallen">This campaign is finished. Reopen it from the Table tab to continue.</div>{/if}
      </div>

      {#if narrator.turnId || narrator.error}
        <div class="nowplaying">
          {#if narrator.error}<span class="err-v">🔇 {narrator.error}</span><button class="ghost tiny" onclick={() => (narrator.error = "")}>✕</button>
          {:else}<span class="eq"><i></i><i></i><i></i></span><span>{narrator.loading ? "Finding the voices…" : narrator.speaker}</span><button class="ghost tiny" onclick={() => narrator.stop()}>Stop</button>{/if}
        </div>
      {/if}
      {#if fightView && fightView.status === "active"}
        <div class="fightbar" class:yours={fightView.yourTurn}>
          <span>⚔ Fight · round {fightView.round} · {fightView.yourTurn ? "your turn: act on the map" : busy ? "the enemies act…" : "waiting…"}</span>
          <button class="ghost tiny tomap" onclick={() => (mapMode = true)}>Open map</button>
          <small>Typing here is talking or trying something special (a stunt costs your action).</small>
        </div>
      {/if}
      {#if c.started && c.status !== "finished"}
        <form class="composer" onsubmit={(e) => { e.preventDefault(); submit(); }}>
          {#if error}<p class="msg error err">{error} <button type="button" class="ghost tiny" onclick={() => (error = "")}>✕</button></p>{/if}
          <div class="inrow">
            <button type="button" class="mode" class:on={ooc} onclick={() => (ooc = !ooc)} title="Out of character: ask the DM about rules, your hero or the story so far">{ooc ? "OOC" : "IC"}</button>
            <textarea bind:this={box} rows="1" maxlength="2000" bind:value={input} onkeydown={keydown} disabled={busy || (dead && !ooc)}
              placeholder={ooc ? "Ask the DM something (out of character)…" : dead ? "Switch to OOC to talk to the DM" : "What do you do?"}></textarea>
            <button type="submit" disabled={busy || !input.trim() || (dead && !ooc)}>{busy ? "…" : "Send"}</button>
          </div>
        </form>
      {/if}
    </section>

    <section class="mapcol">
      <BoardPanel campaignId={id} refresh={boardTick} onAction={act} onSend={(t) => { mapMode = false; send("player", t); }} onStream={streamFight} live={boardLive} streaming={busy} onCombat={(v) => (fightView = v)} />
      {#if mapMode && live && live.text}
        <button class="maptale" onclick={() => (mapMode = false)}>
          <small>DM</small>
          <span>{live.text.length > 260 ? "…" + live.text.slice(-260) : live.text}</span>
        </button>
      {/if}
    </section>

    <aside class="side" class:open={sheetOpen}>
      <div class="sheet-handle"><button class="ghost tiny" onclick={() => (sheetOpen = false)}>Close</button></div>
      <nav class="tabs">{#each TABS as [k, label] (k)}<button class:active={tab === k} onclick={() => (tab = k)}>{label}</button>{/each}</nav>
      <div class="pane">
        {#if tab === "scene"}<ScenePanel {c} onAct={act} reload={loadCampaign} />
        {:else if tab === "hero" && c.hero}<HeroPanel {c} />
        {:else if tab === "gear" && c.hero}{#key turns.length}<GearPanel heroId={c.hero.id} {busy} onChange={loadCampaign} />{/key}
        {:else if tab === "journal"}<JournalPanel {c} onAction={act} />
        {:else if tab === "table"}<TablePanel {c} reload={loadCampaign} {busy} />{/if}
      </div>
    </aside>

    <nav class="mobile-tabs">
      <button class="maptoggle" class:on={mapMode} class:alert={!mapMode && !!fightView?.yourTurn} onclick={() => (mapMode = !mapMode)}>{mapMode ? "Story" : fightView ? "⚔ Map" : "Map"}</button>
      {#each TABS as [k, label] (k)}<button class="ghost" onclick={() => { tab = k; sheetOpen = true; }}>{label}</button>{/each}
    </nav>
    {#if sheetOpen}<div class="scrim" role="presentation" onclick={() => (sheetOpen = false)}></div>{/if}
  </div>
{/if}

<style>
  .play {
    display: grid; grid-template-columns: minmax(360px, 0.9fr) minmax(0, 1.3fr) 340px; grid-template-rows: minmax(0, 1fr); gap: 0.8rem;
    height: calc(100dvh - 3.6rem - env(safe-area-inset-top)); margin: -1.5rem 0 -4rem; padding: 0.8rem 1rem 0.8rem;
    /* use the whole width of the screen, not the narrow page column */
    width: 100vw; position: relative; left: 50%; transform: translateX(-50%); max-width: 2400px; box-sizing: border-box;
  }
  /* the board is always there next to the story */
  .mapcol { min-height: 0; min-width: 0; position: relative; }
  .fightbar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.2rem 0.6rem; padding: 0.4rem 0.9rem; border-top: 1px solid #c4553f66; background: #2a1510cc; color: #f0c8b8; font-size: 0.85rem; }
  .fightbar.yours { background: #3a1c12; color: #ffe2c8; }
  .fightbar small { flex-basis: 100%; color: var(--ink-faint); font-size: 0.72rem; }
  .fightbar .tomap { display: none; margin-left: auto; }
  .maptale { position: absolute; left: 12px; right: 12px; top: 96px; z-index: 20; display: flex; flex-direction: column; align-items: flex-start; gap: 0.15rem; text-align: left; background: rgba(24,17,12,0.95); border: 1px solid var(--gold-dim); border-radius: 12px; padding: 0.5rem 0.7rem; color: var(--ink); font-size: 0.9rem; line-height: 1.4; font-style: italic; box-shadow: 0 8px 24px #000a; }
  .maptale small { font-family: var(--font-display); font-style: normal; font-size: 0.6rem; letter-spacing: 0.1em; color: var(--gold); }
  .maptoggle.alert { background: #c4553f; color: #fff; animation: pulse 1.6s infinite; }
  .maptoggle { display: none; }
  .story { display: flex; flex-direction: column; min-height: 0; border: 1px solid var(--line); border-radius: 14px; background: #120d0a99; overflow: hidden; box-shadow: 0 -2px 0 var(--mood) inset, 0 0 40px color-mix(in srgb, var(--mood) 12%, transparent); transition: box-shadow 1s; }
  .bar-top { display: flex; align-items: center; gap: 0.7rem; padding: 0.55rem 0.9rem; border-bottom: 1px solid var(--line); background: #1e1712cc; }
  .back { font-size: 1.6rem; line-height: 1; text-decoration: none; color: var(--gold-dim); }
  .title { display: flex; flex-direction: column; min-width: 0; flex: 1; }
  .title strong { font-family: var(--font-display); color: var(--gold); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .title small { color: var(--ink-faint); font-size: 0.8rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .lv-pill { font-family: var(--font-display); font-size: 0.72rem; letter-spacing: 0.05em; text-decoration: none; color: #2b1d0e; background: linear-gradient(180deg, #f3dc9e, #c89a4c); border-radius: 99px; padding: 0.2rem 0.7rem; box-shadow: 0 0 12px #f0d68a88; white-space: nowrap; }
  .hp-pill { background: transparent; color: #c8e0bb; border: 1px solid #7fa86b66; border-radius: 99px; padding: 0.2rem 0.7rem; font-size: 0.78rem; }
  .hp-pill.low { color: #f0b3a6; border-color: #c4553f88; animation: pulse 1.6s infinite; }
  @keyframes pulse { 50% { box-shadow: 0 0 10px #c4553f66; } }

  .log { flex: 1; overflow-y: auto; padding: 1.2rem clamp(0.9rem, 3vw, 2.2rem) 1rem; scroll-behavior: auto; overscroll-behavior: contain; }
  .older { display: block; margin: 0 auto 1rem; font-size: 0.72rem; }
  .dm { margin: 0 0 1.3rem; max-width: 50rem; position: relative; padding-right: 2rem; }
  .dm.reading { border-left: 2px solid var(--gold-dim); padding-left: 0.8rem; margin-left: -0.9rem; }
  .speak { position: absolute; top: 0; right: 0; width: 1.8rem; height: 1.8rem; padding: 0; justify-content: center; border-radius: 50%; background: transparent; color: var(--gold-dim); border: 1px solid var(--line); font-size: 0.65rem; opacity: 0.55; }
  .dm:hover .speak, .speak.on { opacity: 1; }
  @media (hover: none) { .speak { opacity: 0.9; } }
  .speak.on { color: var(--gold); border-color: var(--gold); }
  .speak.paint { top: 2.2rem; font-size: 0.75rem; }
  .scene { display: block; width: calc(100% - 4.9rem); margin: 0 0 0.9rem 4.9rem; padding: 0; border: 1px solid var(--gold-dim); border-radius: 12px; overflow: hidden; background: #120d0a; cursor: zoom-in; aspect-ratio: 16 / 9; box-shadow: 0 6px 24px #0009; }
  .scene img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .scene.wait { display: grid; place-items: center; color: var(--ink-faint); font-style: italic; cursor: default; background: repeating-linear-gradient(135deg, #1e1712, #1e1712 12px, #241b14 12px, #241b14 24px); }
  .nowplaying { display: flex; align-items: center; gap: 0.6rem; padding: 0.35rem 0.9rem; border-top: 1px solid var(--line); background: #1e1712; font-size: 0.9rem; color: var(--gold); }
  .nowplaying > span:nth-child(2) { flex: 1; font-family: var(--font-display); font-size: 0.8rem; letter-spacing: 0.04em; }
  .err-v { flex: 1; color: #f0b3a6; font-size: 0.85rem; }
  .eq { display: inline-flex; gap: 2px; align-items: flex-end; height: 0.9rem; }
  .eq i { width: 3px; background: var(--gold); animation: eq 0.9s infinite ease-in-out; }
  .eq i:nth-child(2) { animation-delay: 0.2s; } .eq i:nth-child(3) { animation-delay: 0.4s; }
  @keyframes eq { 0%, 100% { height: 25%; } 50% { height: 100%; } }
  .dm p { font-size: 1.08rem; line-height: 1.6; margin: 0 0 0.7rem; }
  .line { display: grid; grid-template-columns: 4.2rem minmax(0, 1fr); gap: 0.7rem; align-items: start; margin-bottom: 0.9rem; transition: background 0.3s; border-radius: 10px; }
  .who { display: flex; flex-direction: column; align-items: center; gap: 0.2rem; text-align: center; padding-top: 0.15rem; }
  .who small { font-family: var(--font-display); font-size: 0.6rem; letter-spacing: 0.05em; color: var(--gold-2); line-height: 1.15; max-width: 4.2rem; overflow-wrap: anywhere; }
  .said { margin: 0; }
  .said p { margin: 0 0 0.7rem; }
  .dm p.said, .said p { font-size: 1.08rem; line-height: 1.6; }
  .line.npc .said { background: #2c211955; border: 1px solid #4a3a2855; border-radius: 4px 12px 12px 12px; padding: 0.45rem 0.8rem; }
  .line.npc .n { color: var(--ink-dim); font-style: italic; }
  .line.npc .q { color: var(--ink); }
  .line.speaking .said { border-color: var(--gold); box-shadow: 0 0 14px #d8b46a33; }
  .line.speaking .who small { color: var(--gold); }
  .dm p:first-of-type::first-letter { font-family: inherit; color: inherit; }
  .you { display: flex; justify-content: flex-end; align-items: flex-start; gap: 0.7rem; margin: 0 0 1.1rem; }
  .you .who { width: 4.2rem; }
  .you p { max-width: 80%; margin: 0; padding: 0.5rem 0.85rem; border-radius: 14px 14px 4px 14px; background: #2c2119; border: 1px solid var(--gold-dim); font-style: italic; color: var(--ink); white-space: pre-wrap; }
  .ooc { margin: 0 0 1rem; padding: 0.4rem 0.8rem; border-left: 2px dashed var(--line); color: var(--ink-dim); font-size: 0.95rem; }
  .ooc small { font-family: var(--font-display); font-size: 0.6rem; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-faint); }
  .ooc p { margin: 0.1rem 0 0; white-space: pre-wrap; }
  .ooc.answer { border-left-color: #86b0c9; }
  .oocl p { color: var(--ink-dim); font-size: 0.98rem; }
  .rolls { display: flex; flex-wrap: wrap; gap: 0.35rem; margin: 0 0 0.6rem 4.9rem; }
  .changes { margin-left: 4.9rem; }
  .changes { display: flex; flex-wrap: wrap; gap: 0.3rem; margin-top: -0.2rem; }
  .changes span { font-size: 0.75rem; color: var(--gold-2); border: 1px solid #8a6e3a66; border-radius: 99px; padding: 0.05rem 0.55rem; background: #d8b46a0d; }
  .status { color: var(--ink-faint); font-style: italic; font-size: 0.95rem !important; }
  .dots { display: inline-flex; gap: 3px; margin-right: 0.3rem; }
  .dots i { width: 5px; height: 5px; border-radius: 50%; background: var(--gold-dim); animation: blink 1.2s infinite; }
  .dots i:nth-child(2) { animation-delay: 0.2s; } .dots i:nth-child(3) { animation-delay: 0.4s; }
  @keyframes blink { 0%, 80%, 100% { opacity: 0.25; } 40% { opacity: 1; } }
  .live p:last-of-type:not(.status)::after { content: "▍"; color: var(--gold-dim); animation: blink 1s infinite; margin-left: 2px; }
  .begin { text-align: center; max-width: 36rem; margin: 8vh auto 0; }
  .begin .big { font-size: 1.05rem; padding: 0.85rem 1.8rem; margin: 0.8rem 0; }
  .small { font-size: 0.85rem; }
  .fallen { max-width: 46rem; }

  .composer { border-top: 1px solid var(--line); padding: 0.6rem 0.7rem calc(0.6rem + env(safe-area-inset-bottom)); background: #1e1712ee; }
  .inrow { display: flex; gap: 0.5rem; align-items: flex-end; }
  .composer textarea { min-height: 2.6rem; max-height: 9rem; resize: none; field-sizing: content; padding: 0.55rem 0.75rem; }
  .mode { background: transparent; color: var(--ink-dim); border-color: var(--line); padding: 0.55rem 0.6rem; font-size: 0.7rem; min-width: 2.9rem; justify-content: center; }
  .mode.on { color: #86b0c9; border-color: #86b0c9; }
  .err { margin: 0 0 0.5rem; display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; }
  .tiny { padding: 0.15rem 0.5rem; font-size: 0.7rem; }

  .side { display: flex; flex-direction: column; min-height: 0; border: 1px solid var(--line); border-radius: 14px; background: linear-gradient(180deg, var(--panel), var(--bg-2)); overflow: hidden; }
  .tabs { display: grid; grid-template-columns: repeat(5, 1fr); border-bottom: 1px solid var(--line); }
  .tabs button { background: transparent; color: var(--ink-dim); border: 0; border-radius: 0; justify-content: center; padding: 0.7rem 0.2rem; font-size: 0.72rem; }
  .tabs button.active { color: var(--gold); box-shadow: inset 0 -2px 0 var(--gold); }
  .pane { flex: 1; overflow-y: auto; padding: 1rem; }
  .sheet-handle, .mobile-tabs, .scrim { display: none; }

  /* medium screens: story + board, the side panel slides in from the right */
  @media (max-width: 1500px) {
    .play { grid-template-columns: minmax(340px, 1fr) minmax(0, 1.25fr); grid-template-rows: minmax(0, 1fr) auto; }
    .mobile-tabs { display: grid; grid-column: 1 / -1; grid-template-columns: repeat(5, 1fr); gap: 0.4rem; }
    .mobile-tabs button { justify-content: center; padding: 0.35rem 0.2rem; font-size: 0.7rem; }
    .side { position: fixed; top: 4rem; right: 0.6rem; bottom: 0.6rem; width: min(390px, 92vw); z-index: 40; transform: translateX(110%); transition: transform 0.25s ease; box-shadow: -10px 0 30px #000a; }
    .side.open { transform: none; }
    .sheet-handle { display: flex; justify-content: flex-end; padding: 0.4rem 0.6rem 0; }
    .scrim { display: block; position: fixed; inset: 0; background: #0006; z-index: 39; }
  }

  @media (max-width: 900px) {
    .play { grid-template-columns: 1fr; padding: 0.5rem; gap: 0; height: calc(100dvh - 3.3rem - env(safe-area-inset-top)); margin: -1.5rem 0 -4rem; grid-template-rows: minmax(0, 1fr) auto; }
    .play:not(.mapmode) .mapcol { display: none; }
    .play.mapmode .story { display: none; }
    .maptoggle { display: inline-flex; justify-content: center; padding: 0.4rem 0.2rem; font-size: 0.68rem; }
    .maptoggle.on { background: var(--gold); color: #2b1d0e; }
    .fightbar .tomap { display: inline-flex; }
    .mobile-tabs { display: grid; grid-template-columns: repeat(6, 1fr); gap: 0.3rem; padding-top: 0.4rem; }
    .mobile-tabs button { justify-content: center; padding: 0.4rem 0.2rem; font-size: 0.68rem; }
    .side { position: fixed; left: 0; right: 0; top: auto; bottom: 0; width: auto; height: 78dvh; z-index: 40; border-radius: 16px 16px 0 0; transform: translateY(105%); transition: transform 0.25s ease; padding-bottom: env(safe-area-inset-bottom); }
    .side.open { transform: none; }
    .sheet-handle { display: flex; justify-content: flex-end; padding: 0.4rem 0.6rem 0; }
    .scrim { display: block; position: fixed; inset: 0; background: #0008; z-index: 39; }
    .dm p { font-size: 1.02rem; }
    .line { grid-template-columns: 3.2rem minmax(0, 1fr); gap: 0.5rem; }
    .who small { max-width: 3.2rem; font-size: 0.55rem; }
    .you .who { width: 3.2rem; }
    .rolls, .changes { margin-left: 0; }
    .scene { width: 100%; margin-left: 0; }
    .log { padding-top: 0.9rem; }
  }
</style>
