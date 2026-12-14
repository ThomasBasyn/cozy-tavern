<script lang="ts">
  import { api } from "../api.ts";
  import { coins } from "../creator/state.svelte.ts";
  import ItemIcon from "./ItemIcon.svelte";
  import { DOLL, SLOT_LABEL, type Hero, type InvItem, type Slot } from "./types.ts";

  let { hero = $bindable() }: { hero: Hero } = $props();

  const inv = $derived(hero.state.inventory);
  const bySlot = $derived(Object.fromEntries(inv.filter((i) => i.slot).map((i) => [i.slot!, i])) as Partial<Record<Slot, InvItem>>);
  const bag = $derived(inv.filter((i) => !i.slot));
  const twoHanded = $derived(!!bySlot.mainHand && !!hero.itemInfo[bySlot.mainHand.id]?.weapon?.properties.includes("two-handed"));

  let selected = $state<InvItem | null>(null);
  let error = $state("");
  let busy = $state(false);

  /* ------------------------------------------------------------ equip API */
  async function move(item: InvItem, slot: Slot | null) {
    error = "";
    if (slot === item.slot) return;
    busy = true;
    try {
      hero = await api<Hero>(`/api/heroes/${hero.id}/equip`, { method: "POST", json: { itemId: item.id, slot } });
      selected = hero.state.inventory.find((i) => i.id === item.id) ?? null;
    } catch (e) { error = (e as Error).message; } finally { busy = false; }
  }

  /* ------------------------------------------------- pointer drag & drop */
  let drag = $state<{ item: InvItem; x: number; y: number; active: boolean } | null>(null);
  let start = { x: 0, y: 0 };
  let hover = $state<string | null>(null);

  function down(e: PointerEvent, item: InvItem) {
    if (e.button !== 0) return;
    start = { x: e.clientX, y: e.clientY };
    drag = { item, x: e.clientX, y: e.clientY, active: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function moveP(e: PointerEvent) {
    if (!drag) return;
    const dist = Math.hypot(e.clientX - start.x, e.clientY - start.y);
    drag = { ...drag, x: e.clientX, y: e.clientY, active: drag.active || dist > 6 };
    if (drag.active) hover = targetAt(e.clientX, e.clientY);
  }
  function targetAt(x: number, y: number): string | null {
    const el = document.elementFromPoint(x, y)?.closest("[data-slot],[data-bag]") as HTMLElement | null;
    return el?.dataset.slot ?? (el?.dataset.bag !== undefined ? "bag" : null);
  }
  function up(e: PointerEvent) {
    if (!drag) return;
    const d = drag;
    drag = null; hover = null;
    if (!d.active) { selected = selected?.id === d.item.id ? null : d.item; return; }
    const t = targetAt(e.clientX, e.clientY);
    if (t === "bag") move(d.item, null);
    else if (t) move(d.item, t as Slot);
  }
  const allowed = (slot: Slot) => !!drag?.active && hero.itemInfo[drag.item.id]?.slots.includes(slot);

  const info = $derived(selected ? hero.itemInfo[selected.id] : null);
</script>

<svelte:window onpointermove={moveP} onpointerup={up} />

<div class="equip">
  <section class="doll">
    <h4>Equipped</h4>
    <div class="grid">
      {#each DOLL as row, r (r)}
        {#each row as slot (slot)}
          {@const it = bySlot[slot]}
          {@const blocked = slot === "offHand" && twoHanded && !it}
          <div class="slot" data-slot={slot} class:ok={allowed(slot)} class:hover={hover === slot && allowed(slot)} class:bad={hover === slot && drag?.active && !allowed(slot)} class:blocked>
            {#if it}
              <button class="tile filled" class:sel={selected?.id === it.id} onpointerdown={(e) => down(e, it)} title={it.name}>
                <ItemIcon index={it.index} name={it.name} categories={hero.itemInfo[it.id]?.categories} />
              </button>
            {:else if blocked}
              <span class="ghosticon"><ItemIcon index={bySlot.mainHand?.index} name={bySlot.mainHand?.name} categories={hero.itemInfo[bySlot.mainHand!.id]?.categories} size={30} /></span>
            {/if}
            <span class="lbl">{SLOT_LABEL[slot]}</span>
          </div>
        {/each}
      {/each}
    </div>
  </section>

  <section class="bag" data-bag class:hover={hover === "bag"}>
    <div class="row head">
      <h4>Inventory <span class="faint">· {inv.length} items · {hero.sheet.weightLb} lb</span></h4>
      <span class="coins" title="Coins">● {coins(hero.state.coinsCp)}</span>
    </div>
    <p class="hint faint">Drag an item onto a slot to equip it, or back here to take it off. Tap an item for details.</p>
    <div class="items">
      {#each bag as it (it.id)}
        <button class="tile" class:sel={selected?.id === it.id} onpointerdown={(e) => down(e, it)} title={it.name}>
          <ItemIcon index={it.index} name={it.name} categories={hero.itemInfo[it.id]?.categories} />
          {#if it.qty > 1}<span class="qty">×{it.qty}</span>{/if}
          {#if hero.itemInfo[it.id]?.slots.length}<span class="dot" title="Can be equipped"></span>{/if}
        </button>
      {/each}
      {#each Array(Math.max(0, 16 - bag.length)) as _, k (k)}<div class="tile empty"></div>{/each}
    </div>
  </section>
</div>

{#if error}<div class="msg error">{error}</div>{/if}

{#if selected && info}
  <div class="detail panel">
    <div class="row" style="align-items: flex-start">
      <div class="big"><ItemIcon index={selected.index} name={selected.name} categories={info.categories} size={56} /></div>
      <div style="flex: 1">
        <h3 style="margin: 0">{selected.name}{selected.qty > 1 ? ` ×${selected.qty}` : ""}</h3>
        <p class="faint">{info.categories.filter((c) => !["weapons", "armor", "adventuring-gear"].includes(c)).map((c) => c.replace(/-/g, " ")).join(" · ")}</p>
        {#if info.weapon?.damage}<p>{info.weapon.damage} {info.weapon.damageType}{info.weapon.properties.length ? ` · ${info.weapon.properties.join(", ").replace(/-/g, " ")}` : ""}{info.weapon.mastery ? ` · mastery: ${info.weapon.mastery}` : ""}</p>{/if}
        {#if info.armor}<p>{info.categories.includes("shields") ? `+${info.armor.base} AC` : `AC ${info.armor.base}${info.armor.dexBonus ? (info.armor.maxBonus ? ` + DEX mod (at most +${info.armor.maxBonus})` : " + DEX mod") : ""}`}{info.armor.strMin ? ` · needs STR ${info.armor.strMin}` : ""}{info.armor.stealthDisadvantage ? " · Stealth disadvantage" : ""}</p>{/if}
        <p class="faint">{info.weight !== null ? `${info.weight} lb` : ""}{info.costCp ? ` · worth ${coins(info.costCp)}` : ""}</p>
        {#if info.description}<p class="desc">{info.description}</p>{/if}
        <div class="row">
          {#if selected.slot}
            <button class="ghost" disabled={busy} onclick={() => move(selected!, null)}>Take off</button>
          {:else}
            {#each info.slots as s (s)}<button disabled={busy} onclick={() => move(selected!, s)}>Equip: {SLOT_LABEL[s]}</button>{/each}
            {#if !info.slots.length}<span class="faint">Carried in your pack.</span>{/if}
          {/if}
        </div>
      </div>
    </div>
  </div>
{/if}

{#if drag?.active}
  <div class="floating" style="left: {drag.x}px; top: {drag.y}px">
    <ItemIcon index={drag.item.index} name={drag.item.name} categories={hero.itemInfo[drag.item.id]?.categories} size={44} />
  </div>
{/if}

<style>
  .equip { display: grid; grid-template-columns: 280px 1fr; gap: 1rem; }
  @media (max-width: 760px) { .equip { grid-template-columns: 1fr; } }
  /* inside a narrow container (the side panel while playing) */
  @container (max-width: 620px) { .equip { grid-template-columns: 1fr; } }
  section { background: #17110c; border: 1px solid var(--line); border-radius: 10px; padding: 0.9rem; }
  h4 { font-family: var(--font-display); color: var(--gold-2); font-size: 0.75rem; letter-spacing: 0.1em; text-transform: uppercase; margin: 0 0 0.6rem; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.45rem; }
  .slot {
    position: relative; aspect-ratio: 1; border: 1px solid #4a3a2899; border-radius: 9px; background: radial-gradient(circle at 50% 40%, #241a12, #120d09);
    display: grid; place-items: center; transition: box-shadow 0.15s, border-color 0.15s;
  }
  .slot .lbl { position: absolute; bottom: 4px; left: 0; right: 0; text-align: center; font-family: var(--font-display); font-size: 0.55rem; letter-spacing: 0.08em; color: var(--ink-faint); text-transform: uppercase; pointer-events: none; }
  .slot.ok { border-color: var(--gold-dim); box-shadow: inset 0 0 18px #d8b46a22; }
  .slot.hover { border-color: var(--gold); box-shadow: 0 0 0 2px #d8b46a66, inset 0 0 24px #d8b46a44; }
  .slot.bad { border-color: var(--red); }
  .slot.blocked { opacity: 0.55; }
  .ghosticon { opacity: 0.35; }
  .bag.hover { border-color: var(--gold); }
  .head { justify-content: space-between; align-items: baseline; }
  .coins { color: var(--gold); font-variant-numeric: tabular-nums; }
  .hint { font-size: 0.85rem; margin: 0 0 0.6rem; }
  .items { display: grid; grid-template-columns: repeat(auto-fill, minmax(64px, 1fr)); gap: 0.45rem; }
  .tile {
    position: relative; aspect-ratio: 1; width: 100%; padding: 0; display: grid; place-items: center; touch-action: none; user-select: none;
    background: radial-gradient(circle at 50% 35%, #2c2117, #140f0a); border: 1px solid #4a3a28; border-radius: 9px; cursor: grab;
  }
  .tile:hover { border-color: var(--gold-dim); filter: none; }
  .tile.filled { border: none; background: radial-gradient(circle at 50% 35%, #3a2b1b, #18120c); box-shadow: inset 0 0 0 1px var(--gold-dim); width: 86%; }
  .tile.sel { box-shadow: 0 0 0 2px var(--gold); }
  .tile.empty { border-style: dashed; border-color: #4a3a2866; background: transparent; cursor: default; }
  .qty { position: absolute; top: 3px; right: 5px; font-size: 0.7rem; color: var(--ink); font-family: var(--font-body); background: #000a; border-radius: 6px; padding: 0 4px; }
  .dot { position: absolute; top: 5px; left: 5px; width: 6px; height: 6px; border-radius: 50%; background: var(--gold); opacity: 0.8; }
  .detail { margin-top: 1rem; }
  .big { width: 72px; height: 72px; display: grid; place-items: center; border: 1px solid var(--line); border-radius: 10px; background: #120d0a; margin-right: 0.8rem; }
  .desc { white-space: pre-line; color: var(--ink-dim); font-size: 0.92rem; }
  .floating { position: fixed; z-index: 100; transform: translate(-50%, -50%); pointer-events: none; filter: drop-shadow(0 6px 12px #000c); background: #2c2117ee; border: 1px solid var(--gold); border-radius: 10px; padding: 6px; }
</style>
