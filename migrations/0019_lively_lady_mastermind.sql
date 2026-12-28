ALTER TABLE "workspaces" ADD COLUMN "stripe_subscription_id" varchar(255);--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "stripe_subscription_status" varchar(32);--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "stripe_cancel_at" timestamp with time zone;