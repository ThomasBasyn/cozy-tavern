<script lang="ts">
  import { api, usd, type Budget } from "#lib/api.ts";
  import BudgetBar from "#lib/BudgetBar.svelte";

  interface Settings {
    hasKey: boolean; keySource: "settings" | "env" | null; keyHint: string | null;
    budgetCapUsd: number; budgetWarnPct: number;
    voiceOn: boolean; voiceSpeed: number; voiceVolume: number; musicVolume: number;
    artStylePrompt: string; imagesMode: "off" | "portraits" | "places" | "moments";
  }
  interface ModelCfg {
    task: string; label: string; kind: "text" | "image" | "local"; description: string;
    defaults: { primaryModel: string; fallbackModel: string | null; reasoning: ModelCfg["reasoning"] };
    primaryModel: string; fallbackModel: string | null; temperature: number | null; maxTokens: number | null;
    reasoning: "off" | "low" | "medium" | "high" | null;
  }
  interface CatalogModel {
    id: string; name: string; contextLength: number | null; promptPerM: number | null; completionPerM: number | null;
    imagePrice: number | null; outputModalities: string[]; supportedParameters: string[];
  }
  interface Costs {
    budget: Budget;
    byTask: { task: string; calls: number; cost: string; tokensIn: number; tokensOut: number }[];
    byModel: { model: string; calls: number; cost: string; errors: number }[];
    byCampaign: { campaignId: string | null; name: string | null; cost: string }[];
    byMonth: { month: string; cost: string }[];
    recent: { at: string; task: string; model: string; status: string; tokensIn: number; tokensOut: number; cost: string; latencyMs: number | null; error: string | null }[];
  }

  let s = $state<Settings | null>(null);
  let models = $state<ModelCfg[]>([]);
  let catalog = $state<CatalogModel[]>([]);
  let catalogError = $state("");
  let costs = $state<Costs | null>(null);
  let keyInput = $state("");
  let notice = $state<{ kind: "ok" | "error"; text: string; where: string } | null>(null);

  const flash = (where: string, kind: "ok" | "error", text: string) => {
    notice = { where, kind, text };
    if (kind === "ok") setTimeout(() => { if (notice?.text === text) notice = null; }, 3000);
  };

  async function load() {
    s = await api<Settings>("/api/settings");
    models = await api<ModelCfg[]>("/api/models/config");
    costs = await api<Costs>("/api/costs");
  }
  async function loadCatalog(refresh = false) {
    catalogError = "";
    try { catalog = (await api<{ models: CatalogModel[] }>(`/api/models/catalog${refresh ? "?refresh=1" : ""}`)).models; }
    catch (e) { catalogError = (e as Error).message; }
  }
  $effect(() => { load(); loadCatalog(); });

  /* ------------------------------------------------------------ key */
  async function saveKey() {
    try {
      await api("/api/settings", { method: "PUT", json: { openrouterKey: keyInput } });
      keyInput = ""; await load(); flash("key", "ok", "Key checked and saved (encrypted).");
    } catch (e) { flash("key", "error", (e as Error).message); }
  }
  async function removeKey() {
    if (!confirm("Remove the stored OpenRouter key?")) return;
    await api("/api/settings", { method: "PUT", json: { openrouterKey: null } });
    await load(); flash("key", "ok", "Key removed.");
  }

  const STYLES: [string, string][] = [
    ["Dark oil painting", "dark fantasy oil painting, dramatic lighting, rich muted colors, painterly brushwork"],
    ["Storybook", "warm storybook illustration, soft watercolor and ink, gentle light, cozy fantasy"],
    ["Ink & wash", "black ink drawing with sepia wash, old adventure-journal sketch, cross-hatching"],
    ["Grim engraving", "grim woodcut engraving, high contrast, muted earth tones, old tome illustration"],
    ["Painted card art", "detailed fantasy card art, vivid painted colors, cinematic lighting, sharp focus"],
  ];

  /* --------------------------------------------------------- general */
  async function saveGeneral() {
    if (!s) return;
    try {
      await api("/api/settings", { method: "PUT", json: {
        budgetCapUsd: Number(s.budgetCapUsd), budgetWarnPct: Number(s.budgetWarnPct),
        voiceOn: s.voiceOn, voiceSpeed: Number(s.voiceSpeed), voiceVolume: Number(s.voiceVolume),
        musicVolume: Number(s.musicVolume), artStylePrompt: s.artStylePrompt, imagesMode: s.imagesMode,
      } });
      costs = await api<Costs>("/api/costs");
      flash("general", "ok", "Saved.");
    } catch (e) { flash("general", "error", (e as Error).message); }
  }

  /* ---------------------------------------------------------- models */
  const forKind = (kind: string) => catalog.filter((m) =>
    kind === "image" ? m.outputModalities.includes("image") : m.outputModalities.includes("text") || m.outputModalities.length === 0);

  function priceOf(id: string | null): string {
    if (!id) return "";
    if (id.startsWith("local:")) return "free (runs on your server)";
    if (!catalog.length) return "";
    const m = catalog.find((x) => x.id === id);
    if (!m) return "⚠ not found in OpenRouter's model list";
    if (m.imagePrice) return `${usd(m.imagePrice)} / image`;
    if (m.outputModalities.includes("image")) return "image model (see OpenRouter for pricing)";
    if (m.promptPerM === null) return "price unknown";
    if (m.promptPerM === 0 && m.completionPerM === 0) return "free";
    return `$${m.promptPerM} in / $${m.completionPerM} out per 1M tokens`;
  }

  async function saveModel(m: ModelCfg) {
    try {
      await api(`/api/models/config/${m.task}`, { method: "PUT", json: {
        primaryModel: m.primaryModel, fallbackModel: m.fallbackModel || null,
        temperature: m.temperature === null || (m.temperature as unknown) === "" ? null : Number(m.temperature),
        maxTokens: m.maxTokens === null || (m.maxTokens as unknown) === "" ? null : Number(m.maxTokens),
        reasoning: m.reasoning || null,
      } });
      flash(`model-${m.task}`, "ok", "Saved.");
    } catch (e) { flash(`model-${m.task}`, "error", (e as Error).message); }
  }
  function resetModel(m: ModelCfg) {
    m.primaryModel = m.defaults.primaryModel;
    m.fallbackModel = m.defaults.fallbackModel;
    m.reasoning = m.defaults.reasoning;
  }

  /* ------------------------------------------------------------ test */
  let testTask = $state("dm");
  let testPrompt = $state("In three sentences, describe the moment a weary traveler steps into a cozy tavern on a stormy night.");
  let testText = $state("");
  let testResult = $state<Record<string, unknown> | null>(null);
  let testError = $state("");
  let testing = $state(false);

  function runTest() {
    testText = ""; testResult = null; testError = ""; testing = true;
    const es = new EventSource(`/api/ai/test-stream?task=${testTask}&prompt=${encodeURIComponent(testPrompt)}`);
    es.addEventListener("delta", (e) => { testText += JSON.parse((e as MessageEvent).data).text; });
    es.addEventListener("done", async (e) => {
      testResult = JSON.parse((e as MessageEvent).data); testing = false; es.close();
      costs = await api<Costs>("/api/costs");
    });
    es.addEventListener("error", async (e) => {
      const data = (e as MessageEvent).data;
      testError = data ? JSON.parse(data).error : testError || "Connection lost";
      testing = false; es.close();
      costs = await api<Costs>("/api/costs");
    });
  }

  let mem = $state<{ ok: boolean } | null>(null);
  $effect(() => { api<{ ok: boolean }>("/api/memory/status").then((r) => (mem = r)).catch(() => (mem = { ok: false })); });
  let tts = $state<{ ok: boolean; voices: number; error?: string } | null>(null);
  $effect(() => { api<{ ok: boolean; voices: number; error?: string }>("/api/tts/status").then((r) => (tts = r)).catch((e) => (tts = { ok: false, voices: 0, error: e.message })); });
  function testVoice() {
    const a = new Audio(`/api/tts/preview?voice=${encodeURIComponent("bm_george@1")}&text=${encodeURIComponent("Welcome to the Cozy Tavern. Pull up a chair, the fire is warm and the stories are long.")}`);
    a.volume = s?.voiceVolume ?? 0.9;
    a.play().catch(() => {});
  }
