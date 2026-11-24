CREATE TYPE "public"."github_pr_state" AS ENUM('open', 'merged', 'closed');--> statement-breakpoint
CREATE TABLE "github_pull_requests" (
	"id" varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" varchar(36) NOT NULL,
	"repo_full_name" varchar(255) NOT NULL,
	"number" integer NOT NULL,
	"title" varchar(500) NOT NULL,
	"author_login" varchar(255),
	"head_branch" varchar(255),
	"state" "github_pr_state" NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"merged_at" timestamp with time zone,
	"last_activity_at" timestamp with time zone NOT NULL,
	"key_result_id" varchar(36),
	"sorted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_pr_workspace_repo_number_unique" UNIQUE("workspace_id","repo_full_name","number")
);
--> statement-breakpoint
ALTER TABLE "github_pull_requests" ADD CONSTRAINT "github_pull_requests_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_pull_requests" ADD CONSTRAINT "github_pull_requests_key_result_id_key_results_id_fk" FOREIGN KEY ("key_result_id") REFERENCES "public"."key_results"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "github_pr_key_result_idx" ON "github_pull_requests" USING btree ("key_result_id");