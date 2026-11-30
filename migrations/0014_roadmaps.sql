CREATE TYPE "public"."roadmap_view_type" AS ENUM('timeline', 'kanban', 'now_next_later');--> statement-breakpoint
CREATE TABLE "roadmaps" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"name" varchar(120) NOT NULL,
	"view_type" "roadmap_view_type" DEFAULT 'timeline' NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_built_in" boolean DEFAULT false NOT NULL,
	"created_by_user_id" varchar(36),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "roadmaps" ADD CONSTRAINT "roadmaps_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roadmaps" ADD CONSTRAINT "roadmaps_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "roadmaps_workspace_idx" ON "roadmaps" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "roadmaps_one_built_in" ON "roadmaps" USING btree ("workspace_id") WHERE is_built_in;