<script lang="ts">
  import { creator, AB_NAMES, fmtMod, type Ab } from "./state.svelte.ts";
  import { api } from "../api.ts";
  import FeatPicker from "./FeatPicker.svelte";

  const o = $derived(creator.options!);
  const b = $derived(creator.build);
  const ABS: Ab[] = ["str", "dex", "con", "int", "wis", "cha"];
  const COST: Record<number, number> = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9 };
  const spent = $derived(ABS.reduce((s, a) => s + (COST[b.baseScores[a]] ?? 99), 0));
  const allowed = $derived<string[]>(b.background === "custom" ? b.customBackground?.abilities ?? [] : creator.background?.abilities ?? []);
  const bonusMode = $derived(Object.values(b.backgroundBonus).filter((v) => v).length === 3 ? "three" : "two");
  const asiLevels = $derived(creator.cls?.levels.filter((l) => l.level <= b.level && l.asi).map((l) => l.level) ?? []);
  const primary = $derived(creator.cls?.primaryAbilities ?? []);

  function setMethod(m: string) {
    creator.build.abilityMethod = m;
    if (m === "point-buy") creator.build.baseScores = { str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 };
    if (m === "standard-array" || m === "roll") creator.build.baseScores = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
    if (m === "manual") creator.build.baseScores = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };
    creator.touch();
  }
  function bump(a: Ab, d: number) {
    const v = b.baseScores[a] + d;
    if (v < 8 || v > 15) return;
    const next = { ...b.baseScores, [a]: v };
    if (ABS.reduce((s, x) => s + (COST[next[x]] ?? 99), 0) > 27) return;
    creator.build.baseScores = next; creator.touch();
  }
  const pool = $derived<number[]>(b.abilityMethod === "standard-array" ? [15, 14, 13, 12, 10, 8] : b.abilityMethod === "roll" ? b.rolledScores : []);
  function remaining(a: Ab): number[] {
    const used = [...pool];
    for (const x of ABS) if (x !== a) { const i = used.indexOf(b.baseScores[x]); if (i >= 0) used.splice(i, 1); }
    return used;
  }
  function assign(a: Ab, v: number) { creator.build.baseScores = { ...b.baseScores, [a]: v }; creator.touch(); }
  let rollDice = $state<number[][]>([]);
  async function roll() {
    const r = await api<{ scores: number[]; dice: number[][] }>("/api/characters/roll", { method: "POST", json: { kind: "abilities" } });
    creator.build.rolledScores = r.scores; rollDice = r.dice;
    creator.build.baseScores = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
    creator.touch();
  }
  function setBonus(mode: "two" | "three", plus2?: string, plus1?: string) {
    if (mode === "three") creator.build.backgroundBonus = Object.fromEntries(allowed.map((a) => [a, 1]));
    else {
      const cur = Object.entries(b.backgroundBonus);
      const p2 = plus2 ?? cur.find(([, v]) => v === 2)?.[0] ?? allowed[0];
      let p1 = plus1 ?? cur.find(([, v]) => v === 1)?.[0] ?? allowed.find((x) => x !== p2);
      if (p1 === p2) p1 = allowed.find((x) => x !== p2);
      creator.build.backgroundBonus = { [p2!]: 2, [p1!]: 1 };
    }
    creator.touch();
  }
  function asiOf(level: number) { return b.asi.find((x: { level: number }) => x.level === level); }
  function setAsi(level: number, patch: Record<string, unknown>) {
    const rest = b.asi.filter((x: { level: number }) => x.level !== level);
    const cur = asiOf(level) ?? { level, kind: "asi", bonuses: {}, feat: null };
    creator.build.asi = [...rest, { ...cur, ...patch }].sort((x, y) => x.level - y.level);
    creator.touch();
  }
</script>

