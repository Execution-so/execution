CREATE TYPE "public"."watch_action" AS ENUM('notify', 'notify_and_slack_dm');--> statement-breakpoint
CREATE TYPE "public"."watch_rule_status" AS ENUM('active', 'paused');--> statement-breakpoint
CREATE TYPE "public"."watch_trigger" AS ENUM('kr_no_checkin', 'kr_at_risk', 'initiative_blocked');--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'watch_rule_fired';--> statement-breakpoint
CREATE TABLE "watch_rule_firings" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" varchar(36) NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"entity_id" varchar(36) NOT NULL,
	"agent_action_id" varchar(36),
	"fired_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "watch_rule_firings_rule_entity" UNIQUE("rule_id","entity_id")
);
--> statement-breakpoint
CREATE TABLE "watch_rules" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"created_by_user_id" varchar(36),
	"trigger" "watch_trigger" NOT NULL,
	"key_result_id" varchar(36),
	"initiative_id" varchar(36),
	"plan_id" varchar(36),
	"threshold_days" integer,
	"action" "watch_action" DEFAULT 'notify' NOT NULL,
	"status" "watch_rule_status" DEFAULT 'active' NOT NULL,
	"last_fired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "watch_rules_identity" UNIQUE NULLS NOT DISTINCT("workspace_id","trigger","key_result_id","initiative_id","plan_id","threshold_days","action"),
	CONSTRAINT "watch_rules_one_target" CHECK (num_nonnulls("watch_rules"."key_result_id", "watch_rules"."initiative_id", "watch_rules"."plan_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "watch_rule_firings" ADD CONSTRAINT "watch_rule_firings_rule_id_watch_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."watch_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watch_rule_firings" ADD CONSTRAINT "watch_rule_firings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watch_rule_firings" ADD CONSTRAINT "watch_rule_firings_agent_action_id_agent_actions_id_fk" FOREIGN KEY ("agent_action_id") REFERENCES "public"."agent_actions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watch_rules" ADD CONSTRAINT "watch_rules_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watch_rules" ADD CONSTRAINT "watch_rules_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watch_rules" ADD CONSTRAINT "watch_rules_key_result_id_key_results_id_fk" FOREIGN KEY ("key_result_id") REFERENCES "public"."key_results"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watch_rules" ADD CONSTRAINT "watch_rules_initiative_id_initiatives_id_fk" FOREIGN KEY ("initiative_id") REFERENCES "public"."initiatives"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watch_rules" ADD CONSTRAINT "watch_rules_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "watch_rules_workspace_idx" ON "watch_rules" USING btree ("workspace_id");