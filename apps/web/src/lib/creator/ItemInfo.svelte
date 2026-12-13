<script lang="ts">
  /** Everything worth knowing about one item, in plain words. */
  import { creator, coins } from "./state.svelte.ts";
  import ItemIcon from "../hero/ItemIcon.svelte";

  let { index, onclose }: { index: string; onclose?: () => void } = $props();
  const o = $derived(creator.options!);
  const it = $derived(o.items.find((x) => x.index === index));
  const cats = $derived(it?.categories ?? []);
  const has = (c: string) => cats.includes(c);
  const profs = $derived((creator.sheet?.proficiencies.armorWeapons ?? []).map((p) => p.toLowerCase()));
  const toolProfs = $derived((creator.sheet?.proficiencies.tools ?? []).map((p) => p.toLowerCase()));

  const kind = $derived.by(() => {
    if (!it) return "";
    if (has("shields")) return "Shield";
    if (has("heavy-armor")) return "Heavy armor";
    if (has("medium-armor")) return "Medium armor";
    if (has("light-armor")) return "Light armor";
    if (has("ammunition")) return "Ammunition";
    if (has("weapons")) return `${has("martial-weapons") ? "Martial" : "Simple"} ${has("ranged-weapons") ? "ranged" : "melee"} weapon`;
    if (has("equipment-packs") || it.contents?.length) return "Equipment pack";
    if (has("arcane-foci")) return "Arcane focus";
    if (has("holy-symbols")) return "Holy symbol";
    if (has("druidic-foci")) return "Druidic focus";
    if (has("artisans-tools")) return "Artisan's tools";
    if (has("musical-instruments")) return "Musical instrument";
    if (has("gaming-sets")) return "Gaming set";
    if (has("tools") || has("other-tools")) return "Tool";
    return "Adventuring gear";
  });

  /** Can this character use it well? */
  const proficiency = $derived.by(() => {
    if (!it || !creator.sheet) return null;
    if (has("shields")) return profs.includes("shields") ? "yes" : "no";
    if (has("heavy-armor")) return profs.includes("heavy armor") ? "yes" : "no";
    if (has("medium-armor")) return profs.includes("medium armor") ? "yes" : "no";
    if (has("light-armor")) return profs.includes("light armor") ? "yes" : "no";
    if (has("weapons") && !has("ammunition")) {
      if (profs.includes("martial weapons")) return "yes";
      if (has("simple-weapons") && profs.includes("simple weapons")) return "yes";
      const fl = it.weapon?.properties.some((p) => p === "finesse" || p === "light");
      if (["rogue", "bard"].includes(creator.build.className) && fl) return "yes";
      return "no";
    }
    if (it.tool || has("tools") || has("artisans-tools") || has("musical-instruments") || has("gaming-sets")) {
      return toolProfs.some((t) => t === it.name.toLowerCase() || it.name.toLowerCase().includes(t)) ? "yes" : "no";
    }
    return null;
  });

  /** Plain explanation when the SRD has no description. */
  const explain = $derived.by(() => {
    if (!it) return "";
    if (it.armor && !has("shields")) {
      const dex = it.armor.dexBonus ? (it.armor.maxBonus ? ` plus your Dexterity modifier, but at most +${it.armor.maxBonus}` : " plus your full Dexterity modifier") : " (your Dexterity doesn't count)";
      return `While you wear it, your Armor Class is ${it.armor.base}${dex}.${it.armor.strMin ? ` You need Strength ${it.armor.strMin} or your speed drops by 10 feet.` : ""}${it.armor.stealthDisadvantage ? " It's noisy: you have Disadvantage on Stealth checks." : ""} Without training in it you have Disadvantage on Strength and Dexterity rolls and can't cast spells.`;
    }
    if (has("shields")) return "Hold it in one hand to add +2 to your Armor Class. You need shield training to get the bonus.";
    if (it.weapon?.damage) {
      const r = it.weapon.range && has("ranged-weapons") ? ` Range ${it.weapon.range.normal} ft, up to ${it.weapon.range.long ?? it.weapon.range.normal} ft with Disadvantage.` : "";
      const abil = has("ranged-weapons") ? "Dexterity" : it.weapon.properties.includes("finesse") ? "Strength or Dexterity (your choice)" : "Strength";
      return `On a hit it deals ${it.weapon.damage} ${it.weapon.damageType?.toLowerCase() ?? ""} damage${it.weapon.twoHanded ? ` (${it.weapon.twoHanded} when held with two hands)` : ""}. You add your ${abil} modifier to attack and damage.${r}`;
    }
    if (has("ammunition")) return "Fired from a matching weapon (bow, crossbow or sling). After a fight you can recover half of what you used.";
    if (has("arcane-foci") || has("holy-symbols") || has("druidic-foci")) return "A spellcaster can hold this instead of material components that have no listed cost.";
    return "";
  });
  const propList = $derived(it?.weapon?.properties.map((p) => o.weaponProperties.find((x) => x.index === p)).filter(Boolean) ?? []);
  const mastery = $derived(it?.weapon?.mastery ? o.masteries.find((m) => m.name === it!.weapon!.mastery) : null);
  const contents = $derived(it?.contents?.map((c) => ({ ...c, name: o.items.find((x) => x.index === c.index)?.name ?? c.index })) ?? []);
