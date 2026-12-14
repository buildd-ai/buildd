ALTER TABLE "voyage_usage_daily" ADD COLUMN "embedding_provider" text DEFAULT '';--> statement-breakpoint
ALTER TABLE "voyage_usage_daily" ADD COLUMN "vectors" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "voyage_usage_daily" ADD COLUMN "estimated_tokens" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "voyage_usage_daily" DROP CONSTRAINT "voyage_usage_daily_pkey";--> statement-breakpoint
ALTER TABLE "voyage_usage_daily" ADD PRIMARY KEY ("day","team_id","kind","model","corpus","caller","key_source","embedding_provider");