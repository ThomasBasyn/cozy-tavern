<script lang="ts">
  import { creator, coins, type EquipOption } from "./state.svelte.ts";
  import Card from "./Card.svelte";

  const o = $derived(creator.options!);
  const b = $derived(creator.build);
  const c = $derived(creator.cls);
  const bg = $derived(creator.background);

  let q = $state("");
  let cat = $state("all");
  const CATS: [string, string][] = [["all", "All"], ["weapons", "Weapons"], ["armor", "Armor"], ["adventuring-gear", "Gear"], ["tools", "Tools"], ["equipment-packs", "Packs"], ["arcane-foci", "Arcane foci"], ["holy-symbols", "Holy symbols"], ["druidic-foci", "Druidic foci"], ["ammunition", "Ammo"]];
  const shop = $derived(o.items.filter((i) => i.costCp > 0 && (cat === "all" || i.categories.includes(cat)) && (!q || i.name.toLowerCase().includes(q.toLowerCase()))).sort((x, y) => x.name.localeCompare(y.name)));
  const goldLeft = $derived(creator.sheet ? creator.sheet.gold.gp * 100 + creator.sheet.gold.sp * 10 + creator.sheet.gold.cp : 0);
  const armorChoices = $derived(creator.sheet?.inventory.filter((it) => o.items.find((x) => x.name === it.name)?.armor && !o.items.find((x) => x.name === it.name)?.categories.includes("shields")) ?? []);

  function optLabel(e: EquipOption) { return e.items.length ? `Option ${e.label}` : `Option ${e.label}: gold only`; }
  function buy(idx: string) {
    const item = o.items.find((x) => x.index === idx);
    if (!item || item.costCp > goldLeft) return;
    const p = b.equipment.purchases.find((x: { index: string }) => x.index === idx);
    if (p) p.qty += 1; else creator.build.equipment.purchases = [...b.equipment.purchases, { index: idx, qty: 1 }];
    creator.touch();
  }
  function unbuy(idx: string) {
    const p = b.equipment.purchases.find((x: { index: string }) => x.index === idx);
    if (!p) return;
    if (p.qty > 1) p.qty -= 1; else creator.build.equipment.purchases = b.equipment.purchases.filter((x: { index: string }) => x.index !== idx);
    creator.touch();
  }
</script>

<h2>Gear</h2>