</script>

<h1>Settings</h1>

{#if s}
  <!-- ---------------------------------------------------- OpenRouter key -->
  <div class="panel">
    <h2>OpenRouter key</h2>
    {#if s.hasKey}
      <p>Key active <span class="faint">({s.keySource === "env" ? "from .env" : "stored encrypted"}{s.keyHint ? `: ${s.keyHint}` : ""})</span></p>
    {:else}
      <p class="muted">No key yet. Create one at <a href="https://openrouter.ai/keys" target="_blank" rel="noreferrer">openrouter.ai/keys</a>.</p>
    {/if}
    <label for="key">{s.hasKey ? "Replace key" : "API key"}</label>
    <div class="row">
      <input id="key" type="password" bind:value={keyInput} placeholder="sk-or-v1-…" autocomplete="off" style="flex: 1; min-width: 220px" />
      <button onclick={saveKey} disabled={!keyInput}>Check & save</button>
      {#if s.keySource === "settings"}<button class="danger" onclick={removeKey}>Remove</button>{/if}
    </div>
    {#if notice?.where === "key"}<div class="msg {notice.kind}">{notice.text}</div>{/if}
  </div>

  <!-- ---------------------------------------------------------- Models -->
  <div class="panel">
    <div class="row" style="justify-content: space-between">
      <h2 style="margin: 0">Models per task</h2>
      <button class="ghost" onclick={() => loadCatalog(true)}>Refresh prices</button>
    </div>
    {#if catalogError}<div class="msg warn">{catalogError}. You can still type model ids by hand.</div>{/if}
    <p class="faint" style="margin-top: 0.6rem">Prices are live from OpenRouter. Type to search ({catalog.length} models).</p>

    {#each models as m (m.task)}
      <div class="task">
        <h3>{m.label}</h3>
        <p class="faint small">{m.description}</p>
        {#if m.kind === "local"}
          <p class="mono">{m.primaryModel}{m.fallbackModel ? ` → ${m.fallbackModel}` : ""} <span class="faint">· {priceOf(m.primaryModel)}</span></p>
        {:else}
          <div class="grid2">
            <div>
              <label for="p-{m.task}">Primary</label>
              <input id="p-{m.task}" list="cat-{m.kind}" bind:value={m.primaryModel} />
              <small class="price" class:bad={priceOf(m.primaryModel).startsWith("⚠")}>{priceOf(m.primaryModel)}</small>
            </div>
            <div>
              <label for="f-{m.task}">Fallback</label>
              <input id="f-{m.task}" list="cat-{m.kind}" bind:value={m.fallbackModel} placeholder="none" />
              <small class="price" class:bad={priceOf(m.fallbackModel).startsWith("⚠")}>{priceOf(m.fallbackModel)}</small>
            </div>
            {#if m.kind === "text"}
              <div>
                <label for="t-{m.task}">Temperature</label>
                <input id="t-{m.task}" type="number" step="0.05" min="0" max="2" bind:value={m.temperature} />
              </div>
              <div>
                <label for="mt-{m.task}">Max output tokens</label>
                <input id="mt-{m.task}" type="number" step="50" min="16" bind:value={m.maxTokens} />
              </div>
              <div>
                <label for="r-{m.task}">Thinking</label>
                <select id="r-{m.task}" bind:value={m.reasoning}>
                  <option value={null}>Model default</option>
                  <option value="off">Off (cheapest, fastest)</option>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </div>
            {/if}
          </div>
          <div class="row" style="margin-top: 0.7rem">
            <button onclick={() => saveModel(m)}>Save</button>
            <button class="ghost" onclick={() => resetModel(m)}>Reset to default</button>
            {#if notice?.where === `model-${m.task}`}<span class="msg {notice.kind}" style="margin: 0">{notice.text}</span>{/if}
          </div>
        {/if}
      </div>
    {/each}

    <datalist id="cat-text">
      {#each forKind("text") as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
    </datalist>
    <datalist id="cat-image">
      {#each forKind("image") as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
    </datalist>
  </div>

  <!-- ----------------------------------------------------- Test the DM -->
  <div class="panel">
    <h2>Test the AI</h2>
    <p class="faint">Checks key, model, streaming and cost logging end to end. Costs a fraction of a cent.</p>
    <div class="grid2">
      <div>
        <label for="tt">Task</label>
        <select id="tt" bind:value={testTask}>
          {#each models.filter((x) => x.kind === "text") as m (m.task)}<option value={m.task}>{m.label}</option>{/each}
        </select>
      </div>
    </div>
    <label for="tp">Prompt</label>
    <textarea id="tp" bind:value={testPrompt} maxlength="500"></textarea>
    <div class="row" style="margin-top: 0.7rem"><button onclick={runTest} disabled={testing || !s.hasKey}>{testing ? "Listening…" : "Run test"}</button></div>
    {#if testText}<div class="narration">{testText}{#if testing}<span class="caret">▍</span>{/if}</div>{/if}
    {#if testResult}
      <div class="msg ok">
        {testResult.model}{testResult.usedFallback ? " (fallback)" : ""} · {testResult.promptTokens} in / {testResult.completionTokens} out ·
        {usd(testResult.costUsd as number, 6)} · {testResult.latencyMs} ms
      </div>
    {/if}
    {#if testError}<div class="msg error">{testError}</div>{/if}
  </div>

  <!-- --------------------------------------------------- Budget & general -->
  <div class="panel">
    <h2>Budget</h2>
    {#if costs}<BudgetBar budget={costs.budget} />{/if}
    <div class="grid2">
      <div>
        <label for="cap">Monthly cap (USD, 0 = no cap)</label>
        <input id="cap" type="number" step="0.5" min="0" bind:value={s.budgetCapUsd} />
      </div>
      <div>
        <label for="warn">Warn at (%)</label>
        <input id="warn" type="number" min="1" max="100" bind:value={s.budgetWarnPct} />
      </div>
    </div>

    <h2 style="margin-top: 1.5rem">Art & sound</h2>
    <label for="imgmode">Pictures painted by themselves</label>
    <select id="imgmode" bind:value={s.imagesMode}>
      <option value="off">Off (only when I press 🎨)</option>
      <option value="portraits">Portraits of the hero and new people</option>
      <option value="places">Portraits + every new place</option>
      <option value="moments">Portraits + places + big story moments (the DM picks them)</option>
    </select>
    <p class="faint small">Each picture is one call to the image model in Models below (about $0.01-0.05). Everyone and every place is painted once and then kept. The 🎨 buttons in a campaign always work.</p>
    <label for="art">Art style (used for every picture)</label>
    <textarea id="art" bind:value={s.artStylePrompt}></textarea>
    <div class="styles">
      {#each STYLES as [label, text] (label)}<button type="button" class="ghost tiny" onclick={() => s && (s.artStylePrompt = text)}>{label}</button>{/each}
    </div>
    <div class="grid2">
      <div>
        <label for="vs">Voice speed ({Number(s.voiceSpeed).toFixed(2)}x)</label>
        <input id="vs" type="range" min="0.5" max="2" step="0.05" bind:value={s.voiceSpeed} />
      </div>
      <div>
        <label for="vv">Voice volume ({Math.round(s.voiceVolume * 100)}%)</label>
        <input id="vv" type="range" min="0" max="1" step="0.05" bind:value={s.voiceVolume} />
      </div>
      <div>
        <label for="mv">Music volume ({Math.round(s.musicVolume * 100)}%)</label>
        <input id="mv" type="range" min="0" max="1" step="0.05" bind:value={s.musicVolume} />
      </div>
      <div>
        <label for="von">Read the DM aloud</label>
        <select id="von" bind:value={s.voiceOn}>
          <option value={false}>Only when I press play</option>
          <option value={true}>Automatically after every turn</option>
        </select>
      </div>
    </div>
    <p class="faint" style="margin-top: 0.6rem">
      Voice server (Kokoro):
      {#if tts === null}checking…{:else if tts.ok}<span style="color: var(--green)">online</span>, {tts.voices} voices{:else}<span style="color: var(--red)">offline</span> ({tts.error}){/if}
      {#if tts?.ok}<button class="ghost" style="margin-left: 0.6rem; padding: 0.2rem 0.7rem; font-size: 0.7rem" onclick={testVoice}>Test voice</button>{/if}
      <br />Memory server (embeddings):
      {#if mem === null}checking…{:else if mem.ok}<span style="color: var(--green)">online</span>{:else}<span style="color: var(--red)">offline</span> (the DM still plays, but forgets older details){/if}
    </p>
    <div class="row" style="margin-top: 1rem"><button onclick={saveGeneral}>Save</button>
      {#if notice?.where === "general"}<span class="msg {notice.kind}" style="margin: 0">{notice.text}</span>{/if}</div>
  </div>

  <!-- ------------------------------------------------------------ Costs -->
  {#if costs}
    <div class="panel">
      <h2>Costs this month</h2>
      {#if costs.byTask.length === 0}
        <p class="faint">No AI calls yet.</p>
      {:else}
        <table>
          <thead><tr><th>Task</th><th class="num">Calls</th><th class="num">Tokens in</th><th class="num">Tokens out</th><th class="num">Cost</th></tr></thead>
          <tbody>
            {#each costs.byTask as r (r.task)}
              <tr><td>{r.task}</td><td class="num">{r.calls}</td><td class="num">{r.tokensIn.toLocaleString()}</td><td class="num">{r.tokensOut.toLocaleString()}</td><td class="num">{usd(r.cost)}</td></tr>
            {/each}
          </tbody>
        </table>
        <h3 style="margin-top: 1.2rem">By model</h3>
        <table>
          <thead><tr><th>Model</th><th class="num">Calls</th><th class="num">Errors</th><th class="num">Cost</th></tr></thead>
          <tbody>
            {#each costs.byModel as r (r.model)}
              <tr><td class="mono">{r.model}</td><td class="num">{r.calls}</td><td class="num">{r.errors}</td><td class="num">{usd(r.cost)}</td></tr>
            {/each}
          </tbody>
        </table>
      {/if}
      {#if costs.byMonth.length}
        <h3 style="margin-top: 1.2rem">Per month</h3>
        <table><tbody>
          {#each costs.byMonth as r (r.month)}<tr><td>{r.month}</td><td class="num">{usd(r.cost)}</td></tr>{/each}
        </tbody></table>
      {/if}
      {#if costs.recent.length}
        <h3 style="margin-top: 1.2rem">Recent calls</h3>
        <div class="scroll">
          <table>
            <thead><tr><th>When</th><th>Task</th><th>Model</th><th>Status</th><th class="num">Cost</th><th class="num">ms</th></tr></thead>
            <tbody>
              {#each costs.recent as r, i (i)}
                <tr title={r.error ?? ""}>
                  <td>{new Date(r.at).toLocaleString()}</td><td>{r.task}</td><td class="mono">{r.model}</td>
                  <td class:bad={r.status === "error"}>{r.status}</td><td class="num">{usd(r.cost, 6)}</td><td class="num">{r.latencyMs ?? ""}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </div>
  {/if}
{/if}

<style>
  .task { padding: 1rem 0; border-top: 1px solid #4a3a2866; }
  .task:first-of-type { border-top: none; }
  .small { font-size: 0.9rem; margin-bottom: 0.2rem; }
  .price { display: block; margin-top: 0.25rem; color: var(--ink-faint); font-size: 0.82rem; }
  .bad { color: var(--red) !important; }
  .narration {
    margin-top: 1rem; padding: 1rem 1.2rem; border-left: 3px solid var(--gold-dim);
    background: #120d0a; border-radius: 0 8px 8px 0; font-size: 1.08rem; white-space: pre-wrap;
  }
  .caret { color: var(--gold); animation: blink 1s steps(2) infinite; }
  @keyframes blink { 50% { opacity: 0; } }
  .scroll { overflow-x: auto; }
  .styles { display: flex; flex-wrap: wrap; gap: 0.3rem; margin: 0.35rem 0 0.8rem; }
  .styles .tiny { padding: 0.15rem 0.55rem; font-size: 0.68rem; }
  .small { font-size: 0.82rem; }
</style>
