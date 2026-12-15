/**
 * Cozy Tavern database schema.
 * Rule #1: the database is the source of truth, the LLM only narrates.
 * Multiplayer-ready: everything a player does is tied to a user_id.
 */
import {
  pgTable, uuid, text, integer, boolean, timestamp, jsonb, real,
  primaryKey, index, uniqueIndex, date, vector, numeric,
} from "drizzle-orm/pg-core";
import type { Encounter } from "../game/combat/types.js";
import { v7 as uuidv7 } from "uuid";

const id = () => uuid("id").primaryKey().$defaultFn(() => uuidv7());
const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
    .$onUpdate(() => new Date()),
};

/* ---------------------------------------------------------------- users */

export const users = pgTable("users", {
  id: id(),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  displayName: text("display_name").notNull(),
  isAdmin: boolean("is_admin").notNull().default(false),
  ...timestamps,
});

export const settings = pgTable("settings", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  openrouterKeyEnc: text("openrouter_key_enc"),
  budgetCapUsd: numeric("budget_cap_usd", { precision: 10, scale: 2 }).notNull().default("5.00"),
  budgetWarnPct: integer("budget_warn_pct").notNull().default(80),
  voiceOn: boolean("voice_on").notNull().default(false),
  voiceSpeed: real("voice_speed").notNull().default(1.0),
  voiceVolume: real("voice_volume").notNull().default(0.9),
  musicVolume: real("music_volume").notNull().default(0.4),
  artStylePrompt: text("art_style_prompt").notNull()
    .default("dark fantasy oil painting, dramatic lighting, rich muted colors, painterly brushwork"),
  /** Which images are made by themselves: off | portraits | places (portraits + new places) | moments (+ big story moments) */
  imagesMode: text("images_mode").$type<"off" | "portraits" | "places" | "moments">().notNull().default("places"),
  ...timestamps,
});

/** Model per task, editable in Settings. task = dm | state | summary | location | image | embedding | tts */
export const modelConfigs = pgTable("model_configs", {
  task: text("task").primaryKey(),
  primaryModel: text("primary_model").notNull(),
  fallbackModel: text("fallback_model"),
  temperature: real("temperature"),
  maxTokens: integer("max_tokens"),
  providerPrefs: jsonb("provider_prefs").$type<Record<string, unknown>>(),
  /** OpenRouter reasoning: null = model default, "off", "low", "medium", "high". */
  reasoning: text("reasoning"),
  ...timestamps,
});

/* ------------------------------------------------------------ campaigns */

export const dmPersonas = pgTable("dm_personas", {
  id: id(),
  name: text("name").notNull(),
  stylePrompt: text("style_prompt").notNull(),
  ttsVoiceId: text("tts_voice_id"),
  isBuiltin: boolean("is_builtin").notNull().default(false),
  portraitAssetId: uuid("portrait_asset_id"),
  ...timestamps,
});

export const campaignPacks = pgTable("campaign_packs", {
  id: id(),
  name: text("name").notNull(),
  version: text("version").notNull(),
  manifest: jsonb("manifest").notNull(),
  importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
});

export const campaigns = pgTable("campaigns", {
  id: id(),
  ownerId: uuid("owner_id").notNull().references(() => users.id),
  name: text("name").notNull(),
  settingPrompt: text("setting_prompt").notNull(),
  tone: text("tone"),
  contentRating: text("content_rating").$type<"cozy" | "standard" | "mature">().notNull().default("standard"),
  dmPersonaId: uuid("dm_persona_id").references(() => dmPersonas.id),
  xpMode: text("xp_mode").$type<"xp" | "milestone">().notNull().default("milestone"),
  worldLivesOn: boolean("world_lives_on").notNull().default(false),
  status: text("status").$type<"active" | "paused" | "finished">().notNull().default("active"),
  currentLocationId: uuid("current_location_id"),
  currentSessionNo: integer("current_session_no").notNull().default(1),
  rollingSummary: text("rolling_summary").notNull().default(""),
  /** World bible written once at creation: region, factions, themes, secrets. Canon. */
  worldNotes: text("world_notes").notNull().default(""),
  /** Turn number of the last rolling-summary update. */
  summarizedTurns: integer("summarized_turns").notNull().default(0),
  /** Live scene state: the fight on the board (if any), foes for the DM, movement used this turn. */
  scene: jsonb("scene").$type<{ foes: { id: string; name: string; monster?: string; ac: number; hp: number; hpMax: number; down: boolean }[]; movedFt?: number; encounter?: Encounter | null; noticed?: string[]; noticedAt?: string | null; pendingEvent?: string | null; talkingTo?: string[] }>().notNull().default({ foes: [] }),
  inGameTime: jsonb("in_game_time").$type<{ day: number; minute: number }>().notNull()
    .default({ day: 1, minute: 480 }),
  packId: uuid("pack_id").references(() => campaignPacks.id),
  lastPlayedAt: timestamp("last_played_at", { withTimezone: true }),
  ...timestamps,
});

