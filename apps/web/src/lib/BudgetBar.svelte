<script lang="ts">
  import { usd, type Budget } from "./api";
  let { budget }: { budget: Budget } = $props();
  const width = $derived(Math.min(100, budget.pct));
</script>

<div class="budget">
  <div class="row" style="justify-content: space-between">
    <span>This month: <strong>{usd(budget.spentUsd)}</strong> <span class="faint">of {usd(budget.capUsd, 2)}</span></span>
    <span class="faint">{budget.pct}%</span>
  </div>
  <div class="bar" class:warn={budget.warn && !budget.blocked} class:blocked={budget.blocked}>
    <div style="width: {width}%"></div>
  </div>
  {#if budget.blocked}
    <div class="msg error">Budget reached. AI calls are paused until you raise the cap or the month ends.</div>
  {:else if budget.warn}
    <div class="msg warn">You've used {budget.pct}% of your monthly budget.</div>
  {/if}
</div>

<style>
  .budget { display: grid; gap: 0.4rem; }
</style>
