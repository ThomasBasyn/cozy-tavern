/** Live OpenRouter model catalog (public endpoint), cached for 1 hour. */
import { env } from "../env.js";

export interface CatalogModel {
  id: string;
  name: string;
  contextLength: number | null;
  promptPerM: number | null;      // USD per 1M input tokens
  completionPerM: number | null;  // USD per 1M output tokens
  imagePrice: number | null;      // USD per image / unit, when listed
  inputModalities: string[];
  outputModalities: string[];
  supportedParameters: string[];
}

let cache: { at: number; models: CatalogModel[] } | null = null;
const TTL = 60 * 60 * 1000;

const perM = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1_000_000 * 10000) / 10000 : null;
};

function mapModel(m: Record<string, any>, forceImage = false): CatalogModel {
  const out: string[] = m.architecture?.output_modalities ?? (forceImage ? ["image"] : []);
  return {
    id: m.id,
    name: m.name ?? m.id,
    contextLength: m.context_length ?? null,
    promptPerM: perM(m.pricing?.prompt),
    completionPerM: perM(m.pricing?.completion),
    imagePrice: firstPositive(m.pricing?.image, m.pricing?.megapixel, m.pricing?.per_megapixel, m.pricing?.request),
    inputModalities: m.architecture?.input_modalities ?? [],
    outputModalities: forceImage && !out.includes("image") ? [...out, "image"] : out,
    supportedParameters: Array.isArray(m.supported_parameters) ? m.supported_parameters : Object.keys(m.supported_parameters ?? {}),
  };
}

function firstPositive(...vals: unknown[]): number | null {
  for (const v of vals) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

async function fetchJson(url: string, apiKey?: string): Promise<{ data: Array<Record<string, any>> }> {
  const res = await fetch(url, {
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`${url} returned ${res.status}`);
  return (await res.json()) as { data: Array<Record<string, any>> };
}

/**
 * Text models come from /models (public). Image generation models are listed by the
 * dedicated Image API at /images/models, so both lists are merged.
 */
export async function getCatalog(force = false): Promise<CatalogModel[]> {
  if (!force && cache && Date.now() - cache.at < TTL) return cache.models;
  const text = await fetchJson(`${env.OPENROUTER_BASE_URL}/models`);
  const byId = new Map<string, CatalogModel>(text.data.map((m) => [m.id as string, mapModel(m)]));

  try {
    const { getApiKey } = await import("./openrouter.js");
    const key = await getApiKey().catch(() => undefined);
    const images = await fetchJson(`${env.OPENROUTER_BASE_URL}/images/models`, key);
    for (const m of images.data) {
      const mapped = mapModel(m, true);
      const existing = byId.get(mapped.id);
      byId.set(mapped.id, existing
        ? { ...existing, outputModalities: [...new Set([...existing.outputModalities, "image"])], imagePrice: existing.imagePrice ?? mapped.imagePrice }
        : mapped);
    }
  } catch (err) {
    console.warn("Could not load OpenRouter image models:", (err as Error).message);
  }

  const models = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  cache = { at: Date.now(), models };
  return models;
}

export async function findModel(id: string): Promise<CatalogModel | undefined> {
  try { return (await getCatalog()).find((m) => m.id === id); } catch { return undefined; }
}
