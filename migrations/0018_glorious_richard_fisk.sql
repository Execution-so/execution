CREATE TYPE "public"."user_kind" AS ENUM('person', 'agent');--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "kind" "user_kind" DEFAULT 'person' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_api_keys" ADD COLUMN "agent_user_id" varchar(36);--> statement-breakpoint
ALTER TABLE "workspace_api_keys" ADD CONSTRAINT "workspace_api_keys_agent_user_id_users_id_fk" FOREIGN KEY ("agent_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_api_keys_agent_user_idx" ON "workspace_api_keys" USING btree ("agent_user_id");