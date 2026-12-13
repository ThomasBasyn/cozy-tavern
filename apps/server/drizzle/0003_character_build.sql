ALTER TABLE "characters" ADD COLUMN "build" jsonb;--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "complete" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "summary" text DEFAULT '' NOT NULL;