</script>

{#if it}
  <div class="info">
    <div class="top">
      <div class="ic"><ItemIcon index={it.index} name={it.name} categories={it.categories} size={52} /></div>
      <div class="ttl">
        <h3>{it.name}{it.bundle > 1 ? ` (${it.bundle})` : ""}</h3>
        <p class="faint">{kind} · {coins(it.costCp)}{it.bundle > 1 ? ` for ${it.bundle}` : ""}{it.weight !== null ? ` · ${it.weight} lb` : ""}</p>
        {#if proficiency === "yes"}<span class="badge ok">You're proficient</span>{:else if proficiency === "no"}<span class="badge no">Not proficient</span><span class="faint small"> {it.armor ? "(penalties while worn)" : it.weapon ? "(no proficiency bonus to hit)" : "(no proficiency bonus on checks)"}</span>{/if}
      </div>
      {#if onclose}<button class="ghost xs" onclick={onclose}>Close</button>{/if}
    </div>

    {#if it.weapon?.damage || it.armor}
      <div class="stats">
        {#if it.weapon?.damage}<span><b>{it.weapon.damage}</b> {it.weapon.damageType}</span>{/if}
        {#if it.weapon?.twoHanded}<span><b>{it.weapon.twoHanded}</b> two-handed</span>{/if}
        {#if it.weapon?.range && has("ranged-weapons")}<span><b>{it.weapon.range.normal}/{it.weapon.range.long}</b> ft</span>{/if}
        {#if it.armor}<span><b>{has("shields") ? `+${it.armor.base}` : it.armor.base}</b> AC</span>{/if}
        {#if it.armor?.don}<span>put on: {it.armor.don}</span>{/if}
      </div>
    {/if}

    {#if it.description}<p class="desc">{it.description}</p>{/if}
    {#if explain}<p class="desc">{explain}</p>{/if}

    {#if propList.length}
      <h4>Properties</h4>
      {#each propList as p (p!.index)}<details><summary>{p!.name}</summary><p class="desc">{p!.description}</p></details>{/each}
    {/if}
    {#if mastery}
      <h4>Mastery: {mastery.name}</h4>
      <p class="desc">{mastery.description}</p>
      <p class="faint small">Only works if you pick this weapon for Weapon Mastery (Class step).</p>
    {/if}
    {#if contents.length}
      <h4>Contains</h4>
      <p>{contents.map((c) => `${c.qty > 1 ? c.qty + "× " : ""}${c.name}`).join(", ")}</p>
      <p class="faint small">Unpacked into separate items when you create the character.</p>
    {/if}
    {#if it.tool}
      {#if it.tool.ability}<p><span class="faint">Ability:</span> {it.tool.ability.toUpperCase()}</p>{/if}
      {#if it.tool.utilize.length}<h4>What you can do with it</h4><ul>{#each it.tool.utilize as u (u.name)}<li>{u.name}{u.dc ? ` (DC ${u.dc}${u.ability ? " " + u.ability.toUpperCase() : ""})` : ""}</li>{/each}</ul>{/if}
      {#if it.tool.craft.length}<h4>What you can make</h4><p class="desc">{it.tool.craft.join(", ")}</p>{/if}
    {/if}
  </div>
{/if}

<style>
  .info { background: #120d0a; border: 1px solid var(--gold-dim); border-radius: 10px; padding: 0.8rem 0.9rem; margin: 0.4rem 0 0.6rem; }
  .top { display: flex; gap: 0.8rem; align-items: flex-start; }
  .ic { width: 64px; height: 64px; display: grid; place-items: center; border: 1px solid var(--line); border-radius: 10px; background: radial-gradient(circle at 50% 35%, #2c2117, #140f0a); flex: none; }
  .ttl { flex: 1; }
  h3 { margin: 0; }
  .ttl p { margin: 0.1rem 0 0.3rem; }
  .badge { font-size: 0.78rem; border-radius: 99px; padding: 0.1rem 0.55rem; border: 1px solid; }
  .badge.ok { color: var(--green); border-color: #7fa86b88; }
  .badge.no { color: #f0b3a6; border-color: #c4553f88; }
  .stats { display: flex; flex-wrap: wrap; gap: 0.4rem 1rem; margin: 0.6rem 0 0.2rem; }
  .stats b { color: var(--gold); font-size: 1.05rem; }
  .desc { white-space: pre-line; color: var(--ink-dim); font-size: 0.93rem; margin: 0.4rem 0; }
  h4 { font-family: var(--font-display); color: var(--gold-2); font-size: 0.7rem; letter-spacing: 0.1em; text-transform: uppercase; margin: 0.8rem 0 0.2rem; }
  details summary { cursor: pointer; color: var(--ink); }
  ul { margin: 0.2rem 0; padding-left: 1.2rem; color: var(--ink-dim); }
  .small { font-size: 0.82rem; }
  button.xs { padding: 0.15rem 0.5rem; font-size: 0.7rem; }
</style>
