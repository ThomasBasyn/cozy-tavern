/**
 * OpenRouter client: every AI call in the app goes through here.
 * - model per task from model_configs (editable in Settings)
 * - retry with exponential backoff + jitter on 408/429/5xx/network errors
 * - fallback model when the primary keeps failing
 * - streaming (SSE) with tool-call accumulation
 * - every attempt is logged in ai_calls with tokens + real cost
 * - monthly budget cap is enforced before each call
 */
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { aiCalls, modelConfigs } from "../db/schema.js";
import { env } from "../env.js";
import { decryptSecret } from "../lib/crypto.js";
import { budgetStatus, ownerSettings } from "./budget.js";
import { findModel } from "./catalog.js";
import { TASK_DEFAULTS } from "./defaults.js";

/* ---------------------------------------------------------------- types */

export type Role = "system" | "user" | "assistant" | "tool";

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: Role;
  content: string | null;
  name?: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface ToolDef {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface ChatOptions {
  task: string;
  messages: ChatMessage[];
  campaignId?: string | null;
  tools?: ToolDef[];
  /** Ask for a JSON object back (response_format json_object). */
  json?: boolean;
  /** Override config values for this call. */
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface ChatResult {
  content: string;
  toolCalls: ToolCall[];
  finishReason: string | null;
  model: string;
  provider: string | null;
  usedFallback: boolean;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  latencyMs: number;
  budgetWarning: boolean;
}

export class AiError extends Error {
  constructor(message: string, public readonly status: number, public readonly code: string) {
    super(message);
  }
}

/* -------------------------------------------------------------- helpers */

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);
const MAX_ATTEMPTS = 3;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const backoff = (attempt: number, retryAfter?: number) =>
  retryAfter ? retryAfter * 1000 : Math.min(8000, 1000 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 400);

export async function getApiKey(): Promise<string> {
  const s = await ownerSettings();
  if (s?.openrouterKeyEnc) return decryptSecret(s.openrouterKeyEnc);
  if (env.OPENROUTER_API_KEY) return env.OPENROUTER_API_KEY;
  throw new AiError("No OpenRouter API key set. Add it in Settings.", 400, "no_api_key");
}

export async function getTaskConfig(task: string) {
  const [row] = await db.select().from(modelConfigs).where(eq(modelConfigs.task, task)).limit(1);
  if (row) return row;
  const d = TASK_DEFAULTS.find((t) => t.task === task);
  if (!d) throw new AiError(`Unknown AI task "${task}"`, 500, "unknown_task");
  return { task, primaryModel: d.primaryModel, fallbackModel: d.fallbackModel, temperature: d.temperature,
           maxTokens: d.maxTokens, providerPrefs: d.providerPrefs ?? null, reasoning: d.reasoning ?? null };
}

/** Insert missing default model configs (never overwrites your choices). */
export async function ensureModelDefaults(): Promise<void> {
  await db.insert(modelConfigs).values(TASK_DEFAULTS.map((d) => ({
    task: d.task, primaryModel: d.primaryModel, fallbackModel: d.fallbackModel,
    temperature: d.temperature, maxTokens: d.maxTokens, providerPrefs: d.providerPrefs ?? null, reasoning: d.reasoning ?? null,
  }))).onConflictDoNothing();
}

export async function logCall(row: {
  campaignId?: string | null; task: string; model: string; provider?: string | null; generationId?: string | null;
  promptTokens?: number; completionTokens?: number; costUsd?: number; latencyMs?: number;
  status: "ok" | "error" | "fallback"; error?: string | null;
}): Promise<void> {
  try {
    await db.insert(aiCalls).values({
      campaignId: row.campaignId ?? null, task: row.task, model: row.model, provider: row.provider ?? null,
      generationId: row.generationId ?? null, promptTokens: row.promptTokens ?? 0,
      completionTokens: row.completionTokens ?? 0, costUsd: String(row.costUsd ?? 0),
      latencyMs: row.latencyMs ?? null, status: row.status, error: row.error?.slice(0, 2000) ?? null,
    });
  } catch (err) {
    console.error("Failed to log AI call", err);
  }
}

/** Cost from OpenRouter usage; falls back to catalog pricing if the response has no cost. */
async function computeCost(model: string, usage: any): Promise<number> {
  if (usage && typeof usage.cost === "number") return usage.cost;
  const m = await findModel(model);
  if (!m || !usage) return 0;
  return ((usage.prompt_tokens ?? 0) * (m.promptPerM ?? 0) + (usage.completion_tokens ?? 0) * (m.completionPerM ?? 0)) / 1e6;
}

interface Attempt { model: string; isFallback: boolean }

class HttpError extends Error {
  constructor(public status: number, message: string, public retryAfter?: number) { super(message); }
}

async function postCompletion(body: Record<string, unknown>, apiKey: string, signal?: AbortSignal): Promise<Response> {
  const res = await fetch(`${env.OPENROUTER_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": env.APP_URL ?? "https://github.com/ThomasBasyn/cozy-tavern",
      "X-Title": "Cozy Tavern",
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const j = (await res.json()) as any;
      msg = j?.error?.message ?? msg;
    } catch { /* ignore */ }
    const ra = Number(res.headers.get("retry-after"));
    throw new HttpError(res.status, msg, Number.isFinite(ra) && ra > 0 ? Math.min(ra, 30) : undefined);
  }
  return res;
}

async function postWithReasoningFallback(body: (withReasoning: boolean) => Record<string, unknown>, apiKey: string, signal?: AbortSignal): Promise<Response> {
  const first = body(true);
  try {
    return await postCompletion(first, apiKey, signal);
  } catch (err) {
    if (first.reasoning && err instanceof HttpError && err.status === 400 && /reason|effort|thinking/i.test(err.message)) {
      return postCompletion(body(false), apiKey, signal);
    }
    throw err;
  }
}

/* ------------------------------------------------------------- core loop */

type Runner = (model: string) => Promise<Omit<ChatResult, "usedFallback" | "budgetWarning" | "latencyMs"> & { generationId?: string }>;

async function runWithRetries(opts: ChatOptions, runner: Runner, canRetry: () => boolean): Promise<ChatResult> {
  const budget = await budgetStatus();
  if (budget.blocked) {
    throw new AiError(
      `Monthly budget reached ($${budget.spentUsd.toFixed(4)} of $${budget.capUsd.toFixed(2)}). Raise it in Settings to continue.`,
      402, "budget_exceeded",
    );
  }
  const cfg = await getTaskConfig(opts.task);
  const attempts: Attempt[] = [{ model: cfg.primaryModel, isFallback: false }];
  if (cfg.fallbackModel && cfg.fallbackModel !== cfg.primaryModel) attempts.push({ model: cfg.fallbackModel, isFallback: true });

  let lastError: unknown;
  for (const { model, isFallback } of attempts) {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const started = Date.now();
      try {
        const r = await runner(model);
        const latencyMs = Date.now() - started;
        await logCall({
          campaignId: opts.campaignId, task: opts.task, model: r.model, provider: r.provider,
          generationId: r.generationId, promptTokens: r.promptTokens, completionTokens: r.completionTokens,
          costUsd: r.costUsd, latencyMs, status: isFallback ? "fallback" : "ok",
        });
        return { ...r, latencyMs, usedFallback: isFallback, budgetWarning: budget.warn };
      } catch (err) {
        lastError = err;
        const status = err instanceof HttpError ? err.status : 0;
        await logCall({
          campaignId: opts.campaignId, task: opts.task, model, status: "error",
          latencyMs: Date.now() - started, error: (err as Error).message,
        });
        if (opts.signal?.aborted) throw new AiError("Request cancelled", 499, "cancelled");
        if (status === 401) throw new AiError("OpenRouter rejected the API key. Check it in Settings.", 401, "bad_api_key");
        if (status === 402) throw new AiError("OpenRouter credits are empty. Top up at openrouter.ai.", 402, "no_credits");
        if (!canRetry()) throw new AiError(`AI stream failed midway: ${(err as Error).message}`, 502, "stream_broken");
        const retryable = status === 0 || RETRYABLE.has(status);
        if (!retryable) break; // e.g. 400 bad model/params -> go to fallback model
        if (attempt < MAX_ATTEMPTS) await sleep(backoff(attempt, err instanceof HttpError ? err.retryAfter : undefined));
      }
    }
  }
  const msg = lastError instanceof Error ? lastError.message : String(lastError);
  throw new AiError(`AI call failed after retries and fallback: ${msg}`, 503, "ai_unavailable");
}

function buildBody(opts: ChatOptions, cfg: Awaited<ReturnType<typeof getTaskConfig>>, model: string, stream: boolean, withReasoning = true) {
  const body: Record<string, unknown> = {
    model,
    messages: opts.messages,
    stream,
    usage: { include: true },
  };
  const temperature = opts.temperature ?? cfg.temperature;
  const maxTokens = opts.maxTokens ?? cfg.maxTokens;
  if (temperature !== null && temperature !== undefined) body.temperature = temperature;
  if (maxTokens) body.max_tokens = maxTokens;
  if (opts.tools?.length) body.tools = opts.tools;
  if (opts.json) body.response_format = { type: "json_object" };
  if (cfg.providerPrefs && Object.keys(cfg.providerPrefs).length) body.provider = cfg.providerPrefs;
  // "off" -> effort none (reasoning disabled); some models require reasoning and reject that,
  // in which case the request is retried once without the reasoning field.
  if (withReasoning && cfg.reasoning) body.reasoning = { effort: cfg.reasoning === "off" ? "none" : cfg.reasoning, exclude: true };
  return body;
}

/* ---------------------------------------------------------- public API */

/** Non-streaming chat completion. */
export async function chat(opts: ChatOptions): Promise<ChatResult> {
  const apiKey = await getApiKey();
  const cfg = await getTaskConfig(opts.task);
  return runWithRetries(opts, async (model) => {
    const res = await postWithReasoningFallback((r) => buildBody(opts, cfg, model, false, r), apiKey, opts.signal);
    const j = (await res.json()) as any;
    if (j.error) throw new HttpError(Number(j.error.code) || 502, j.error.message ?? "Provider error");
    const choice = j.choices?.[0];
    return {
      content: choice?.message?.content ?? "",
      toolCalls: choice?.message?.tool_calls ?? [],
      finishReason: choice?.finish_reason ?? null,
      model: j.model ?? model,
      provider: j.provider ?? null,
      generationId: j.id,
      promptTokens: j.usage?.prompt_tokens ?? 0,
      completionTokens: j.usage?.completion_tokens ?? 0,
      costUsd: await computeCost(j.model ?? model, j.usage),
    };
  }, () => true);
}

/**
 * Streaming chat completion. onDelta receives text as it arrives.
 * Retries/fallback only happen before the first token (otherwise text would repeat).
 */
export async function chatStream(opts: ChatOptions, onDelta: (text: string) => void): Promise<ChatResult> {
  const apiKey = await getApiKey();
  const cfg = await getTaskConfig(opts.task);
  let emitted = false;

  return runWithRetries(opts, async (model) => {
    const res = await postWithReasoningFallback((r) => buildBody(opts, cfg, model, true, r), apiKey, opts.signal);
    if (!res.body) throw new HttpError(502, "Empty stream");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let content = "";
    let finishReason: string | null = null;
    let usage: any = null;
    let id: string | undefined;
    let usedModel = model;
    let provider: string | null = null;
    const tools = new Map<number, ToolCall>();

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue; // comments like ": OPENROUTER PROCESSING"
        const data = line.slice(5).trim();
        if (data === "[DONE]") continue;
        let chunk: any;
        try { chunk = JSON.parse(data); } catch { continue; }
        if (chunk.error) throw new HttpError(Number(chunk.error.code) || 502, chunk.error.message ?? "Stream error");
        id ??= chunk.id;
        if (chunk.model) usedModel = chunk.model;
        if (chunk.provider) provider = chunk.provider;
        if (chunk.usage) usage = chunk.usage;
        const choice = chunk.choices?.[0];
        if (!choice) continue;
        if (choice.finish_reason) finishReason = choice.finish_reason;
        const delta = choice.delta ?? {};
        if (typeof delta.content === "string" && delta.content) {
          content += delta.content;
          emitted = true;
          onDelta(delta.content);
        }
        for (const tc of delta.tool_calls ?? []) {
          const idx = tc.index ?? 0;
          const cur = tools.get(idx) ?? { id: tc.id ?? "", type: "function" as const, function: { name: "", arguments: "" } };
          if (tc.id) cur.id = tc.id;
          if (tc.function?.name) cur.function.name += tc.function.name;
          if (tc.function?.arguments) cur.function.arguments += tc.function.arguments;
          tools.set(idx, cur);
          emitted = true;
        }
      }
    }
    return {
      content,
      toolCalls: [...tools.entries()].sort((a, b) => a[0] - b[0]).map(([, t]) => t),
      finishReason,
      model: usedModel,
      provider,
      generationId: id,
      promptTokens: usage?.prompt_tokens ?? 0,
      completionTokens: usage?.completion_tokens ?? 0,
      costUsd: await computeCost(usedModel, usage),
    };
  }, () => !emitted);
}

/** Cheap call to check that the key works (no model needed). */
export async function checkApiKey(key: string): Promise<{ ok: boolean; label?: string; limitRemaining?: number | null; error?: string }> {
  const res = await fetch(`${env.OPENROUTER_BASE_URL}/key`, {
    headers: { Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return { ok: false, error: res.status === 401 ? "Invalid key" : `HTTP ${res.status}` };
  const j = (await res.json()) as any;
  return { ok: true, label: j.data?.label, limitRemaining: j.data?.limit_remaining ?? null };
}