{#snippet options(list: EquipOption[], field: "classOption" | "backgroundOption")}
  <div class="cards">
    {#each list as e (e.label)}
      <Card title={optLabel(e)} subtitle={`${e.gold} gp included`} selected={b.equipment[field] === e.label} onclick={() => { creator.build.equipment[field] = e.label; creator.touch(); }}>
        {e.items.map((i) => `${i.qty > 1 ? i.qty + "× " : ""}${i.name}`).join(", ") || "Buy your own gear below"}
      </Card>
    {/each}
  </div>
  {#each list.find((e) => e.label === b.equipment[field])?.items.filter((i) => i.pickCategory) ?? [] as it (it.pickKey)}
    <label for="pick-{it.pickKey}">{it.name}</label>
    <select id="pick-{it.pickKey}" value={b.equipment.picks[it.pickKey!] ?? ""} onchange={(ev) => { creator.build.equipment.picks = { ...b.equipment.picks, [it.pickKey!]: (ev.target as HTMLSelectElement).value }; creator.touch(); }}>
      <option value="" disabled>Choose…</option>
      {#each o.items.filter((x) => x.categories.includes(it.pickCategory!)) as x (x.index)}<option value={x.index}>{x.name}</option>{/each}
    </select>
  {/each}
{/snippet}

{#if c}
  <h3>{c.name} starting equipment</h3>
  {@render options(c.equipment, "classOption")}
{/if}
{#if bg}
  <h3>{bg.name} starting equipment</h3>
  {@render options(bg.equipment, "backgroundOption")}
{:else if b.background === "custom"}
  <p class="muted">Custom background: you start with 50 gp to spend below.</p>
{/if}

<h3>Shop <span class="faint">· {coins(goldLeft)} left</span></h3>
<div class="row filters">
  <input placeholder="Search items…" bind:value={q} style="flex: 1; min-width: 160px" />
  <select bind:value={cat} style="width: auto">{#each CATS as [k, l] (k)}<option value={k}>{l}</option>{/each}</select>
</div>
{#if b.equipment.purchases.length}
  <div class="bought">
    {#each b.equipment.purchases as p (p.index)}
      {@const it = o.items.find((x) => x.index === p.index)}
      <span class="tag">{p.qty}× {it?.name}{it && it.bundle > 1 ? ` (${it.bundle})` : ""} <span class="faint">{it ? coins(it.costCp * p.qty) : ""}</span> <button class="ghost xs" onclick={() => unbuy(p.index)}>−</button><button class="ghost xs" disabled={!it || it.costCp > goldLeft} title={it && it.costCp > goldLeft ? "Not enough gold" : ""} onclick={() => buy(p.index)}>+</button></span>
    {/each}
  </div>
{/if}
<div class="shop">
  {#each shop.slice(0, 60) as i (i.index)}
    <div class="item">
      <span>{i.name}{i.bundle > 1 ? ` (${i.bundle})` : ""} <small class="faint">{i.weapon?.damage ? `${i.weapon.damage} ${i.weapon.damageType ?? ""}` : ""}{i.armor ? (i.categories.includes("shields") ? `+${i.armor.base} AC` : `AC ${i.armor.base}${i.armor.dexBonus ? (i.armor.maxBonus ? ` + DEX mod (at most +${i.armor.maxBonus})` : " + DEX mod") : ""}`) : ""}</small></span>
      <span class="num">{coins(i.costCp)}</span>
      <button class="ghost xs" disabled={i.costCp > goldLeft} onclick={() => buy(i.index)}>Buy</button>
    </div>
  {/each}
  {#if shop.length > 60}<p class="faint">Showing 60 of {shop.length}. Search to narrow down.</p>{/if}
</div>

{#if armorChoices.length}
  <h3>What you wear</h3>
  <div class="grid2">
    <div>
      <label for="arm">Armor</label>
      <select id="arm" value={b.equipment.armor ?? ""} onchange={(e) => { const v = (e.target as HTMLSelectElement).value; creator.build.equipment.armor = v || null; creator.touch(); }}>
        <option value="">Best I can wear</option>
        <option value="none">No armor</option>
        {#each armorChoices as a (a.name)}<option value={o.items.find((x) => x.name === a.name)?.index}>{a.name}</option>{/each}
      </select>
    </div>
    <div>
      <label for="sh">Shield</label>
      <select id="sh" value={b.equipment.shield ? "yes" : "no"} onchange={(e) => { creator.build.equipment.shield = (e.target as HTMLSelectElement).value === "yes"; creator.touch(); }}>
        <option value="yes">Use a shield if I have one</option><option value="no">No shield</option>
      </select>
    </div>
  </div>
{/if}
{#if creator.sheet}<p class="muted" style="margin-top: 0.8rem">AC <strong>{creator.sheet.ac.value}</strong> <span class="faint">({creator.sheet.ac.source})</span></p>{/if}

<style>
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 0.6rem; margin-bottom: 0.4rem; }
  .filters { margin: 0.5rem 0; }
  .shop { display: grid; gap: 0.2rem; max-height: 420px; overflow: auto; border: 1px solid #4a3a2866; border-radius: 8px; padding: 0.3rem; }
  .item { display: grid; grid-template-columns: 1fr auto auto; gap: 0.6rem; align-items: center; padding: 0.2rem 0.3rem; border-bottom: 1px solid #4a3a2833; }
  button.xs { padding: 0.15rem 0.5rem; font-size: 0.72rem; }
  .bought { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-bottom: 0.5rem; }
  .tag { display: inline-flex; gap: 0.3rem; align-items: center; background: #d8b46a15; border: 1px solid var(--gold-dim); border-radius: 99px; padding: 0.15rem 0.3rem 0.15rem 0.7rem; font-size: 0.9rem; }
</style>
