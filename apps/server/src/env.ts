import { z } from "zod";

const hex32 = z.string().regex(/^[0-9a-f]{64}$/i, "must be 32 bytes as hex (openssl rand -hex 32)");

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().default(3320),
  DATABASE_URL: z.string().url(),
  APP_URL: z.string().url().optional(),
  SESSION_SECRET: z.string().min(32, "use openssl rand -hex 32"),
  ENCRYPTION_KEY: hex32,
  OPENROUTER_API_KEY: z.string().optional().default(""),
  OPENROUTER_BASE_URL: z.string().url().default("https://openrouter.ai/api/v1"),
  DATA_DIR: z.string().default("./data"),
  KOKORO_URL: z.string().url().default("http://kokoro:8880"),
  EMBEDDINGS_URL: z.string().url().default("http://embeddings:80"),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment configuration:");
  for (const issue of parsed.error.issues) console.error(`  ${issue.path.join(".")}: ${issue.message}`);
  process.exit(1);
}
export const env = parsed.data;
