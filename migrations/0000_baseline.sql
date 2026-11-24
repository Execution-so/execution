CREATE TYPE "public"."agent_action_status" AS ENUM('proposed', 'approved', 'executing', 'completed', 'failed', 'rejected', 'expired');--> statement-breakpoint
CREATE TYPE "public"."agent_action_type" AS ENUM('jira_create_issues', 'linear_create_issues', 'clickup_create_tasks', 'slack_send_message', 'slack_send_dm', 'auto_checkin', 'composio_execute', 'pace_call');--> statement-breakpoint
CREATE TYPE "public"."ai_model" AS ENUM('claude-haiku', 'claude-sonnet', 'interface', 'engine');--> statement-breakpoint
CREATE TYPE "public"."alignment_alert_severity" AS ENUM('high', 'medium', 'low');--> statement-breakpoint
CREATE TYPE "public"."alignment_alert_status" AS ENUM('active', 'acknowledged', 'resolved', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."beta_application_status" AS ENUM('pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."budget_bucket" AS ENUM('chat', 'background');--> statement-breakpoint
CREATE TYPE "public"."document_freshness" AS ENUM('evergreen', 'point_in_time');--> statement-breakpoint
CREATE TYPE "public"."document_processing_status" AS ENUM('pending', 'processing', 'completed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."document_type" AS ENUM('strategy', 'product_brief', 'research', 'competitive', 'retrospective', 'financial', 'board_deck', 'other');--> statement-breakpoint
CREATE TYPE "public"."document_visibility" AS ENUM('workspace', 'private');--> statement-breakpoint
CREATE TYPE "public"."drift_finding_status" AS ENUM('new', 'acknowledged', 'snoozed', 'resolved', 'accepted');--> statement-breakpoint
CREATE TYPE "public"."drift_severity" AS ENUM('low', 'medium', 'high');--> statement-breakpoint
CREATE TYPE "public"."drift_signal_type" AS ENUM('goal', 'focus', 'execution', 'momentum', 'composite', 'customer_signal');--> statement-breakpoint
CREATE TYPE "public"."feedback_status" AS ENUM('new', 'reviewed', 'responded', 'resolved');--> statement-breakpoint
CREATE TYPE "public"."github_mapping_source" AS ENUM('manual', 'ai_inferred');--> statement-breakpoint
CREATE TYPE "public"."github_mapping_status" AS ENUM('proposed', 'active', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."initiative_status" AS ENUM('not_started', 'in_progress', 'blocked', 'completed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."insight_severity" AS ENUM('low', 'medium', 'high');--> statement-breakpoint
CREATE TYPE "public"."insight_type" AS ENUM('blocker', 'risk', 'velocity_change', 'reminder', 'recommendation');--> statement-breakpoint
CREATE TYPE "public"."integration_catalog_status" AS ENUM('supported_now', 'surface_integration', 'request_access', 'coming_soon');--> statement-breakpoint
CREATE TYPE "public"."integration_category" AS ENUM('productivity', 'communication', 'crm', 'engineering', 'analytics', 'design', 'finance', 'hr', 'other');--> statement-breakpoint
CREATE TYPE "public"."integration_status" AS ENUM('active', 'error', 'disconnected');--> statement-breakpoint
CREATE TYPE "public"."integration_substrate" AS ENUM('native', 'mcp', 'composio', 'pipedream');--> statement-breakpoint
CREATE TYPE "public"."integration_type" AS ENUM('jira', 'linear', 'clickup', 'slack');--> statement-breakpoint
CREATE TYPE "public"."knowledge_scope_kind" AS ENUM('workspace', 'user');--> statement-breakpoint
CREATE TYPE "public"."knowledge_source" AS ENUM('oauth_probe', 'pace_learned', 'user_taught');--> statement-breakpoint
CREATE TYPE "public"."kr_relationship_type" AS ENUM('parent', 'dependency', 'related');--> statement-breakpoint
CREATE TYPE "public"."kr_status" AS ENUM('not_started', 'on_track', 'at_risk', 'behind', 'achieved');--> statement-breakpoint
CREATE TYPE "public"."memory_decay_policy" AS ENUM('never', 'days_30', 'days_90', 'days_180');--> statement-breakpoint
CREATE TYPE "public"."memory_kind" AS ENUM('fact', 'observation', 'decision', 'preference');--> statement-breakpoint
CREATE TYPE "public"."memory_scope_kind" AS ENUM('workspace', 'team', 'initiative', 'kr', 'user');--> statement-breakpoint
CREATE TYPE "public"."memory_source" AS ENUM('user_explicit', 'pace_noted');--> statement-breakpoint
CREATE TYPE "public"."memory_status" AS ENUM('proposed', 'confirmed', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."notification_type" AS ENUM('mention', 'assignment', 'comment', 'checkin_reminder', 'initiative_overdue', 'initiative_blocked', 'initiative_assigned', 'kr_at_risk', 'pulse_insight', 'pulse_urgent', 'billing', 'invitation', 'agent_action_proposed', 'agent_action_completed', 'agent_action_failed', 'token_budget_warning', 'token_budget_exhausted');--> statement-breakpoint
CREATE TYPE "public"."pace_citation_source" AS ENUM('drift_findings', 'key_results', 'initiatives', 'kr_checkins', 'plans', 'objectives', 'audit_logs', 'jira_issue', 'linear_issue', 'clickup_task', 'slack_channel', 'documents', 'github_pr', 'github_commit');--> statement-breakpoint
CREATE TYPE "public"."pace_narrative_surface" AS ENUM('dashboard', 'team-dashboard', 'plan-detail', 'drift-finding', 'kr-detail');--> statement-breakpoint
CREATE TYPE "public"."pace_task_kind" AS ENUM('nightly_narrative', 'nightly_cycle');--> statement-breakpoint
CREATE TYPE "public"."pace_task_status" AS ENUM('running', 'completed', 'skipped', 'failed');--> statement-breakpoint
CREATE TYPE "public"."plan_status" AS ENUM('draft', 'active', 'at_risk', 'on_track', 'completed', 'archived');--> statement-breakpoint
CREATE TYPE "public"."plan_visibility" AS ENUM('public', 'private');--> statement-breakpoint
CREATE TYPE "public"."prediction_confidence" AS ENUM('high', 'medium', 'low');--> statement-breakpoint
CREATE TYPE "public"."pulse_message_role" AS ENUM('user', 'assistant', 'system');--> statement-breakpoint
CREATE TYPE "public"."read_gap_data_type" AS ENUM('metric', 'document', 'activity');--> statement-breakpoint
CREATE TYPE "public"."read_gap_reason" AS ENUM('auth', 'scope', 'not_found', 'ambiguous', 'unsupported', 'execution_error', 'timeout', 'wrong_value');--> statement-breakpoint
CREATE TYPE "public"."room_participant_role" AS ENUM('facilitator', 'participant', 'observer');--> statement-breakpoint
CREATE TYPE "public"."signal_link_status" AS ENUM('confirmed', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."signal_link_type" AS ENUM('feeds_value', 'correlates');--> statement-breakpoint
CREATE TYPE "public"."simulation_status" AS ENUM('pending', 'running', 'completed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."strategic_decision_impact" AS ENUM('high', 'medium', 'low');--> statement-breakpoint
CREATE TYPE "public"."strategic_decision_status" AS ENUM('proposed', 'accepted', 'rejected', 'deferred');--> statement-breakpoint
CREATE TYPE "public"."strategy_event_type" AS ENUM('okr_created', 'okr_modified', 'okr_achieved', 'okr_missed', 'okr_abandoned', 'initiative_created', 'initiative_completed', 'initiative_blocked', 'initiative_cancelled', 'initiative_unblocked', 'checkin_submitted', 'checkin_missed', 'plan_created', 'plan_completed', 'plan_archived', 'alignment_created', 'alignment_removed', 'team_created', 'team_modified', 'velocity_snapshot', 'document_uploaded', 'document_processed', 'alignment_alert_raised', 'decision_made', 'room_created', 'room_completed', 'control_plane_query', 'commit_pushed', 'pr_opened', 'pr_merged', 'deployment_completed', 'release_published');--> statement-breakpoint
CREATE TYPE "public"."strategy_pattern_type" AS ENUM('velocity_trend', 'okr_achievement_rate', 'estimation_accuracy', 'initiative_completion_rate', 'blocker_pattern', 'checkin_compliance', 'strategy_change_velocity', 'strategic_drift');--> statement-breakpoint
CREATE TYPE "public"."strategy_room_status" AS ENUM('active', 'completed', 'archived');--> statement-breakpoint
CREATE TYPE "public"."strategy_room_type" AS ENUM('quarterly_planning', 'initiative_prioritization', 'retrospective', 'ad_hoc');--> statement-breakpoint
CREATE TYPE "public"."subscription_tier" AS ENUM('free', 'pro', 'pro_plus', 'enterprise');--> statement-breakpoint
CREATE TYPE "public"."team_role" AS ENUM('lead', 'editor', 'viewer');--> statement-breakpoint
CREATE TYPE "public"."tracked_metric_status" AS ENUM('active', 'paused');--> statement-breakpoint
CREATE TYPE "public"."user_status" AS ENUM('pending', 'active', 'suspended', 'deleted');--> statement-breakpoint
CREATE TYPE "public"."workspace_role" AS ENUM('owner', 'admin', 'editor', 'viewer');--> statement-breakpoint
CREATE TABLE "agent_actions" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"initiated_by_user_id" varchar(36) NOT NULL,
	"approved_by_user_id" varchar(36),
	"conversation_id" varchar(36),
	"message_id" varchar(36),
	"action_type" "agent_action_type" NOT NULL,
	"status" "agent_action_status" DEFAULT 'proposed' NOT NULL,
	"action_payload" jsonb NOT NULL,
	"execution_result" jsonb,
	"error_message" text,
	"linked_initiative_id" varchar(36),
	"linked_key_result_id" varchar(36),
	"linked_drift_finding_id" varchar(36),
	"proposed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_at" timestamp with time zone,
	"rejected_by_user_id" varchar(36),
	"rejected_at" timestamp with time zone,
	"executed_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_request_logs" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"model" "ai_model" NOT NULL,
	"model_id" varchar(64),
	"request_type" varchar(100),
	"prompt_tokens" integer,
	"completion_tokens" integer,
	"total_tokens" integer,
	"weighted_tokens" integer,
	"cost_usd" numeric(10, 6),
	"iterations" integer,
	"tool_calls" jsonb,
	"total_duration_ms" integer,
	"budget_bucket" "budget_bucket" DEFAULT 'chat' NOT NULL,
	"parent_task_id" varchar(36),
	"parent_message_id" varchar(36),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "alert_digest_watermarks" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"notification_type" "notification_type" NOT NULL,
	"last_sent_at" timestamp with time zone NOT NULL,
	CONSTRAINT "alert_digest_watermark_unique" UNIQUE("user_id","workspace_id","notification_type")
);
--> statement-breakpoint
CREATE TABLE "alignment_reports" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"source_document_id" varchar(36),
	"related_document_id" varchar(36),
	"team_a_id" varchar(36),
	"team_b_id" varchar(36),
	"alert_type" varchar(100) NOT NULL,
	"severity" "alignment_alert_severity" DEFAULT 'medium' NOT NULL,
	"status" "alignment_alert_status" DEFAULT 'active' NOT NULL,
	"title" varchar(500) NOT NULL,
	"description" text,
	"recommendation" text,
	"resolved_by_user_id" varchar(36),
	"resolved_at" timestamp with time zone,
	"resolution_notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36),
	"user_id" varchar(36),
	"action" varchar(100) NOT NULL,
	"entity_type" varchar(50),
	"entity_id" varchar(36),
	"metadata" jsonb,
	"ip_address" varchar(45),
	"actor_kind" varchar(16),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "beta_applications" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" varchar(255) NOT NULL,
	"company_name" varchar(255) NOT NULL,
	"job_title" varchar(255),
	"team_size" varchar(50),
	"status" "beta_application_status" DEFAULT 'pending' NOT NULL,
	"reviewed_by_user_id" varchar(36),
	"reviewed_at" timestamp with time zone,
	"admin_notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "beta_feedback" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"rating" integer,
	"feedback_text" text NOT NULL,
	"allow_followup" boolean DEFAULT false,
	"status" "feedback_status" DEFAULT 'new' NOT NULL,
	"admin_response" text,
	"responded_by_user_id" varchar(36),
	"responded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "capacity_forecasts" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"team_id" varchar(36),
	"forecast_period_start" date NOT NULL,
	"forecast_period_end" date NOT NULL,
	"slack_capacity_percent" numeric(5, 2),
	"active_initiative_load" integer,
	"predicted_slips" jsonb,
	"recommendations" jsonb,
	"data" jsonb,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "consumed_stream_jtis" (
	"jti" varchar(36) PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dashboard_metric_snapshots" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"snapshot_date" date NOT NULL,
	"drift_score_avg" integer,
	"velocity_blockers_count" integer DEFAULT 0 NOT NULL,
	"on_track_krs_count" integer DEFAULT 0 NOT NULL,
	"shipped_this_week_count" integer DEFAULT 0 NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dashboard_metric_snapshot_unique" UNIQUE("workspace_id","snapshot_date")
);
--> statement-breakpoint
CREATE TABLE "document_insights" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" varchar(36) NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"summary" text,
	"themes" jsonb,
	"goals" jsonb,
	"decisions" jsonb,
	"risks" jsonb,
	"dependencies" jsonb,
	"metrics" jsonb,
	"key_quotes" jsonb,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"team_id" varchar(36),
	"visibility" "document_visibility" DEFAULT 'workspace' NOT NULL,
	"uploaded_by_user_id" varchar(36) NOT NULL,
	"title" varchar(500) NOT NULL,
	"file_name" varchar(500) NOT NULL,
	"file_type" varchar(50) NOT NULL,
	"file_size_bytes" integer NOT NULL,
	"storage_path" varchar(1000) NOT NULL,
	"source_url" varchar(1000),
	"document_type" "document_type" DEFAULT 'other',
	"freshness" "document_freshness" DEFAULT 'point_in_time',
	"processing_status" "document_processing_status" DEFAULT 'pending' NOT NULL,
	"processed_at" timestamp with time zone,
	"processing_error" text,
	"extracted_text_length" integer,
	"processing_tokens_used" integer,
	"is_deleted" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "drift_findings" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"initiative_id" varchar(36),
	"objective_id" varchar(36),
	"key_result_id" varchar(36),
	"signal_type" "drift_signal_type" DEFAULT 'composite' NOT NULL,
	"drift_score" numeric(5, 2) NOT NULL,
	"severity" "drift_severity" NOT NULL,
	"signal_breakdown" jsonb NOT NULL,
	"signal_agreement_count" integer DEFAULT 0 NOT NULL,
	"claim" text NOT NULL,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"suggested_action" text,
	"status" "drift_finding_status" DEFAULT 'new' NOT NULL,
	"snoozed_until" timestamp with time zone,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "github_installations" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"installation_id" varchar(64) NOT NULL,
	"account_login" varchar(255) NOT NULL,
	"account_type" varchar(32) NOT NULL,
	"installed_by_user_id" varchar(36),
	"encrypted_token" text,
	"token_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_installations_installation_id_unique" UNIQUE("installation_id")
);
--> statement-breakpoint
CREATE TABLE "initiative_assignees" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"initiative_id" varchar(36) NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"assigned_by" varchar(36),
	CONSTRAINT "initiative_assignee_unique" UNIQUE("initiative_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "initiative_comment_mentions" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"comment_id" varchar(36) NOT NULL,
	"mentioned_user_id" varchar(36) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "initiative_comment_reactions" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"comment_id" varchar(36) NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"emoji" varchar(10) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comment_reaction_unique" UNIQUE("comment_id","user_id","emoji")
);
--> statement-breakpoint
CREATE TABLE "initiative_comments" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"initiative_id" varchar(36) NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"parent_comment_id" varchar(36),
	"content" text NOT NULL,
	"is_deleted" boolean DEFAULT false,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "initiative_dependencies" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"from_initiative_id" varchar(36) NOT NULL,
	"to_initiative_id" varchar(36) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "initiative_github_mappings" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"initiative_id" varchar(36) NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"installation_id" varchar(64) NOT NULL,
	"repo_full_name" varchar(255) NOT NULL,
	"branch_pattern" varchar(255),
	"path_pattern" varchar(255),
	"mapping_source" "github_mapping_source" DEFAULT 'manual' NOT NULL,
	"status" "github_mapping_status" DEFAULT 'active' NOT NULL,
	"confidence" numeric(3, 2),
	"proposed_by_user_id" varchar(36),
	"accepted_by_user_id" varchar(36),
	"sample_evidence" jsonb DEFAULT '[]'::jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "initiative_kr_links" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"initiative_id" varchar(36) NOT NULL,
	"key_result_id" varchar(36) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "initiative_kr_link_unique" UNIQUE("initiative_id","key_result_id")
);
--> statement-breakpoint
CREATE TABLE "initiative_tags" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"initiative_id" varchar(36) NOT NULL,
	"tag_name" varchar(100) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "initiatives" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"team_id" varchar(36) NOT NULL,
	"title" varchar(255) NOT NULL,
	"description" text,
	"owner_id" varchar(36) NOT NULL,
	"status" "initiative_status" DEFAULT 'not_started' NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"progress_percentage" numeric(5, 2) DEFAULT '0',
	"blocker_reason" text,
	"external_link" varchar(500),
	"external_integration_type" "integration_type",
	"external_integration_id" varchar(255),
	"external_last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "integration_catalog" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"catalog_key" varchar(50) NOT NULL,
	"substrate" "integration_substrate" NOT NULL,
	"display_name" varchar(100) NOT NULL,
	"logo_url" varchar(500),
	"category" "integration_category" NOT NULL,
	"status" "integration_catalog_status" DEFAULT 'request_access' NOT NULL,
	"oauth_scopes_required" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"supported_actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"composio_auth_config_id" varchar(50),
	"capability_blurb" varchar(280),
	"notes" text,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"actions_derived_at" timestamp with time zone,
	CONSTRAINT "integration_catalog_catalog_key_unique" UNIQUE("catalog_key")
);
--> statement-breakpoint
CREATE TABLE "integration_sync_logs" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"integration_id" varchar(36) NOT NULL,
	"sync_started_at" timestamp with time zone NOT NULL,
	"sync_completed_at" timestamp with time zone,
	"status" varchar(50),
	"entities_synced" integer DEFAULT 0,
	"errors" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "integrations" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"integration_type" varchar(50) NOT NULL,
	"integration_name" varchar(255),
	"credentials" jsonb NOT NULL,
	"configuration" jsonb,
	"status" "integration_status" DEFAULT 'active' NOT NULL,
	"last_synced_at" timestamp with time zone,
	"last_refresh_at" timestamp with time zone,
	"refresh_state" jsonb DEFAULT '{}'::jsonb,
	"substrate" "integration_substrate" DEFAULT 'native' NOT NULL,
	"composio_connected_account_id" varchar(100),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_workspace_type_unique" UNIQUE("workspace_id","integration_type")
);
--> statement-breakpoint
CREATE TABLE "key_results" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"objective_id" varchar(36) NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"owner_id" varchar(36) NOT NULL,
	"unit" varchar(50),
	"baseline" numeric(18, 2),
	"target" numeric(18, 2),
	"current_value" numeric(18, 2),
	"progress_percentage" numeric(5, 2) DEFAULT '0',
	"status" "kr_status" DEFAULT 'not_started' NOT NULL,
	"weight" numeric(3, 2) DEFAULT '1.0',
	"measurement_frequency" varchar(20) DEFAULT 'weekly',
	"data_source" varchar(50) DEFAULT 'manual',
	"order_index" integer DEFAULT 0,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kr_checkins" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key_result_id" varchar(36) NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"previous_value" numeric(18, 2),
	"new_value" numeric(18, 2) NOT NULL,
	"confidence" varchar(20),
	"status" "kr_status",
	"comment" text,
	"is_automated" boolean DEFAULT false,
	"visibility" varchar(20) DEFAULT 'public',
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kr_predictions" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"key_result_id" varchar(36) NOT NULL,
	"achievement_probability" integer NOT NULL,
	"confidence" "prediction_confidence" NOT NULL,
	"factors" jsonb NOT NULL,
	"recommendation" text,
	"predicted_final_value" numeric(20, 4),
	"predicted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kr_relationships" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kr_id" varchar(36) NOT NULL,
	"related_kr_id" varchar(36) NOT NULL,
	"relationship_type" "kr_relationship_type" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kr_relationship_unique" UNIQUE("kr_id","related_kr_id","relationship_type")
);
--> statement-breakpoint
CREATE TABLE "magic_links" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" varchar(255) NOT NULL,
	"token" text NOT NULL,
	"purpose" varchar(50) DEFAULT 'login' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "magic_links_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "notification_preferences" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"notification_type" "notification_type" NOT NULL,
	"email_enabled" boolean DEFAULT true,
	"in_app_enabled" boolean DEFAULT true,
	"frequency" varchar(50) DEFAULT 'realtime',
	CONSTRAINT "notification_pref_unique" UNIQUE("user_id","notification_type")
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"type" "notification_type" NOT NULL,
	"title" varchar(255) NOT NULL,
	"message" text,
	"related_entity_type" varchar(50),
	"related_entity_id" varchar(36),
	"is_read" boolean DEFAULT false,
	"email_sent_at" timestamp with time zone,
	"email_message_id" varchar(255),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "objectives" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plan_id" varchar(36) NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"owner_id" varchar(36),
	"order_index" integer DEFAULT 0,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pace_narratives" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"user_id" varchar(36),
	"surface" "pace_narrative_surface" NOT NULL,
	"surface_entity_id" varchar(36),
	"payload" jsonb NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	"stale_after" timestamp with time zone NOT NULL,
	"model_used" varchar(32),
	"token_count" integer
);
--> statement-breakpoint
CREATE TABLE "pace_tag_audit_exports" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"format" varchar(16) DEFAULT 'json' NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"download_url" text,
	"expires_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "pace_task_traces" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"kind" "pace_task_kind" NOT NULL,
	"status" "pace_task_status" DEFAULT 'running' NOT NULL,
	"skip_reason" text,
	"token_cap" integer NOT NULL,
	"weighted_tokens" integer DEFAULT 0 NOT NULL,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "plan_members" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plan_id" varchar(36) NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"role" varchar(50) DEFAULT 'editor',
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_member_unique" UNIQUE("plan_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "plans" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"parent_plan_id" varchar(36),
	"team_id" varchar(36),
	"name" varchar(255) NOT NULL,
	"description" text,
	"owner_id" varchar(36) NOT NULL,
	"time_period_start" date NOT NULL,
	"time_period_end" date NOT NULL,
	"status" "plan_status" DEFAULT 'draft' NOT NULL,
	"visibility" "plan_visibility" DEFAULT 'public' NOT NULL,
	"progress_percentage" numeric(5, 2) DEFAULT '0',
	"order_index" integer DEFAULT 0,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pulse_conversations" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"phase" varchar(50) DEFAULT 'chat',
	"title" varchar(255),
	"strategy_room_id" varchar(36),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pulse_embeddings" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"content_type" varchar(50) NOT NULL,
	"content_id" varchar(36) NOT NULL,
	"content_text" text NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pulse_insights" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"insight_type" "insight_type" NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"severity" "insight_severity" DEFAULT 'medium' NOT NULL,
	"related_entity_type" varchar(50),
	"related_entity_id" varchar(36),
	"is_read" boolean DEFAULT false,
	"is_dismissed" boolean DEFAULT false,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pulse_message_citations" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" varchar(36) NOT NULL,
	"ref" integer NOT NULL,
	"source" "pace_citation_source" NOT NULL,
	"row_id" varchar(64) NOT NULL,
	"external_url" varchar(512),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pulse_messages" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" varchar(36) NOT NULL,
	"role" "pulse_message_role" NOT NULL,
	"content" text NOT NULL,
	"model_used" "ai_model",
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pulse_verifier_verdicts" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" varchar(36) NOT NULL,
	"grounded" boolean NOT NULL,
	"issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"confidence" numeric(3, 2) NOT NULL,
	"latency_ms" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pulse_verifier_verdicts_message_id_unique" UNIQUE("message_id")
);
--> statement-breakpoint
CREATE TABLE "read_gaps" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"conversation_id" varchar(36),
	"data_type" "read_gap_data_type" NOT NULL,
	"tool" varchar(80) NOT NULL,
	"target_key" varchar(120) NOT NULL,
	"target_phrase" varchar(300) NOT NULL,
	"reason" "read_gap_reason" NOT NULL,
	"action_name" varchar(200),
	"resolver_version" varchar(40),
	"context_json" jsonb,
	"demand" boolean DEFAULT false NOT NULL,
	"occurrence_count" integer DEFAULT 1 NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "read_gaps_dedupe_unique" UNIQUE NULLS NOT DISTINCT("workspace_id","data_type","tool","target_key","reason","resolver_version")
);
--> statement-breakpoint
CREATE TABLE "refresh_tokens" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refresh_tokens_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "roadmap_settings" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plan_id" varchar(36) NOT NULL,
	"default_view" varchar(50) DEFAULT 'quarterly',
	"swim_lane_grouping" varchar(50) DEFAULT 'objective',
	"color_scheme" varchar(50) DEFAULT 'status',
	"show_completed" boolean DEFAULT true,
	"show_milestones" boolean DEFAULT true,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "roadmap_settings_plan_id_unique" UNIQUE("plan_id")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"sid" varchar(255) PRIMARY KEY NOT NULL,
	"sess" jsonb NOT NULL,
	"expire" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "signal_kr_links" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"source" varchar(50) NOT NULL,
	"signal_key" varchar(64) NOT NULL,
	"dimensions_hash" varchar(64) NOT NULL,
	"key_result_id" varchar(36) NOT NULL,
	"link_type" "signal_link_type" NOT NULL,
	"status" "signal_link_status" NOT NULL,
	"suggested_reason" varchar(120),
	"confirmed_by_user_id" varchar(36),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "signal_kr_links_series_kr_unique" UNIQUE("workspace_id","source","signal_key","dimensions_hash","key_result_id")
);
--> statement-breakpoint
CREATE TABLE "strategic_decisions" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"room_id" varchar(36),
	"plan_id" varchar(36),
	"title" varchar(500) NOT NULL,
	"description" text,
	"rationale" text,
	"status" "strategic_decision_status" DEFAULT 'proposed' NOT NULL,
	"impact" "strategic_decision_impact" DEFAULT 'medium' NOT NULL,
	"decided_by_user_id" varchar(36) NOT NULL,
	"linked_objective_id" varchar(36),
	"linked_key_result_id" varchar(36),
	"linked_initiative_id" varchar(36),
	"context" jsonb,
	"tags" text[],
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "strategy_events" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"team_id" varchar(36),
	"event_type" "strategy_event_type" NOT NULL,
	"user_id" varchar(36),
	"source" varchar(50) DEFAULT 'manual',
	"entity_type" varchar(50),
	"entity_id" varchar(255),
	"payload" jsonb,
	"context_snapshot" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "strategy_patterns" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"team_id" varchar(36),
	"pattern_type" "strategy_pattern_type" NOT NULL,
	"data" jsonb NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "strategy_room_participants" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"room_id" varchar(36) NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"role" "room_participant_role" DEFAULT 'participant' NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"left_at" timestamp with time zone,
	CONSTRAINT "strategy_room_participant_unique" UNIQUE("room_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "strategy_rooms" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"title" varchar(255) NOT NULL,
	"description" text,
	"room_type" "strategy_room_type" NOT NULL,
	"status" "strategy_room_status" DEFAULT 'active' NOT NULL,
	"created_by_user_id" varchar(36) NOT NULL,
	"plan_id" varchar(36),
	"team_id" varchar(36),
	"facilitator_prompt" text,
	"summary" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "strategy_simulations" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"conversation_id" varchar(36),
	"scenario_description" text NOT NULL,
	"simulation_result" jsonb,
	"status" "simulation_status" DEFAULT 'pending' NOT NULL,
	"token_count" integer,
	"computed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"parent_team_id" varchar(36),
	"name" varchar(255) NOT NULL,
	"description" text,
	"color" varchar(7),
	"is_default" boolean DEFAULT false NOT NULL,
	"order_index" integer DEFAULT 0,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_workspace_name_unique" UNIQUE("workspace_id","name")
);
--> statement-breakpoint
CREATE TABLE "tracked_metrics" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"source" varchar(50) NOT NULL,
	"label" varchar(120) NOT NULL,
	"signal_key" varchar(64) NOT NULL,
	"unit" varchar(32) NOT NULL,
	"metric_kind" varchar(20) NOT NULL,
	"semantics" varchar(16) DEFAULT 'snapshot' NOT NULL,
	"action_args" jsonb NOT NULL,
	"action_args_hash" varchar(64) NOT NULL,
	"status" "tracked_metric_status" DEFAULT 'active' NOT NULL,
	"last_run_at" timestamp with time zone,
	"last_status" varchar(16),
	"last_error" varchar(300),
	"last_value" double precision,
	"created_by_user_id" varchar(36),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tracked_metrics_workspace_signal_key_unique" UNIQUE("workspace_id","signal_key")
);
--> statement-breakpoint
CREATE TABLE "user_invitations" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"email" varchar(255) NOT NULL,
	"role" "workspace_role" DEFAULT 'editor' NOT NULL,
	"invited_by_user_id" varchar(36) NOT NULL,
	"invitation_token" text NOT NULL,
	"team_assignments" text,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_invitations_invitation_token_unique" UNIQUE("invitation_token")
);
--> statement-breakpoint
CREATE TABLE "user_team_roles" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"team_id" varchar(36) NOT NULL,
	"role" "team_role" DEFAULT 'editor' NOT NULL,
	"is_primary_team" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_team_role_unique" UNIQUE("user_id","team_id")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" varchar(255) NOT NULL,
	"full_name" varchar(255) NOT NULL,
	"job_title" varchar(255),
	"password_hash" text,
	"avatar_url" varchar(500),
	"github_id" varchar(255),
	"google_id" varchar(255),
	"status" "user_status" DEFAULT 'pending' NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"is_system_admin" boolean DEFAULT false NOT NULL,
	"dashboard_default" varchar(10),
	"dashboard_attention_slots" varchar(255),
	"tour_completed_at" timestamp with time zone,
	"density" varchar(20),
	"default_view" varchar(40),
	"timezone" varchar(60),
	"last_visit_dismissed_at" timestamp with time zone,
	"notifications_nudge_dismissed_at" timestamp with time zone,
	"coachmarks_seen" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"preferences" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "velocity_snapshots" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"plan_id" varchar(36),
	"week_start_date" date NOT NULL,
	"week_end_date" date NOT NULL,
	"kr_progress_delta" numeric(10, 2),
	"initiatives_completed" integer,
	"checkin_rate" numeric(5, 2),
	"blockers_resolved" integer,
	"velocity_points" numeric(10, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "velocity_snapshot_unique" UNIQUE NULLS NOT DISTINCT("workspace_id","plan_id","week_start_date")
);
--> statement-breakpoint
CREATE TABLE "waitlist_signups" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" varchar(320) NOT NULL,
	"email_lower" varchar(320) NOT NULL,
	"source" varchar(64) DEFAULT 'home' NOT NULL,
	"user_agent" text,
	"ip_hash" varchar(64),
	"referer" text,
	"details" jsonb,
	"welcome_email_sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_ai_usage" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"month" date NOT NULL,
	"haiku_tokens_used" integer DEFAULT 0,
	"sonnet_tokens_used" integer DEFAULT 0,
	"total_weighted_tokens" integer DEFAULT 0,
	"quota_limit" integer DEFAULT 100000,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_ai_usage_unique" UNIQUE("workspace_id","month")
);
--> statement-breakpoint
CREATE TABLE "workspace_api_keys" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"name" varchar(100) NOT NULL,
	"key_prefix" varchar(12) NOT NULL,
	"key_hash" varchar(128) NOT NULL,
	"last_used_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"created_by_user_id" varchar(36) NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" varchar(36),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_integration_knowledge" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"integration_type" varchar(50) NOT NULL,
	"scope_kind" "knowledge_scope_kind" DEFAULT 'workspace' NOT NULL,
	"scope_user_id" varchar(36),
	"knowledge_key" varchar(200) NOT NULL,
	"knowledge_value" text NOT NULL,
	"source" "knowledge_source" NOT NULL,
	"confidence" numeric(3, 2) NOT NULL,
	"written_by_user_id" varchar(36),
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"is_archived" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_members" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"role" "workspace_role" DEFAULT 'editor' NOT NULL,
	"invited_by_user_id" varchar(36),
	"invited_at" timestamp with time zone DEFAULT now(),
	"joined_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_member_unique" UNIQUE("workspace_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "workspace_memories" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"content" text NOT NULL,
	"text_for_embedding" text,
	"kind" "memory_kind" NOT NULL,
	"scope_kind" "memory_scope_kind" DEFAULT 'workspace' NOT NULL,
	"scope_team_id" varchar(36),
	"scope_user_id" varchar(36),
	"scope_initiative_id" varchar(36),
	"scope_kr_id" varchar(36),
	"source" "memory_source" NOT NULL,
	"source_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"decay_policy" "memory_decay_policy" DEFAULT 'never' NOT NULL,
	"confidence" numeric(3, 2) DEFAULT '1.00' NOT NULL,
	"needs_embedding" boolean DEFAULT false NOT NULL,
	"superseded_by" varchar(36),
	"superseded_at" timestamp with time zone,
	"created_by_user_id" varchar(36),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_confirmed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" "memory_status" DEFAULT 'confirmed' NOT NULL,
	"recall_count" integer DEFAULT 0 NOT NULL,
	"proposed_by_task_id" varchar(36)
);
--> statement-breakpoint
CREATE TABLE "workspace_signals" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"source" varchar(50) NOT NULL,
	"signal_key" varchar(64) NOT NULL,
	"value" double precision,
	"unit" varchar(32),
	"dimensions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"dimensions_hash" varchar(64) NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"raw_ref" jsonb,
	CONSTRAINT "ws_signals_dedup_unique" UNIQUE("workspace_id","source","signal_key","observed_at","dimensions_hash")
);
--> statement-breakpoint
CREATE TABLE "workspaces" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(255) NOT NULL,
	"slug" varchar(100) NOT NULL,
	"avatar_url" varchar(500),
	"domain" varchar(255),
	"timezone" varchar(50) DEFAULT 'UTC',
	"date_format" varchar(20) DEFAULT 'MM/DD/YYYY',
	"default_planning_cycle" varchar(20) DEFAULT 'quarterly',
	"default_checkin_cadence" varchar(20) DEFAULT 'weekly',
	"checkin_reminder_day" varchar(10) DEFAULT 'monday',
	"checkin_reminder_time" varchar(10) DEFAULT '09:00',
	"auto_archive_okrs" boolean DEFAULT true,
	"plan" varchar(50) DEFAULT 'pro_plus',
	"subscription_tier" "subscription_tier" DEFAULT 'pro_plus',
	"stripe_customer_id" varchar(255),
	"monthly_token_budget" integer DEFAULT 5000,
	"monthly_tokens_used" integer DEFAULT 0,
	"monthly_overage_tokens" integer DEFAULT 0,
	"overage_cap_multiplier" real DEFAULT 1,
	"model_policy" jsonb,
	"model_api_key_encrypted" text,
	"token_budget_reset_at" timestamp with time zone,
	"trial_ends_at" timestamp with time zone,
	"trial_converted" boolean DEFAULT false,
	"onboarding_completed" boolean DEFAULT false,
	"pace_enabled" boolean DEFAULT true NOT NULL,
	"nightly_background_cap" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspaces_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "agent_actions" ADD CONSTRAINT "agent_actions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_actions" ADD CONSTRAINT "agent_actions_initiated_by_user_id_users_id_fk" FOREIGN KEY ("initiated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_actions" ADD CONSTRAINT "agent_actions_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_actions" ADD CONSTRAINT "agent_actions_conversation_id_pulse_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."pulse_conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_actions" ADD CONSTRAINT "agent_actions_message_id_pulse_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."pulse_messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_actions" ADD CONSTRAINT "agent_actions_linked_initiative_id_initiatives_id_fk" FOREIGN KEY ("linked_initiative_id") REFERENCES "public"."initiatives"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_actions" ADD CONSTRAINT "agent_actions_linked_key_result_id_key_results_id_fk" FOREIGN KEY ("linked_key_result_id") REFERENCES "public"."key_results"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_actions" ADD CONSTRAINT "agent_actions_linked_drift_finding_id_drift_findings_id_fk" FOREIGN KEY ("linked_drift_finding_id") REFERENCES "public"."drift_findings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_actions" ADD CONSTRAINT "agent_actions_rejected_by_user_id_users_id_fk" FOREIGN KEY ("rejected_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_request_logs" ADD CONSTRAINT "ai_request_logs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_request_logs" ADD CONSTRAINT "ai_request_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_digest_watermarks" ADD CONSTRAINT "alert_digest_watermarks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_digest_watermarks" ADD CONSTRAINT "alert_digest_watermarks_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alignment_reports" ADD CONSTRAINT "alignment_reports_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alignment_reports" ADD CONSTRAINT "alignment_reports_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alignment_reports" ADD CONSTRAINT "alignment_reports_related_document_id_documents_id_fk" FOREIGN KEY ("related_document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alignment_reports" ADD CONSTRAINT "alignment_reports_team_a_id_teams_id_fk" FOREIGN KEY ("team_a_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alignment_reports" ADD CONSTRAINT "alignment_reports_team_b_id_teams_id_fk" FOREIGN KEY ("team_b_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alignment_reports" ADD CONSTRAINT "alignment_reports_resolved_by_user_id_users_id_fk" FOREIGN KEY ("resolved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "beta_applications" ADD CONSTRAINT "beta_applications_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "beta_feedback" ADD CONSTRAINT "beta_feedback_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "beta_feedback" ADD CONSTRAINT "beta_feedback_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "beta_feedback" ADD CONSTRAINT "beta_feedback_responded_by_user_id_users_id_fk" FOREIGN KEY ("responded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "capacity_forecasts" ADD CONSTRAINT "capacity_forecasts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "capacity_forecasts" ADD CONSTRAINT "capacity_forecasts_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dashboard_metric_snapshots" ADD CONSTRAINT "dashboard_metric_snapshots_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_insights" ADD CONSTRAINT "document_insights_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_insights" ADD CONSTRAINT "document_insights_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drift_findings" ADD CONSTRAINT "drift_findings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drift_findings" ADD CONSTRAINT "drift_findings_initiative_id_initiatives_id_fk" FOREIGN KEY ("initiative_id") REFERENCES "public"."initiatives"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drift_findings" ADD CONSTRAINT "drift_findings_objective_id_objectives_id_fk" FOREIGN KEY ("objective_id") REFERENCES "public"."objectives"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drift_findings" ADD CONSTRAINT "drift_findings_key_result_id_key_results_id_fk" FOREIGN KEY ("key_result_id") REFERENCES "public"."key_results"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_installations" ADD CONSTRAINT "github_installations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_installations" ADD CONSTRAINT "github_installations_installed_by_user_id_users_id_fk" FOREIGN KEY ("installed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_assignees" ADD CONSTRAINT "initiative_assignees_initiative_id_initiatives_id_fk" FOREIGN KEY ("initiative_id") REFERENCES "public"."initiatives"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_assignees" ADD CONSTRAINT "initiative_assignees_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_assignees" ADD CONSTRAINT "initiative_assignees_assigned_by_users_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_comment_mentions" ADD CONSTRAINT "initiative_comment_mentions_comment_id_initiative_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."initiative_comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_comment_mentions" ADD CONSTRAINT "initiative_comment_mentions_mentioned_user_id_users_id_fk" FOREIGN KEY ("mentioned_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_comment_reactions" ADD CONSTRAINT "initiative_comment_reactions_comment_id_initiative_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."initiative_comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_comment_reactions" ADD CONSTRAINT "initiative_comment_reactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_comments" ADD CONSTRAINT "initiative_comments_initiative_id_initiatives_id_fk" FOREIGN KEY ("initiative_id") REFERENCES "public"."initiatives"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_comments" ADD CONSTRAINT "initiative_comments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_comments" ADD CONSTRAINT "initiative_comments_parent_comment_id_initiative_comments_id_fk" FOREIGN KEY ("parent_comment_id") REFERENCES "public"."initiative_comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_dependencies" ADD CONSTRAINT "initiative_dependencies_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_dependencies" ADD CONSTRAINT "initiative_dependencies_from_initiative_id_initiatives_id_fk" FOREIGN KEY ("from_initiative_id") REFERENCES "public"."initiatives"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_dependencies" ADD CONSTRAINT "initiative_dependencies_to_initiative_id_initiatives_id_fk" FOREIGN KEY ("to_initiative_id") REFERENCES "public"."initiatives"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_github_mappings" ADD CONSTRAINT "initiative_github_mappings_initiative_id_initiatives_id_fk" FOREIGN KEY ("initiative_id") REFERENCES "public"."initiatives"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_github_mappings" ADD CONSTRAINT "initiative_github_mappings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_github_mappings" ADD CONSTRAINT "initiative_github_mappings_proposed_by_user_id_users_id_fk" FOREIGN KEY ("proposed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_github_mappings" ADD CONSTRAINT "initiative_github_mappings_accepted_by_user_id_users_id_fk" FOREIGN KEY ("accepted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_kr_links" ADD CONSTRAINT "initiative_kr_links_initiative_id_initiatives_id_fk" FOREIGN KEY ("initiative_id") REFERENCES "public"."initiatives"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_kr_links" ADD CONSTRAINT "initiative_kr_links_key_result_id_key_results_id_fk" FOREIGN KEY ("key_result_id") REFERENCES "public"."key_results"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_tags" ADD CONSTRAINT "initiative_tags_initiative_id_initiatives_id_fk" FOREIGN KEY ("initiative_id") REFERENCES "public"."initiatives"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiatives" ADD CONSTRAINT "initiatives_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiatives" ADD CONSTRAINT "initiatives_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiatives" ADD CONSTRAINT "initiatives_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_sync_logs" ADD CONSTRAINT "integration_sync_logs_integration_id_integrations_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."integrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integrations" ADD CONSTRAINT "integrations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integrations" ADD CONSTRAINT "integrations_type_catalog_fk" FOREIGN KEY ("integration_type") REFERENCES "public"."integration_catalog"("catalog_key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "key_results" ADD CONSTRAINT "key_results_objective_id_objectives_id_fk" FOREIGN KEY ("objective_id") REFERENCES "public"."objectives"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "key_results" ADD CONSTRAINT "key_results_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kr_checkins" ADD CONSTRAINT "kr_checkins_key_result_id_key_results_id_fk" FOREIGN KEY ("key_result_id") REFERENCES "public"."key_results"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kr_checkins" ADD CONSTRAINT "kr_checkins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kr_predictions" ADD CONSTRAINT "kr_predictions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kr_predictions" ADD CONSTRAINT "kr_predictions_key_result_id_key_results_id_fk" FOREIGN KEY ("key_result_id") REFERENCES "public"."key_results"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kr_relationships" ADD CONSTRAINT "kr_relationships_kr_id_key_results_id_fk" FOREIGN KEY ("kr_id") REFERENCES "public"."key_results"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kr_relationships" ADD CONSTRAINT "kr_relationships_related_kr_id_key_results_id_fk" FOREIGN KEY ("related_kr_id") REFERENCES "public"."key_results"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "objectives" ADD CONSTRAINT "objectives_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "objectives" ADD CONSTRAINT "objectives_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pace_narratives" ADD CONSTRAINT "pace_narratives_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pace_narratives" ADD CONSTRAINT "pace_narratives_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pace_tag_audit_exports" ADD CONSTRAINT "pace_tag_audit_exports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pace_tag_audit_exports" ADD CONSTRAINT "pace_tag_audit_exports_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pace_task_traces" ADD CONSTRAINT "pace_task_traces_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_members" ADD CONSTRAINT "plan_members_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_members" ADD CONSTRAINT "plan_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_parent_plan_id_plans_id_fk" FOREIGN KEY ("parent_plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pulse_conversations" ADD CONSTRAINT "pulse_conversations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pulse_conversations" ADD CONSTRAINT "pulse_conversations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pulse_conversations" ADD CONSTRAINT "pulse_conversations_strategy_room_id_strategy_rooms_id_fk" FOREIGN KEY ("strategy_room_id") REFERENCES "public"."strategy_rooms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pulse_embeddings" ADD CONSTRAINT "pulse_embeddings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pulse_insights" ADD CONSTRAINT "pulse_insights_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pulse_message_citations" ADD CONSTRAINT "pulse_message_citations_message_id_pulse_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."pulse_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pulse_messages" ADD CONSTRAINT "pulse_messages_conversation_id_pulse_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."pulse_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pulse_verifier_verdicts" ADD CONSTRAINT "pulse_verifier_verdicts_message_id_pulse_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."pulse_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "read_gaps" ADD CONSTRAINT "read_gaps_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roadmap_settings" ADD CONSTRAINT "roadmap_settings_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signal_kr_links" ADD CONSTRAINT "signal_kr_links_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signal_kr_links" ADD CONSTRAINT "signal_kr_links_key_result_id_key_results_id_fk" FOREIGN KEY ("key_result_id") REFERENCES "public"."key_results"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signal_kr_links" ADD CONSTRAINT "signal_kr_links_confirmed_by_user_id_users_id_fk" FOREIGN KEY ("confirmed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signal_kr_links" ADD CONSTRAINT "signal_kr_links_source_catalog_fk" FOREIGN KEY ("source") REFERENCES "public"."integration_catalog"("catalog_key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategic_decisions" ADD CONSTRAINT "strategic_decisions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategic_decisions" ADD CONSTRAINT "strategic_decisions_room_id_strategy_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."strategy_rooms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategic_decisions" ADD CONSTRAINT "strategic_decisions_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategic_decisions" ADD CONSTRAINT "strategic_decisions_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategic_decisions" ADD CONSTRAINT "strategic_decisions_linked_objective_id_objectives_id_fk" FOREIGN KEY ("linked_objective_id") REFERENCES "public"."objectives"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategic_decisions" ADD CONSTRAINT "strategic_decisions_linked_key_result_id_key_results_id_fk" FOREIGN KEY ("linked_key_result_id") REFERENCES "public"."key_results"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategic_decisions" ADD CONSTRAINT "strategic_decisions_linked_initiative_id_initiatives_id_fk" FOREIGN KEY ("linked_initiative_id") REFERENCES "public"."initiatives"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_events" ADD CONSTRAINT "strategy_events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_events" ADD CONSTRAINT "strategy_events_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_events" ADD CONSTRAINT "strategy_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_patterns" ADD CONSTRAINT "strategy_patterns_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_patterns" ADD CONSTRAINT "strategy_patterns_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_room_participants" ADD CONSTRAINT "strategy_room_participants_room_id_strategy_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."strategy_rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_room_participants" ADD CONSTRAINT "strategy_room_participants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_rooms" ADD CONSTRAINT "strategy_rooms_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_rooms" ADD CONSTRAINT "strategy_rooms_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_rooms" ADD CONSTRAINT "strategy_rooms_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_rooms" ADD CONSTRAINT "strategy_rooms_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_simulations" ADD CONSTRAINT "strategy_simulations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_simulations" ADD CONSTRAINT "strategy_simulations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_parent_team_id_teams_id_fk" FOREIGN KEY ("parent_team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracked_metrics" ADD CONSTRAINT "tracked_metrics_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracked_metrics" ADD CONSTRAINT "tracked_metrics_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracked_metrics" ADD CONSTRAINT "tracked_metrics_source_catalog_fk" FOREIGN KEY ("source") REFERENCES "public"."integration_catalog"("catalog_key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_invitations" ADD CONSTRAINT "user_invitations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_invitations" ADD CONSTRAINT "user_invitations_invited_by_user_id_users_id_fk" FOREIGN KEY ("invited_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_team_roles" ADD CONSTRAINT "user_team_roles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_team_roles" ADD CONSTRAINT "user_team_roles_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "velocity_snapshots" ADD CONSTRAINT "velocity_snapshots_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "velocity_snapshots" ADD CONSTRAINT "velocity_snapshots_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_ai_usage" ADD CONSTRAINT "workspace_ai_usage_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_api_keys" ADD CONSTRAINT "workspace_api_keys_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_api_keys" ADD CONSTRAINT "workspace_api_keys_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_api_keys" ADD CONSTRAINT "workspace_api_keys_revoked_by_user_id_users_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_integration_knowledge" ADD CONSTRAINT "workspace_integration_knowledge_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_integration_knowledge" ADD CONSTRAINT "workspace_integration_knowledge_scope_user_id_users_id_fk" FOREIGN KEY ("scope_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_integration_knowledge" ADD CONSTRAINT "workspace_integration_knowledge_written_by_user_id_users_id_fk" FOREIGN KEY ("written_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_invited_by_user_id_users_id_fk" FOREIGN KEY ("invited_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_memories" ADD CONSTRAINT "workspace_memories_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_memories" ADD CONSTRAINT "workspace_memories_scope_team_id_teams_id_fk" FOREIGN KEY ("scope_team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_memories" ADD CONSTRAINT "workspace_memories_scope_user_id_users_id_fk" FOREIGN KEY ("scope_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_memories" ADD CONSTRAINT "workspace_memories_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_signals" ADD CONSTRAINT "workspace_signals_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_signals" ADD CONSTRAINT "workspace_signals_source_catalog_fk" FOREIGN KEY ("source") REFERENCES "public"."integration_catalog"("catalog_key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_actions_workspace_idx" ON "agent_actions" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "agent_actions_status_idx" ON "agent_actions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "agent_actions_type_idx" ON "agent_actions" USING btree ("action_type");--> statement-breakpoint
CREATE INDEX "agent_actions_conversation_idx" ON "agent_actions" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "agent_actions_message_idx" ON "agent_actions" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "agent_actions_expires_idx" ON "agent_actions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "agent_actions_linked_drift_finding_idx" ON "agent_actions" USING btree ("linked_drift_finding_id") WHERE linked_drift_finding_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "agent_actions_linked_kr_idx" ON "agent_actions" USING btree ("linked_key_result_id") WHERE linked_key_result_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "ai_request_logs_workspace_idx" ON "ai_request_logs" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "ai_request_logs_created_idx" ON "ai_request_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "ai_request_logs_parent_message_idx" ON "ai_request_logs" USING btree ("parent_message_id");--> statement-breakpoint
CREATE INDEX "ai_request_logs_bg_ledger_idx" ON "ai_request_logs" USING btree ("workspace_id","created_at") WHERE budget_bucket = 'background';--> statement-breakpoint
CREATE INDEX "alignment_reports_workspace_idx" ON "alignment_reports" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "alignment_reports_status_idx" ON "alignment_reports" USING btree ("status");--> statement-breakpoint
CREATE INDEX "alignment_reports_severity_idx" ON "alignment_reports" USING btree ("severity");--> statement-breakpoint
CREATE INDEX "audit_logs_workspace_idx" ON "audit_logs" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "audit_logs_user_idx" ON "audit_logs" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "audit_logs_created_idx" ON "audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "beta_applications_email_idx" ON "beta_applications" USING btree ("email");--> statement-breakpoint
CREATE INDEX "beta_applications_status_idx" ON "beta_applications" USING btree ("status");--> statement-breakpoint
CREATE INDEX "beta_applications_created_idx" ON "beta_applications" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "beta_feedback_workspace_idx" ON "beta_feedback" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "beta_feedback_status_idx" ON "beta_feedback" USING btree ("status");--> statement-breakpoint
CREATE INDEX "capacity_forecasts_workspace_idx" ON "capacity_forecasts" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "capacity_forecasts_team_idx" ON "capacity_forecasts" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "capacity_forecasts_computed_at_idx" ON "capacity_forecasts" USING btree ("computed_at");--> statement-breakpoint
CREATE INDEX "document_insights_document_idx" ON "document_insights" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "document_insights_workspace_idx" ON "document_insights" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "documents_workspace_idx" ON "documents" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "documents_team_idx" ON "documents" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "documents_status_idx" ON "documents" USING btree ("processing_status");--> statement-breakpoint
CREATE INDEX "documents_created_idx" ON "documents" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "drift_findings_workspace_idx" ON "drift_findings" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "drift_findings_initiative_idx" ON "drift_findings" USING btree ("initiative_id");--> statement-breakpoint
CREATE INDEX "drift_findings_status_idx" ON "drift_findings" USING btree ("status");--> statement-breakpoint
CREATE INDEX "drift_findings_severity_idx" ON "drift_findings" USING btree ("severity");--> statement-breakpoint
CREATE UNIQUE INDEX "drift_findings_unique_period_idx" ON "drift_findings" USING btree ("workspace_id","initiative_id","period_start");--> statement-breakpoint
CREATE INDEX "drift_findings_key_result_idx" ON "drift_findings" USING btree ("key_result_id");--> statement-breakpoint
CREATE UNIQUE INDEX "drift_findings_kr_period_unique_idx" ON "drift_findings" USING btree ("workspace_id","key_result_id","period_start") WHERE "drift_findings"."key_result_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "github_installations_workspace_idx" ON "github_installations" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "github_installations_installation_id_idx" ON "github_installations" USING btree ("installation_id");--> statement-breakpoint
CREATE INDEX "initiative_assignees_initiative_idx" ON "initiative_assignees" USING btree ("initiative_id");--> statement-breakpoint
CREATE INDEX "initiative_assignees_user_idx" ON "initiative_assignees" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "comment_mentions_comment_idx" ON "initiative_comment_mentions" USING btree ("comment_id");--> statement-breakpoint
CREATE INDEX "comment_reactions_comment_idx" ON "initiative_comment_reactions" USING btree ("comment_id");--> statement-breakpoint
CREATE INDEX "initiative_comments_initiative_idx" ON "initiative_comments" USING btree ("initiative_id");--> statement-breakpoint
CREATE INDEX "initiative_comments_user_idx" ON "initiative_comments" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "initiative_dep_unique" ON "initiative_dependencies" USING btree ("from_initiative_id","to_initiative_id");--> statement-breakpoint
CREATE INDEX "initiative_deps_workspace_idx" ON "initiative_dependencies" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "initiative_deps_from_idx" ON "initiative_dependencies" USING btree ("from_initiative_id");--> statement-breakpoint
CREATE INDEX "initiative_deps_to_idx" ON "initiative_dependencies" USING btree ("to_initiative_id");--> statement-breakpoint
CREATE INDEX "github_mappings_initiative_idx" ON "initiative_github_mappings" USING btree ("initiative_id");--> statement-breakpoint
CREATE INDEX "github_mappings_workspace_idx" ON "initiative_github_mappings" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "github_mappings_status_idx" ON "initiative_github_mappings" USING btree ("status");--> statement-breakpoint
CREATE INDEX "github_mappings_repo_idx" ON "initiative_github_mappings" USING btree ("repo_full_name");--> statement-breakpoint
CREATE INDEX "initiative_kr_links_initiative_idx" ON "initiative_kr_links" USING btree ("initiative_id");--> statement-breakpoint
CREATE INDEX "initiative_kr_links_kr_idx" ON "initiative_kr_links" USING btree ("key_result_id");--> statement-breakpoint
CREATE INDEX "initiative_tags_initiative_idx" ON "initiative_tags" USING btree ("initiative_id");--> statement-breakpoint
CREATE INDEX "initiatives_workspace_idx" ON "initiatives" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "initiatives_owner_idx" ON "initiatives" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "initiatives_status_idx" ON "initiatives" USING btree ("status");--> statement-breakpoint
CREATE INDEX "initiatives_team_idx" ON "initiatives" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "ic_status_idx" ON "integration_catalog" USING btree ("status","category");--> statement-breakpoint
CREATE INDEX "ic_substrate_idx" ON "integration_catalog" USING btree ("substrate","status");--> statement-breakpoint
CREATE INDEX "integration_sync_logs_integration_idx" ON "integration_sync_logs" USING btree ("integration_id");--> statement-breakpoint
CREATE INDEX "integrations_workspace_idx" ON "integrations" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "key_results_objective_idx" ON "key_results" USING btree ("objective_id");--> statement-breakpoint
CREATE INDEX "key_results_owner_idx" ON "key_results" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "key_results_status_idx" ON "key_results" USING btree ("status");--> statement-breakpoint
CREATE INDEX "kr_checkins_kr_idx" ON "kr_checkins" USING btree ("key_result_id");--> statement-breakpoint
CREATE INDEX "kr_checkins_user_idx" ON "kr_checkins" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "kr_checkins_created_idx" ON "kr_checkins" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "kr_predictions_workspace_idx" ON "kr_predictions" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "kr_predictions_key_result_idx" ON "kr_predictions" USING btree ("key_result_id");--> statement-breakpoint
CREATE INDEX "kr_predictions_predicted_at_idx" ON "kr_predictions" USING btree ("predicted_at");--> statement-breakpoint
CREATE INDEX "kr_relationships_kr_idx" ON "kr_relationships" USING btree ("kr_id");--> statement-breakpoint
CREATE INDEX "notification_preferences_user_idx" ON "notification_preferences" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "notifications_user_idx" ON "notifications" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "notifications_workspace_idx" ON "notifications" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "notifications_created_idx" ON "notifications" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "objectives_plan_idx" ON "objectives" USING btree ("plan_id");--> statement-breakpoint
CREATE INDEX "objectives_owner_idx" ON "objectives" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "pace_narratives_workspace_idx" ON "pace_narratives" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "pace_narratives_stale_after_idx" ON "pace_narratives" USING btree ("stale_after");--> statement-breakpoint
CREATE UNIQUE INDEX "pace_narratives_workspace_unique" ON "pace_narratives" USING btree ("workspace_id","surface") WHERE surface_entity_id IS NULL AND user_id IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "pace_narratives_team_user_unique" ON "pace_narratives" USING btree ("workspace_id","surface","surface_entity_id","user_id") WHERE surface_entity_id IS NOT NULL AND user_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "pace_narratives_plan_unique" ON "pace_narratives" USING btree ("workspace_id","surface","surface_entity_id") WHERE surface = 'plan-detail' AND user_id IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "pace_narratives_drift_unique" ON "pace_narratives" USING btree ("workspace_id","surface","surface_entity_id") WHERE surface = 'drift-finding' AND user_id IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "pace_narratives_kr_unique" ON "pace_narratives" USING btree ("workspace_id","surface","surface_entity_id") WHERE surface = 'kr-detail' AND user_id IS NULL;--> statement-breakpoint
CREATE INDEX "pace_tag_exports_user_idx" ON "pace_tag_audit_exports" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "pace_tag_exports_workspace_idx" ON "pace_tag_audit_exports" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "pace_task_traces_ws_started_idx" ON "pace_task_traces" USING btree ("workspace_id","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "plan_members_plan_idx" ON "plan_members" USING btree ("plan_id");--> statement-breakpoint
CREATE INDEX "plans_workspace_idx" ON "plans" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "plans_owner_idx" ON "plans" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "plans_parent_idx" ON "plans" USING btree ("parent_plan_id");--> statement-breakpoint
CREATE INDEX "plans_team_idx" ON "plans" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "pulse_conversations_workspace_idx" ON "pulse_conversations" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "pulse_conversations_user_idx" ON "pulse_conversations" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "pulse_conversations_room_idx" ON "pulse_conversations" USING btree ("strategy_room_id");--> statement-breakpoint
CREATE INDEX "pulse_embeddings_workspace_idx" ON "pulse_embeddings" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "pulse_embeddings_content_idx" ON "pulse_embeddings" USING btree ("content_type","content_id");--> statement-breakpoint
CREATE INDEX "pulse_insights_workspace_idx" ON "pulse_insights" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "pulse_insights_created_idx" ON "pulse_insights" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "pulse_message_citations_message_idx" ON "pulse_message_citations" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "pulse_messages_conversation_idx" ON "pulse_messages" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "pulse_messages_created_idx" ON "pulse_messages" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "read_gaps_workspace_idx" ON "read_gaps" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "refresh_tokens_user_idx" ON "refresh_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "roadmap_settings_plan_idx" ON "roadmap_settings" USING btree ("plan_id");--> statement-breakpoint
CREATE INDEX "signal_kr_links_workspace_kr_idx" ON "signal_kr_links" USING btree ("workspace_id","key_result_id");--> statement-breakpoint
CREATE INDEX "signal_kr_links_workspace_status_idx" ON "signal_kr_links" USING btree ("workspace_id","status");--> statement-breakpoint
CREATE INDEX "strategic_decisions_workspace_idx" ON "strategic_decisions" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "strategic_decisions_room_idx" ON "strategic_decisions" USING btree ("room_id");--> statement-breakpoint
CREATE INDEX "strategic_decisions_plan_idx" ON "strategic_decisions" USING btree ("plan_id");--> statement-breakpoint
CREATE INDEX "strategic_decisions_status_idx" ON "strategic_decisions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "strategic_decisions_impact_idx" ON "strategic_decisions" USING btree ("impact");--> statement-breakpoint
CREATE INDEX "strategy_events_workspace_idx" ON "strategy_events" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "strategy_events_type_idx" ON "strategy_events" USING btree ("event_type");--> statement-breakpoint
CREATE INDEX "strategy_events_entity_idx" ON "strategy_events" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "strategy_events_created_idx" ON "strategy_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "strategy_events_workspace_created_idx" ON "strategy_events" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "strategy_patterns_workspace_idx" ON "strategy_patterns" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "strategy_patterns_type_idx" ON "strategy_patterns" USING btree ("pattern_type");--> statement-breakpoint
CREATE INDEX "strategy_patterns_period_idx" ON "strategy_patterns" USING btree ("period_start","period_end");--> statement-breakpoint
CREATE INDEX "strategy_room_participants_room_idx" ON "strategy_room_participants" USING btree ("room_id");--> statement-breakpoint
CREATE INDEX "strategy_room_participants_user_idx" ON "strategy_room_participants" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "strategy_rooms_workspace_idx" ON "strategy_rooms" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "strategy_rooms_status_idx" ON "strategy_rooms" USING btree ("status");--> statement-breakpoint
CREATE INDEX "strategy_rooms_type_idx" ON "strategy_rooms" USING btree ("room_type");--> statement-breakpoint
CREATE INDEX "strategy_rooms_plan_idx" ON "strategy_rooms" USING btree ("plan_id");--> statement-breakpoint
CREATE INDEX "strategy_rooms_team_idx" ON "strategy_rooms" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "strategy_simulations_workspace_idx" ON "strategy_simulations" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "strategy_simulations_user_idx" ON "strategy_simulations" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "strategy_simulations_created_at_idx" ON "strategy_simulations" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "teams_workspace_idx" ON "teams" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "teams_parent_idx" ON "teams" USING btree ("parent_team_id");--> statement-breakpoint
CREATE INDEX "tracked_metrics_workspace_status_idx" ON "tracked_metrics" USING btree ("workspace_id","status");--> statement-breakpoint
CREATE INDEX "tracked_metrics_workspace_args_hash_idx" ON "tracked_metrics" USING btree ("workspace_id","source","action_args_hash");--> statement-breakpoint
CREATE INDEX "user_invitations_token_idx" ON "user_invitations" USING btree ("invitation_token");--> statement-breakpoint
CREATE INDEX "user_invitations_workspace_idx" ON "user_invitations" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "user_team_roles_user_idx" ON "user_team_roles" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "user_team_roles_team_idx" ON "user_team_roles" USING btree ("team_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_github_id_idx" ON "users" USING btree ("github_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_google_id_idx" ON "users" USING btree ("google_id");--> statement-breakpoint
CREATE INDEX "velocity_snapshots_workspace_idx" ON "velocity_snapshots" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "waitlist_email_lower_unique" ON "waitlist_signups" USING btree ("email_lower");--> statement-breakpoint
CREATE INDEX "waitlist_created_at_idx" ON "waitlist_signups" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "workspace_ai_usage_workspace_idx" ON "workspace_ai_usage" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "workspace_api_keys_workspace_idx" ON "workspace_api_keys" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "workspace_api_keys_hash_idx" ON "workspace_api_keys" USING btree ("key_hash");--> statement-breakpoint
CREATE INDEX "wik_workspace_integration_idx" ON "workspace_integration_knowledge" USING btree ("workspace_id","integration_type");--> statement-breakpoint
CREATE UNIQUE INDEX "wik_workspace_active_unique" ON "workspace_integration_knowledge" USING btree ("workspace_id","integration_type","knowledge_key") WHERE is_archived = false AND scope_kind = 'workspace';--> statement-breakpoint
CREATE UNIQUE INDEX "wik_user_active_unique" ON "workspace_integration_knowledge" USING btree ("workspace_id","integration_type","scope_user_id","knowledge_key") WHERE is_archived = false AND scope_kind = 'user';--> statement-breakpoint
CREATE INDEX "workspace_members_workspace_idx" ON "workspace_members" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "workspace_members_user_idx" ON "workspace_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "workspace_memories_ws_status_idx" ON "workspace_memories" USING btree ("workspace_id","status");--> statement-breakpoint
CREATE INDEX "wm_workspace_scope_idx" ON "workspace_memories" USING btree ("workspace_id","scope_kind") WHERE superseded_by IS NULL;--> statement-breakpoint
CREATE INDEX "wm_workspace_kind_idx" ON "workspace_memories" USING btree ("workspace_id","kind") WHERE superseded_by IS NULL;--> statement-breakpoint
CREATE INDEX "ws_signals_workspace_observed_idx" ON "workspace_signals" USING btree ("workspace_id","observed_at");--> statement-breakpoint
CREATE INDEX "ws_signals_workspace_source_observed_idx" ON "workspace_signals" USING btree ("workspace_id","source","observed_at");--> statement-breakpoint
CREATE INDEX "ws_signals_workspace_key_observed_idx" ON "workspace_signals" USING btree ("workspace_id","signal_key","observed_at");--> statement-breakpoint
CREATE INDEX "workspaces_slug_idx" ON "workspaces" USING btree ("slug");