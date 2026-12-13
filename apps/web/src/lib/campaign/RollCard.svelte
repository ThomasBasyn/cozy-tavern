<script lang="ts">
  import type { Roll } from "./types.ts";
  let { roll }: { roll: Roll } = $props();
  const KIND: Record<string, string> = {
    check: "Check", save: "Save", attack: "Attack", damage: "Damage", "enemy-attack": "Enemy", "damage-taken": "Hurt",
    heal: "Heal", "death-save": "Death save", dice: "Roll",
  };
  const verdict = $derived(roll.success === true ? "ok" : roll.success === false ? "fail" : "");
  const kept = $derived(roll.dice.length === 2 && (roll.advantage === "advantage" || roll.advantage === "disadvantage")
    ? (roll.advantage === "advantage" ? Math.max(...roll.dice) : Math.min(...roll.dice)) : null);
  const crit = $derived((roll.kind === "attack" || roll.kind === "enemy-attack") && (kept ?? roll.dice[0]) === 20);
</script>

<div class="roll {verdict} {roll.kind}" class:crit title={roll.detail || roll.formula}>
  <span class="k">{KIND[roll.kind] ?? roll.kind}</span>
  <span class="label">{roll.label}</span>
  <span class="dice">
    {#each roll.dice as d, i (i)}<span class="die" class:dropped={kept !== null && d !== kept && roll.dice.indexOf(kept) !== i}>{d}</span>{/each}
    {#if roll.modifier}<span class="mod">{roll.modifier > 0 ? "+" : "−"}{Math.abs(roll.modifier)}</span>{/if}
  </span>
  <span class="total">{roll.total}</span>
  {#if roll.dc}<span class="dc">{roll.kind.includes("attack") ? "AC" : "DC"} {roll.dc}</span>{/if}
  {#if verdict}<span class="v">{roll.success ? (crit ? "Crit!" : roll.kind.includes("attack") ? "Hit" : "Success") : (roll.kind.includes("attack") ? "Miss" : "Fail")}</span>{/if}
  {#if roll.advantage && roll.advantage !== "none"}<span class="adv">{roll.advantage === "advantage" ? "ADV" : "DIS"}</span>{/if}
</div>

<style>
  .roll {
    display: inline-flex; align-items: center; gap: 0.45rem; flex-wrap: wrap; font-size: 0.82rem;
    border: 1px solid var(--line); border-radius: 9px; padding: 0.3rem 0.6rem; background: #120d0acc;
    animation: pop 0.25s ease-out;
  }
  @keyframes pop { from { transform: scale(0.92); opacity: 0; } to { transform: none; opacity: 1; } }
  .k { font-family: var(--font-display); font-size: 0.6rem; letter-spacing: 0.08em; text-transform: uppercase; color: var(--gold-2); }
  .label { color: var(--ink); }
  .dice { display: inline-flex; gap: 0.2rem; align-items: center; }
  .die { display: inline-grid; place-items: center; min-width: 1.45rem; height: 1.45rem; padding: 0 0.2rem; border-radius: 5px; background: #2c2119; border: 1px solid var(--gold-dim); font-family: var(--font-mono); font-size: 0.75rem; }
  .die.dropped { opacity: 0.35; text-decoration: line-through; }
  .mod { font-family: var(--font-mono); font-size: 0.75rem; color: var(--ink-dim); }
  .total { font-family: var(--font-display); font-weight: 700; color: var(--gold); font-size: 1rem; }
  .dc, .adv { font-size: 0.7rem; color: var(--ink-faint); }
  .v { font-family: var(--font-display); font-size: 0.65rem; letter-spacing: 0.06em; text-transform: uppercase; padding: 0.05rem 0.4rem; border-radius: 99px; }
  .ok { border-color: #7fa86b66; } .ok .v { background: #7fa86b33; color: #c8e0bb; }
  .fail { border-color: #c4553f66; } .fail .v { background: #c4553f33; color: #f0b3a6; }
  .crit { box-shadow: 0 0 12px #d8b46a55; }
  .heal .total { color: var(--green); }
  .damage-taken .total { color: var(--red); }
</style>
