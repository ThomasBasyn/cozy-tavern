<script lang="ts">
  /**
   * Fight controls over the map: the turn order on top; at the bottom what you have left this
   * turn (action, bonus action, movement) and the buttons to act; a log of every roll.
   */
  import { COND_ICON, type CombatSpell, type CombatView, type Targeting } from "./types.ts";

  type Act = Record<string, unknown> & { type: string };
  let {
    combat, busy, targeting, aimNote = "",
    onAct, onAimAttack, onAimSpell, onAim, onConfirmSpell, onEndTurn, onYield,
  }: {
    combat: CombatView;
    busy: boolean;
    targeting: Targeting | null;
    aimNote?: string;
    onAct: (a: Act) => void;
    onAimAttack: (attack: string, opts?: { smite?: number; offhand?: boolean }) => void;
    onAimSpell: (spell: CombatSpell, slot: number) => void;
    onAim: (t: Targeting | null) => void;
    onConfirmSpell: () => void;
    onEndTurn: () => void;
    onYield: () => void;
  } = $props();

  let menu = $state<"attack" | "spell" | "item" | "more" | null>(null);
  let logOpen = $state(false);
  let smite = $state(0);
  let slotFor = $state<Record<string, number>>({});
  let logBox = $state<HTMLDivElement | null>(null);

  const b = $derived(combat.budget);
  const mine = $derived(combat.yourTurn && !busy);
  const moveLeft = $derived(Math.max(0, b.speedFt - b.movedFt));
  const canAttack = $derived(b.attacksLeft > 0 || b.action);
  const offhandOk = $derived(b.attacked && b.lightAttack && b.bonus);
  const cur = $derived(combat.order.find((o) => o.current));
  const slotLevels = $derived(Object.entries(combat.slots).filter(([, n]) => n > 0).map(([l]) => Number(l)).sort((a, z) => a - z));
  const shown = $derived(combat.order.filter((o) => !(o.kind === "foe" && (o.dead || o.fled))));

  function canCast(s: CombatSpell): string {
    if (s.kind === "smite") return "On a melee hit";
    if (s.time === "action" && !b.action) return "No action left";
    if (s.time === "bonus" && !b.bonus) return "No bonus action left";
    if (s.level > 0 && !slotLevels.some((l) => l >= s.level)) return "No slots left";
    if (s.level > 0 && b.slotSpell) return "One slot spell per turn";
    if (s.time === "action" && s.level > 0 && b.bonusSpell) return "Only a cantrip after a bonus spell";
    return "";
  }
  const shortName = (n: string) => { const num = n.match(/\d+$/)?.[0]; return `${n.split(" ")[0]}${num ? ` ${num}` : ""}`; };
  const isRound = (t: string) => /^Round \d+\.$/.test(t);
  const initials = (n: string) => n.split(/\s+/).filter((w) => !/^(the|of)$/i.test(w)).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("");
  const pick = (m: typeof menu) => (menu = menu === m ? null : m);
  function run(a: Act) { menu = null; onAct(a); }

  $effect(() => { if (logOpen && combat.log.length && logBox) logBox.scrollTop = logBox.scrollHeight; });

  const spellHint = (t: Targeting | null) => {
    if (!t || t.mode !== "spell") return "";
    const s = t.spell;
    if (s.area) return s.area.fromSelf && s.area.shape === "emanation" ? "Everyone around you" : t.point ? "Tap again to move it" : "Tap where to aim";
    if (s.kind === "heal" || s.kind === "buff") return `Tap yourself or an ally${s.maxTargets > 1 ? ` (up to ${s.maxTargets + (s.kind === "buff" ? Math.max(0, t.slot - 1) : 0)})` : ""}`;
    if (s.kind === "missile") return "Tap a target (or several, the darts are split)";
    return "Tap a target";
  };
</script>