export const campaignMembers = pgTable("campaign_members", {
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role").$type<"owner" | "player">().notNull().default("player"),
  joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.campaignId, t.userId] })]);

export const houseRules = pgTable("house_rules", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  text: text("text").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  active: boolean("active").notNull().default(true),
  ...timestamps,
});

export const steeringNotes = pgTable("steering_notes", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  text: text("text").notNull(),
  active: boolean("active").notNull().default(true),
  ...timestamps,
});

export const gameSessions = pgTable("game_sessions", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  number: integer("number").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  recap: text("recap"),
}, (t) => [uniqueIndex("game_sessions_campaign_number").on(t.campaignId, t.number)]);

/* ----------------------------------------------------------- characters */

/** Reusable character template (can be copied into many campaigns). */
export const characters = pgTable("characters", {
  id: id(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => users.id),
  name: text("name").notNull(),
  species: text("species").notNull(),
  className: text("class_name").notNull(),
  subclass: text("subclass"),
  background: text("background").notNull(),
  level: integer("level").notNull().default(1),
  abilities: jsonb("abilities").$type<Record<"str" | "dex" | "con" | "int" | "wis" | "cha", number>>().notNull(),
  proficiencies: jsonb("proficiencies").$type<Record<string, unknown>>().notNull().default({}),
  spellsKnown: jsonb("spells_known").$type<string[]>().notNull().default([]),
  personality: jsonb("personality").$type<Record<string, string>>().notNull().default({}),
  appearance: text("appearance"),
  backstory: text("backstory"),
  portraitAssetId: uuid("portrait_asset_id"),
  /** Every choice from the character creator (see apps/server/src/game/character.ts). */
  build: jsonb("build").$type<Record<string, unknown>>(),
  complete: boolean("complete").notNull().default(false),
  summary: text("summary").notNull().default(""),
  /** "template" = editable in the creator, "hero" = finalized, playable character. */
  kind: text("kind").$type<"template" | "hero">().notNull().default("template"),
  /** For heroes: the template they were created from. */
  templateId: uuid("template_id"),
  /** For heroes: live state (hp, inventory with equipped slots, coins, deeds). */
  state: jsonb("state").$type<Record<string, unknown>>(),
  archived: boolean("archived").notNull().default(false),
  ...timestamps,
});

/** Live character sheet inside one campaign. */
export const campaignCharacters = pgTable("campaign_characters", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  characterId: uuid("character_id").notNull().references(() => characters.id),
  userId: uuid("user_id").notNull().references(() => users.id),
  level: integer("level").notNull().default(1),
  hp: integer("hp").notNull(),
  hpMax: integer("hp_max").notNull(),
  tempHp: integer("temp_hp").notNull().default(0),
  xp: integer("xp").notNull().default(0),
  gold: integer("gold_cp").notNull().default(0), // stored in copper pieces
  spellSlots: jsonb("spell_slots").$type<Record<string, { max: number; used: number }>>().notNull().default({}),
  conditions: jsonb("conditions").$type<string[]>().notNull().default([]),
  exhaustion: integer("exhaustion").notNull().default(0),
  deathSaves: jsonb("death_saves").$type<{ successes: number; failures: number }>().notNull()
    .default({ successes: 0, failures: 0 }),
  hitDice: jsonb("hit_dice").$type<{ die: number; max: number; used: number }>().notNull(),
  resources: jsonb("resources").$type<Record<string, { max: number; used: number }>>().notNull().default({}),
  position: jsonb("position").$type<{ x: number; y: number } | null>(),
  ...timestamps,
}, (t) => [index("campaign_characters_campaign").on(t.campaignId)]);

