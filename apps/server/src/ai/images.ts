/**
 * Image generation through OpenRouter's Image API (POST /images).
 * - The model comes from Settings (task "image"), with its fallback.
 * - Reference images (portraits of the people in a scene) keep faces consistent.
 * - Every image is saved once in DATA_DIR/assets/img by its hash and registered in `assets`.
 * - Cost is logged in ai_calls like every other AI call, and the monthly cap applies.
 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { eq, inArray } from "drizzle-orm";
import { db } from "../db/client.js";
import { assets } from "../db/schema.js";
import { env } from "../env.js";
import { AiError, getApiKey, getTaskConfig, logCall } from "./openrouter.js";
import { budgetStatus } from "./budget.js";

export type Aspect = "1:1" | "3:4" | "4:3" | "16:9" | "9:16";

export interface ImageRequest {
  campaignId?: string | null;
  prompt: string;
  aspect?: Aspect;
  /** asset ids of images to use as references (max 3 are sent) */
  refs?: string[];
  seed?: number;
}

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const imgDir = () => path.join(env.DATA_DIR, "assets", "img");

/** Magic bytes -> mime and extension. */
function sniff(buf: Buffer): { mime: string; ext: string } {
  if (buf[0] === 0xff && buf[1] === 0xd8) return { mime: "image/jpeg", ext: "jpg" };
  if (buf[0] === 0x89 && buf[1] === 0x50) return { mime: "image/png", ext: "png" };
  if (buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP") return { mime: "image/webp", ext: "webp" };
  return { mime: "application/octet-stream", ext: "bin" };
}

/** Width and height from the image header (JPEG, PNG, WebP), when it can be read. */
export function imageSize(buf: Buffer): { width: number; height: number } | null {
  try {
    if (buf[0] === 0x89 && buf[1] === 0x50) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const marker = buf[i + 1]!;
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
        i += 2 + len;
      }
    }
    if (buf.subarray(8, 12).toString() === "WEBP" && buf.subarray(12, 16).toString() === "VP8X") {
      return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    }
  } catch { /* unreadable header */ }
  return null;
}

/** Store image bytes as an asset (deduplicated by hash). */
export async function saveImage(buf: Buffer, meta: { model?: string | null; prompt?: string | null; costUsd?: number; refs?: string[]; seed?: number | null }): Promise<string> {
  const sha = crypto.createHash("sha256").update(buf).digest("hex");
  const [hit] = await db.select({ id: assets.id }).from(assets).where(eq(assets.sha256, sha)).limit(1);
  if (hit) return hit.id;
  const { mime, ext } = sniff(buf);
  if (!mime.startsWith("image/")) throw new AiError("That isn't a picture (JPEG, PNG or WebP).", 400, "bad_image");
  await fs.mkdir(imgDir(), { recursive: true });
  const rel = path.join("assets", "img", `${sha}.${ext}`);
  await fs.writeFile(path.join(env.DATA_DIR, rel), buf);
  const size = imageSize(buf);
  const [row] = await db.insert(assets).values({
    kind: "image", path: rel, sha256: sha, mime, model: meta.model ?? null, prompt: meta.prompt?.slice(0, 4000) ?? null,
    seed: meta.seed ?? null, refAssetIds: meta.refs ?? [], width: size?.width ?? null, height: size?.height ?? null,
    costUsd: String(meta.costUsd ?? 0),
  }).returning({ id: assets.id });
  return row!.id;
}

/** An asset as a data URL (to send as a reference image). */
async function dataUrl(assetId: string): Promise<string | null> {
  const [a] = await db.select().from(assets).where(eq(assets.id, assetId));
  if (!a || a.kind !== "image") return null;
  try {
    const buf = await fs.readFile(path.join(env.DATA_DIR, a.path));
    return `data:${a.mime};base64,${buf.toString("base64")}`;
  } catch { return null; }
}

export async function assetFile(assetId: string): Promise<{ abs: string; mime: string } | null> {
  const [a] = await db.select({ path: assets.path, mime: assets.mime }).from(assets).where(eq(assets.id, assetId));
  return a ? { abs: path.join(env.DATA_DIR, a.path), mime: a.mime } : null;
}

