<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { api } from "#lib/api.ts";
  import Emblem from "#lib/hero/Emblem.svelte";
  import Avatar from "#lib/campaign/Avatar.svelte";

  interface Opts {
    personas: { id: string; name: string; style: string; portrait?: string | null }[];
    heroes: { id: string; name: string; summary: string; className: string; busy: boolean; dead: boolean; portrait?: string | null }[];
  }
  let opts = $state<Opts | null>(null);
  let error = $state("");
  let saving = $state(false);

  let name = $state("");
  let heroId = $state<string | null>(null);
  let settingPrompt = $state("");
  let tone = $state("");
  let contentRating = $state<"cozy" | "standard" | "mature">("standard");
  let personaId = $state<string | null>(null);
  let xpMode = $state<"milestone" | "xp">("milestone");
  let rules = $state<string[]>([]);
  let newRule = $state("");

  $effect(() => {
    api<Opts>("/api/campaigns/options").then((o) => {
      opts = o;
      const wanted = page.url.searchParams.get("hero");
      heroId = o.heroes.find((h) => h.id === wanted && !h.busy && !h.dead)?.id ?? o.heroes.find((h) => !h.busy && !h.dead)?.id ?? null;
      personaId = o.personas[0]?.id ?? null;
    }).catch((e) => (error = e.message));
  });

  const IDEAS = [
    { title: "Misty river valley", text: "A misty river valley of mills and ferry towns. Smugglers move relics at night, wolves grow bold, and an old watchtower has started to glow. Low magic, grounded." },
    { title: "Desert of glass", text: "A desert of black glass dunes under two moons. Caravan cities trade water like gold, djinn-touched nomads guard old ruins, and a buried city is waking up." },
    { title: "Haunted northern coast", text: "A cold northern coast of fishing villages and fog. Ships vanish near a drowned abbey, the dead walk on stormy nights, and the jarl's court is full of secrets." },
    { title: "City of masks", text: "A canal city ruled by merchant houses, where everyone wears a mask in public. Assassins' guilds, a stolen saint's relic and a carnival that starts in three days." },
    { title: "Cozy hill country", text: "Gentle hill country of hedgerows, inns and harvest fairs. Small problems with big hearts: a missing prize pig, a grumpy hedge-witch, a dragon who just wants friends." },
  ];

  const RATINGS = [
    { v: "cozy", t: "Cozy", d: "Gentle danger, no gore. Feel-good." },
    { v: "standard", t: "Standard", d: "Classic adventure, like a PG-13 film." },
    { v: "mature", t: "Mature", d: "Dark themes and graphic violence allowed." },
  ] as const;

  function addRule() {
    const r = newRule.trim();
    if (r && rules.length < 20) rules = [...rules, r];
    newRule = "";
  }

  const ready = $derived(!!heroId && name.trim().length > 0 && settingPrompt.trim().length >= 10);

  async function create() {
    if (!ready) return;
    saving = true; error = "";
    try {
      const r = await api<{ id: string }>("/api/campaigns", { method: "POST", json: {
        name: name.trim(), heroId, settingPrompt: settingPrompt.trim(), tone: tone.trim(), contentRating, personaId, xpMode, houseRules: rules,
      } });
      goto(`/campaigns/${r.id}`);
    } catch (e) {
      error = (e as Error).message;
      saving = false;
    }
  }
</script>