export const inventoryItems = pgTable("inventory_items", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  ownerType: text("owner_type").$type<"pc" | "npc" | "location">().notNull(),
  ownerId: uuid("owner_id").notNull(),
  itemRef: text("item_ref"), // SRD key, null for custom items
  name: text("name").notNull(),
  qty: integer("qty").notNull().default(1),
  equipped: boolean("equipped").notNull().default(false),
  attuned: boolean("attuned").notNull().default(false),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  ...timestamps,
}, (t) => [index("inventory_owner").on(t.ownerType, t.ownerId)]);

/* ---------------------------------------------------------------- world */

export const assets = pgTable("assets", {
  id: id(),
  kind: text("kind").$type<"image" | "audio" | "music">().notNull(),
  path: text("path").notNull(),
  sha256: text("sha256").notNull(),
  mime: text("mime").notNull(),
  model: text("model"),
  prompt: text("prompt"),
  seed: integer("seed"),
  refAssetIds: jsonb("ref_asset_ids").$type<string[]>().notNull().default([]),
  width: integer("width"),
  height: integer("height"),
  costUsd: numeric("cost_usd", { precision: 16, scale: 10 }).notNull().default("0"),
  ...timestamps,
}, (t) => [index("assets_sha256").on(t.sha256)]);

/**
 * A location is generated ONCE and is canon afterwards.
 * base_data is never modified; current_state = base_data + world_events applied.
 */
export const locations = pgTable("locations", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  parentLocationId: uuid("parent_location_id"),
  name: text("name").notNull(),
  kind: text("kind").notNull(), // town, tavern, room, clearing, dungeon_level, ...
  canonicalDescription: text("canonical_description").notNull(),
  baseData: jsonb("base_data").$type<Record<string, unknown>>().notNull(),
  currentState: jsonb("current_state").$type<Record<string, unknown>>().notNull(),
  imageAssetId: uuid("image_asset_id").references(() => assets.id),
  discovered: boolean("discovered").notNull().default(true),
  firstVisitedSession: integer("first_visited_session"),
  createdByTurnId: uuid("created_by_turn_id"),
  ...timestamps,
}, (t) => [index("locations_campaign").on(t.campaignId)]);

export const locationConnections = pgTable("location_connections", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  fromLocationId: uuid("from_location_id").notNull().references(() => locations.id, { onDelete: "cascade" }),
  toLocationId: uuid("to_location_id").references(() => locations.id, { onDelete: "cascade" }), // null = unexplored
  label: text("label").notNull(),
  direction: text("direction"),
  kind: text("kind").notNull().default("path"), // door, path, stairs, portal, road
  hidden: boolean("hidden").notNull().default(false),
  state: jsonb("state").$type<Record<string, unknown>>().notNull().default({}),
  ...timestamps,
}, (t) => [index("location_connections_from").on(t.fromLocationId)]);

export const boards = pgTable("boards", {
  id: id(),
  locationId: uuid("location_id").notNull().unique().references(() => locations.id, { onDelete: "cascade" }),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  baseGrid: jsonb("base_grid").$type<Record<string, unknown>>().notNull(),
  currentGrid: jsonb("current_grid").$type<Record<string, unknown>>().notNull(),
  version: integer("version").notNull().default(1),
  ...timestamps,
});

export const npcs = pgTable("npcs", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  appearance: text("appearance").notNull(),
  personality: text("personality").notNull(),
  voiceId: text("voice_id"),
  portraitAssetId: uuid("portrait_asset_id").references(() => assets.id),
  homeLocationId: uuid("home_location_id").references(() => locations.id),
  currentLocationId: uuid("current_location_id").references(() => locations.id),
  attitude: integer("attitude").notNull().default(0), // -5 hostile .. +5 devoted
  isCompanion: boolean("is_companion").notNull().default(false),
  statBlock: jsonb("stat_block").$type<Record<string, unknown>>(),
  alive: boolean("alive").notNull().default(true),
  ...timestamps,
}, (t) => [index("npcs_campaign").on(t.campaignId), index("npcs_location").on(t.currentLocationId)]);

