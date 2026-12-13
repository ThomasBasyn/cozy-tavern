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

export async function getCatalog(force = false): Promise<CatalogModel[]> {
  if (!force && cache && Date.now() - cache.at < TTL) return cache.models;
  const res = await fetch(`${env.OPENROUTER_BASE_URL}/models`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`OpenRouter models API returned ${res.status}`);
  const json = (await res.json()) as { data: Array<Record<string, any>> };
  const models: CatalogModel[] = json.data.map((m) => ({
    id: m.id,
    name: m.name ?? m.id,
    contextLength: m.context_length ?? null,
    promptPerM: perM(m.pricing?.prompt),
    completionPerM: perM(m.pricing?.completion),
    imagePrice: Number.isFinite(Number(m.pricing?.image)) && Number(m.pricing?.image) > 0 ? Number(m.pricing.image) : null,
    inputModalities: m.architecture?.input_modalities ?? [],
    outputModalities: m.architecture?.output_modalities ?? [],
    supportedParameters: m.supported_parameters ?? [],
  }));
  models.sort((a, b) => a.id.localeCompare(b.id));
  cache = { at: Date.now(), models };
  return models;
}

export async function findModel(id: string): Promise<CatalogModel | undefined> {
  try { return (await getCatalog()).find((m) => m.id === id); } catch { return undefined; }
}