<h2>Ability scores</h2>
<div class="tabs">
  {#each [["point-buy", "Point buy"], ["standard-array", "Standard array"], ["roll", "Roll 4d6"], ["manual", "Manual"]] as [m, label] (m)}
    <button class:ghost={b.abilityMethod !== m} onclick={() => setMethod(m)}>{label}</button>
  {/each}
</div>
{#if b.abilityMethod === "point-buy"}<p class="faint">27 points · spent <strong>{spent}</strong> · left <strong>{27 - spent}</strong></p>{/if}
{#if b.abilityMethod === "roll"}
  <div class="row"><button onclick={roll}>{b.rolledScores.length ? "Reroll" : "Roll 6 × 4d6, drop lowest"}</button>
    {#if b.rolledScores.length}<span>Rolled: <strong>{b.rolledScores.join(", ")}</strong></span>{/if}</div>
  {#if rollDice.length}<p class="faint small">{rollDice.map((d) => `[${d.join(" ")}]`).join(" ")}</p>{/if}
{/if}
{#if b.abilityMethod === "manual"}<p class="faint">Enter any scores from 3 to 18 (for example from a table roll or a premade).</p>{/if}

<table class="ab">
  <thead><tr><th>Ability</th><th>Base</th><th class="num">Bonus</th><th class="num">Final</th><th class="num">Mod</th></tr></thead>
  <tbody>
    {#each ABS as a (a)}
      <tr class:primary={primary.includes(a)}>
        <td>{AB_NAMES[a]}{#if primary.includes(a)} <span class="faint">★</span>{/if}</td>
        <td>
          {#if b.abilityMethod === "point-buy"}
            <div class="pb"><button class="ghost sm" onclick={() => bump(a, -1)}>−</button><span>{b.baseScores[a]}</span><button class="ghost sm" onclick={() => bump(a, 1)}>+</button></div>
          {:else if b.abilityMethod === "manual"}
            <input type="number" min="3" max="18" value={b.baseScores[a]} oninput={(e) => assign(a, Number((e.target as HTMLInputElement).value))} />
          {:else}
            <select value={b.baseScores[a] || ""} onchange={(e) => assign(a, Number((e.target as HTMLSelectElement).value))}>
              <option value="">–</option>
              {#each [...new Set(remaining(a))] as v (v)}<option value={v}>{v}</option>{/each}
            </select>
          {/if}
        </td>
        <td class="num">{(creator.sheet?.scores[a] ?? 0) - (b.baseScores[a] || 0) || ""}</td>
        <td class="num"><strong>{creator.sheet?.scores[a] ?? "–"}</strong></td>
        <td class="num">{creator.sheet ? fmtMod(creator.sheet.mods[a]) : ""}</td>
      </tr>
    {/each}
  </tbody>
</table>

<h3>Background bonus</h3>
{#if allowed.length === 3}
  <div class="row">
    <label class="inline"><input type="radio" checked={bonusMode === "two"} onchange={() => setBonus("two")} /> +2 and +1</label>
    <label class="inline"><input type="radio" checked={bonusMode === "three"} onchange={() => setBonus("three")} /> +1 to all three</label>
  </div>
  {#if bonusMode === "two"}
    <div class="grid2">
      <div><label for="p2">+2 to</label>
        <select id="p2" value={Object.entries(b.backgroundBonus).find(([, v]) => v === 2)?.[0] ?? ""} onchange={(e) => setBonus("two", (e.target as HTMLSelectElement).value)}>
          <option value="" disabled>Choose…</option>{#each allowed as a (a)}<option value={a}>{a.toUpperCase()}</option>{/each}</select></div>
      <div><label for="p1">+1 to</label>
        <select id="p1" value={Object.entries(b.backgroundBonus).find(([, v]) => v === 1)?.[0] ?? ""} onchange={(e) => setBonus("two", undefined, (e.target as HTMLSelectElement).value)}>
          <option value="" disabled>Choose…</option>{#each allowed as a (a)}<option value={a}>{a.toUpperCase()}</option>{/each}</select></div>
    </div>
  {/if}
{:else}
  <p class="faint">Choose a background first (it decides which abilities can get a bonus).</p>
{/if}

{#each asiLevels as lvl (lvl)}
  {@const cur = asiOf(lvl)}
  <div class="asi">
    <h3>Level {lvl}: Ability Score Improvement or feat</h3>
    <div class="row">
      <label class="inline"><input type="radio" checked={!cur || cur.kind === "asi"} onchange={() => setAsi(lvl, { kind: "asi", feat: null })} /> Improve scores</label>
      <label class="inline"><input type="radio" checked={cur?.kind === "feat"} onchange={() => setAsi(lvl, { kind: "feat", bonuses: {} })} /> Take a feat</label>
    </div>
    {#if !cur || cur.kind === "asi"}
      <div class="grid2">
        {#each ["first", "second"] as slot, i (slot)}
          <div>
            <label for="asi-{lvl}-{i}">{i === 0 ? "+1 to (choose the same twice for +2)" : "+1 to"}</label>
            <select id="asi-{lvl}-{i}" value={(() => { const e = Object.entries(cur?.bonuses ?? {}).flatMap(([k, v]) => Array(v).fill(k)); return e[i] ?? ""; })()}
              onchange={(e) => {
                const ex: string[] = Object.entries(cur?.bonuses ?? {}).flatMap(([k, v]) => Array(Number(v)).fill(k));
                ex[i] = (e.target as HTMLSelectElement).value;
                const bon: Record<string, number> = {};
                for (const k of ex.filter(Boolean)) bon[k] = (bon[k] ?? 0) + 1;
                setAsi(lvl, { kind: "asi", bonuses: bon });
              }}>
              <option value="" disabled>Choose…</option>{#each ABS as a (a)}<option value={a}>{a.toUpperCase()}</option>{/each}
            </select>
          </div>
        {/each}
      </div>
    {:else}
      <FeatPicker types={lvl >= 19 ? ["general", "epic-boon"] : ["general"]} label="Feat (level {lvl})"
        bind:value={() => cur.feat, (v) => setAsi(lvl, { feat: v })} />
    {/if}
  </div>
{/each}

<style>
  .tabs { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-bottom: 0.8rem; }
  .ab { margin: 0.6rem 0 1rem; }
  .ab td { vertical-align: middle; }
  .ab select, .ab input { max-width: 6rem; padding: 0.3rem 0.5rem; }
  tr.primary td:first-child { color: var(--gold); }
  .pb { display: inline-flex; align-items: center; gap: 0.6rem; }
  .pb span { min-width: 1.6rem; text-align: center; font-variant-numeric: tabular-nums; }
  button.sm { padding: 0.15rem 0.55rem; }
  label.inline { display: inline-flex; gap: 0.4rem; align-items: center; margin: 0; color: var(--ink); }
  label.inline input { width: auto; }
  .asi { margin-top: 1.2rem; padding-top: 0.8rem; border-top: 1px solid var(--line); }
  .small { font-size: 0.85rem; }
</style>
