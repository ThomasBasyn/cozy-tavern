<script lang="ts">
  import { page } from "$app/state";
  import { goto } from "$app/navigation";
  import { api } from "#lib/api.ts";
  import { fmtMod, AB_NAMES, type Ab } from "#lib/creator/state.svelte.ts";
  import type { Hero } from "#lib/hero/types.ts";
  import HeroPortrait from "#lib/art/HeroPortrait.svelte";
  import Equipment from "#lib/hero/Equipment.svelte";

  let hero = $state<Hero | null>(null);
  let error = $state("");
  let tab = $state("sheet");
  let spellNames = $state<Record<string, string>>({});

  $effect(() => {
    const id = page.params.id!;
    api<Hero>(`/api/heroes/${id}`).then((h) => { hero = h; }).catch((e) => (error = e.message));
  });
  $effect(() => {
    // spell names for the Spells tab (options are cached by the browser via ETag)
    if (hero?.sheet.spellcasting && !Object.keys(spellNames).length) {
      api<{ spells: { index: string; name: string }[] }>("/api/creator/options").then((o) => { spellNames = Object.fromEntries(o.spells.map((s) => [s.index, s.name])); });
    }
  });

  const ABS: Ab[] = ["str", "dex", "con", "int", "wis", "cha"];
  const b = $derived(hero?.build);
  const s = $derived(hero?.sheet);
  const TABS = $derived([
    ["sheet", "Character sheet"], ["features", "Features"], ["skills", "Skills"],
    ...(s?.spellcasting ? [["spells", "Spells"]] : []),
    ["equipment", "Equipment"], ["bio", "Bio"], ["deeds", "Deeds"],
  ] as [string, string][]);
  const subtitle = $derived(s ? s.summary.split(" · ").slice(1, 2).join("").replace(/\s\d+$/, "") : "");

  /* bio editing */
  let editing = $state(false);
  let draft = $state<Record<string, any>>({});
  let saveMsg = $state("");
  function startEdit() {
    if (!b) return;
    draft = $state.snapshot({ name: b.name, pronouns: b.pronouns, alignment: b.alignment, faith: b.faith, personality: b.personality, appearance: b.appearance, backstory: b.backstory, trinket: b.trinket, portraitPrompt: b.portraitPrompt });
    editing = true; tab = "bio";
  }
  async function saveBio() {
    try { hero = await api<Hero>(`/api/heroes/${hero!.id}/bio`, { method: "PUT", json: draft }); editing = false; saveMsg = "Saved."; }
    catch (e) { saveMsg = (e as Error).message; }
  }
  /* permanent delete with a typed confirmation word */
  const WORDS = ["ember", "lantern", "goblin", "tavern", "dragon", "candle", "raven", "anvil", "thistle", "barrel", "harbor", "willow", "cinder", "falcon", "marble"];
  let delOpen = $state(false);
  let delWord = $state("");
  let delInput = $state("");
  let delError = $state("");
  let deleting = $state(false);
  function openDelete() { delWord = WORDS[Math.floor(Math.random() * WORDS.length)]!; delInput = ""; delError = ""; delOpen = true; }
  async function confirmDelete() {
    if (delInput.trim().toLowerCase() !== delWord) return;
    deleting = true;
    try {
      await api(`/api/heroes/${hero!.id}`, { method: "DELETE", json: { confirm: true } });
      goto("/characters");
    } catch (e) { delError = (e as Error).message; } finally { deleting = false; }
  }

  async function archive() {
    if (!confirm(`${hero!.archived ? "Bring back" : "Archive"} ${hero!.build.name}?`)) return;
    await api(`/api/heroes/${hero!.id}/archive`, { method: "POST", json: { archived: !hero!.archived } });
    goto("/characters");
  }

  const groups = $derived.by(() => {
    const g = new Map<string, { name: string; description: string }[]>();
    for (const f of s?.features ?? []) {
      const key = /^(.*) \d+$/.test(f.source) ? f.source.replace(/ \d+$/, "") : f.source;
      if (!g.has(key)) g.set(key, []);
      g.get(key)!.push(f);
    }
    return [...g.entries()];
  });
  let open = $state<string | null>(null);
  const PERS: [string, string][] = [["traits", "Personality traits"], ["ideals", "Ideals"], ["bonds", "Bonds"], ["flaws", "Flaws"], ["mannerisms", "Mannerisms"], ["voice", "Voice"], ["fears", "Fears"], ["goals", "Goals"], ["quirks", "Quirks"]];
  const LOOK: [string, string][] = [["age", "Age"], ["height", "Height"], ["weight", "Weight"], ["build", "Build"], ["eyes", "Eyes"], ["hair", "Hair"], ["skin", "Skin"], ["distinguishing", "Distinguishing features"], ["attire", "Clothing & style"]];

  let canLevel = $state(false);
  $effect(() => {
    if (!hero?.id) return;
    api<{ status: { canLevel: boolean } }>(`/api/heroes/${hero.id}/level-up`).then((r) => (canLevel = r.status.canLevel)).catch(() => {});
  });
