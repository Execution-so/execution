ALTER TYPE "public"."notification_type" ADD VALUE 'friday_digest';--> statement-breakpoint
CREATE TABLE "friday_digest_sends" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"week_of" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "friday_digest_sends_workspace_week_unique" UNIQUE("workspace_id","week_of")
);
--> statement-breakpoint
ALTER TABLE "friday_digest_sends" ADD CONSTRAINT "friday_digest_sends_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;