export async function assetsExist(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await db.select({ id: assets.id }).from(assets).where(inArray(assets.id, ids));
  return new Set(rows.map((r) => r.id));
}

/** Generate one image and save it. Returns the new asset id. */
export async function generateImage(req: ImageRequest): Promise<{ assetId: string; costUsd: number; model: string }> {
  const budget = await budgetStatus();
  if (budget.blocked) throw new AiError(`Monthly budget reached ($${budget.spentUsd.toFixed(4)} of $${budget.capUsd.toFixed(2)}). Raise it in Settings to continue.`, 402, "budget_exceeded");
  const apiKey = await getApiKey();
  const cfg = await getTaskConfig("image");
  const models = [cfg.primaryModel, ...(cfg.fallbackModel && cfg.fallbackModel !== cfg.primaryModel ? [cfg.fallbackModel] : [])];
  const refs = (await Promise.all((req.refs ?? []).slice(0, 3).map(dataUrl))).filter((x): x is string => !!x);

  let lastErr = "";
  for (const model of models) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const started = Date.now();
      try {
        const res = await fetch(`${env.OPENROUTER_BASE_URL}/images`, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "HTTP-Referer": env.APP_URL ?? "https://github.com/ThomasBasyn/cozy-tavern", "X-Title": "Cozy Tavern" },
          body: JSON.stringify({
            model, prompt: req.prompt.slice(0, 3800), n: 1, aspect_ratio: req.aspect ?? "1:1",
            output_format: "jpeg", output_compression: 88,
            ...(req.seed !== undefined ? { seed: req.seed } : {}),
            ...(refs.length ? { input_references: refs.map((url) => ({ type: "image_url", image_url: { url } })) } : {}),
          }),
          signal: AbortSignal.timeout(120_000),
        });
        const text = await res.text();
        if (!res.ok) {
          let msg = text.slice(0, 300);
          try { msg = JSON.parse(text)?.error?.message ?? msg; } catch { /* not json */ }
          if (res.status === 401) throw new AiError("OpenRouter rejected the API key. Check it in Settings.", 401, "bad_api_key");
          if (res.status === 402) throw new AiError("OpenRouter credits are empty. Top up at openrouter.ai.", 402, "no_credits");
          const err = new Error(`${res.status}: ${msg}`) as Error & { status?: number };
          err.status = res.status;
          throw err;
        }
        const j = JSON.parse(text) as { data?: { b64_json?: string }[]; usage?: { cost?: number | null; prompt_tokens?: number; completion_tokens?: number } };
        const b64 = j.data?.[0]?.b64_json;
        if (!b64) throw new Error("The image model returned no image.");
        const buf = Buffer.from(b64.replace(/^data:[^,]+,/, ""), "base64");
        const cost = typeof j.usage?.cost === "number" ? j.usage.cost : 0;
        const assetId = await saveImage(buf, { model, prompt: req.prompt, costUsd: cost, refs: req.refs?.slice(0, 3), seed: req.seed ?? null });
        await logCall({ campaignId: req.campaignId, task: "image", model, promptTokens: j.usage?.prompt_tokens ?? 0, completionTokens: j.usage?.completion_tokens ?? 0, costUsd: cost, latencyMs: Date.now() - started, status: model === models[0] ? "ok" : "fallback" });
        return { assetId, costUsd: cost, model };
      } catch (e) {
        if (e instanceof AiError) throw e;
        const status = (e as { status?: number }).status ?? 0;
        lastErr = (e as Error).message;
        await logCall({ campaignId: req.campaignId, task: "image", model, status: "error", latencyMs: Date.now() - started, error: lastErr });
        if (status && !RETRYABLE.has(status)) break; // bad request for this model: try the fallback
        if (attempt < 2) await sleep(1500 * attempt);
      }
    }
  }
  throw new AiError(`Image generation failed: ${lastErr}`, 503, "image_failed");
}
