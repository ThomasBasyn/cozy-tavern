<script lang="ts">
  import { creator, fmtMod, type Sheet, type Ab } from "./state.svelte.ts";
  let { sheet, full = false }: { sheet: Sheet; full?: boolean } = $props();
  const o = $derived(creator.options);
  const ABS: Ab[] = ["str", "dex", "con", "int", "wis", "cha"];
  const spellName = (i: string) => o?.spells.find((s) => s.index === i)?.name ?? i;
</script>

<div class="sheet">
  <p class="summary">{sheet.summary}</p>
  <div class="stats">
    <div><span>HP</span><strong>{sheet.hp.max}</strong></div>
    <div><span>AC</span><strong>{sheet.ac.value}</strong></div>
    <div><span>Init</span><strong>{fmtMod(sheet.initiative)}</strong></div>
    <div><span>Speed</span><strong>{sheet.speed}</strong></div>
    <div><span>Prof</span><strong>+{sheet.profBonus}</strong></div>
    <div><span>Passive</span><strong>{sheet.passivePerception}</strong></div>
  </div>
  <div class="abs">
    {#each ABS as a (a)}
      {@const save = sheet.saves.find((s) => s.ability === a)!}
      <div class:prof={save.proficient}><span>{a.toUpperCase()}</span><strong>{sheet.scores[a]}</strong><em>{fmtMod(sheet.mods[a])}</em><small title="Saving throw">save {fmtMod(save.mod)}</small></div>
    {/each}
  </div>

  {#if sheet.attacks.length}
    <h4>Attacks</h4>
    <table><tbody>{#each sheet.attacks as at (at.name)}<tr><td>{at.name}</td><td class="num">{fmtMod(at.toHit)}</td><td>{at.damage} <span class="faint">{at.type}</span></td></tr>{/each}</tbody></table>
  {/if}

  {#if full}
    <h4>Skills</h4>
    <div class="skills">{#each sheet.skills.filter((s) => s.proficient) as s (s.index)}<span>{s.name} {fmtMod(s.mod)}{s.expertise ? " ◆" : ""}</span>{/each}</div>
    {#if sheet.spellcasting}
      <h4>Spellcasting</h4>
      {#if sheet.spellcasting.ability}<p>{sheet.spellcasting.ability.toUpperCase()} · DC {sheet.spellcasting.saveDc} · attack {fmtMod(sheet.spellcasting.attack)} · slots {Object.entries(sheet.spellcasting.slots).map(([l, n]) => `${n}×L${l}`).join(", ") || "–"}</p>{/if}
      {#if sheet.spellcasting.cantrips.length}<p><span class="faint">Cantrips:</span> {sheet.spellcasting.cantrips.map(spellName).join(", ")}</p>{/if}
      {#if sheet.spellcasting.prepared.length}<p><span class="faint">Prepared:</span> {sheet.spellcasting.prepared.map(spellName).join(", ")}</p>{/if}
      {#if sheet.spellcasting.spellbook.length}<p><span class="faint">Spellbook:</span> {sheet.spellcasting.spellbook.map(spellName).join(", ")}</p>{/if}
      {#each sheet.spellcasting.extra.filter((e) => e.spells.length) as e (e.source)}<p><span class="faint">{e.source} ({e.ability.toUpperCase()}):</span> {e.spells.map(spellName).join(", ")}</p>{/each}
    {/if}
    <h4>Proficiencies</h4>
    <p>{sheet.proficiencies.armorWeapons.join(", ")}{sheet.proficiencies.tools.length ? ` · ${sheet.proficiencies.tools.join(", ")}` : ""}</p>
    <p><span class="faint">Languages:</span> {sheet.proficiencies.languages.join(", ")}</p>
    {#if sheet.weaponMasteries.length}<p><span class="faint">Weapon Mastery:</span> {sheet.weaponMasteries.join(", ")}</p>{/if}
    <h4>Features & feats</h4>
    {#each sheet.features as f, i (i)}<details><summary>{f.name} <span class="faint">· {f.source}</span></summary><p class="desc">{f.description}</p></details>{/each}
    <h4>Inventory</h4>
    <p>{sheet.inventory.map((i) => `${i.qty > 1 ? i.qty + "× " : ""}${i.name}`).join(", ")}</p>
    <p><span class="faint">Coins:</span> {sheet.gold.gp} gp{sheet.gold.sp ? `, ${sheet.gold.sp} sp` : ""}{sheet.gold.cp ? `, ${sheet.gold.cp} cp` : ""}</p>
  {/if}
</div>

<style>
  .sheet { font-size: 0.92rem; }
  .summary { font-family: var(--font-display); color: var(--gold); font-size: 0.85rem; letter-spacing: 0.03em; }
  .stats { display: grid; grid-template-columns: repeat(6, 1fr); gap: 0.3rem; margin-bottom: 0.5rem; }
  .stats div, .abs div { background: #120d0a; border: 1px solid var(--line); border-radius: 8px; text-align: center; padding: 0.25rem 0.1rem; display: flex; flex-direction: column; }
  .stats span, .abs span { font-family: var(--font-display); font-size: 0.6rem; color: var(--gold-2); letter-spacing: 0.08em; }
  .stats strong { font-size: 1.15rem; }
  .abs { display: grid; grid-template-columns: repeat(6, 1fr); gap: 0.3rem; }
  .abs strong { font-size: 1.05rem; }
  .abs em { font-style: normal; color: var(--ink-dim); font-size: 0.85rem; }
  .abs small { font-size: 0.65rem; color: var(--ink-faint); }
  .abs .prof { border-color: var(--gold-dim); }
  .abs .prof small { color: var(--gold); }
  h4 { font-family: var(--font-display); color: var(--gold-2); font-size: 0.75rem; letter-spacing: 0.08em; margin: 0.9rem 0 0.3rem; text-transform: uppercase; }
  .skills { display: flex; flex-wrap: wrap; gap: 0.2rem 0.8rem; }
  p { margin: 0.2rem 0; }
  details summary { cursor: pointer; }
  .desc { white-space: pre-line; color: var(--ink-dim); font-size: 0.88rem; }
  @media (max-width: 420px) { .stats, .abs { grid-template-columns: repeat(3, 1fr); } }
</style>
