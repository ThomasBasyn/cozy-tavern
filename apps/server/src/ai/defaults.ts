/**
 * Default model per task (checked against OpenRouter pricing, Dec 2026).
 * Editable in Settings; these are only inserted when a task has no row yet.
 */
export interface TaskDefault {
  task: string;
  label: string;
  kind: "text" | "image" | "local";
  primaryModel: string;
  fallbackModel: string | null;
  temperature: number | null;
  maxTokens: number | null;
  providerPrefs?: Record<string, unknown>;
  /** null = model default, "off" | "low" | "medium" | "high" */
  reasoning?: string | null;
  description: string;
}

export const TASK_DEFAULTS: TaskDefault[] = [
  {
    task: "dm", label: "Dungeon Master", kind: "text",
    primaryModel: "deepseek/deepseek-v4.1-flash", fallbackModel: "anthropic/claude-haiku-5.5",
    temperature: 0.85, maxTokens: 1200, reasoning: "off",
    description: "Narration, NPC dialogue and rules requests. Needs good prose + tool calling.",
  },
  {
    task: "state", label: "State updates (JSON)", kind: "text",
    primaryModel: "openai/gpt-oss-20b", fallbackModel: "qwen/qwen3.5-9b",
    temperature: 0.1, maxTokens: 800, reasoning: "off",
    providerPrefs: { require_parameters: true },
    description: "Repairs/extracts structured JSON. Cheapest model that returns valid JSON.",
  },
  {
    task: "summary", label: "Summaries & memory", kind: "text",
    primaryModel: "openai/gpt-oss-20b", fallbackModel: "qwen/qwen3.5-9b",
    temperature: 0.3, maxTokens: 900, reasoning: "off",
    description: "Rolling session summaries, recaps, canon contradiction checks.",
  },
  {
    task: "location", label: "Location & board generation", kind: "text",
    primaryModel: "deepseek/deepseek-v4.1-flash", fallbackModel: "anthropic/claude-haiku-5.5",
    temperature: 0.7, maxTokens: 3000, reasoning: "low",
    description: "Generates a new location + grid once. After that it is canon.",
  },
  {
    task: "image", label: "Images (portraits, scenes)", kind: "image",
    primaryModel: "black-forest-labs/flux.2-klein-4b", fallbackModel: "black-forest-labs/flux-3-image-klein",
    temperature: null, maxTokens: null,
    description: "Portraits, places and big story moments. Reference images keep faces the same. About $0.01-0.05 per picture.",
  },
  {
    task: "embedding", label: "Embeddings (memory search)", kind: "local",
    primaryModel: "local:bge-small-en-v1.5", fallbackModel: null,
    temperature: null, maxTokens: null,
    description: "Runs on the server CPU for free. Used from phase 2.",
  },
  {
    task: "tts", label: "Voice (TTS)", kind: "local",
    primaryModel: "local:kokoro", fallbackModel: "local:piper",
    temperature: null, maxTokens: null,
    description: "Self-hosted voice. Used from phase 3.",
  },
];

export const TASKS = TASK_DEFAULTS.map((t) => t.task);
export type Task = (typeof TASK_DEFAULTS)[number]["task"];