export const npcMemories = pgTable("npc_memories", {
  id: id(),
  npcId: uuid("npc_id").notNull().references(() => npcs.id, { onDelete: "cascade" }),
  text: text("text").notNull(),
  turnId: uuid("turn_id"),
  importance: integer("importance").notNull().default(1),
  ...timestamps,
});

/** THE change log. Append-only. Every change to the world is a row here, with a reason. */
export const worldEvents = pgTable("world_events", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  sessionNo: integer("session_no").notNull(),
  turnId: uuid("turn_id"),
  entityType: text("entity_type").notNull(), // location | board | npc | connection | item
  entityId: uuid("entity_id").notNull(),
  eventType: text("event_type").notNull(),   // object_state, npc_moved, destroyed, ...
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  reason: text("reason").notNull(),
  source: text("source").$type<"story" | "world_tick" | "manual">().notNull().default("story"),
  appliedAt: timestamp("applied_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("world_events_entity").on(t.entityType, t.entityId), index("world_events_campaign").on(t.campaignId)]);

/* ------------------------------------------------------------- gameplay */

export const turns = pgTable("turns", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  sessionId: uuid("session_id").references(() => gameSessions.id),
  actorUserId: uuid("actor_user_id").references(() => users.id),
  actorCharacterId: uuid("actor_character_id").references(() => campaignCharacters.id),
  speakerNpcId: uuid("speaker_npc_id").references(() => npcs.id),
  kind: text("kind").$type<"player" | "dm" | "system" | "ooc">().notNull(),
  content: text("content").notNull(),
  stateDelta: jsonb("state_delta").$type<Record<string, unknown>>(),
  mood: text("mood"),
  locationId: uuid("location_id").references(() => locations.id),
  ...timestamps,
}, (t) => [index("turns_campaign_created").on(t.campaignId, t.createdAt)]);

export const rolls = pgTable("rolls", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  turnId: uuid("turn_id").references(() => turns.id, { onDelete: "cascade" }),
  rollerType: text("roller_type").$type<"pc" | "npc" | "monster">().notNull(),
  rollerId: uuid("roller_id"),
  kind: text("kind").notNull(), // check | save | attack | damage | initiative | death_save | raw
  label: text("label").notNull(),
  formula: text("formula").notNull(),
  dice: jsonb("dice").$type<number[]>().notNull(),
  modifier: integer("modifier").notNull().default(0),
  total: integer("total").notNull(),
  dc: integer("dc"),
  success: boolean("success"),
  advantage: text("advantage").$type<"none" | "advantage" | "disadvantage">().notNull().default("none"),
  ...timestamps,
});

export const encounters = pgTable("encounters", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  locationId: uuid("location_id").references(() => locations.id),
  status: text("status").$type<"active" | "won" | "fled" | "lost">().notNull().default("active"),
  round: integer("round").notNull().default(1),
  turnIndex: integer("turn_index").notNull().default(0),
  ...timestamps,
});

export const combatants = pgTable("combatants", {
  id: id(),
  encounterId: uuid("encounter_id").notNull().references(() => encounters.id, { onDelete: "cascade" }),
  entityType: text("entity_type").$type<"pc" | "npc" | "monster">().notNull(),
  entityId: uuid("entity_id"),
  name: text("name").notNull(),
  team: text("team").$type<"party" | "enemy" | "neutral">().notNull(),
  initiative: integer("initiative").notNull(),
  hp: integer("hp").notNull(),
  hpMax: integer("hp_max").notNull(),
  ac: integer("ac").notNull(),
  conditions: jsonb("conditions").$type<string[]>().notNull().default([]),
  position: jsonb("position").$type<{ x: number; y: number } | null>(),
  statBlock: jsonb("stat_block").$type<Record<string, unknown>>(),
  ...timestamps,
});

export const monstersSrd = pgTable("monsters_srd", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  cr: real("cr").notNull(),
  statBlock: jsonb("stat_block").$type<Record<string, unknown>>().notNull(),
});