</script>

{#if error}
  <div class="msg error">{error}</div>
{:else if hero && b && s}
  <p class="crumbs"><a href="/characters">Characters</a> › {b.name}</p>
  <header class="hero-head">
    <HeroPortrait heroId={hero.id} name={b.name} className={b.className} portrait={hero.portrait} size={96} onChange={(u) => { if (hero) hero.portrait = u; }} />
    <div class="who">
      <h1>{b.name}</h1>
      <p class="muted"><em>Level {s.level} {subtitle}</em>{hero.archived ? " · archived" : ""}</p>
    </div>
    <div class="acts">
      {#if canLevel}<a class="btn level" href="/heroes/{hero.id}/level-up">Level up!</a>{/if}
      {#if hero.state.campaignId}<a class="btn" href="/campaigns/{hero.state.campaignId}">Continue adventure</a>
      {:else if !hero.state.dead}<a class="btn" href="/campaigns/new?hero={hero.id}">Start a campaign</a>{/if}
      <button class="ghost" onclick={startEdit}>Edit story</button>
      <button class="ghost" onclick={archive}>{hero.archived ? "Unarchive" : "Archive"}</button>
      <button class="danger" onclick={openDelete}>Delete</button>
    </div>
  </header>

  <nav class="tabs">
    {#each TABS as [k, label] (k)}<button class:active={tab === k} onclick={() => (tab = k)}>{label}</button>{/each}
  </nav>

  {#if tab === "sheet"}
    <div class="stats">
      <div><strong>{hero.state.hp} / {s.hp.max}</strong><span>HP</span></div>
      <div><strong class="green">{s.ac.value}</strong><span title={s.ac.source}>AC</span></div>
      <div><strong>{fmtMod(s.initiative)}</strong><span>Initiative</span></div>
      <div><strong>{s.speed} ft</strong><span>Speed</span></div>
      <div><strong>{s.hitDice.count}d{s.hitDice.die}</strong><span>Hit dice</span></div>
      <div><strong>+{s.profBonus}</strong><span>Proficiency</span></div>
    </div>
    <p class="faint small">AC: {s.ac.source} · Passive Perception {s.passivePerception} · Size {s.size}</p>
    <div class="two">
      <section class="box">
        <h4>Ability scores</h4>
        <div class="abil">
          {#each ABS as a (a)}<div><span>{AB_NAMES[a]}</span><strong>{s.scores[a]}</strong><em>{fmtMod(s.mods[a])}</em></div>{/each}
        </div>
      </section>
      <section class="box">
        <h4>Saving throws</h4>
        <div class="abil">
          {#each s.saves as sv (sv.ability)}<div class:prof={sv.proficient}><span>{sv.proficient ? "◆ " : ""}{sv.ability.toUpperCase()}</span><strong>{fmtMod(sv.mod)}</strong></div>{/each}
        </div>
      </section>
    </div>
    <section class="box">
      <h4>Attacks</h4>
      <table><tbody>
        {#each s.attacks as at (at.name)}
          {@const worn = hero.state.inventory.some((i) => i.slot && i.name === at.name)}
          <tr><td>{at.name}{worn ? " ◆" : ""}</td><td class="num">{fmtMod(at.toHit)}</td><td>{at.damage} <span class="faint">{at.type}</span></td><td class="faint">{at.notes}</td></tr>
        {/each}
      </tbody></table>
      <p class="faint small">◆ = in hand</p>
    </section>

  {:else if tab === "features"}
    {#if b.expertise.length}<section class="box"><h4>Expertise</h4><p>{s.skills.filter((x) => x.expertise).map((x) => x.name).join(", ")}{b.expertise.includes("tool-thieves-tools") ? ", Thieves' Tools" : ""}</p></section>{/if}
    {#if s.weaponMasteries.length}<section class="box"><h4>Weapon mastery</h4><p>{s.weaponMasteries.join(", ")}</p></section>{/if}
    {#each groups as [src, list] (src)}
      <section class="box">
        <h4>{src}</h4>
        {#each list as f, i (i)}
          {@const key = `${src}-${i}`}
          <button class="feat" onclick={() => (open = open === key ? null : key)}>
            <span class="fname">{f.name}</span>
            <span class="fdesc">{open === key ? f.description : f.description.split(/(?<=\.)\s/)[0]}</span>
            <span class="plus">{open === key ? "−" : "+"}</span>
          </button>
        {/each}
      </section>
    {/each}

  {:else if tab === "skills"}
    <section class="box">
      {#each [...new Set(s.skills.filter((x) => x.proficient).map((x) => hero!.skillSources[x.index] ?? "Other"))] as src (src)}
        <h4>{src}</h4>
        <div class="skills">
          {#each s.skills.filter((x) => x.proficient && (hero!.skillSources[x.index] ?? "Other") === src) as sk (sk.index)}
            <div class="skill" class:exp={sk.expertise}><span>{sk.name}<small>{sk.ability.toUpperCase()}{sk.expertise ? " · expertise" : ""}</small></span><strong>{fmtMod(sk.mod)}</strong></div>
          {/each}
        </div>
      {/each}
      <h4>Untrained</h4>
      <div class="skills">
        {#each s.skills.filter((x) => !x.proficient) as sk (sk.index)}
          <div class="skill dim"><span>{sk.name}<small>{sk.ability.toUpperCase()}</small></span><strong>{fmtMod(sk.mod)}</strong></div>
        {/each}
      </div>
      <p class="faint small" style="margin-top: 1rem">Tools: {s.proficiencies.tools.join(", ") || "none"} · Languages: {s.proficiencies.languages.join(", ")}</p>
    </section>

  {:else if tab === "spells" && s.spellcasting}
    <section class="box">
      {#if s.spellcasting.ability}
        <div class="stats small3">
          <div><strong>{s.spellcasting.ability.toUpperCase()}</strong><span>Ability</span></div>
          <div><strong>{s.spellcasting.saveDc}</strong><span>Save DC</span></div>
          <div><strong>{fmtMod(s.spellcasting.attack)}</strong><span>Attack</span></div>
        </div>
        <p>Slots: {Object.entries(s.spellcasting.slots).map(([l, n]) => `${n} × level ${l}`).join(", ") || "none"}</p>
      {/if}
      {#if s.spellcasting.cantrips.length}<h4>Cantrips</h4><p>{s.spellcasting.cantrips.map((x) => spellNames[x] ?? x).join(", ")}</p>{/if}
      {#if s.spellcasting.prepared.length}<h4>Prepared</h4><p>{s.spellcasting.prepared.map((x) => spellNames[x] ?? x).join(", ")}</p>{/if}
      {#if s.spellcasting.spellbook.length}<h4>Spellbook</h4><p>{s.spellcasting.spellbook.map((x) => spellNames[x] ?? x).join(", ")}</p>{/if}
      {#each s.spellcasting.extra.filter((e) => e.spells.length) as e (e.source)}<h4>{e.source}</h4><p>{e.spells.map((x) => spellNames[x] ?? x).join(", ")} <span class="faint">({e.ability.toUpperCase()})</span></p>{/each}
    </section>

  {:else if tab === "equipment"}
    <Equipment bind:hero={hero} />

  {:else if tab === "bio"}
    {#if editing}
      <section class="box">
        <div class="grid2">
          <div><label for="n">Name</label><input id="n" bind:value={draft.name} /></div>
          <div><label for="pr">Pronouns</label><input id="pr" bind:value={draft.pronouns} /></div>
          <div><label for="al">Alignment</label><input id="al" bind:value={draft.alignment} /></div>
          <div><label for="fa">Faith</label><input id="fa" bind:value={draft.faith} /></div>
        </div>
        {#each PERS as [k, l] (k)}<label for="p-{k}">{l}</label><textarea id="p-{k}" rows="2" bind:value={draft.personality[k]}></textarea>{/each}
        <div class="grid2">{#each LOOK as [k, l] (k)}<div><label for="a-{k}">{l}</label><input id="a-{k}" bind:value={draft.appearance[k]} /></div>{/each}</div>
        <label for="tr">Trinket</label><input id="tr" bind:value={draft.trinket} />
        <label for="bs">History</label><textarea id="bs" rows="10" bind:value={draft.backstory}></textarea>
        <label for="pp">Portrait description</label><textarea id="pp" rows="3" bind:value={draft.portraitPrompt}></textarea>
        <div class="row" style="margin-top: 1rem"><button onclick={saveBio}>Save</button><button class="ghost" onclick={() => (editing = false)}>Cancel</button>{#if saveMsg}<span class="faint">{saveMsg}</span>{/if}</div>
      </section>
    {:else}
      <div class="two">
        <div>
          <section class="box">
            <h4>Identity</h4>
            <p><span class="faint">Pronouns:</span> {b.pronouns || "–"}</p>
            <p><span class="faint">Alignment:</span> {b.alignment || "–"}</p>
            <p><span class="faint">Faith:</span> {b.faith || "–"}</p>
            <p><span class="faint">Background:</span> {s.summary.split(" · ").at(-1)}</p>
            {#if b.trinket}<p><span class="faint">Trinket:</span> {b.trinket}</p>{/if}
          </section>
          {#each PERS.filter(([k]) => b.personality[k]) as [k, l] (k)}<section class="box"><h4>{l}</h4><p class="prose">{b.personality[k]}</p></section>{/each}
        </div>
        <div>
          <section class="box">
            <h4>Appearance</h4>
            {#each LOOK.filter(([k]) => b.appearance[k]) as [k, l] (k)}<p><span class="faint">{l}:</span> {b.appearance[k]}</p>{/each}
            {#if !LOOK.some(([k]) => b.appearance[k])}<p class="faint">Not described yet.</p>{/if}
          </section>
          <section class="box"><h4>History</h4><p class="prose">{b.backstory || "Not written yet."}</p></section>
        </div>
      </div>
      {#if saveMsg}<p class="faint">{saveMsg}</p>{/if}
    {/if}

  {:else if tab === "deeds"}
    <div class="deeds-head"><div><h4>Deeds</h4><p class="muted"><em>The marks {b.name} leaves on the world.</em></p></div><strong>{hero.state.deeds.length}</strong></div>
    {#if hero.state.deeds.length}
      {#each hero.state.deeds as d, i (i)}<section class="box"><h4>{d.title}</h4><p>{d.text}</p><p class="faint small">{new Date(d.at).toLocaleDateString()}</p></section>{/each}
    {:else}
      <section class="box empty">
        <p class="big">✦</p>
        <h4>No deeds yet</h4>
        <p class="muted"><em>Finish a quest, keep a promise, change a town. The tavern will remember it here.</em></p>
      </section>
    {/if}
  {/if}
{:else}
  <p class="faint">Unrolling the scrolls…</p>
{/if}

{#if delOpen && hero}
  <div class="backdrop" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) delOpen = false; }}>
    <div class="modal panel" role="dialog" aria-modal="true" aria-labelledby="del-title">
      <h2 id="del-title">Delete {hero.build.name} forever?</h2>
      <p>This removes the hero, their inventory and their deeds. <strong>It can't be undone.</strong> The template they came from is kept.</p>
      <p>If you only want them out of sight, use <em>Archive</em> instead.</p>
      <label for="del-in">Type <strong class="word">{delWord}</strong> to confirm</label>
      <input id="del-in" bind:value={delInput} autocomplete="off" autocapitalize="none" spellcheck="false"
        onkeydown={(e) => { if (e.key === "Enter") confirmDelete(); if (e.key === "Escape") delOpen = false; }} />
      {#if delError}<div class="msg error">{delError}</div>{/if}
      <div class="row" style="margin-top: 1rem; justify-content: flex-end">
        <button class="ghost" onclick={() => (delOpen = false)}>Cancel</button>
        <button class="danger solid" disabled={delInput.trim().toLowerCase() !== delWord || deleting} onclick={confirmDelete}>{deleting ? "Deleting…" : "Delete forever"}</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .btn.level { box-shadow: 0 0 16px #f0d68a88; animation: lvl 1.8s ease-in-out infinite; }
  @keyframes lvl { 50% { box-shadow: 0 0 26px #f0d68acc; } }
  .backdrop { position: fixed; inset: 0; z-index: 200; background: #000b; display: grid; place-items: center; padding: 1rem; }
  .modal { width: min(460px, 100%); border-color: #c4553f88; }
  .modal h2 { color: #f0b3a6; }
  .word { color: var(--gold); font-family: var(--font-mono); font-size: 1.05rem; letter-spacing: 0.05em; }
  button.danger.solid { background: #8e3527; color: #fff; border-color: #c4553f; }
  button.danger.solid:disabled { background: transparent; color: var(--red); }
  .crumbs { font-family: var(--font-display); font-size: 0.75rem; letter-spacing: 0.06em; color: var(--ink-faint); }
  .crumbs a { color: var(--gold-2); text-decoration: none; }
  .hero-head { display: flex; align-items: center; gap: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
  .who { flex: 1; min-width: 200px; }
  .who h1 { margin: 0; }
  .who p { margin: 0.2rem 0 0; }
  .acts { display: flex; flex-direction: column; gap: 0.4rem; }
  .tabs { display: flex; gap: 0.2rem; border-bottom: 1px solid var(--line); margin: 1rem 0; overflow-x: auto; }
  .tabs button { background: none; border: none; border-bottom: 2px solid transparent; border-radius: 0; color: var(--ink-faint); padding: 0.8rem 1rem; white-space: nowrap; }
  .tabs button.active { color: var(--gold); border-bottom-color: var(--gold); }
  .stats { display: grid; grid-template-columns: repeat(6, 1fr); gap: 0.6rem; }
  .stats div { background: #17110c; border: 1px solid var(--line); border-radius: 10px; padding: 0.7rem 0.4rem; text-align: center; display: flex; flex-direction: column; }
  .stats strong { font-size: 1.4rem; font-family: var(--font-display); }
  .stats span { font-family: var(--font-display); font-size: 0.62rem; letter-spacing: 0.1em; color: var(--gold-2); text-transform: uppercase; }
  .stats.small3 { grid-template-columns: repeat(3, 1fr); margin-bottom: 0.6rem; }
  .green { color: var(--green); }
  @media (max-width: 640px) { .stats { grid-template-columns: repeat(3, 1fr); } .acts { flex-direction: row; } }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; align-items: start; }
  @media (max-width: 760px) { .two { grid-template-columns: 1fr; } }
  .box { background: #17110c; border: 1px solid var(--line); border-radius: 10px; padding: 1rem; margin-top: 1rem; }
  h4 { font-family: var(--font-display); color: var(--gold-2); font-size: 0.72rem; letter-spacing: 0.12em; text-transform: uppercase; margin: 0 0 0.6rem; }
  h4:not(:first-child) { margin-top: 1rem; }
  .abil { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.5rem; }
  .abil div { background: #120d09; border: 1px solid #4a3a2877; border-radius: 9px; padding: 0.5rem; text-align: center; display: flex; flex-direction: column; }
  .abil span { font-size: 0.72rem; color: var(--ink-faint); font-family: var(--font-display); letter-spacing: 0.06em; }
  .abil strong { font-size: 1.3rem; }
  .abil em { font-style: normal; color: var(--gold); font-size: 0.9rem; }
  .abil .prof { border-color: var(--gold-dim); background: #2a2010; }
  .small { font-size: 0.85rem; }
  .feat { display: grid; grid-template-columns: 1fr auto; gap: 0.1rem 0.6rem; width: 100%; text-align: left; background: #120d09; border: 1px solid #4a3a2877; border-radius: 9px; padding: 0.6rem 0.8rem; margin-top: 0.4rem; color: var(--ink); font-family: var(--font-body); letter-spacing: 0; font-weight: 400; font-size: 0.95rem; }
  .fname { font-family: var(--font-display); color: var(--ink); font-size: 0.85rem; letter-spacing: 0.03em; }
  .fdesc { grid-column: 1; color: var(--ink-dim); white-space: pre-line; }
  .plus { grid-row: 1 / span 2; grid-column: 2; color: var(--gold); align-self: start; }
  .skills { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 0.45rem; }
  .skill { display: flex; justify-content: space-between; align-items: center; background: #120d09; border: 1px solid #4a3a2877; border-radius: 9px; padding: 0.5rem 0.7rem; }
  .skill span { display: flex; flex-direction: column; }
  .skill small { font-size: 0.65rem; color: var(--ink-faint); letter-spacing: 0.06em; }
  .skill strong { font-size: 1.1rem; }
  .skill.exp { border-color: var(--gold); }
  .skill.dim { opacity: 0.7; }
  .prose { white-space: pre-line; font-style: italic; color: var(--ink-dim); }
  .deeds-head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1px solid var(--gold-dim); padding-bottom: 0.6rem; }
  .deeds-head strong { font-size: 1.8rem; color: var(--gold); font-family: var(--font-display); }
  .empty { text-align: center; border-style: dashed; padding: 2rem 1rem; }
  .empty .big { font-size: 2rem; color: var(--gold); margin: 0; }
</style>
