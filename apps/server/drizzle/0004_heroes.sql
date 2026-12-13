ALTER TABLE "characters" ADD COLUMN "kind" text DEFAULT 'template' NOT NULL;--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "template_id" uuid;--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "state" jsonb;--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "archived" boolean DEFAULT false NOT NULL;