/* ------------------------------------------------------ journal/memory */

export const quests = pgTable("quests", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  /** "available": a side job the hero can take somewhere in the world (not accepted yet) */
  status: text("status").$type<"available" | "active" | "completed" | "failed" | "abandoned">().notNull().default("active"),
  isCurrentObjective: boolean("is_current_objective").notNull().default(false),
  giverNpcId: uuid("giver_npc_id").references(() => npcs.id),
  /** side jobs: where the job is offered, who offers it, what it pays */
  locationId: uuid("location_id").references(() => locations.id, { onDelete: "set null" }),
  giver: text("giver"),
  reward: text("reward"),
  ...timestamps,
});

export const questUpdates = pgTable("quest_updates", {
  id: id(),
  questId: uuid("quest_id").notNull().references(() => quests.id, { onDelete: "cascade" }),
  turnId: uuid("turn_id"),
  note: text("note").notNull(),
  status: text("status"),
  ...timestamps,
});

/** Decisions, promises, debts, secrets, relationships, lore. */
export const facts = pgTable("facts", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  kind: text("kind").$type<"decision" | "promise" | "debt" | "secret" | "relationship" | "lore" | "lead">().notNull(),
  text: text("text").notNull(),
  subjectRefs: jsonb("subject_refs").$type<{ type: string; id: string }[]>().notNull().default([]),
  resolved: boolean("resolved").notNull().default(false),
  turnId: uuid("turn_id"),
  ...timestamps,
}, (t) => [index("facts_campaign").on(t.campaignId)]);

export const memoryChunks = pgTable("memory_chunks", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  sourceType: text("source_type").notNull(), // turn | summary | fact | npc
  sourceId: uuid("source_id"),
  text: text("text").notNull(),
  embedding: vector("embedding", { dimensions: 384 }),
  importance: integer("importance").notNull().default(1),
  sessionNo: integer("session_no"),
  ...timestamps,
}, (t) => [
  index("memory_chunks_campaign").on(t.campaignId),
  index("memory_chunks_embedding").using("hnsw", t.embedding.op("vector_cosine_ops")),
]);

export const journalEntries = pgTable("journal_entries", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  sessionNo: integer("session_no").notNull(),
  kind: text("kind").$type<"milestone" | "recap" | "note">().notNull(),
  text: text("text").notNull(),
  ...timestamps,
});

/* -------------------------------------------------------- costs & audio */

export const aiCalls = pgTable("ai_calls", {
  id: id(),
  campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  task: text("task").notNull(),
  model: text("model").notNull(),
  provider: text("provider"),
  generationId: text("generation_id"),
  promptTokens: integer("prompt_tokens").notNull().default(0),
  completionTokens: integer("completion_tokens").notNull().default(0),
  costUsd: numeric("cost_usd", { precision: 16, scale: 10 }).notNull().default("0"),
  latencyMs: integer("latency_ms"),
  status: text("status").$type<"ok" | "error" | "fallback">().notNull(),
  error: text("error"),
  ...timestamps,
}, (t) => [index("ai_calls_created").on(t.createdAt), index("ai_calls_campaign").on(t.campaignId)]);

export const ttsCache = pgTable("tts_cache", {
  hash: text("hash").primaryKey(), // sha256(text + voice + speed + engine)
  assetId: uuid("asset_id").notNull().references(() => assets.id, { onDelete: "cascade" }),
  ...timestamps,
});

/* ------------------------------------------------------ hall of deeds */

export const achievements = pgTable("achievements", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  icon: text("icon"),
});

export const userAchievements = pgTable("user_achievements", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  achievementKey: text("achievement_key").notNull().references(() => achievements.key),
  campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  unlockedAt: timestamp("unlocked_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.achievementKey] })]);

export const userStats = pgTable("user_stats", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  key: text("key").notNull(), // turns_taken, npcs_met, monsters_slain, ...
  value: integer("value").notNull().default(0),
}, (t) => [primaryKey({ columns: [t.userId, t.key] })]);

export const playDays = pgTable("play_days", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  day: date("day").notNull(),
}, (t) => [primaryKey({ columns: [t.userId, t.day] })]);
