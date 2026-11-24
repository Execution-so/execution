CREATE TYPE "public"."integration_catalog_health_issue" AS ENUM('recipe_degraded', 'slug_collision', 'slug_unresolved');--> statement-breakpoint
ALTER TABLE "integration_catalog" ADD COLUMN "health_issue" "integration_catalog_health_issue";--> statement-breakpoint
ALTER TABLE "integration_catalog" ADD COLUMN "health_reason" varchar(500);--> statement-breakpoint
ALTER TABLE "integration_catalog" ADD COLUMN "health_since" timestamp with time zone;