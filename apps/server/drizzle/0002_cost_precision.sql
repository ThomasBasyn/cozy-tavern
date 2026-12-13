ALTER TABLE "ai_calls" ALTER COLUMN "cost_usd" SET DATA TYPE numeric(16, 10);--> statement-breakpoint
ALTER TABLE "ai_calls" ALTER COLUMN "cost_usd" SET DEFAULT '0';--> statement-breakpoint
ALTER TABLE "assets" ALTER COLUMN "cost_usd" SET DATA TYPE numeric(16, 10);--> statement-breakpoint
ALTER TABLE "assets" ALTER COLUMN "cost_usd" SET DEFAULT '0';