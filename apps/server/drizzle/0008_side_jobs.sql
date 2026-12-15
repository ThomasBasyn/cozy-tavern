ALTER TABLE "quests" ADD COLUMN "location_id" uuid;--> statement-breakpoint
ALTER TABLE "quests" ADD COLUMN "giver" text;--> statement-breakpoint
ALTER TABLE "quests" ADD COLUMN "reward" text;--> statement-breakpoint
ALTER TABLE "quests" ADD CONSTRAINT "quests_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE set null ON UPDATE no action;