<h1>New campaign</h1>
{#if error}<p class="msg error">{error}</p>{/if}

{#if !opts}
  <p class="faint">Gathering heroes…</p>
{:else}
  <div class="panel">
    <h2>1 · Your hero</h2>
    {#if !opts.heroes.length}
      <p class="muted">You need a hero first. Finish a character template and press <em>Create character</em>.</p>
      <a class="btn" href="/characters">Go to characters</a>
    {:else}
      <div class="heroes">
        {#each opts.heroes as h (h.id)}
          <button class="hero" class:sel={heroId === h.id} disabled={h.busy || h.dead} onclick={() => (heroId = h.id)}>
            <Emblem name={h.name} className={h.className} size={52} portrait={h.portrait} />
            <span><strong>{h.name}</strong><small>{h.summary.startsWith(`${h.name} · `) ? h.summary.slice(h.name.length + 3) : h.summary}</small>
              {#if h.busy}<small class="faint">On another adventure</small>{:else if h.dead}<small class="faint">Fallen</small>{/if}</span>
          </button>
        {/each}
      </div>
      <p class="faint small">A hero can only be in one campaign at a time. Everything they gain or lose stays with them.</p>
    {/if}
  </div>

  <div class="panel">
    <h2>2 · The world</h2>
    <label for="cname">Campaign name</label>
    <input id="cname" maxlength="80" bind:value={name} placeholder="The Lantern Road" />
    <label for="setting">Describe the setting</label>
    <textarea id="setting" rows="5" maxlength="3000" bind:value={settingPrompt} placeholder="Where does it take place? What's the mood? Anything you definitely want (or don't want)?"></textarea>
    <div class="ideas">
      <span class="faint small">Need inspiration?</span>
      {#each IDEAS as i (i.title)}<button class="chip" onclick={() => { settingPrompt = i.text; if (!name.trim()) name = i.title; }}>{i.title}</button>{/each}
    </div>
    <label for="tone">Tone (optional)</label>
    <input id="tone" maxlength="200" bind:value={tone} placeholder="e.g. hopeful but tense, lots of dialogue, slow-burn mystery" />
    <p class="faint small" style="margin-top: 0.6rem">The DM writes a world bible from this once. Places and people stay as they are created, and only change when the story changes them.</p>
  </div>

  <div class="panel">
    <h2>3 · The table</h2>
    <span class="label">Content</span>
    <div class="opts3">
      {#each RATINGS as r (r.v)}
        <button class="opt" class:sel={contentRating === r.v} onclick={() => (contentRating = r.v)}><strong>{r.t}</strong><small>{r.d}</small></button>
      {/each}
    </div>
    <span class="label">Dungeon Master</span>
    <div class="personas">
      {#each opts.personas as p (p.id)}
        <button class="opt persona" class:sel={personaId === p.id} onclick={() => (personaId = p.id)}>
          <Avatar name={p.name} portrait={p.portrait} kind="dm" size={52} />
          <span><strong>{p.name}</strong><small>{p.style}</small></span>
        </button>
      {/each}
    </div>
    <p class="faint small">Every DM is fair but strict and follows the same rules; the personality only changes the storytelling style.</p>
    <span class="label">Progression</span>
    <div class="opts2">
      <button class="opt" class:sel={xpMode === "milestone"} onclick={() => (xpMode = "milestone")}><strong>Milestones</strong><small>Level up at big story moments.</small></button>
      <button class="opt" class:sel={xpMode === "xp"} onclick={() => (xpMode = "xp")}><strong>Experience points</strong><small>Earn XP for foes and challenges.</small></button>
    </div>
    <span class="label">House rules (optional)</span>
    {#each rules as r, i (i)}
      <div class="rule"><span>{r}</span><button class="ghost x" aria-label="Remove rule" onclick={() => (rules = rules.filter((_, j) => j !== i))}>✕</button></div>
    {/each}
    <div class="row" style="flex-wrap: nowrap">
      <input maxlength="300" bind:value={newRule} placeholder="e.g. Drinking a potion is a bonus action" onkeydown={(e) => { if (e.key === "Enter") { e.preventDefault(); addRule(); } }} />
      <button class="ghost" onclick={addRule} disabled={!newRule.trim()}>Add</button>
    </div>
  </div>

  <div class="go">
    <button onclick={create} disabled={!ready || saving}>{saving ? "Preparing the table…" : "Create campaign"}</button>
    {#if !ready}<small class="faint">{!heroId ? "Pick a hero." : !name.trim() ? "Give it a name." : "Describe the setting (a sentence or two)."}</small>{/if}
  </div>
{/if}

<style>
  .small { font-size: 0.85rem; }
  .heroes { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 0.6rem; }
  .hero, .opt {
    display: flex; gap: 0.7rem; align-items: center; text-align: left; width: 100%;
    background: #120d0a; color: var(--ink); border: 1px solid var(--line); border-radius: 10px; padding: 0.6rem 0.8rem;
    font-family: var(--font-body); font-weight: 400; letter-spacing: 0; font-size: 1rem;
  }
  .hero span, .opt { display: flex; flex-direction: column; align-items: flex-start; }
  .hero strong, .opt strong { font-family: var(--font-display); color: var(--gold); font-weight: 600; font-size: 0.9rem; }
  .hero small, .opt small { color: var(--ink-dim); font-size: 0.85rem; line-height: 1.3; }
  .sel { border-color: var(--gold); box-shadow: 0 0 0 2px #d8b46a33; background: #2c2119; }
  .opts3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.6rem; }
  .opts2 { display: grid; grid-template-columns: repeat(2, 1fr); gap: 0.6rem; }
  .opt.persona { display: flex; gap: 0.7rem; align-items: flex-start; text-align: left; }
  .opt.persona span { display: flex; flex-direction: column; gap: 0.2rem; }
  .personas { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 0.6rem; }
  @media (max-width: 640px) { .opts3, .opts2 { grid-template-columns: 1fr; } }
  .ideas { display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; margin-top: 0.5rem; }
  .chip { background: transparent; color: var(--gold); border: 1px solid var(--line); border-radius: 99px; padding: 0.25rem 0.7rem; font-size: 0.72rem; }
  .rule { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; padding: 0.35rem 0.6rem; border: 1px solid var(--line); border-radius: 8px; margin-bottom: 0.4rem; background: #120d0a; }
  .x { padding: 0.2rem 0.5rem; }
  .go { display: flex; align-items: center; gap: 1rem; margin-top: 1.2rem; flex-wrap: wrap; }
  .go button { font-size: 1rem; padding: 0.75rem 1.4rem; }
</style>