<!-- turn order -->
<div class="order" aria-label="Turn order">
  <span class="round">Round {combat.round}</span>
  {#each shown as o (o.id)}
    <div class="chip {o.side}" class:cur={o.current} class:down={o.down} title="{o.name} · initiative {o.init}{o.conditions.length ? ` · ${o.conditions.join(', ')}` : ''}">
      <span class="ini">{initials(o.name)}</span>
      <span class="nm">{shortName(o.name)}</span>
      <span class="hpb"><i style="width: {Math.max(0, Math.min(100, (o.hp / Math.max(1, o.hpMax)) * 100))}%"></i></span>
      {#if o.conditions.length}<span class="ci">{o.conditions.slice(0, 3).map((c) => COND_ICON[c] ?? "•").join("")}</span>{/if}
    </div>
  {/each}
</div>

<!-- aiming -->
{#if targeting && mine}
  <div class="aim">
    {#if targeting.mode === "attack"}
      <span>⚔ {targeting.offhand ? "Off-hand " : ""}{targeting.attack}{targeting.smite ? ` + Smite L${targeting.smite}` : ""}: tap an enemy{b.attacksLeft > 0 ? ` · ${b.attacksLeft} attack${b.attacksLeft > 1 ? "s" : ""} left` : ""}</span>
    {:else if targeting.mode === "spell"}
      <span>✦ {targeting.spell.name}{targeting.slot > targeting.spell.level ? ` (L${targeting.slot})` : ""}: {spellHint(targeting)}{targeting.picked.length ? ` · ${targeting.picked.length} picked` : ""}</span>
      {#if (targeting.spell.kind === "heal" || targeting.spell.kind === "buff")}<button class="ghost tiny" onclick={onConfirmSpell}>{targeting.picked.length ? "Cast" : "On yourself"}</button>{/if}
      {#if targeting.spell.area && (targeting.point || targeting.spell.area.shape === "emanation")}<button class="tiny" onclick={onConfirmSpell}>Cast {targeting.point ? "here" : ""}</button>{/if}
      {#if targeting.spell.kind === "missile" && targeting.picked.length}<button class="tiny" onclick={onConfirmSpell}>Cast</button>{/if}
    {:else if targeting.mode === "help"}
      <span>🤝 Help: tap an enemy next to you</span>
    {:else}
      <span>👊 Martial Arts: tap an enemy next to you</span>
    {/if}
    <button class="ghost tiny" onclick={() => onAim(null)}>Cancel</button>
    {#if aimNote}<small class="note">{aimNote}</small>{/if}
  </div>
{/if}

<!-- menus -->
{#if menu && mine}
  <div class="menu" role="menu">
    {#if menu === "attack"}
      {#if combat.smite && slotLevels.length}
        <label class="smite">Divine Smite on hit:
          <select bind:value={smite}><option value={0}>off</option>{#each slotLevels as l (l)}<option value={l}>level {l}</option>{/each}</select>
        </label>
      {/if}
      {#each combat.attacks as a (a.name)}
        <button class="item" disabled={!canAttack} onclick={() => { menu = null; onAimAttack(a.name, { smite: smite || undefined }); }}>
          <strong>{a.name}</strong>
          <small>{a.bonus >= 0 ? "+" : ""}{a.bonus} · {a.damage} · {a.melee ? `reach ${a.reachFt} ft` : ""}{a.melee && a.range ? " / " : ""}{a.range ? `range ${a.range.normal}/${a.range.long} ft` : ""}</small>
        </button>
      {/each}
      {#if offhandOk}
        {#each combat.attacks.filter((x) => x.light && x.melee) as a (a.name)}
          <button class="item" onclick={() => { menu = null; onAimAttack(a.name, { offhand: true }); }}><strong>Off-hand: {a.name}</strong><small>bonus action</small></button>
        {/each}
      {/if}
      {#if combat.attacksPerAction > 1}<p class="hint">You attack {combat.attacksPerAction}× with the Attack action. Moving between attacks is fine.</p>{/if}
    {:else if menu === "spell"}
      {#if combat.conc}<p class="hint">Concentrating on {combat.conc}: a new concentration spell ends it.</p>{/if}
      {#each combat.spells as s (s.index)}
        {@const why = canCast(s)}
        <div class="spellrow">
          <button class="item" disabled={!!why} title={s.summary} onclick={() => { menu = null; onAimSpell(s, slotFor[s.index] ?? s.level); }}>
            <strong>{s.name}</strong>
            <small>{s.level === 0 ? "cantrip" : `level ${s.level}`} · {s.time === "bonus" ? "bonus action" : "action"}{s.area ? ` · ${s.area.sizeFt} ft ${s.area.shape}` : s.rangeFt === 5 ? " · touch" : s.rangeFt ? ` · ${s.rangeFt} ft` : ""}{s.concentration ? " · conc." : ""}{s.kind === "utility" ? " · the DM tells what it does" : ""}{why ? ` · ${why}` : ""}</small>
          </button>
          {#if s.level > 0 && slotLevels.filter((l) => l > s.level).length && !why}
            <select class="slot" title="Cast with a higher slot" value={slotFor[s.index] ?? s.level} onchange={(e) => (slotFor = { ...slotFor, [s.index]: Number((e.target as HTMLSelectElement).value) })}>
              {#each slotLevels.filter((l) => l >= s.level) as l (l)}<option value={l}>L{l}</option>{/each}
            </select>
          {/if}
        </div>
      {/each}
      <p class="hint">Slots: {Object.entries(combat.slots).map(([l, n]) => `L${l} ${n}`).join(" · ") || "none"}</p>
    {:else if menu === "item"}
      {#each combat.items as it (it.id)}
        <button class="item" disabled={!b.bonus} onclick={() => run({ type: "item", item: it.id })}><strong>Drink {it.name}</strong><small>{it.qty > 1 ? `${it.qty} left · ` : ""}bonus action</small></button>
      {/each}
    {:else if menu === "more"}
      {#if combat.cunning}
        <button class="item" disabled={!b.bonus} onclick={() => run({ type: "dash", bonus: true })}><strong>Cunning Action: Dash</strong><small>bonus action</small></button>
        <button class="item" disabled={!b.bonus} onclick={() => run({ type: "disengage", bonus: true })}><strong>Cunning Action: Disengage</strong><small>bonus action</small></button>
        <button class="item" disabled={!b.bonus} onclick={() => run({ type: "hide", bonus: true })}><strong>Cunning Action: Hide</strong><small>bonus action</small></button>
      {/if}
      <button class="item" disabled={!b.action} onclick={() => { menu = null; onAim({ mode: "help" }); }}><strong>Help</strong><small>an ally's next attack on that enemy has advantage</small></button>
      {#if combat.hero.grappled}<button class="item" disabled={!b.action} onclick={() => run({ type: "escape" })}><strong>Break free</strong><small>Athletics or Acrobatics vs the grapple</small></button>{/if}
      <button class="item" onclick={() => run({ type: "flee" })}><strong>Flee</strong><small>from an exit or the map's edge</small></button>
      <button class="item danger" onclick={() => { menu = null; onYield(); }}><strong>Yield</strong><small>give up and let the enemy decide</small></button>
    {/if}
  </div>
{/if}

<!-- log -->
{#if logOpen}
  <div class="log" bind:this={logBox}>
    <div class="loghead"><strong>Fight log</strong><button class="ghost tiny" onclick={() => (logOpen = false)}>✕</button></div>
    {#each combat.log as l (l.i)}
      <div class="entry {l.side}" class:new={l.i >= combat.narratedTo}>
        {#if isRound(l.text)}<div class="rnd">{l.text}</div>
        {:else}
          <p>{l.text}</p>
          {#if l.rolls.length}
            <div class="dice">{#each l.rolls as r (r.id)}<span class="d" class:ok={r.success === true} class:no={r.success === false} title={r.detail || r.formula}>{r.label.replace(/^.*?: /, "")} <b>{r.dice.join("·")}{r.modifier ? (r.modifier > 0 ? "+" : "−") + Math.abs(r.modifier) : ""}={r.total}</b>{r.dc ? ` vs ${r.kind.includes("attack") ? "AC" : "DC"} ${r.dc}` : ""}{r.advantage && r.advantage !== "none" ? (r.advantage === "advantage" ? " ADV" : " DIS") : ""}</span>{/each}</div>
          {/if}
        {/if}
      </div>
    {/each}
  </div>
{/if}

<!-- your turn -->
<div class="cbar" class:theirs={!mine}>
  <div class="eco">
    {#if busy}<span class="wait">⏳ {cur && cur.kind !== "hero" ? `${cur.name} is acting…` : "The DM tells what happens…"}</span>
    {:else if !combat.yourTurn}<span class="wait">{combat.hero.down ? "You're down…" : `${cur?.name ?? "Someone"}'s turn`}</span>
    {:else}
      <span class="pip" class:used={!b.action} title="Action">Action</span>
      <span class="pip" class:used={!b.bonus} title="Bonus action">Bonus</span>
      <span class="pip mv" class:used={moveLeft <= 0} title="Movement">Move {moveLeft}/{b.speedFt} ft</span>
      {#if b.attacksLeft > 0}<span class="pip atk">{b.attacksLeft} attack{b.attacksLeft > 1 ? "s" : ""} left</span>{/if}
      {#if combat.conc}<span class="pip conc" title="Concentration">✨ {combat.conc}</span>{/if}
      {#if combat.hero.prone}<span class="pip warn">Prone: moving costs half your speed to stand</span>{/if}
    {/if}
    <button class="ghost tiny logbtn" onclick={() => (logOpen = !logOpen)} title="Every roll of this fight">📜 Log</button>
    {#if mine}<button class="end" onclick={() => { menu = null; onAim(null); onEndTurn(); }}>End turn ▶</button>{/if}
  </div>
  {#if mine}
    <div class="acts">
      <button class:on={menu === "attack"} disabled={!canAttack && !offhandOk} onclick={() => pick("attack")}>⚔ Attack</button>
      {#if combat.spells.length}<button class:on={menu === "spell"} onclick={() => pick("spell")}>✦ Spells</button>{/if}
      <button class="ghost" disabled={!b.action} onclick={() => run({ type: "dash" })} title="Double your movement this turn">Dash</button>
      <button class="ghost" disabled={!b.action} onclick={() => run({ type: "dodge" })} title="Attacks against you have disadvantage until your next turn">Dodge</button>
      <button class="ghost" disabled={!b.action} onclick={() => run({ type: "disengage" })} title="Move away without opportunity attacks">Disengage</button>
      <button class="ghost" disabled={!b.action} onclick={() => run({ type: "hide" })} title="Stealth check: only out of sight or behind solid cover">Hide</button>
      {#each combat.features as f (f.key)}
        <button class="ghost" disabled={(f.left !== null && f.left <= 0) || (f.time === "bonus" && !b.bonus) || (f.key === "action-surge" && b.action) || (f.key === "martial-arts" && !b.attacked)}
          onclick={() => (f.key === "martial-arts" ? onAim({ mode: "martial-arts" }) : run({ type: "feature", feature: f.key }))}>{f.name}{f.left !== null ? ` (${f.left})` : ""}</button>
      {/each}
      {#if combat.items.length}<button class="ghost" class:on={menu === "item"} onclick={() => pick("item")}>🧪 Potion</button>{/if}
      <button class="ghost" class:on={menu === "more"} onclick={() => pick("more")}>More…</button>
    </div>
  {/if}
</div>

<style>
  .order { position: absolute; top: 62px; left: 24px; right: 8px; display: flex; gap: 0.3rem; overflow-x: auto; padding: 2px 2px 4px; scrollbar-width: none; z-index: 4; pointer-events: auto; align-items: center; }
  .order::-webkit-scrollbar { display: none; }
  .round { font-family: var(--font-display); font-size: 0.6rem; letter-spacing: 0.1em; text-transform: uppercase; color: var(--gold); background: rgba(18,12,8,0.85); border: 1px solid var(--gold-dim); border-radius: 99px; padding: 0.2rem 0.5rem; white-space: nowrap; }
  .chip { flex: none; display: grid; grid-template-columns: auto auto; grid-template-rows: auto auto; column-gap: 0.3rem; align-items: center; background: rgba(18,12,8,0.86); border: 1px solid var(--line); border-radius: 10px; padding: 0.15rem 0.45rem 0.2rem 0.2rem; position: relative; }
  .chip.cur { border-color: #ffe9a8; box-shadow: 0 0 10px #ffe9a866; }
  .chip.down { opacity: 0.5; }
  .ini { grid-row: span 2; width: 1.55rem; height: 1.55rem; border-radius: 50%; display: grid; place-items: center; font-family: var(--font-display); font-size: 0.6rem; font-weight: 700; color: #f4ead4; border: 2px solid #8a9bb0; background: #2c2119; }
  .chip.party .ini { border-color: #6fc38a; }
  .chip.foe .ini { border-color: #d0453a; }
  .nm { font-size: 0.7rem; color: var(--ink); white-space: nowrap; line-height: 1.1; }
  .hpb { height: 3px; width: 2.6rem; background: #000a; border-radius: 2px; overflow: hidden; }
  .hpb i { display: block; height: 100%; background: #7fa86b; }
  .chip.foe .hpb i { background: #c4553f; }
  .ci { position: absolute; top: -7px; right: -2px; font-size: 0.62rem; }

  .cbar { position: absolute; left: 8px; right: 8px; bottom: 8px; z-index: 5; background: rgba(20,14,10,0.94); border: 1px solid var(--gold-dim); border-radius: 12px; padding: 0.35rem 0.45rem; box-shadow: 0 6px 20px #000a; }
  .cbar.theirs { border-color: var(--line); }
  .eco { display: flex; gap: 0.3rem; align-items: center; flex-wrap: wrap; }
  .pip { font-family: var(--font-display); font-size: 0.6rem; letter-spacing: 0.06em; text-transform: uppercase; color: #2b1d0e; background: linear-gradient(180deg, #f3dc9e, #c89a4c); border-radius: 99px; padding: 0.12rem 0.5rem; white-space: nowrap; }
  .pip.used { background: #2c2119; color: var(--ink-faint); text-decoration: line-through; }
  .pip.mv { background: linear-gradient(180deg, #cfe3f0, #86b0c9); }
  .pip.atk { background: linear-gradient(180deg, #f7c0b0, #d06a50); }
  .pip.conc { background: #3a2e52; color: #e3d6ff; text-transform: none; }
  .pip.warn { background: #4a2a1a; color: #f0c0a0; text-transform: none; }
  .wait { font-size: 0.85rem; color: var(--ink-dim); font-style: italic; }
  .logbtn { margin-left: auto; }
  .acts { display: flex; gap: 0.3rem; margin-top: 0.35rem; overflow-x: auto; scrollbar-width: thin; padding-bottom: 2px; }
  .acts button { flex: none; font-size: 0.72rem; padding: 0.35rem 0.6rem; }
  .acts button.on { box-shadow: 0 0 0 2px var(--gold); }
  .end { flex: none; font-size: 0.72rem; padding: 0.3rem 0.7rem; background: linear-gradient(180deg, #f3dc9e, #c89a4c); color: #2b1d0e; }

  .menu { position: absolute; left: 8px; bottom: 96px; z-index: 7; width: min(360px, calc(100% - 16px)); max-height: 55%; overflow-y: auto; background: rgba(24,17,12,0.98); border: 1px solid var(--gold-dim); border-radius: 12px; padding: 0.4rem; box-shadow: 0 8px 24px #000c; display: flex; flex-direction: column; gap: 0.25rem; }
  .item { display: flex; flex-direction: column; align-items: flex-start; gap: 0.05rem; text-align: left; background: #2c2119; color: var(--ink); border: 1px solid var(--line); border-radius: 8px; padding: 0.35rem 0.55rem; font-size: 0.8rem; width: 100%; }
  .item small { color: var(--ink-faint); font-size: 0.7rem; }
  .item:disabled { opacity: 0.45; }
  .item.danger strong { color: #f0b3a6; }
  .spellrow { display: flex; gap: 0.25rem; align-items: stretch; }
  .slot { width: 3.6rem; font-size: 0.75rem; padding: 0.1rem; }
  .smite { font-size: 0.75rem; color: var(--ink-dim); display: flex; gap: 0.4rem; align-items: center; padding: 0.2rem 0.2rem 0.3rem; }
  .smite select { width: auto; padding: 0.1rem 0.3rem; font-size: 0.75rem; }
  .hint { font-size: 0.7rem; color: var(--ink-faint); margin: 0.2rem 0.2rem 0; }

  .aim { position: absolute; left: 50%; transform: translateX(-50%); bottom: 96px; z-index: 6; display: flex; gap: 0.4rem; align-items: center; flex-wrap: wrap; justify-content: center; background: rgba(30,20,10,0.95); border: 1px solid #ffd25a; border-radius: 10px; padding: 0.3rem 0.6rem; font-size: 0.8rem; color: #ffe9a8; max-width: calc(100% - 16px); box-shadow: 0 0 14px #ffd25a44; }
  .aim .note { flex-basis: 100%; text-align: center; color: #f0b3a6; }
  .tiny { padding: 0.15rem 0.5rem; font-size: 0.68rem; }

  .log { position: absolute; right: 8px; top: 100px; bottom: 96px; width: min(380px, calc(100% - 16px)); z-index: 7; overflow-y: auto; background: rgba(18,12,8,0.97); border: 1px solid var(--line); border-radius: 12px; padding: 0.5rem 0.6rem; box-shadow: 0 8px 24px #000c; }
  .loghead { display: flex; justify-content: space-between; align-items: center; position: sticky; top: -0.5rem; background: rgba(18,12,8,0.98); padding: 0.2rem 0; }
  .loghead strong { font-family: var(--font-display); color: var(--gold); font-weight: 600; font-size: 0.85rem; }
  .entry { border-left: 2px solid var(--line); padding: 0.15rem 0 0.15rem 0.5rem; margin: 0.25rem 0; }
  .entry.party { border-left-color: #6fc38a88; }
  .entry.foe { border-left-color: #d0453a88; }
  .entry.new { background: #d8b46a0d; }
  .entry p { margin: 0; font-size: 0.8rem; line-height: 1.35; color: var(--ink); }
  .rnd { font-family: var(--font-display); font-size: 0.62rem; letter-spacing: 0.1em; text-transform: uppercase; color: var(--gold-2); }
  .dice { display: flex; flex-wrap: wrap; gap: 0.2rem; margin-top: 0.15rem; }
  .d { font-size: 0.66rem; color: var(--ink-dim); background: #2c2119; border: 1px solid var(--line); border-radius: 6px; padding: 0.02rem 0.35rem; }
  .d b { color: var(--gold); font-weight: 600; font-family: var(--font-mono); }
  .d.ok { border-color: #7fa86b66; }
  .d.no { border-color: #c4553f66; }

  @media (max-width: 600px) {
    .order { top: 58px; left: 10px; }
    .menu, .aim { bottom: 104px; }
    .log { top: 96px; bottom: 104px; }
  }
</style>
