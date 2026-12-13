ALTER TABLE "campaigns" ADD COLUMN "world_notes" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "summarized_turns" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "scene" jsonb DEFAULT '{"foes":[]}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "model_configs" ADD COLUMN "reasoning" text;--> statement-breakpoint
UPDATE "model_configs" SET "reasoning" = 'off' WHERE "task" IN ('dm', 'state', 'summary') AND "reasoning" IS NULL;--> statement-breakpoint
UPDATE "model_configs" SET "reasoning" = 'low' WHERE "task" = 'location' AND "reasoning" IS NULL;
