import { sql, relations } from "drizzle-orm";
import {
  pgTable,
  text,
  varchar,
  timestamp,
  boolean,
  integer,
  decimal,
  real,
  doublePrecision,
  jsonb,
  numeric,
  unique,
  index,
  uniqueIndex,
  date,
  pgEnum,
  foreignKey,
  check,
} from "drizzle-orm/pg-core";
import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import { z } from "zod";
import type { ActionMapping } from "./integration-catalog";

// ============================================================================
// ENUMS
// ============================================================================

// An agent member (decision 0015) is a users row that never signs in; its key acts as it.
export const userKindEnum = pgEnum("user_kind", ["person", "agent"]);

export const userStatusEnum = pgEnum("user_status", [
  "pending",
  "active",
  "suspended",
  "deleted",
]);

export const workspaceRoleEnum = pgEnum("workspace_role", [
  "owner",
  "admin",
  "editor",
  "viewer",
]);

export const planStatusEnum = pgEnum("plan_status", [
  "draft",
  "active",
  "at_risk",
  "on_track",
  "completed",
  "archived",
]);

export const planVisibilityEnum = pgEnum("plan_visibility", [
  "public",
  "private",
]);

export const krStatusEnum = pgEnum("kr_status", [
  "not_started",
  "on_track",
  "at_risk",
  "behind",
  "achieved",
]);

export const measurementFrequencyEnum = pgEnum("measurement_frequency", [
  "weekly",
  "biweekly",
  "monthly",
]);
export type MeasurementFrequency = (typeof measurementFrequencyEnum.enumValues)[number];

export const initiativeStatusEnum = pgEnum("initiative_status", [
  "not_started",
  "in_progress",
  "blocked",
  "completed",
  "cancelled",
]);

export const taskStatusEnum = pgEnum("task_status", [
  "backlog",
  "todo",
  "in_progress",
  "done",
  "cancelled",
]);

// Declaration order is the sort order (urgent first).
export const taskPriorityEnum = pgEnum("task_priority", [
  "urgent",
  "high",
  "medium",
  "low",
  "none",
]);

export const krRelationshipTypeEnum = pgEnum("kr_relationship_type", [
  "parent",
  "dependency",
  "related",
]);

export const teamRoleEnum = pgEnum("team_role", [
  "lead",
  "editor",
  "viewer",
]);

export const integrationTypeEnum = pgEnum("integration_type", [
  "jira",
  "linear",
  "clickup",
  "slack",
]);

export const integrationStatusEnum = pgEnum("integration_status", [
  "active",
  "error",
  "disconnected",
]);

export const notificationTypeEnum = pgEnum("notification_type", [
  "mention",
  "assignment",
  "comment",
  "checkin_reminder",
  "initiative_overdue",
  "initiative_blocked",
  "initiative_assigned",
  "kr_at_risk",
  "pulse_insight",
  "pulse_urgent",
  "billing",
  "invitation",
  "agent_action_proposed",
  "agent_action_completed",
  "agent_action_failed",
  "token_budget_warning",
  "token_budget_exhausted",
  "friday_digest",
  "watch_rule_fired",
]);

export const insightTypeEnum = pgEnum("insight_type", [
  "blocker",
  "risk",
  "velocity_change",
  "reminder",
  "recommendation",
]);

export const insightSeverityEnum = pgEnum("insight_severity", [
  "low",
  "medium",
  "high",
]);

export const feedbackStatusEnum = pgEnum("feedback_status", [
  "new",
  "reviewed",
  "responded",
  "resolved",
]);

export const betaApplicationStatusEnum = pgEnum("beta_application_status", [
  "pending",
  "approved",
  "rejected",
]);

export const aiModelEnum = pgEnum("ai_model", [
  "claude-haiku",   // legacy rows + rollback safety - do not remove
  "claude-sonnet",  // legacy
  "interface",
  "engine",
]);

export const pulseMessageRoleEnum = pgEnum("pulse_message_role", [
  "user",
  "assistant",
  "system",
]);

// Pace narrative cache (Ch.2 v2 dashboard). Surface = which view the narrative
// renders on. Table definition lives further down in PACE NARRATIVES section.
export const paceNarrativeSurfaceEnum = pgEnum("pace_narrative_surface", [
  "dashboard",
  "team-dashboard",
  "plan-detail",
  "drift-finding", // Ch.4: Pace-voiced explanation cards on high-severity drift findings
  "kr-detail", // Ch.3: Pace trajectory read on the KR Detail sheet
]);

// Pace Bucket 2 ch.2 citation source. Server-assigned via priority-ordered
// lookup against the citation-evidence-extractor's tool-call map; Pace itself
// never emits this field. Tables: pulse_message_citations + ai_request_logs
// (parent_message_id soft FK). Plan: docs/superpowers/plans/2026-05-18-pace-agentic-bucket-2-ch-2.md
export const paceCitationSourceEnum = pgEnum("pace_citation_source", [
  "drift_findings",
  "key_results",
  "initiatives",
  "kr_checkins",
  "plans",
  "objectives",
  "audit_logs",
  "jira_issue",
  "linear_issue",
  "clickup_task",
  "slack_channel",
  // R2 (2026-05-23): added so get_document_insights can cite back to the
  // documents row via the Bucket 2 ch.2 citation contract. Documents are
  // internal content (no externalUrl); validator returns externalUrl: null.
  "documents",
  // W22 GitHub read tools (2026-05-24): Pace tools that read PRs and commits
  // cite back to GitHub artifacts via these two values.
  "github_pr",
  "github_commit",
]);

export type PaceCitationSource =
  (typeof paceCitationSourceEnum.enumValues)[number];

export const subscriptionTierEnum = pgEnum("subscription_tier", [
  "free",
  "pro",
  "pro_plus",
  "enterprise",
]);

export const strategyEventTypeEnum = pgEnum("strategy_event_type", [
  "okr_created",
  "okr_modified",
  "okr_achieved",
  "okr_missed",
  "okr_abandoned",
  "initiative_created",
  "initiative_completed",
  "initiative_blocked",
  "initiative_cancelled",
  "initiative_unblocked",
  "checkin_submitted",
  "checkin_missed",
  "plan_created",
  "plan_completed",
  "plan_archived",
  "alignment_created",
  "alignment_removed",
  "team_created",
  "team_modified",
  "velocity_snapshot",
  "document_uploaded",
  "document_processed",
  "alignment_alert_raised",
  "decision_made",
  "room_created",
  "room_completed",
  "control_plane_query",
  // GitHub App integration (Phase 4 — Strategic Drift Detector)
  "commit_pushed",
  "pr_opened",
  "pr_merged",
  "deployment_completed",
  "release_published",
]);

export const strategyPatternTypeEnum = pgEnum("strategy_pattern_type", [
  "velocity_trend",
  "okr_achievement_rate",
  "estimation_accuracy",
  "initiative_completion_rate",
  "blocker_pattern",
  "checkin_compliance",
  "strategy_change_velocity", // renamed from old strategic_drift; counts okr_modified events
  "strategic_drift",          // new — composite Drift Score from the Drift Radar
]);

// ============================================================================
// DRIFT RADAR ENUMS
// ============================================================================

export const driftSignalTypeEnum = pgEnum("drift_signal_type", [
  "goal",
  "focus",
  "execution",
  "momentum",
  "composite",
  "customer_signal",
  "source_conflict",
]);

export const driftSeverityEnum = pgEnum("drift_severity", ["low", "medium", "high"]);

export const driftFindingStatusEnum = pgEnum("drift_finding_status", [
  "new",
  "acknowledged",
  "snoozed",
  "resolved",
  "accepted",
]);

// ============================================================================
// SIGNALS FABRIC LAYER 2 ENUMS
// ============================================================================

export const signalLinkTypeEnum = pgEnum("signal_link_type", ["feeds_value", "correlates"]);
export const signalLinkStatusEnum = pgEnum("signal_link_status", ["confirmed", "rejected"]);
export const trackedMetricStatusEnum = pgEnum("tracked_metric_status", ["active", "paused"]);

// ============================================================================
// GITHUB APP INTEGRATION ENUMS
// ============================================================================

export const githubMappingSourceEnum = pgEnum("github_mapping_source", [
  "manual",
  "ai_inferred",
]);

export const githubMappingStatusEnum = pgEnum("github_mapping_status", [
  "proposed",
  "active",
  "rejected",
]);

// "closed" is closed without a merge.
export const githubPrStateEnum = pgEnum("github_pr_state", ["open", "merged", "closed"]);

export const documentTypeEnum = pgEnum("document_type", [
  "strategy",
  "product_brief",
  "research",
  "competitive",
  "retrospective",
  "financial",
  "board_deck",
  "other",
]);

// === Phase 1 Integration Intelligence enums (per spec §5.1, §5.2, §5.8, §17) ===

export const knowledgeSourceEnum = pgEnum("knowledge_source", [
  "oauth_probe",
  "pace_learned",
  "user_taught",
]);

export const knowledgeScopeKindEnum = pgEnum("knowledge_scope_kind", [
  "workspace",
  "user",
]);

export const memoryKindEnum = pgEnum("memory_kind", [
  "fact",
  "observation",
  "decision",
  "preference",
]);

export const memoryScopeKindEnum = pgEnum("memory_scope_kind", [
  "workspace",
  "team",
  "initiative",
  "kr",
  "user",
]);

export const memorySourceEnum = pgEnum("memory_source", [
  "user_explicit",
  "pace_noted",
]);

// F3: 'proposed' rows (nightly distiller) are invisible to recall until confirmed.
export const memoryStatusEnum = pgEnum("memory_status", [
  "proposed",
  "confirmed",
  "rejected",
]);

export const memoryDecayPolicyEnum = pgEnum("memory_decay_policy", [
  "never",
  "days_30",
  "days_90",
  "days_180",
]);

export const documentVisibilityEnum = pgEnum("document_visibility", [
  "workspace",
  "private",
]);

export const integrationCatalogStatusEnum = pgEnum("integration_catalog_status", [
  "supported_now",
  "surface_integration",
  "request_access",
  "coming_soon",
]);

// What an operator has to look at on a catalog row (System Admin, Catalog Health).
// recipe_degraded: a derive refused a write that would shrink an app's actions.
// slug_collision: two keys share one display name, so one is not Composio's slug.
// slug_unresolved: Composio answered "toolkit not found" for the key.
export const integrationCatalogHealthIssueEnum = pgEnum("integration_catalog_health_issue", [
  "recipe_degraded",
  "slug_collision",
  "slug_unresolved",
]);

export const integrationCategoryEnum = pgEnum("integration_category", [
  "productivity",
  "communication",
  "crm",
  "engineering",
  "analytics",
  "design",
  "finance",
  "hr",
  "other",
]);

export const integrationSubstrateEnum = pgEnum("integration_substrate", [
  "native",
  "mcp",
  "composio",
  "pipedream",
]);

export const documentFreshnessEnum = pgEnum("document_freshness", [
  "evergreen",
  "point_in_time",
]);

export const documentProcessingStatusEnum = pgEnum("document_processing_status", [
  "pending",
  "processing",
  "completed",
  "failed",
]);

export const alignmentAlertSeverityEnum = pgEnum("alignment_alert_severity", [
  "high",
  "medium",
  "low",
]);

export const alignmentAlertStatusEnum = pgEnum("alignment_alert_status", [
  "active",
  "acknowledged",
  "resolved",
  "dismissed",
]);

export const agentActionStatusEnum = pgEnum("agent_action_status", [
  "proposed",
  "approved",
  "executing",
  "completed",
  "failed",
  "rejected",
  "expired",
]);

export const agentActionTypeEnum = pgEnum("agent_action_type", [
  "jira_create_issues",
  "linear_create_issues",
  "clickup_create_tasks",
  "slack_send_message",
  "slack_send_dm",
  "auto_checkin",
  "composio_execute",
  // F3: a nightly card that opens a conversation; no-op executor.
  "pace_call",
]);

export const strategyRoomTypeEnum = pgEnum("strategy_room_type", [
  "quarterly_planning",
  "initiative_prioritization",
  "retrospective",
  "ad_hoc",
]);

export const strategyRoomStatusEnum = pgEnum("strategy_room_status", [
  "active",
  "completed",
  "archived",
]);

export const roomParticipantRoleEnum = pgEnum("room_participant_role", [
  "facilitator",
  "participant",
  "observer",
]);

export const strategicDecisionStatusEnum = pgEnum("strategic_decision_status", [
  "proposed",
  "accepted",
  "rejected",
  "deferred",
]);

export const strategicDecisionImpactEnum = pgEnum("strategic_decision_impact", [
  "high",
  "medium",
  "low",
]);

// ============================================================================
// USERS & AUTHENTICATION
// ============================================================================

export const users = pgTable(
  "users",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    email: varchar("email", { length: 255 }).notNull().unique(),
    fullName: varchar("full_name", { length: 255 }).notNull(),
    jobTitle: varchar("job_title", { length: 255 }),
    passwordHash: text("password_hash"), // NULL for SSO/magic link users
    avatarUrl: varchar("avatar_url", { length: 500 }),
    githubId: varchar("github_id", { length: 255 }),
    googleId: varchar("google_id", { length: 255 }),
    status: userStatusEnum("status").default("pending").notNull(),
    kind: userKindEnum("kind").default("person").notNull(),
    emailVerified: boolean("email_verified").default(false).notNull(),
    isSystemAdmin: boolean("is_system_admin").default(false).notNull(),
    dashboardDefault: varchar("dashboard_default", { length: 10 }),
    dashboardAttentionSlots: varchar("dashboard_attention_slots", { length: 255 }),
    // v2 redesign user prefs (PR-2 / E2). Flat columns matching the existing
    // dashboardAttentionSlots pattern. All nullable; no backfill needed.
    tourCompletedAt: timestamp("tour_completed_at", { withTimezone: true }),
    density: varchar("density", { length: 20 }), // 'compact' | 'comfortable' | 'spacious'
    defaultView: varchar("default_view", { length: 40 }), // route path
    timezone: varchar("timezone", { length: 60 }), // IANA tz
    lastVisitDismissedAt: timestamp("last_visit_dismissed_at", { withTimezone: true }),
    notificationsNudgeDismissedAt: timestamp("notifications_nudge_dismissed_at", { withTimezone: true }),
    // Phase 0.5: per-surface coachmark seen-state. Keys are SURFACE_SLUGS
    // ('plans', 'initiatives', 'roadmap', 'drift'); values
    // are ISO timestamps. Empty object on insert = "user has seen nothing".
    coachmarksSeen: jsonb("coachmarks_seen")
      .$type<Record<string, string | null>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    // C-2c roadmap interactivity feature-flag prefs (jsonb, keyed merge-on-write)
    preferences: jsonb("preferences")
      .$type<{
        showAllRoadmapDependencies?: boolean;
        roadmapRightClickHintSeen?: boolean;
        paceWhereWereWeOff?: boolean;
      }>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    // Raised by endUserSessions. Every access token, refresh token row and
    // cookie session carries the value read when it was issued; requireAuth
    // and /refresh refuse any other, so nothing issued before an end survives.
    sessionEpoch: integer("session_epoch").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("users_github_id_idx").on(table.githubId),
    uniqueIndex("users_google_id_idx").on(table.googleId),
  ]
);

export const sessions = pgTable("sessions", {
  sid: varchar("sid", { length: 255 }).primaryKey(),
  sess: jsonb("sess").notNull(),
  expire: timestamp("expire", { withTimezone: true }).notNull(),
});

export const refreshTokens = pgTable(
  "refresh_tokens",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    // users.session_epoch when the sign in this row belongs to was checked.
    sessionEpoch: integer("session_epoch").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("refresh_tokens_user_idx").on(table.userId)]
);

export const magicLinks = pgTable(
  "magic_links",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    email: varchar("email", { length: 255 }).notNull(),
    token: text("token").notNull().unique(),
    purpose: varchar("purpose", { length: 50 }).notNull().default("login"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  }
);

// ============================================================================
// WORKSPACES & MEMBERSHIP
// ============================================================================

export const workspaces = pgTable(
  "workspaces",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    name: varchar("name", { length: 255 }).notNull(),
    slug: varchar("slug", { length: 100 }).notNull().unique(),
    avatarUrl: varchar("avatar_url", { length: 500 }),
    domain: varchar("domain", { length: 255 }), // e.g., acme.<brand domain>
    timezone: varchar("timezone", { length: 50 }).default("UTC"),
    dateFormat: varchar("date_format", { length: 20 }).default("MM/DD/YYYY"),
    // OKR Configuration
    defaultPlanningCycle: varchar("default_planning_cycle", { length: 20 }).default("quarterly"),
    defaultCheckinCadence: varchar("default_checkin_cadence", { length: 20 }).default("weekly"),
    checkinReminderDay: varchar("checkin_reminder_day", { length: 10 }).default("monday"),
    checkinReminderTime: varchar("checkin_reminder_time", { length: 10 }).default("09:00"),
    autoArchiveOkrs: boolean("auto_archive_okrs").default(true),
    // Billing. Free by default: a sign up whose initializeTrial fails must not land on a paid tier.
    plan: varchar("plan", { length: 50 }).default("free"),
    subscriptionTier: subscriptionTierEnum("subscription_tier").default("free"),
    stripeCustomerId: varchar("stripe_customer_id", { length: 255 }),
    // In-app Stripe (spec 2026-12-04-in-app-stripe-design.md): the subscription that
    // controls this workspace, its last status and when a portal cancel takes effect.
    stripeSubscriptionId: varchar("stripe_subscription_id", { length: 255 }),
    stripeSubscriptionStatus: varchar("stripe_subscription_status", { length: 32 }),
    stripeCancelAt: timestamp("stripe_cancel_at", { withTimezone: true }),
    monthlyTokenBudget: integer("monthly_token_budget").default(5000),
    monthlyTokensUsed: integer("monthly_tokens_used").default(0),
    monthlyOverageTokens: integer("monthly_overage_tokens").default(0),
    overageCapMultiplier: real("overage_cap_multiplier").default(1.0),
    // Pivot T6 (BYOK). Provisioned by boot-SQL in server/boot-provision.ts -
    // declared here too so drizzle never proposes dropping them.
    modelPolicy: jsonb("model_policy"), // ModelPolicy (see server/lib/ai/policy.ts); null = platform defaults
    modelApiKeyEncrypted: text("model_api_key_encrypted"), // BYOK key, AES-256-GCM via oauth-helpers
    tokenBudgetResetAt: timestamp("token_budget_reset_at", { withTimezone: true }),
    trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
    trialConverted: boolean("trial_converted").default(false),
    // Onboarding state
    onboardingCompleted: boolean("onboarding_completed").default(false),
    // Pace AI assistant kill switch (workspace-level)
    paceEnabled: boolean("pace_enabled").default(true).notNull(),
    // Owners and admins let the nightly cycle save shared memories without review (Phase 4 arc 2).
    paceMemoryAutoPromote: boolean("pace_memory_auto_promote").default(false).notNull(),
    // F3 bill fence: per-workspace nightly background cap in weighted tokens; null = tier default.
    nightlyBackgroundCap: integer("nightly_background_cap"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("workspaces_slug_idx").on(table.slug)]
);

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: workspaceRoleEnum("role").notNull().default("editor"),
    invitedByUserId: varchar("invited_by_user_id", { length: 36 }).references(
      () => users.id
    ),
    invitedAt: timestamp("invited_at", { withTimezone: true }).defaultNow(),
    joinedAt: timestamp("joined_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("workspace_member_unique").on(table.workspaceId, table.userId),
    index("workspace_members_workspace_idx").on(table.workspaceId),
    index("workspace_members_user_idx").on(table.userId),
  ]
);

export const userInvitations = pgTable(
  "user_invitations",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    email: varchar("email", { length: 255 }).notNull(),
    role: workspaceRoleEnum("role").notNull().default("editor"),
    invitedByUserId: varchar("invited_by_user_id", { length: 36 })
      .notNull()
      .references(() => users.id),
    invitationToken: text("invitation_token").notNull().unique(),
    teamAssignments: text("team_assignments"),
    // The Key Results this person was named the owner of when invited, each
    // with its owner at that moment. On joining they take over every one whose
    // owner has not changed since (server/lib/goal-owner-invite.ts).
    ownedKeyResults: jsonb("owned_key_results").$type<{ keyResultId: string; ownerId: string }[]>(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("user_invitations_token_idx").on(table.invitationToken),
    index("user_invitations_workspace_idx").on(table.workspaceId),
  ]
);

// Domain join requests (Cloud, Phase 4 arc 1): the one mail domain a workspace
// takes requests from, set by an owner or admin with a confirmed address on it
// (server/lib/join-requests.ts). `domain` is lowercase.
export const workspaceJoinDomains = pgTable(
  "workspace_join_domains",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .unique()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    domain: varchar("domain", { length: 255 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("workspace_join_domains_domain_idx").on(table.domain)]
);

// A person with a confirmed address on a workspace's domain asking to join it.
// Approving is the usual invitation; declining stamps `declined_at`.
export const workspaceJoinRequests = pgTable(
  "workspace_join_requests",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    declinedAt: timestamp("declined_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("workspace_join_requests_workspace_user_unique").on(table.workspaceId, table.userId),
    index("workspace_join_requests_user_idx").on(table.userId),
  ]
);

/** What GET /api/join-requests/offer answers: the caller's own state, never a workspace. */
export type JoinOfferState = "none" | "offer" | "asked";
export interface JoinOffer {
  state: JoinOfferState;
  domain: string;
  email: string;
}

/** What GET /api/workspaces/:id/join-requests answers an owner or admin. */
export interface JoinRequestsView {
  /** The domain this workspace takes requests from, or null when the switch is off. */
  domain: string | null;
  /** The caller's own address's domain: the only one the switch can set. */
  ownDomain: string;
  canClaim: boolean;
  reason: "unconfirmed" | "public_domain" | null;
  requests: { id: string; name: string; email: string; createdAt: string }[];
  count: number;
}

// ============================================================================
// TEAMS
// ============================================================================

export const teams = pgTable(
  "teams",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    parentTeamId: varchar("parent_team_id", { length: 36 }).references(
      (): any => teams.id,
      { onDelete: "set null" }
    ),
    name: varchar("name", { length: 255 }).notNull(),
    description: text("description"),
    color: varchar("color", { length: 7 }),
    isDefault: boolean("is_default").default(false).notNull(),
    orderIndex: integer("order_index").default(0),
    // Built-in tracker: key prefix (ENG in ENG-41), counter and cycle settings.
    taskKey: varchar("task_key", { length: 5 }),
    nextTaskNumber: integer("next_task_number").default(1).notNull(),
    cycleWeeks: integer("cycle_weeks"),
    cycleStartDay: integer("cycle_start_day").default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("team_workspace_name_unique").on(table.workspaceId, table.name),
    unique("team_workspace_task_key_unique").on(table.workspaceId, table.taskKey),
    index("teams_workspace_idx").on(table.workspaceId),
    index("teams_parent_idx").on(table.parentTeamId),
  ]
);

export const userTeamRoles = pgTable(
  "user_team_roles",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    teamId: varchar("team_id", { length: 36 })
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    role: teamRoleEnum("role").default("editor").notNull(),
    isPrimaryTeam: boolean("is_primary_team").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("user_team_role_unique").on(table.userId, table.teamId),
    index("user_team_roles_user_idx").on(table.userId),
    index("user_team_roles_team_idx").on(table.teamId),
  ]
);

// ============================================================================
// PLANS & OKRs
// ============================================================================

export const plans = pgTable(
  "plans",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    parentPlanId: varchar("parent_plan_id", { length: 36 }).references(
      (): any => plans.id
    ),
    teamId: varchar("team_id", { length: 36 }).references(() => teams.id, {
      onDelete: "set null",
    }),
    name: varchar("name", { length: 255 }).notNull(),
    description: text("description"),
    ownerId: varchar("owner_id", { length: 36 })
      .notNull()
      .references(() => users.id),
    timePeriodStart: date("time_period_start").notNull(),
    timePeriodEnd: date("time_period_end").notNull(),
    status: planStatusEnum("status").default("draft").notNull(),
    visibility: planVisibilityEnum("visibility").default("public").notNull(),
    progressPercentage: decimal("progress_percentage", {
      precision: 5,
      scale: 2,
    }).default("0"),
    orderIndex: integer("order_index").default(0),
    // A plan written as a short list of Key Results, with no objectives layer
    // on screen (the quick start makes these). Its Key Results still hang off
    // one objective, because key_results.objective_id is required; the plan
    // page just does not show it. Creating an objective clears the flag.
    measuresOnly: boolean("measures_only").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("plans_workspace_idx").on(table.workspaceId),
    index("plans_owner_idx").on(table.ownerId),
    index("plans_parent_idx").on(table.parentPlanId),
    index("plans_team_idx").on(table.teamId),
  ]
);

export const planMembers = pgTable(
  "plan_members",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    planId: varchar("plan_id", { length: 36 })
      .notNull()
      .references(() => plans.id, { onDelete: "cascade" }),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: varchar("role", { length: 50 }).default("editor"), // owner, editor, viewer
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("plan_member_unique").on(table.planId, table.userId),
    index("plan_members_plan_idx").on(table.planId),
  ]
);

export const objectives = pgTable(
  "objectives",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    planId: varchar("plan_id", { length: 36 })
      .notNull()
      .references(() => plans.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    ownerId: varchar("owner_id", { length: 36 }).references(() => users.id),
    orderIndex: integer("order_index").default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("objectives_plan_idx").on(table.planId),
    index("objectives_owner_idx").on(table.ownerId),
  ]
);

export const keyResults = pgTable(
  "key_results",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    objectiveId: varchar("objective_id", { length: 36 })
      .notNull()
      .references(() => objectives.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    ownerId: varchar("owner_id", { length: 36 })
      .notNull()
      .references(() => users.id),
    unit: varchar("unit", { length: 50 }), // '%', '$', 'count', 'days', etc.
    // numeric(18,2): review L34, (10,2) capped a KR at 99,999,999.99 and a
    // revenue KR past 100M answered 22003. shared/kr-value.ts bounds the API input.
    baseline: decimal("baseline", { precision: 18, scale: 2 }),
    target: decimal("target", { precision: 18, scale: 2 }),
    currentValue: decimal("current_value", { precision: 18, scale: 2 }),
    progressPercentage: decimal("progress_percentage", {
      precision: 5,
      scale: 2,
    }).default("0"),
    status: krStatusEnum("status").default("not_started").notNull(),
    weight: decimal("weight", { precision: 3, scale: 2 }).default("1.0"),
    measurementFrequency: measurementFrequencyEnum("measurement_frequency").default("weekly"),
    dataSource: varchar("data_source", { length: 50 }).default("manual"), // manual, jira, linear, clickup, api
    orderIndex: integer("order_index").default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("key_results_objective_idx").on(table.objectiveId),
    index("key_results_owner_idx").on(table.ownerId),
    index("key_results_status_idx").on(table.status),
  ]
);

export const krCheckins = pgTable(
  "kr_checkins",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    keyResultId: varchar("key_result_id", { length: 36 })
      .notNull()
      .references(() => keyResults.id, { onDelete: "cascade" }),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id),
    previousValue: decimal("previous_value", { precision: 18, scale: 2 }),
    newValue: decimal("new_value", { precision: 18, scale: 2 }).notNull(),
    confidence: varchar("confidence", { length: 20 }), // low, medium, high
    status: krStatusEnum("status"),
    comment: text("comment"),
    isAutomated: boolean("is_automated").default(false),
    visibility: varchar("visibility", { length: 20 }).default("public"), // public, private
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("kr_checkins_kr_idx").on(table.keyResultId),
    index("kr_checkins_user_idx").on(table.userId),
    index("kr_checkins_created_idx").on(table.createdAt),
  ]
);

export const krRelationships = pgTable(
  "kr_relationships",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    krId: varchar("kr_id", { length: 36 })
      .notNull()
      .references(() => keyResults.id, { onDelete: "cascade" }),
    relatedKrId: varchar("related_kr_id", { length: 36 })
      .notNull()
      .references(() => keyResults.id, { onDelete: "cascade" }),
    relationshipType: krRelationshipTypeEnum("relationship_type").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("kr_relationship_unique").on(
      table.krId,
      table.relatedKrId,
      table.relationshipType
    ),
    index("kr_relationships_kr_idx").on(table.krId),
  ]
);

// ============================================================================
// INITIATIVES
// ============================================================================

export const initiatives = pgTable(
  "initiatives",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    teamId: varchar("team_id", { length: 36 })
      .notNull()
      .references(() => teams.id, { onDelete: "restrict" }),
    title: varchar("title", { length: 255 }).notNull(),
    description: text("description"),
    ownerId: varchar("owner_id", { length: 36 })
      .notNull()
      .references(() => users.id),
    status: initiativeStatusEnum("status").default("not_started").notNull(),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    progressPercentage: decimal("progress_percentage", {
      precision: 5,
      scale: 2,
    }).default("0"),
    // How much this initiative counts toward its Key Result's work progress
    // (server/lib/initiatives/work-progress.ts). 0 counts for nothing. Never
    // touches the Key Result's own progress, status or any rollup.
    weight: decimal("weight", { precision: 3, scale: 2 }).notNull().default("1.0"),
    blockerReason: text("blocker_reason"),
    // External integration
    externalLink: varchar("external_link", { length: 500 }),
    externalIntegrationType: integrationTypeEnum("external_integration_type"),
    externalIntegrationId: varchar("external_integration_id", { length: 255 }),
    externalLastSyncedAt: timestamp("external_last_synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("initiatives_workspace_idx").on(table.workspaceId),
    index("initiatives_owner_idx").on(table.ownerId),
    index("initiatives_status_idx").on(table.status),
    index("initiatives_team_idx").on(table.teamId),
  ]
);

export const initiativeAssignees = pgTable(
  "initiative_assignees",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    initiativeId: varchar("initiative_id", { length: 36 })
      .notNull()
      .references(() => initiatives.id, { onDelete: "cascade" }),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
    assignedBy: varchar("assigned_by", { length: 36 }).references(
      () => users.id,
      { onDelete: "set null" }
    ),
  },
  (table) => [
    unique("initiative_assignee_unique").on(table.initiativeId, table.userId),
    index("initiative_assignees_initiative_idx").on(table.initiativeId),
    index("initiative_assignees_user_idx").on(table.userId),
  ]
);

export type InitiativeAssignee = typeof initiativeAssignees.$inferSelect;
export type InsertInitiativeAssignee = typeof initiativeAssignees.$inferInsert;

export const initiativeKrLinks = pgTable(
  "initiative_kr_links",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    initiativeId: varchar("initiative_id", { length: 36 })
      .notNull()
      .references(() => initiatives.id, { onDelete: "cascade" }),
    keyResultId: varchar("key_result_id", { length: 36 })
      .notNull()
      .references(() => keyResults.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("initiative_kr_link_unique").on(table.initiativeId, table.keyResultId),
    index("initiative_kr_links_initiative_idx").on(table.initiativeId),
    index("initiative_kr_links_kr_idx").on(table.keyResultId),
  ]
);

export const initiativeComments = pgTable(
  "initiative_comments",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    initiativeId: varchar("initiative_id", { length: 36 })
      .notNull()
      .references(() => initiatives.id, { onDelete: "cascade" }),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id),
    parentCommentId: varchar("parent_comment_id", { length: 36 }).references(
      (): any => initiativeComments.id,
      { onDelete: "cascade" }
    ),
    content: text("content").notNull(),
    isDeleted: boolean("is_deleted").default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("initiative_comments_initiative_idx").on(table.initiativeId),
    index("initiative_comments_user_idx").on(table.userId),
  ]
);

export const initiativeCommentMentions = pgTable(
  "initiative_comment_mentions",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    commentId: varchar("comment_id", { length: 36 })
      .notNull()
      .references(() => initiativeComments.id, { onDelete: "cascade" }),
    mentionedUserId: varchar("mentioned_user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("comment_mentions_comment_idx").on(table.commentId)]
);

export const initiativeCommentReactions = pgTable(
  "initiative_comment_reactions",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    commentId: varchar("comment_id", { length: 36 })
      .notNull()
      .references(() => initiativeComments.id, { onDelete: "cascade" }),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    emoji: varchar("emoji", { length: 10 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("comment_reaction_unique").on(table.commentId, table.userId, table.emoji),
    index("comment_reactions_comment_idx").on(table.commentId),
  ]
);

export const initiativeTags = pgTable(
  "initiative_tags",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    initiativeId: varchar("initiative_id", { length: 36 })
      .notNull()
      .references(() => initiatives.id, { onDelete: "cascade" }),
    tagName: varchar("tag_name", { length: 100 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("initiative_tags_initiative_idx").on(table.initiativeId)]
);

// ============================================================================
// BUILT-IN TRACKER (tasks, cycles, comments)
// ============================================================================

export const cycles = pgTable(
  "cycles",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    teamId: varchar("team_id", { length: 36 })
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [unique("cycles_team_number_unique").on(table.teamId, table.number)]
);

export const tasks = pgTable(
  "tasks",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    teamId: varchar("team_id", { length: 36 })
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    description: text("description"),
    status: taskStatusEnum("status").default("todo").notNull(),
    priority: taskPriorityEnum("priority").default("none").notNull(),
    assigneeId: varchar("assignee_id", { length: 36 }).references(() => users.id, {
      onDelete: "set null",
    }),
    creatorId: varchar("creator_id", { length: 36 }).references(() => users.id, {
      onDelete: "set null",
    }),
    initiativeId: varchar("initiative_id", { length: 36 }).references(() => initiatives.id, {
      onDelete: "set null",
    }),
    cycleId: varchar("cycle_id", { length: 36 }).references(() => cycles.id, {
      onDelete: "set null",
    }),
    dueDate: date("due_date"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("tasks_team_number_unique").on(table.teamId, table.number),
    index("tasks_workspace_team_status_idx").on(table.workspaceId, table.teamId, table.status),
    index("tasks_cycle_idx").on(table.cycleId),
    index("tasks_initiative_idx").on(table.initiativeId),
    index("tasks_assignee_idx").on(table.assigneeId),
  ]
);

export const taskComments = pgTable(
  "task_comments",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    taskId: varchar("task_id", { length: 36 })
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    authorId: varchar("author_id", { length: 36 }).references(() => users.id, {
      onDelete: "set null",
    }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("task_comments_task_idx").on(table.taskId)]
);

// ============================================================================
// ROADMAP SETTINGS
// ============================================================================

export const roadmapSettings = pgTable(
  "roadmap_settings",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    planId: varchar("plan_id", { length: 36 })
      .notNull()
      .references(() => plans.id, { onDelete: "cascade" })
      .unique(),
    defaultView: varchar("default_view", { length: 50 }).default("quarterly"), // quarterly, monthly, now_next_later
    swimLaneGrouping: varchar("swim_lane_grouping", { length: 50 }).default("objective"), // objective, key_result, owner
    colorScheme: varchar("color_scheme", { length: 50 }).default("status"), // status, owner, key_result
    showCompleted: boolean("show_completed").default(true),
    showMilestones: boolean("show_milestones").default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("roadmap_settings_plan_idx").on(table.planId)]
);

// ============================================================================
// INTEGRATIONS
// ============================================================================

export const integrations = pgTable(
  "integrations",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    // Phase 3A (D17): varchar so non-enum substrates (composio) can be inserted.
    // Existing native values ('jira'|'linear'|'clickup'|'slack') stay valid strings.
    // FK to integration_catalog.catalogKey is declared as a NAMED table-level
    // constraint in the table config below (so the name matches the boot-SQL's
    // `integrations_type_catalog_fk` and db:push drift tooling agrees).
    integrationType: varchar("integration_type", { length: 50 }).notNull(),
    integrationName: varchar("integration_name", { length: 255 }),
    credentials: jsonb("credentials").notNull(), // Encrypted: {access_token, refresh_token, instance_url}
    configuration: jsonb("configuration"), // {projects: [], teams: [], etc.}
    status: integrationStatusEnum("status").default("active").notNull(),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    // R7 refresh-explore: timestamp of the most recent probe pass (success or
    // typed failure). refreshState carries cross-run bookkeeping — currently
    // {lastBreakingChange: {detectedAt, signature}} for the 2-consecutive-runs
    // false-positive guard (R-7-1). Schema is open-ended on purpose; orchestrator
    // owns the shape.
    lastRefreshAt: timestamp("last_refresh_at", { withTimezone: true }),
    refreshState: jsonb("refresh_state").default(sql`'{}'::jsonb`),
    // Phase 3A: which substrate routes this integration's tools. Existing rows
    // backfill to 'native'. Composio rows (set in 3B) carry the connected-account id.
    substrate: integrationSubstrateEnum("substrate").notNull().default("native"),
    composioConnectedAccountId: varchar("composio_connected_account_id", { length: 100 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("integration_workspace_type_unique").on(
      table.workspaceId,
      table.integrationType
    ),
    index("integrations_workspace_idx").on(table.workspaceId),
    // Phase 3A (D17): named FK so the constraint name matches the boot-SQL's
    // `integrations_type_catalog_fk` and db:push drift tooling agrees.
    // The arrow-callback body is evaluated lazily by drizzle, so referencing
    // integrationCatalog (defined later in the file ~line 3078) is safe.
    foreignKey({
      columns: [table.integrationType],
      foreignColumns: [integrationCatalog.catalogKey],
      name: "integrations_type_catalog_fk",
    }),
  ]
);

export const integrationSyncLogs = pgTable(
  "integration_sync_logs",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    integrationId: varchar("integration_id", { length: 36 })
      .notNull()
      .references(() => integrations.id, { onDelete: "cascade" }),
    syncStartedAt: timestamp("sync_started_at", { withTimezone: true }).notNull(),
    syncCompletedAt: timestamp("sync_completed_at", { withTimezone: true }),
    status: varchar("status", { length: 50 }), // success, failed, partial
    entitiesSynced: integer("entities_synced").default(0),
    errors: jsonb("errors"), // Array of error messages
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("integration_sync_logs_integration_idx").on(table.integrationId)]
);

// ============================================================================
// PULSE AI
// ============================================================================

export const pulseConversations = pgTable(
  "pulse_conversations",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    phase: varchar("phase", { length: 50 }).default("chat"), // onboarding, chat
    title: varchar("title", { length: 255 }),
    strategyRoomId: varchar("strategy_room_id", { length: 36 }).references(
      (): any => strategyRooms.id,
      { onDelete: "set null" }
    ),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("pulse_conversations_workspace_idx").on(table.workspaceId),
    index("pulse_conversations_user_idx").on(table.userId),
    index("pulse_conversations_room_idx").on(table.strategyRoomId),
  ]
);

export const pulseMessages = pgTable(
  "pulse_messages",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    conversationId: varchar("conversation_id", { length: 36 })
      .notNull()
      .references(() => pulseConversations.id, { onDelete: "cascade" }),
    role: pulseMessageRoleEnum("role").notNull(),
    content: text("content").notNull(),
    modelUsed: aiModelEnum("model_used"),
    metadata: jsonb("metadata"), // Store context used, tokens consumed, etc.
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("pulse_messages_conversation_idx").on(table.conversationId),
    index("pulse_messages_created_idx").on(table.createdAt),
  ]
);

// Bucket 2 ch.2 citation contract: server inserts one row per validated citation
// AFTER addPulseMessage returns the parent id. cascade-on-delete keeps the join
// clean when messages are pruned. ref/row_id come from the parser; source +
// external_url come from the server-side evidence extractor (Pace never emits source).
export const pulseMessageCitations = pgTable(
  "pulse_message_citations",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    messageId: varchar("message_id", { length: 36 })
      .notNull()
      .references(() => pulseMessages.id, { onDelete: "cascade" }),
    ref: integer("ref").notNull(),
    source: paceCitationSourceEnum("source").notNull(),
    rowId: varchar("row_id", { length: 64 }).notNull(),
    externalUrl: varchar("external_url", { length: 512 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("pulse_message_citations_message_idx").on(table.messageId),
  ]
);

export type PulseMessageCitation = typeof pulseMessageCitations.$inferSelect;
export type InsertPulseMessageCitation = typeof pulseMessageCitations.$inferInsert;

// Bucket 2 ch.2 verifier verdicts. One verdict per message (UNIQUE on
// message_id). issues is jsonb array of {type, claim, reason}. confidence is
// 0.00-1.00. Verdict written by detached promise inside the SSE try block;
// hydration on page reload joins this to messages via the FK.
export const pulseVerifierVerdicts = pgTable("pulse_verifier_verdicts", {
  id: varchar("id", { length: 36 })
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  messageId: varchar("message_id", { length: 36 })
    .notNull()
    .unique()
    .references(() => pulseMessages.id, { onDelete: "cascade" }),
  grounded: boolean("grounded").notNull(),
  issues: jsonb("issues").notNull().default(sql`'[]'::jsonb`),
  confidence: numeric("confidence", { precision: 3, scale: 2 }).notNull(),
  latencyMs: integer("latency_ms").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export type PulseVerifierVerdict = typeof pulseVerifierVerdicts.$inferSelect;
export type InsertPulseVerifierVerdict = typeof pulseVerifierVerdicts.$inferInsert;

// Note: For pgvector, you'll need to run: CREATE EXTENSION IF NOT EXISTS vector;
// Then add this column separately or use raw SQL
export const pulseEmbeddings = pgTable(
  "pulse_embeddings",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    contentType: varchar("content_type", { length: 50 }).notNull(), // 'okr', 'initiative', 'checkin', 'comment'
    contentId: varchar("content_id", { length: 36 }).notNull(),
    contentText: text("content_text").notNull(), // The text that was embedded
    // embedding VECTOR(1536) will be added via raw SQL migration
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("pulse_embeddings_workspace_idx").on(table.workspaceId),
    index("pulse_embeddings_content_idx").on(table.contentType, table.contentId),
  ]
);

export const pulseInsights = pgTable(
  "pulse_insights",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    insightType: insightTypeEnum("insight_type").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    severity: insightSeverityEnum("severity").default("medium").notNull(),
    relatedEntityType: varchar("related_entity_type", { length: 50 }),
    relatedEntityId: varchar("related_entity_id", { length: 36 }),
    isRead: boolean("is_read").default(false),
    isDismissed: boolean("is_dismissed").default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("pulse_insights_workspace_idx").on(table.workspaceId),
    index("pulse_insights_created_idx").on(table.createdAt),
  ]
);

// ============================================================================
// VELOCITY & ANALYTICS
// ============================================================================

export const velocitySnapshots = pgTable(
  "velocity_snapshots",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    planId: varchar("plan_id", { length: 36 }).references(() => plans.id, {
      onDelete: "cascade",
    }), // NULL for workspace-level
    weekStartDate: date("week_start_date").notNull(),
    weekEndDate: date("week_end_date").notNull(),
    krProgressDelta: decimal("kr_progress_delta", { precision: 10, scale: 2 }),
    initiativesCompleted: integer("initiatives_completed"),
    checkinRate: decimal("checkin_rate", { precision: 5, scale: 2 }),
    blockersResolved: integer("blockers_resolved"),
    velocityPoints: decimal("velocity_points", { precision: 10, scale: 2 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // NULLS NOT DISTINCT: the workspace-level rows carry plan_id NULL, and a
    // plain UNIQUE treats every NULL as different (review L33).
    unique("velocity_snapshot_unique")
      .on(table.workspaceId, table.planId, table.weekStartDate)
      .nullsNotDistinct(),
    index("velocity_snapshots_workspace_idx").on(table.workspaceId),
  ]
);

export const dashboardMetricSnapshots = pgTable(
  "dashboard_metric_snapshots",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    snapshotDate: date("snapshot_date").notNull(),
    driftScoreAvg: integer("drift_score_avg"),
    velocityBlockersCount: integer("velocity_blockers_count").notNull().default(0),
    onTrackKrsCount: integer("on_track_krs_count").notNull().default(0),
    shippedThisWeekCount: integer("shipped_this_week_count").notNull().default(0),
    computedAt: timestamp("computed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Postgres auto-creates a unique-backing index here; do NOT add a duplicate
    // index on (workspace_id, snapshot_date) — that's redundant.
    unique("dashboard_metric_snapshot_unique").on(table.workspaceId, table.snapshotDate),
  ]
);

export type DashboardMetricSnapshot = typeof dashboardMetricSnapshots.$inferSelect;
export type InsertDashboardMetricSnapshot = typeof dashboardMetricSnapshots.$inferInsert;

// ============================================================================
// NOTIFICATIONS
// ============================================================================

export const notifications = pgTable(
  "notifications",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: notificationTypeEnum("type").notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    message: text("message"),
    relatedEntityType: varchar("related_entity_type", { length: 50 }),
    relatedEntityId: varchar("related_entity_id", { length: 36 }),
    isRead: boolean("is_read").default(false),
    emailSentAt: timestamp("email_sent_at", { withTimezone: true }),
    emailMessageId: varchar("email_message_id", { length: 255 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("notifications_user_idx").on(table.userId),
    index("notifications_workspace_idx").on(table.workspaceId),
    index("notifications_created_idx").on(table.createdAt),
  ]
);

export const notificationPreferences = pgTable(
  "notification_preferences",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    notificationType: notificationTypeEnum("notification_type").notNull(),
    emailEnabled: boolean("email_enabled").default(true),
    inAppEnabled: boolean("in_app_enabled").default(true),
    frequency: varchar("frequency", { length: 50 }).default("realtime"), // realtime, daily, weekly, off
  },
  (table) => [
    unique("notification_pref_unique").on(table.userId, table.notificationType),
    index("notification_preferences_user_idx").on(table.userId),
  ]
);

// When the batched alert digest last went out, per (user, workspace, alert
// type). notification_preferences is user-global, so its old
// last_digest_sent_at column could not tell two workspaces apart (H3, code
// review 2026-07-07); boot-provision dropped that column on 2026-09-07.
export const alertDigestWatermarks = pgTable(
  "alert_digest_watermarks",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    notificationType: notificationTypeEnum("notification_type").notNull(),
    lastSentAt: timestamp("last_sent_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    unique("alert_digest_watermark_unique").on(
      table.userId,
      table.workspaceId,
      table.notificationType,
    ),
  ]
);

// One row per workspace per week the Friday digest went out. Inserting the row
// is the claim: the unique pair lets one tick, on one server, send that week.
export const fridayDigestSends = pgTable(
  "friday_digest_sends",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    weekOf: date("week_of").notNull(), // the Friday, on the workspace's clock
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("friday_digest_sends_workspace_week_unique").on(table.workspaceId, table.weekOf),
  ]
);

// F4 E13 (2026-09-22): single-use stream tokens. The jti is recorded here on
// first verify, so a token spent on one replica is refused on every other one.
// Rows only need to outlive the 60s token, and consumeJtiOnce sweeps them.
export const consumedStreamJtis = pgTable("consumed_stream_jtis", {
  jti: varchar("jti", { length: 36 }).primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

// ============================================================================
// AI TOKEN MANAGEMENT
// ============================================================================

export const workspaceAiUsage = pgTable(
  "workspace_ai_usage",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    month: date("month").notNull(), // First day of month
    haikuTokensUsed: integer("haiku_tokens_used").default(0),
    sonnetTokensUsed: integer("sonnet_tokens_used").default(0),
    totalWeightedTokens: integer("total_weighted_tokens").default(0), // haiku_tokens + (sonnet_tokens * 5)
    quotaLimit: integer("quota_limit").default(100000),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("workspace_ai_usage_unique").on(table.workspaceId, table.month),
    index("workspace_ai_usage_workspace_idx").on(table.workspaceId),
  ]
);

// F3 bill fence: which budget a model call is charged to. Background calls
// (nightly narrative, nightly cycle) never touch the monthly chat budget.
export const budgetBucketEnum = pgEnum("budget_bucket", ["chat", "background"]);

export const aiRequestLogs = pgTable(
  "ai_request_logs",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id),
    model: aiModelEnum("model").notNull(),
    modelId: varchar("model_id", { length: 64 }), // actual provider model string (e.g. claude-sonnet-4-6, deepseek-chat)
    requestType: varchar("request_type", { length: 100 }), // 'onboarding', 'chat', 'generation', 'insight'
    promptTokens: integer("prompt_tokens"),
    completionTokens: integer("completion_tokens"),
    totalTokens: integer("total_tokens"),
    weightedTokens: integer("weighted_tokens"), // total_tokens * cost_multiplier
    costUsd: decimal("cost_usd", { precision: 10, scale: 6 }),
    iterations: integer("iterations"), // tool-loop depth; null for pre-migration rows / non-loop calls
    toolCalls: jsonb("tool_calls"),     // array of {name,input,output,error?,durationMs}; null for non-loop rows
    totalDurationMs: integer("total_duration_ms"), // codex X12 + eng-review A5: end-to-end workflow latency
    budgetBucket: budgetBucketEnum("budget_bucket").notNull().default("chat"),
    parentTaskId: varchar("parent_task_id", { length: 36 }), // F3: soft reference to pace_task_traces.id, no FK (same reasoning as parent_message_id)
    parentMessageId: varchar("parent_message_id", { length: 36 }), // Bucket 2 ch.2: soft reference to pulse_messages.id for sub-agent rollups (verifier rows point at the parent assistant message). NO FK — soft so a deleted message doesn't cascade-delete usage history.
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("ai_request_logs_workspace_idx").on(table.workspaceId),
    index("ai_request_logs_created_idx").on(table.createdAt),
    index("ai_request_logs_parent_message_idx").on(table.parentMessageId),
    index("ai_request_logs_bg_ledger_idx")
      .on(table.workspaceId, table.createdAt)
      .where(sql`budget_bucket = 'background'`),
  ]
);

// ============================================================================
// BETA FEEDBACK
// ============================================================================

export const betaFeedback = pgTable(
  "beta_feedback",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id),
    rating: integer("rating"), // 1-5
    feedbackText: text("feedback_text").notNull(),
    allowFollowup: boolean("allow_followup").default(false),
    status: feedbackStatusEnum("status").default("new").notNull(),
    adminResponse: text("admin_response"),
    respondedByUserId: varchar("responded_by_user_id", { length: 36 }).references(
      () => users.id
    ),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("beta_feedback_workspace_idx").on(table.workspaceId),
    index("beta_feedback_status_idx").on(table.status),
  ]
);

// ============================================================================
// BETA APPLICATIONS
// ============================================================================

export const betaApplications = pgTable(
  "beta_applications",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    email: varchar("email", { length: 255 }).notNull(),
    companyName: varchar("company_name", { length: 255 }).notNull(),
    jobTitle: varchar("job_title", { length: 255 }),
    teamSize: varchar("team_size", { length: 50 }),
    status: betaApplicationStatusEnum("status").default("pending").notNull(),
    reviewedByUserId: varchar("reviewed_by_user_id", { length: 36 }).references(
      () => users.id,
      { onDelete: "set null" }
    ),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    adminNotes: text("admin_notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("beta_applications_email_idx").on(table.email),
    index("beta_applications_status_idx").on(table.status),
    index("beta_applications_created_idx").on(table.createdAt),
  ]
);

// ============================================================================
// AUDIT LOGS
// ============================================================================

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 }).references(
      () => workspaces.id,
      { onDelete: "set null" }
    ),
    userId: varchar("user_id", { length: 36 }).references(() => users.id, {
      onDelete: "set null",
    }),
    action: varchar("action", { length: 100 }).notNull(),
    entityType: varchar("entity_type", { length: 50 }),
    entityId: varchar("entity_id", { length: 36 }),
    metadata: jsonb("metadata"),
    ipAddress: varchar("ip_address", { length: 45 }),
    actorKind: varchar("actor_kind", { length: 16 }), // 'user' | 'pace' — nullable, defaults to user at read time
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("audit_logs_workspace_idx").on(table.workspaceId),
    index("audit_logs_user_idx").on(table.userId),
    index("audit_logs_created_idx").on(table.createdAt),
  ]
);

// ============================================================================
// PACE NARRATIVES (Ch.2 v2 dashboard narrative cache)
// ============================================================================
// Note: paceNarrativeSurfaceEnum is declared in the ENUMS section above
// (alongside other Pace-related enums).

export const paceNarratives = pgTable(
  "pace_narratives",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: varchar("user_id", { length: 36 }).references(() => users.id, {
      onDelete: "cascade",
    }),
    surface: paceNarrativeSurfaceEnum("surface").notNull(),
    // Polymorphic: stores teamId for surface='team-dashboard', planId for
    // surface='plan-detail'. NO FK — Ch.5 introduces multi-entity-type cache
    // rows; cleanup is app-level (see plans DELETE handler + janitor cron).
    surfaceEntityId: varchar("surface_entity_id", { length: 36 }),
    payload: jsonb("payload").notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true }).notNull(),
    staleAfter: timestamp("stale_after", { withTimezone: true }).notNull(),
    modelUsed: varchar("model_used", { length: 32 }),
    tokenCount: integer("token_count"),
  },
  (table) => [
    index("pace_narratives_workspace_idx").on(table.workspaceId),
    index("pace_narratives_stale_after_idx").on(table.staleAfter),
    uniqueIndex("pace_narratives_workspace_unique")
      .on(table.workspaceId, table.surface)
      .where(sql`surface_entity_id IS NULL AND user_id IS NULL`),
    uniqueIndex("pace_narratives_team_user_unique")
      .on(table.workspaceId, table.surface, table.surfaceEntityId, table.userId)
      .where(sql`surface_entity_id IS NOT NULL AND user_id IS NOT NULL`),
    uniqueIndex("pace_narratives_plan_unique")
      .on(table.workspaceId, table.surface, table.surfaceEntityId)
      .where(sql`surface = 'plan-detail' AND user_id IS NULL`),
    // Ch.4: workspace-shared narrative per drift finding (no user_id partition).
    uniqueIndex("pace_narratives_drift_unique")
      .on(table.workspaceId, table.surface, table.surfaceEntityId)
      .where(sql`surface = 'drift-finding' AND user_id IS NULL`),
    // Ch.3: workspace-shared narrative per KR (no user_id partition).
    uniqueIndex("pace_narratives_kr_unique")
      .on(table.workspaceId, table.surface, table.surfaceEntityId)
      .where(sql`surface = 'kr-detail' AND user_id IS NULL`),
  ]
);

export type PaceNarrativeRow = typeof paceNarratives.$inferSelect;
export type InsertPaceNarrative = typeof paceNarratives.$inferInsert;

// ============================================================================
// STRATEGY GRAPH
// ============================================================================

export const strategyEvents = pgTable(
  "strategy_events",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    teamId: varchar("team_id", { length: 36 }).references(() => teams.id, {
      onDelete: "set null",
    }),
    eventType: strategyEventTypeEnum("event_type").notNull(),
    userId: varchar("user_id", { length: 36 }).references(() => users.id, {
      onDelete: "set null",
    }),
    source: varchar("source", { length: 50 }).default("manual"), // manual, pace, integration, system
    entityType: varchar("entity_type", { length: 50 }), // plan, objective, key_result, initiative, checkin, etc.
    // 255 not 36: the GitHub App logs 40-char commit SHAs and
    // "owner/repo:<sha>" deployment ids here (L29, code review 2026-07-07).
    entityId: varchar("entity_id", { length: 255 }),
    payload: jsonb("payload"), // event-specific data (old/new values, etc.)
    contextSnapshot: jsonb("context_snapshot"), // workspace state at event time
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("strategy_events_workspace_idx").on(table.workspaceId),
    index("strategy_events_type_idx").on(table.eventType),
    index("strategy_events_entity_idx").on(table.entityType, table.entityId),
    index("strategy_events_created_idx").on(table.createdAt),
    // PR-2 / E10: bound the since-last-visit query (WHERE workspace_id = ? AND
    // created_at > ?) without forcing a sort merge. Composite + 30-day cap on
    // the `since` param makes the strip safe at scale.
    index("strategy_events_workspace_created_idx").on(table.workspaceId, table.createdAt),
  ]
);

// External Signals Fabric — Layer 1: pulls signals from connected integrations
// into a workspace-scoped time-series table. `source` is a varchar(50) FK to
// integration_catalog.catalogKey (catalog-driven, not a hardcoded enum). No
// embedding column — embeddings are deferred. The arrow-callback body below is
// evaluated lazily by drizzle, so referencing integrationCatalog (defined later
// in the file) is safe.
export const workspaceSignals = pgTable(
  "workspace_signals",
  {
    id: varchar("id", { length: 36 }).primaryKey().default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    source: varchar("source", { length: 50 }).notNull(),
    signalKey: varchar("signal_key", { length: 64 }).notNull(),
    value: doublePrecision("value"),
    unit: varchar("unit", { length: 32 }),
    dimensions: jsonb("dimensions").notNull().default(sql`'{}'::jsonb`),
    dimensionsHash: varchar("dimensions_hash", { length: 64 }).notNull(),
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
    capturedAt: timestamp("captured_at", { withTimezone: true }).defaultNow().notNull(),
    rawRef: jsonb("raw_ref"),
  },
  (table) => [
    foreignKey({
      columns: [table.source],
      foreignColumns: [integrationCatalog.catalogKey],
      name: "workspace_signals_source_catalog_fk",
    }),
    index("ws_signals_workspace_observed_idx").on(table.workspaceId, table.observedAt),
    index("ws_signals_workspace_source_observed_idx").on(table.workspaceId, table.source, table.observedAt),
    index("ws_signals_workspace_key_observed_idx").on(table.workspaceId, table.signalKey, table.observedAt),
    // One series, newest first: getLatestSignalForSeries and getSignalSeriesHistory.
    // The dedup unique below holds the same five columns with observed_at ahead
    // of dimensions_hash, so it cannot seek to one series.
    index("ws_signals_series_observed_idx").on(
      table.workspaceId, table.source, table.signalKey, table.dimensionsHash, table.observedAt,
    ),
    unique("ws_signals_dedup_unique").on(
      table.workspaceId, table.source, table.signalKey, table.observedAt, table.dimensionsHash,
    ),
  ]
);

export type WorkspaceSignal = typeof workspaceSignals.$inferSelect;
export type InsertWorkspaceSignal = typeof workspaceSignals.$inferInsert;

// Signals Fabric Layer 2: durable link between a signal SERIES
// (source + signalKey + dimensionsHash) and a Key Result. status is only ever
// confirmed|rejected — suggestions are computed on-read, never persisted as proposed.
export const signalKrLinks = pgTable(
  "signal_kr_links",
  {
    id: varchar("id", { length: 36 }).primaryKey().default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    source: varchar("source", { length: 50 }).notNull(),
    signalKey: varchar("signal_key", { length: 64 }).notNull(),
    dimensionsHash: varchar("dimensions_hash", { length: 64 }).notNull(),
    keyResultId: varchar("key_result_id", { length: 36 })
      .notNull()
      .references(() => keyResults.id, { onDelete: "cascade" }),
    linkType: signalLinkTypeEnum("link_type").notNull(),
    status: signalLinkStatusEnum("status").notNull(),
    suggestedReason: varchar("suggested_reason", { length: 120 }),
    confirmedByUserId: varchar("confirmed_by_user_id", { length: 36 }).references(
      () => users.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.source],
      foreignColumns: [integrationCatalog.catalogKey],
      name: "signal_kr_links_source_catalog_fk",
    }),
    index("signal_kr_links_workspace_kr_idx").on(table.workspaceId, table.keyResultId),
    index("signal_kr_links_workspace_status_idx").on(table.workspaceId, table.status),
    unique("signal_kr_links_series_kr_unique").on(
      table.workspaceId,
      table.source,
      table.signalKey,
      table.dimensionsHash,
      table.keyResultId,
    ),
  ],
);

export type SignalKrLink = typeof signalKrLinks.$inferSelect;
export type InsertSignalKrLink = typeof signalKrLinks.$inferInsert;

// Value-feed (2026-06-06): per-workspace tracked-metric configs. Each row is a
// parameterized external metric (PostHog HogQL query / Metabase card) that the
// daily ingestion reads into workspace_signals under `signal_key`. `id` is
// APP-GENERATED (crypto.randomUUID) so signal_key = "tracked_" + id is set in
// the same insert. metric_kind/semantics are varchar mirroring the TS unions in
// signal-descriptors.ts (ER5 — no extra pgEnums); only status is an enum.
// Composio action name is NOT stored — mapped in code (tracked-metrics.ts).
export const trackedMetrics = pgTable(
  "tracked_metrics",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    source: varchar("source", { length: 50 }).notNull(),
    label: varchar("label", { length: 120 }).notNull(),
    signalKey: varchar("signal_key", { length: 64 }).notNull(),
    unit: varchar("unit", { length: 32 }).notNull(),
    metricKind: varchar("metric_kind", { length: 20 }).notNull(),
    semantics: varchar("semantics", { length: 16 }).notNull().default("snapshot"),
    actionArgs: jsonb("action_args").notNull(),
    actionArgsHash: varchar("action_args_hash", { length: 64 }).notNull(),
    status: trackedMetricStatusEnum("status").notNull().default("active"),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    lastStatus: varchar("last_status", { length: 16 }), // 'ok' | 'failed' — health sentinel; app-enforced
    lastError: varchar("last_error", { length: 300 }),
    lastValue: doublePrecision("last_value"),
    createdByUserId: varchar("created_by_user_id", { length: 36 }).references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.source],
      foreignColumns: [integrationCatalog.catalogKey],
      name: "tracked_metrics_source_catalog_fk",
    }),
    unique("tracked_metrics_workspace_signal_key_unique").on(table.workspaceId, table.signalKey),
    index("tracked_metrics_workspace_status_idx").on(table.workspaceId, table.status),
    index("tracked_metrics_workspace_args_hash_idx").on(table.workspaceId, table.source, table.actionArgsHash),
  ],
);

export type TrackedMetric = typeof trackedMetrics.$inferSelect;
export type InsertTrackedMetric = typeof trackedMetrics.$inferInsert;

export const strategyPatterns = pgTable(
  "strategy_patterns",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    teamId: varchar("team_id", { length: 36 }).references(() => teams.id, {
      onDelete: "set null",
    }),
    patternType: strategyPatternTypeEnum("pattern_type").notNull(),
    data: jsonb("data").notNull(), // pattern-specific computed data
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("strategy_patterns_workspace_idx").on(table.workspaceId),
    index("strategy_patterns_type_idx").on(table.patternType),
    index("strategy_patterns_period_idx").on(table.periodStart, table.periodEnd),
  ]
);

// ============================================================================
// DRIFT RADAR — composite drift findings per initiative
// ============================================================================

export const driftFindings = pgTable(
  "drift_findings",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    initiativeId: varchar("initiative_id", { length: 36 }).references(
      () => initiatives.id,
      { onDelete: "cascade" }
    ),
    objectiveId: varchar("objective_id", { length: 36 }).references(
      () => objectives.id,
      { onDelete: "cascade" }
    ),
    // KR-anchored findings (customer_signal since 2026-06-06, source_conflict
    // since 2026-11-12): initiativeId stays null, keyResultId is the anchor.
    keyResultId: varchar("key_result_id", { length: 36 }).references(
      () => keyResults.id,
      { onDelete: "cascade" }
    ),
    signalType: driftSignalTypeEnum("signal_type").default("composite").notNull(),
    driftScore: decimal("drift_score", { precision: 5, scale: 2 }).notNull(),
    severity: driftSeverityEnum("severity").notNull(),
    // jsonb breakdown of all 5 sub-scores so the UI can render the formula transparently
    signalBreakdown: jsonb("signal_breakdown").notNull(),
    signalAgreementCount: integer("signal_agreement_count").default(0).notNull(),
    claim: text("claim").notNull(),
    // jsonb array of {type, id, label, url} evidence references
    evidence: jsonb("evidence").default(sql`'[]'::jsonb`).notNull(),
    suggestedAction: text("suggested_action"),
    status: driftFindingStatusEnum("status").default("new").notNull(),
    snoozedUntil: timestamp("snoozed_until", { withTimezone: true }),
    // Set while one server computes this finding's Pace narrative, so a second
    // replica answers "computing" instead of a second model call and DM proposal.
    narrativeClaimedAt: timestamp("narrative_claimed_at", { withTimezone: true }),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("drift_findings_workspace_idx").on(table.workspaceId),
    index("drift_findings_initiative_idx").on(table.initiativeId),
    index("drift_findings_status_idx").on(table.status),
    index("drift_findings_severity_idx").on(table.severity),
    uniqueIndex("drift_findings_unique_period_idx").on(
      table.workspaceId,
      table.initiativeId,
      table.periodStart
    ),
    index("drift_findings_key_result_idx").on(table.keyResultId),
    // Partial unique: the existing (workspace, initiative, periodStart) index can't
    // dedupe KR rows (initiativeId null; PG nulls are distinct). Upserts against this
    // index MUST pass targetWhere (codex C5). signal_type is in the key since
    // 2026-11-12 so one Key Result can hold a customer_signal and a
    // source_conflict finding in one period (it replaced
    // drift_findings_kr_period_unique_idx, which had no signal_type).
    uniqueIndex("drift_findings_kr_type_period_unique_idx")
      .on(table.workspaceId, table.keyResultId, table.signalType, table.periodStart)
      .where(sql`${table.keyResultId} IS NOT NULL`),
  ]
);

// ============================================================================
// GITHUB APP INTEGRATION (Phase 4)
// ============================================================================

export const githubInstallations = pgTable(
  "github_installations",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    installationId: varchar("installation_id", { length: 64 }).notNull().unique(),
    accountLogin: varchar("account_login", { length: 255 }).notNull(),
    accountType: varchar("account_type", { length: 32 }).notNull(), // 'User' | 'Organization'
    installedByUserId: varchar("installed_by_user_id", { length: 36 }).references(
      () => users.id,
      { onDelete: "set null" }
    ),
    // Cached installation token, AES-256-GCM encrypted via oauth-helpers
    encryptedToken: text("encrypted_token"),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("github_installations_workspace_idx").on(table.workspaceId),
    uniqueIndex("github_installations_installation_id_idx").on(table.installationId),
  ]
);

export const initiativeGithubMappings = pgTable(
  "initiative_github_mappings",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    initiativeId: varchar("initiative_id", { length: 36 })
      .notNull()
      .references(() => initiatives.id, { onDelete: "cascade" }),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    installationId: varchar("installation_id", { length: 64 }).notNull(),
    repoFullName: varchar("repo_full_name", { length: 255 }).notNull(),
    branchPattern: varchar("branch_pattern", { length: 255 }), // null = all branches
    pathPattern: varchar("path_pattern", { length: 255 }), // reserved for future
    mappingSource: githubMappingSourceEnum("mapping_source").default("manual").notNull(),
    status: githubMappingStatusEnum("status").default("active").notNull(),
    confidence: decimal("confidence", { precision: 3, scale: 2 }), // null for manual
    proposedByUserId: varchar("proposed_by_user_id", { length: 36 }).references(
      () => users.id,
      { onDelete: "set null" }
    ),
    acceptedByUserId: varchar("accepted_by_user_id", { length: 36 }).references(
      () => users.id,
      { onDelete: "set null" }
    ),
    // jsonb array of sample commit/PR ids that triggered an AI suggestion
    sampleEvidence: jsonb("sample_evidence").default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("github_mappings_initiative_idx").on(table.initiativeId),
    index("github_mappings_workspace_idx").on(table.workspaceId),
    index("github_mappings_status_idx").on(table.status),
    index("github_mappings_repo_idx").on(table.repoFullName),
  ]
);

// One row per pull request, kept current by a sync that reads GitHub with the
// installation's token (server/lib/integrations/github-app/pull-requests.ts).
// No webhook is involved, so a server on localhost fills it too. The link to a
// Key Result is the only thing a person writes here; the sync never touches it.
export const githubPullRequests = pgTable(
  "github_pull_requests",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    repoFullName: varchar("repo_full_name", { length: 255 }).notNull(),
    number: integer("number").notNull(),
    title: varchar("title", { length: 500 }).notNull(),
    authorLogin: varchar("author_login", { length: 255 }),
    headBranch: varchar("head_branch", { length: 255 }),
    state: githubPrStateEnum("state").notNull(),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull(),
    mergedAt: timestamp("merged_at", { withTimezone: true }),
    // GitHub's own "updated at". An open pull request is listed while this is
    // inside the window, so one that has been open for months and is still
    // being pushed to stays on the list, and one we stopped hearing about
    // drops off instead of reading as open for ever.
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true }).notNull(),
    keyResultId: varchar("key_result_id", { length: 36 }).references(() => keyResults.id, {
      onDelete: "set null",
    }),
    // Set when a person has placed this pull request, under a Key Result or
    // under none. Pace is only asked about rows where it is still null.
    sortedAt: timestamp("sorted_at", { withTimezone: true }),
    taskId: varchar("task_id", { length: 36 }).references(() => tasks.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("github_pr_workspace_repo_number_unique").on(
      table.workspaceId,
      table.repoFullName,
      table.number
    ),
    index("github_pr_key_result_idx").on(table.keyResultId),
    index("github_pr_task_idx").on(table.taskId),
  ]
);

// A share link to pull requests by Key Result, read without signing in.
// `report` is the page, frozen when the link was made (shared/shared-report.ts).
// Only the SHA-256 of the link's token is kept, so this table opens no link.
// Revoking deletes the row. Spec: docs/superpowers/specs/2026-11-11-the-bridge.md
export const sharedReports = pgTable(
  "shared_reports",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    createdByUserId: varchar("created_by_user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
    report: jsonb("report").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("shared_reports_workspace_idx").on(table.workspaceId)]
);

// ============================================================================
// PACE TAG AUDIT EXPORTS — privacy/data-access for Focus Drift tagging
// ============================================================================

export const paceTagAuditExports = pgTable(
  "pace_tag_audit_exports",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    format: varchar("format", { length: 16 }).default("json").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    downloadUrl: text("download_url"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (table) => [
    index("pace_tag_exports_user_idx").on(table.userId),
    index("pace_tag_exports_workspace_idx").on(table.workspaceId),
  ]
);

// ============================================================================
// DOCUMENT INTELLIGENCE
// ============================================================================

export const documents = pgTable(
  "documents",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    teamId: varchar("team_id", { length: 36 }).references(() => teams.id, {
      onDelete: "set null",
    }),
    visibility: documentVisibilityEnum("visibility").notNull().default("workspace"),
    uploadedByUserId: varchar("uploaded_by_user_id", { length: 36 })
      .notNull()
      .references(() => users.id),
    title: varchar("title", { length: 500 }).notNull(),
    fileName: varchar("file_name", { length: 500 }).notNull(),
    fileType: varchar("file_type", { length: 50 }).notNull(), // pdf, etc.
    fileSizeBytes: integer("file_size_bytes").notNull(),
    storagePath: varchar("storage_path", { length: 1000 }).notNull(),
    sourceUrl: varchar("source_url", { length: 1000 }),
    documentType: documentTypeEnum("document_type").default("other"),
    freshness: documentFreshnessEnum("freshness").default("point_in_time"),
    processingStatus: documentProcessingStatusEnum("processing_status")
      .default("pending")
      .notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    processingError: text("processing_error"),
    extractedTextLength: integer("extracted_text_length"),
    processingTokensUsed: integer("processing_tokens_used"),
    isDeleted: boolean("is_deleted").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("documents_workspace_idx").on(table.workspaceId),
    index("documents_team_idx").on(table.teamId),
    index("documents_status_idx").on(table.processingStatus),
    index("documents_created_idx").on(table.createdAt),
  ]
);

export const documentInsights = pgTable(
  "document_insights",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    documentId: varchar("document_id", { length: 36 })
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    summary: text("summary"),
    themes: jsonb("themes"), // string[]
    goals: jsonb("goals"), // string[]
    decisions: jsonb("decisions"), // string[]
    risks: jsonb("risks"), // string[]
    dependencies: jsonb("dependencies"), // string[]
    metrics: jsonb("metrics"), // { name, value, context }[]
    keyQuotes: jsonb("key_quotes"), // string[]
    version: integer("version").default(1).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("document_insights_document_idx").on(table.documentId),
    index("document_insights_workspace_idx").on(table.workspaceId),
  ]
);

export const alignmentReports = pgTable(
  "alignment_reports",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    sourceDocumentId: varchar("source_document_id", { length: 36 }).references(
      () => documents.id,
      { onDelete: "set null" }
    ),
    relatedDocumentId: varchar("related_document_id", { length: 36 }).references(
      () => documents.id,
      { onDelete: "set null" }
    ),
    teamAId: varchar("team_a_id", { length: 36 }).references(() => teams.id, {
      onDelete: "set null",
    }),
    teamBId: varchar("team_b_id", { length: 36 }).references(() => teams.id, {
      onDelete: "set null",
    }),
    alertType: varchar("alert_type", { length: 100 }).notNull(),
    severity: alignmentAlertSeverityEnum("severity").default("medium").notNull(),
    status: alignmentAlertStatusEnum("status").default("active").notNull(),
    title: varchar("title", { length: 500 }).notNull(),
    description: text("description"),
    recommendation: text("recommendation"),
    resolvedByUserId: varchar("resolved_by_user_id", { length: 36 }).references(
      () => users.id,
      { onDelete: "set null" }
    ),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolutionNotes: text("resolution_notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("alignment_reports_workspace_idx").on(table.workspaceId),
    index("alignment_reports_status_idx").on(table.status),
    index("alignment_reports_severity_idx").on(table.severity),
  ]
);

// ============================================================================
// AGENT ACTIONS
// ============================================================================

export const agentActions = pgTable(
  "agent_actions",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    initiatedByUserId: varchar("initiated_by_user_id", { length: 36 })
      .notNull()
      .references(() => users.id), // L35: block, never cascade (shared content),
    approvedByUserId: varchar("approved_by_user_id", { length: 36 }).references(
      () => users.id,
      { onDelete: "set null" }
    ),
    conversationId: varchar("conversation_id", { length: 36 }).references(
      () => pulseConversations.id,
      { onDelete: "set null" }
    ),
    // Card-bridge tail (a): explicit link to the assistant message that proposed
    // this action, so a still-pending approval card re-renders on conversation
    // reload (the ±30s attach heuristic misses agentic-streaming turns). SET NULL
    // — deleting a message must not delete the audit/execution record.
    messageId: varchar("message_id", { length: 36 }).references(
      () => pulseMessages.id,
      { onDelete: "set null" }
    ),
    actionType: agentActionTypeEnum("action_type").notNull(),
    status: agentActionStatusEnum("status").default("proposed").notNull(),
    actionPayload: jsonb("action_payload").notNull(),
    executionResult: jsonb("execution_result"),
    errorMessage: text("error_message"),
    linkedInitiativeId: varchar("linked_initiative_id", { length: 36 }).references(
      () => initiatives.id,
      { onDelete: "set null" }
    ),
    linkedKeyResultId: varchar("linked_key_result_id", { length: 36 }).references(
      () => keyResults.id,
      { onDelete: "set null" }
    ),
    // Ch.4: nullable FK for executor pre-flight against resolved drift findings.
    // ON DELETE SET NULL because finding cleanup must not orphan-block historical
    // agent action records.
    linkedDriftFindingId: varchar("linked_drift_finding_id", { length: 36 }).references(
      () => driftFindings.id,
      { onDelete: "set null" }
    ),
    proposedAt: timestamp("proposed_at", { withTimezone: true }).defaultNow().notNull(),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    // F3 9A: who rejected and when, so the rejecting owner can Undo for 60 s.
    // Boot SQL adds both (deploys never run db:push).
    rejectedByUserId: varchar("rejected_by_user_id", { length: 36 }).references(
      () => users.id,
      { onDelete: "set null" }
    ),
    rejectedAt: timestamp("rejected_at", { withTimezone: true }),
    executedAt: timestamp("executed_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("agent_actions_workspace_idx").on(table.workspaceId),
    index("agent_actions_status_idx").on(table.status),
    index("agent_actions_type_idx").on(table.actionType),
    index("agent_actions_conversation_idx").on(table.conversationId),
    index("agent_actions_message_idx").on(table.messageId),
    index("agent_actions_expires_idx").on(table.expiresAt),
    // Ch.4: partial index for executor pre-flight lookups (non-null only).
    index("agent_actions_linked_drift_finding_idx")
      .on(table.linkedDriftFindingId)
      .where(sql`linked_drift_finding_id IS NOT NULL`),
    // Value-feed (ER11): serves the propose-pass dedup guards (pending-by-KR +
    // recently-declined-value lookups). Partial — most agent actions have no KR.
    index("agent_actions_linked_kr_idx")
      .on(table.linkedKeyResultId)
      .where(sql`linked_key_result_id IS NOT NULL`),
  ]
);

// Watch rules (2026-11-16, spec docs/superpowers/specs/2026-11-16-watch-rules-design.md):
// a workspace asks Pace to watch one Key Result, initiative or plan, and the
// job in server/lib/watch-rules tells someone when the condition turns true.
export const watchTriggerEnum = pgEnum("watch_trigger", ["kr_no_checkin", "kr_at_risk", "initiative_blocked"]);
export const watchActionEnum = pgEnum("watch_action", ["notify", "notify_and_slack_dm"]);
export const watchRuleStatusEnum = pgEnum("watch_rule_status", ["active", "paused"]);

export const watchRules = pgTable(
  "watch_rules",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    // SET NULL: the rule belongs to the workspace and outlives its creator.
    createdByUserId: varchar("created_by_user_id", { length: 36 }).references(() => users.id, {
      onDelete: "set null",
    }),
    trigger: watchTriggerEnum("trigger").notNull(),
    // Exactly one target (watch_rules_one_target). CASCADE: deleting the target deletes the rule.
    keyResultId: varchar("key_result_id", { length: 36 }).references(() => keyResults.id, { onDelete: "cascade" }),
    initiativeId: varchar("initiative_id", { length: 36 }).references(() => initiatives.id, { onDelete: "cascade" }),
    planId: varchar("plan_id", { length: 36 }).references(() => plans.id, { onDelete: "cascade" }),
    // Days for kr_no_checkin and initiative_blocked; null for kr_at_risk.
    thresholdDays: integer("threshold_days"),
    action: watchActionEnum("action").notNull().default("notify"),
    status: watchRuleStatusEnum("status").notNull().default("active"),
    lastFiredAt: timestamp("last_fired_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("watch_rules_workspace_idx").on(table.workspaceId),
    // The same watch twice is one watch.
    unique("watch_rules_identity")
      .on(table.workspaceId, table.trigger, table.keyResultId, table.initiativeId, table.planId, table.thresholdDays, table.action)
      .nullsNotDistinct(),
    check("watch_rules_one_target", sql`num_nonnulls(${table.keyResultId}, ${table.initiativeId}, ${table.planId}) = 1`),
  ]
);

// One row: this rule fired for this item and the item has not cleared yet.
// Deleted when it clears, which re-arms it. The unique pair is the single
// flight: only the server whose insert lands sends anything.
export const watchRuleFirings = pgTable(
  "watch_rule_firings",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    ruleId: varchar("rule_id", { length: 36 })
      .notNull()
      .references(() => watchRules.id, { onDelete: "cascade" }),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    entityId: varchar("entity_id", { length: 36 }).notNull(), // the Key Result or initiative
    agentActionId: varchar("agent_action_id", { length: 36 }).references(() => agentActions.id, {
      onDelete: "set null",
    }),
    firedAt: timestamp("fired_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [unique("watch_rule_firings_rule_entity").on(table.ruleId, table.entityId)]
);

export type WatchRule = typeof watchRules.$inferSelect;
export type WatchRuleFiring = typeof watchRuleFirings.$inferSelect;

// ============================================================================
// SAVED ROADMAPS
// ============================================================================

export const roadmapViewTypeEnum = pgEnum("roadmap_view_type", ["timeline", "kanban", "now_next_later"]);

export const roadmaps = pgTable(
  "roadmaps",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 120 }).notNull(),
    revision: integer("revision").notNull().default(0),
    viewType: roadmapViewTypeEnum("view_type").notNull().default("timeline"),
    // Parsed through parseRoadmapConfig (shared/roadmaps.ts) on every read.
    config: jsonb("config").notNull().default({}),
    isBuiltIn: boolean("is_built_in").notNull().default(false),
    createdByUserId: varchar("created_by_user_id", { length: 36 }).references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("roadmaps_workspace_idx").on(table.workspaceId),
    uniqueIndex("roadmaps_one_built_in")
      .on(table.workspaceId)
      .where(sql`is_built_in`),
  ]
);

export type Roadmap = typeof roadmaps.$inferSelect;

export const roadmapPersonalViews = pgTable("roadmap_personal_views", {
  id: varchar("id", { length: 36 }).primaryKey().default(sql`gen_random_uuid()`),
  roadmapId: varchar("roadmap_id", { length: 36 }).notNull().references(() => roadmaps.id, { onDelete: "cascade" }),
  userId: varchar("user_id", { length: 36 }).notNull().references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 120 }).notNull(),
  filters: jsonb("filters").notNull(),
}, t => [index("roadmap_personal_user_idx").on(t.userId, t.roadmapId)]);

// One ordered planning board per workspace. A single revision protects cross-column moves.
export const roadmapPlanning = pgTable("roadmap_planning", {
  workspaceId: varchar("workspace_id", { length: 36 }).primaryKey().references(() => workspaces.id, { onDelete: "cascade" }),
  revision: integer("revision").notNull().default(0),
  items: jsonb("items").notNull().default([]),
});

// One public share link per roadmap. Only the SHA-256 of the token is stored.
export const roadmapShares = pgTable("roadmap_shares", {
  approved: jsonb("approved").$type<{ pairs: string[]; includeDrafts: boolean }>(),
  id: varchar("id", { length: 36 })
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  workspaceId: varchar("workspace_id", { length: 36 })
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  roadmapId: varchar("roadmap_id", { length: 36 })
    .notNull()
    .unique()
    .references(() => roadmaps.id, { onDelete: "cascade" }),
  createdByUserId: varchar("created_by_user_id", { length: 36 }).references(() => users.id, {
    onDelete: "set null",
  }),
  tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// ============================================================================
// STRATEGY ROOMS & DECISIONS
// ============================================================================

export const strategyRooms = pgTable(
  "strategy_rooms",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 255 }).notNull(),
    description: text("description"),
    roomType: strategyRoomTypeEnum("room_type").notNull(),
    status: strategyRoomStatusEnum("status").default("active").notNull(),
    createdByUserId: varchar("created_by_user_id", { length: 36 })
      .notNull()
      .references(() => users.id), // L35: block, never cascade (shared content),
    planId: varchar("plan_id", { length: 36 }).references(() => plans.id, {
      onDelete: "set null",
    }),
    teamId: varchar("team_id", { length: 36 }).references(() => teams.id, {
      onDelete: "set null",
    }),
    facilitatorPrompt: text("facilitator_prompt"),
    summary: text("summary"),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("strategy_rooms_workspace_idx").on(table.workspaceId),
    index("strategy_rooms_status_idx").on(table.status),
    index("strategy_rooms_type_idx").on(table.roomType),
    index("strategy_rooms_plan_idx").on(table.planId),
    index("strategy_rooms_team_idx").on(table.teamId),
  ]
);

export const strategyRoomParticipants = pgTable(
  "strategy_room_participants",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    roomId: varchar("room_id", { length: 36 })
      .notNull()
      .references(() => strategyRooms.id, { onDelete: "cascade" }),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: roomParticipantRoleEnum("role").default("participant").notNull(),
    joinedAt: timestamp("joined_at", { withTimezone: true }).defaultNow().notNull(),
    leftAt: timestamp("left_at", { withTimezone: true }),
  },
  (table) => [
    index("strategy_room_participants_room_idx").on(table.roomId),
    index("strategy_room_participants_user_idx").on(table.userId),
    unique("strategy_room_participant_unique").on(table.roomId, table.userId),
  ]
);

export const strategicDecisions = pgTable(
  "strategic_decisions",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    roomId: varchar("room_id", { length: 36 }).references(
      () => strategyRooms.id,
      { onDelete: "set null" }
    ),
    planId: varchar("plan_id", { length: 36 }).references(() => plans.id, {
      onDelete: "set null",
    }),
    title: varchar("title", { length: 500 }).notNull(),
    description: text("description"),
    rationale: text("rationale"),
    status: strategicDecisionStatusEnum("status").default("proposed").notNull(),
    impact: strategicDecisionImpactEnum("impact").default("medium").notNull(),
    decidedByUserId: varchar("decided_by_user_id", { length: 36 })
      .notNull()
      .references(() => users.id), // L35: block, never cascade (shared content),
    linkedObjectiveId: varchar("linked_objective_id", { length: 36 }).references(
      () => objectives.id,
      { onDelete: "set null" }
    ),
    linkedKeyResultId: varchar("linked_key_result_id", { length: 36 }).references(
      () => keyResults.id,
      { onDelete: "set null" }
    ),
    linkedInitiativeId: varchar("linked_initiative_id", { length: 36 }).references(
      () => initiatives.id,
      { onDelete: "set null" }
    ),
    context: jsonb("context"),
    tags: text("tags").array(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("strategic_decisions_workspace_idx").on(table.workspaceId),
    index("strategic_decisions_room_idx").on(table.roomId),
    index("strategic_decisions_plan_idx").on(table.planId),
    index("strategic_decisions_status_idx").on(table.status),
    index("strategic_decisions_impact_idx").on(table.impact),
  ]
);

// ============================================================================
// WORKSPACE API KEYS (Control Plane)
// ============================================================================

export const workspaceApiKeys = pgTable("workspace_api_keys", {
  id: varchar("id", { length: 36 }).primaryKey().default(sql`gen_random_uuid()`),
  workspaceId: varchar("workspace_id", { length: 36 }).notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 100 }).notNull(),
  keyPrefix: varchar("key_prefix", { length: 12 }).notNull(),
  keyHash: varchar("key_hash", { length: 128 }).notNull(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  createdByUserId: varchar("created_by_user_id", { length: 36 }).notNull()
    .references(() => users.id, { onDelete: "set null" }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  revokedByUserId: varchar("revoked_by_user_id", { length: 36 })
    .references(() => users.id, { onDelete: "set null" }),
  // Set: the key acts as this agent member. Null: a workspace-wide key (Pace acts).
  agentUserId: varchar("agent_user_id", { length: 36 })
    .references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("workspace_api_keys_workspace_idx").on(table.workspaceId),
  index("workspace_api_keys_hash_idx").on(table.keyHash),
  index("workspace_api_keys_agent_user_idx").on(table.agentUserId),
]);

// ============================================================================
// ZOD SCHEMAS FOR VALIDATION
// ============================================================================

// Users
export const insertUserSchema = createInsertSchema(users).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  lastLoginAt: true,
  isSystemAdmin: true,
});
export const selectUserSchema = createSelectSchema(users);
export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;

// Workspaces
export const insertWorkspaceSchema = createInsertSchema(workspaces).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export const selectWorkspaceSchema = createSelectSchema(workspaces);
export type InsertWorkspace = z.infer<typeof insertWorkspaceSchema>;
export type Workspace = typeof workspaces.$inferSelect;

// Workspace Members
export const insertWorkspaceMemberSchema = createInsertSchema(workspaceMembers).omit({
  id: true,
  createdAt: true,
});
export type InsertWorkspaceMember = z.infer<typeof insertWorkspaceMemberSchema>;
export type WorkspaceMember = typeof workspaceMembers.$inferSelect;

// Teams
export const insertTeamSchema = createInsertSchema(teams).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export const selectTeamSchema = createSelectSchema(teams);
export type InsertTeam = z.infer<typeof insertTeamSchema>;
export type Team = typeof teams.$inferSelect;

// User Team Roles
export const insertUserTeamRoleSchema = createInsertSchema(userTeamRoles).omit({
  id: true,
  createdAt: true,
});
export type InsertUserTeamRole = z.infer<typeof insertUserTeamRoleSchema>;
export type UserTeamRole = typeof userTeamRoles.$inferSelect;

// Plans
export const insertPlanSchema = createInsertSchema(plans).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  progressPercentage: true,
});
export const selectPlanSchema = createSelectSchema(plans);
export type InsertPlan = z.infer<typeof insertPlanSchema>;
export type Plan = typeof plans.$inferSelect;

// Objectives
export const insertObjectiveSchema = createInsertSchema(objectives).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export const selectObjectiveSchema = createSelectSchema(objectives);
export type InsertObjective = z.infer<typeof insertObjectiveSchema>;
export type Objective = typeof objectives.$inferSelect;

// Key Results
export const insertKeyResultSchema = createInsertSchema(keyResults).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  progressPercentage: true,
});
export const selectKeyResultSchema = createSelectSchema(keyResults);
export type InsertKeyResult = z.infer<typeof insertKeyResultSchema>;
export type KeyResult = typeof keyResults.$inferSelect;

// KR Check-ins
export const insertKrCheckinSchema = createInsertSchema(krCheckins).omit({
  id: true,
  createdAt: true,
});
export const selectKrCheckinSchema = createSelectSchema(krCheckins);
export type InsertKrCheckin = z.infer<typeof insertKrCheckinSchema>;
export type KrCheckin = typeof krCheckins.$inferSelect;

// KR Relationships
export const insertKrRelationshipSchema = createInsertSchema(krRelationships).omit({
  id: true,
  createdAt: true,
});
export const selectKrRelationshipSchema = createSelectSchema(krRelationships);
export type InsertKrRelationship = z.infer<typeof insertKrRelationshipSchema>;
export type KrRelationship = typeof krRelationships.$inferSelect;

// Initiatives
export const insertInitiativeSchema = createInsertSchema(initiatives).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  progressPercentage: true,
  externalLastSyncedAt: true,
});
export const selectInitiativeSchema = createSelectSchema(initiatives);
export type InsertInitiative = z.infer<typeof insertInitiativeSchema>;
export type Initiative = typeof initiatives.$inferSelect;

export const insertTaskSchema = createInsertSchema(tasks).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertTask = z.infer<typeof insertTaskSchema>;
export type Task = typeof tasks.$inferSelect;
export type TaskComment = typeof taskComments.$inferSelect;
export type Cycle = typeof cycles.$inferSelect;

// Initiative Comments
export const insertInitiativeCommentSchema = createInsertSchema(initiativeComments).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  isDeleted: true,
});
export type InsertInitiativeComment = z.infer<typeof insertInitiativeCommentSchema>;
export type InitiativeComment = typeof initiativeComments.$inferSelect;

// User Invitations
export const insertUserInvitationSchema = createInsertSchema(userInvitations).omit({
  id: true,
  createdAt: true,
  acceptedAt: true,
});
export type InsertUserInvitation = z.infer<typeof insertUserInvitationSchema>;
export type UserInvitation = typeof userInvitations.$inferSelect;

// Notifications
export const insertNotificationSchema = createInsertSchema(notifications).omit({
  id: true,
  createdAt: true,
  isRead: true,
});
export type InsertNotification = z.infer<typeof insertNotificationSchema>;
export type Notification = typeof notifications.$inferSelect;

// Pulse Messages
export const insertPulseMessageSchema = createInsertSchema(pulseMessages).omit({
  id: true,
  createdAt: true,
});
export type InsertPulseMessage = z.infer<typeof insertPulseMessageSchema>;
export type PulseMessage = typeof pulseMessages.$inferSelect;

// Beta Feedback
export const insertBetaFeedbackSchema = createInsertSchema(betaFeedback).omit({
  id: true,
  createdAt: true,
  status: true,
  adminResponse: true,
  respondedByUserId: true,
  respondedAt: true,
});
export type InsertBetaFeedback = z.infer<typeof insertBetaFeedbackSchema>;
export type BetaFeedback = typeof betaFeedback.$inferSelect;

// Beta Applications
export const insertBetaApplicationSchema = createInsertSchema(betaApplications).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  status: true,
  reviewedByUserId: true,
  reviewedAt: true,
  adminNotes: true,
});
export const selectBetaApplicationSchema = createSelectSchema(betaApplications);
export type InsertBetaApplication = z.infer<typeof insertBetaApplicationSchema>;
export type BetaApplication = typeof betaApplications.$inferSelect;

// Strategy Events
export const insertStrategyEventSchema = createInsertSchema(strategyEvents).omit({
  id: true,
  createdAt: true,
});
export type InsertStrategyEvent = z.infer<typeof insertStrategyEventSchema>;
export type StrategyEvent = typeof strategyEvents.$inferSelect;

// Strategy Patterns
export const insertStrategyPatternSchema = createInsertSchema(strategyPatterns).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  computedAt: true,
});
export type InsertStrategyPattern = z.infer<typeof insertStrategyPatternSchema>;
export type StrategyPattern = typeof strategyPatterns.$inferSelect;

// Documents
export const insertDocumentSchema = createInsertSchema(documents).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  processedAt: true,
  processingError: true,
  extractedTextLength: true,
  processingTokensUsed: true,
  isDeleted: true,
});
export type InsertDocument = z.infer<typeof insertDocumentSchema>;
export type Document = typeof documents.$inferSelect;

// Document Insights
export const insertDocumentInsightSchema = createInsertSchema(documentInsights).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertDocumentInsight = z.infer<typeof insertDocumentInsightSchema>;
export type DocumentInsight = typeof documentInsights.$inferSelect;

// Alignment Reports
export const insertAlignmentReportSchema = createInsertSchema(alignmentReports).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  resolvedAt: true,
});
export type InsertAlignmentReport = z.infer<typeof insertAlignmentReportSchema>;
export type AlignmentReport = typeof alignmentReports.$inferSelect;

// Agent Actions
export const insertAgentActionSchema = createInsertSchema(agentActions).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  approvedAt: true,
  executedAt: true,
  executionResult: true,
  errorMessage: true,
  approvedByUserId: true,
});
export const selectAgentActionSchema = createSelectSchema(agentActions);
export type InsertAgentAction = z.infer<typeof insertAgentActionSchema>;
export type AgentAction = typeof agentActions.$inferSelect;

// Strategy Rooms
export const insertStrategyRoomSchema = createInsertSchema(strategyRooms).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  completedAt: true,
  summary: true,
});
export const selectStrategyRoomSchema = createSelectSchema(strategyRooms);
export type InsertStrategyRoom = z.infer<typeof insertStrategyRoomSchema>;
export type StrategyRoom = typeof strategyRooms.$inferSelect;

// Strategy Room Participants
export const insertStrategyRoomParticipantSchema = createInsertSchema(strategyRoomParticipants).omit({
  id: true,
  joinedAt: true,
  leftAt: true,
});
export type InsertStrategyRoomParticipant = z.infer<typeof insertStrategyRoomParticipantSchema>;
export type StrategyRoomParticipant = typeof strategyRoomParticipants.$inferSelect;

// Strategic Decisions
export const insertStrategicDecisionSchema = createInsertSchema(strategicDecisions).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export const selectStrategicDecisionSchema = createSelectSchema(strategicDecisions);
export type InsertStrategicDecision = z.infer<typeof insertStrategicDecisionSchema>;
export type StrategicDecision = typeof strategicDecisions.$inferSelect;

// Workspace API Keys
export const insertWorkspaceApiKeySchema = createInsertSchema(workspaceApiKeys).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  lastUsedAt: true,
  revokedAt: true,
  revokedByUserId: true,
});
export type InsertWorkspaceApiKey = z.infer<typeof insertWorkspaceApiKeySchema>;
export type WorkspaceApiKey = typeof workspaceApiKeys.$inferSelect;

// ============================================================================
// PREDICTIVE INTELLIGENCE
// ============================================================================

export const predictionConfidenceEnum = pgEnum("prediction_confidence", [
  "high",
  "medium",
  "low",
]);

export const simulationStatusEnum = pgEnum("simulation_status", [
  "pending",
  "running",
  "completed",
  "failed",
]);

export const krPredictions = pgTable(
  "kr_predictions",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    keyResultId: varchar("key_result_id", { length: 36 })
      .notNull()
      .references(() => keyResults.id, { onDelete: "cascade" }),
    achievementProbability: integer("achievement_probability").notNull(), // 0-100
    confidence: predictionConfidenceEnum("confidence").notNull(),
    factors: jsonb("factors").notNull(), // Array of { name, weight, score, detail }
    recommendation: text("recommendation"),
    predictedFinalValue: decimal("predicted_final_value", { precision: 20, scale: 4 }),
    predictedAt: timestamp("predicted_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("kr_predictions_workspace_idx").on(table.workspaceId),
    index("kr_predictions_key_result_idx").on(table.keyResultId),
    index("kr_predictions_predicted_at_idx").on(table.predictedAt),
  ]
);

export const capacityForecasts = pgTable(
  "capacity_forecasts",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    teamId: varchar("team_id", { length: 36 }).references(() => teams.id, {
      onDelete: "set null",
    }),
    forecastPeriodStart: date("forecast_period_start").notNull(),
    forecastPeriodEnd: date("forecast_period_end").notNull(),
    slackCapacityPercent: decimal("slack_capacity_percent", { precision: 5, scale: 2 }),
    activeInitiativeLoad: integer("active_initiative_load"),
    predictedSlips: jsonb("predicted_slips"), // Array of { initiativeId, name, originalEnd, predictedEnd, reason }
    recommendations: jsonb("recommendations"), // Array of { priority, text, initiativeId? }
    data: jsonb("data"), // Additional computed data
    computedAt: timestamp("computed_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("capacity_forecasts_workspace_idx").on(table.workspaceId),
    index("capacity_forecasts_team_idx").on(table.teamId),
    index("capacity_forecasts_computed_at_idx").on(table.computedAt),
  ]
);

export const strategySimulations = pgTable(
  "strategy_simulations",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conversationId: varchar("conversation_id", { length: 36 }),
    scenarioDescription: text("scenario_description").notNull(),
    simulationResult: jsonb("simulation_result"), // { summary, impacts[], risks[], opportunities[], recommendation }
    status: simulationStatusEnum("status").default("pending").notNull(),
    tokenCount: integer("token_count"),
    computedAt: timestamp("computed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("strategy_simulations_workspace_idx").on(table.workspaceId),
    index("strategy_simulations_user_idx").on(table.userId),
    index("strategy_simulations_created_at_idx").on(table.createdAt),
  ]
);

// Insert/Select schemas & types for Predictive Intelligence
export const insertKrPredictionSchema = createInsertSchema(krPredictions).omit({
  id: true,
  createdAt: true,
});
export type InsertKrPrediction = z.infer<typeof insertKrPredictionSchema>;
export type KrPrediction = typeof krPredictions.$inferSelect;

export const insertCapacityForecastSchema = createInsertSchema(capacityForecasts).omit({
  id: true,
  createdAt: true,
});
export type InsertCapacityForecast = z.infer<typeof insertCapacityForecastSchema>;
export type CapacityForecast = typeof capacityForecasts.$inferSelect;

export const insertStrategySimulationSchema = createInsertSchema(strategySimulations).omit({
  id: true,
  createdAt: true,
});
export const selectStrategySimulationSchema = createSelectSchema(strategySimulations);
export type InsertStrategySimulation = z.infer<typeof insertStrategySimulationSchema>;
export type StrategySimulation = typeof strategySimulations.$inferSelect;

// ============================================================================
// INITIATIVE DEPENDENCIES — "blocks" relationships between initiatives
// ============================================================================

export const initiativeDependencies = pgTable(
  "initiative_dependencies",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    fromInitiativeId: varchar("from_initiative_id", { length: 36 })
      .notNull()
      .references(() => initiatives.id, { onDelete: "cascade" }),
    toInitiativeId: varchar("to_initiative_id", { length: 36 })
      .notNull()
      .references(() => initiatives.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("initiative_dep_unique").on(table.fromInitiativeId, table.toInitiativeId),
    index("initiative_deps_workspace_idx").on(table.workspaceId),
    index("initiative_deps_from_idx").on(table.fromInitiativeId),
    index("initiative_deps_to_idx").on(table.toInitiativeId),
  ]
);

export type InitiativeDependency = typeof initiativeDependencies.$inferSelect;

// ============================================================================
// WAITLIST SIGNUPS
// ============================================================================

// Rebrand phase 2 G3 (2026-08-28): the waitlist card asks company / team size /
// where work lives - all optional, stored together under one nullable jsonb
// column rather than three more nullable varchar columns.
export type WaitlistDetails = {
  company?: string;
  teamSize?: "1-10" | "11-50" | "51-200" | "200+";
  workLives?: string;
};

export const waitlistSignups = pgTable(
  "waitlist_signups",
  {
    id: varchar("id", { length: 36 })
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    email: varchar("email", { length: 320 }).notNull(),
    emailLower: varchar("email_lower", { length: 320 }).notNull(),
    source: varchar("source", { length: 64 }).notNull().default("home"),
    userAgent: text("user_agent"),
    ipHash: varchar("ip_hash", { length: 64 }),
    referer: text("referer"),
    details: jsonb("details").$type<WaitlistDetails>(),
    welcomeEmailSentAt: timestamp("welcome_email_sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("waitlist_email_lower_unique").on(table.emailLower),
    index("waitlist_created_at_idx").on(table.createdAt),
  ],
);

export const waitlistTeamSizes = ["1-10", "11-50", "51-200", "200+"] as const;

export const insertWaitlistSignupSchema = createInsertSchema(waitlistSignups, {
  email: z.string().trim().email().max(320),
  source: z.string().trim().max(64).optional(),
})
  .pick({ email: true, source: true })
  .extend({
    company: z.string().trim().max(120).optional(),
    teamSize: z.enum(waitlistTeamSizes).optional(),
    workLives: z.string().trim().max(200).optional(),
  });

export type WaitlistSignup = typeof waitlistSignups.$inferSelect;
export type InsertWaitlistSignup = z.infer<typeof insertWaitlistSignupSchema>;

// ============================================================================
// RELATIONS (for query builder)
// ============================================================================

export const usersRelations = relations(users, ({ many }) => ({
  workspaceMembers: many(workspaceMembers),
  teamRoles: many(userTeamRoles),
  ownedPlans: many(plans),
  ownedKeyResults: many(keyResults),
  ownedInitiatives: many(initiatives),
  notifications: many(notifications),
  pulseConversations: many(pulseConversations),
}));

export const workspacesRelations = relations(workspaces, ({ many }) => ({
  members: many(workspaceMembers),
  teams: many(teams),
  plans: many(plans),
  initiatives: many(initiatives),
  integrations: many(integrations),
  notifications: many(notifications),
  pulseConversations: many(pulseConversations),
  pulseInsights: many(pulseInsights),
  velocitySnapshots: many(velocitySnapshots),
  aiUsage: many(workspaceAiUsage),
  feedback: many(betaFeedback),
  strategyEvents: many(strategyEvents),
  strategyPatterns: many(strategyPatterns),
  documents: many(documents),
  documentInsights: many(documentInsights),
  alignmentReports: many(alignmentReports),
  agentActions: many(agentActions),
  strategyRooms: many(strategyRooms),
  strategicDecisions: many(strategicDecisions),
  krPredictions: many(krPredictions),
  capacityForecasts: many(capacityForecasts),
  strategySimulations: many(strategySimulations),
  apiKeys: many(workspaceApiKeys),
}));

export const workspaceMembersRelations = relations(workspaceMembers, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [workspaceMembers.workspaceId],
    references: [workspaces.id],
  }),
  user: one(users, {
    fields: [workspaceMembers.userId],
    references: [users.id],
  }),
}));

export const teamsRelations = relations(teams, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [teams.workspaceId],
    references: [workspaces.id],
  }),
  parentTeam: one(teams, {
    fields: [teams.parentTeamId],
    references: [teams.id],
  }),
  members: many(userTeamRoles),
  plans: many(plans),
}));

export const userTeamRolesRelations = relations(userTeamRoles, ({ one }) => ({
  user: one(users, {
    fields: [userTeamRoles.userId],
    references: [users.id],
  }),
  team: one(teams, {
    fields: [userTeamRoles.teamId],
    references: [teams.id],
  }),
}));

export const plansRelations = relations(plans, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [plans.workspaceId],
    references: [workspaces.id],
  }),
  owner: one(users, {
    fields: [plans.ownerId],
    references: [users.id],
  }),
  parentPlan: one(plans, {
    fields: [plans.parentPlanId],
    references: [plans.id],
  }),
  team: one(teams, {
    fields: [plans.teamId],
    references: [teams.id],
  }),
  objectives: many(objectives),
  members: many(planMembers),
  roadmapSettings: many(roadmapSettings),
}));

export const objectivesRelations = relations(objectives, ({ one, many }) => ({
  plan: one(plans, {
    fields: [objectives.planId],
    references: [plans.id],
  }),
  owner: one(users, {
    fields: [objectives.ownerId],
    references: [users.id],
  }),
  keyResults: many(keyResults),
}));

export const keyResultsRelations = relations(keyResults, ({ one, many }) => ({
  objective: one(objectives, {
    fields: [keyResults.objectiveId],
    references: [objectives.id],
  }),
  owner: one(users, {
    fields: [keyResults.ownerId],
    references: [users.id],
  }),
  checkins: many(krCheckins),
  initiativeLinks: many(initiativeKrLinks),
}));

export const initiativesRelations = relations(initiatives, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [initiatives.workspaceId],
    references: [workspaces.id],
  }),
  owner: one(users, {
    fields: [initiatives.ownerId],
    references: [users.id],
  }),
  krLinks: many(initiativeKrLinks),
  comments: many(initiativeComments),
  tags: many(initiativeTags),
}));

export const initiativeKrLinksRelations = relations(initiativeKrLinks, ({ one }) => ({
  initiative: one(initiatives, {
    fields: [initiativeKrLinks.initiativeId],
    references: [initiatives.id],
  }),
  keyResult: one(keyResults, {
    fields: [initiativeKrLinks.keyResultId],
    references: [keyResults.id],
  }),
}));

export const strategyEventsRelations = relations(strategyEvents, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [strategyEvents.workspaceId],
    references: [workspaces.id],
  }),
  team: one(teams, {
    fields: [strategyEvents.teamId],
    references: [teams.id],
  }),
  user: one(users, {
    fields: [strategyEvents.userId],
    references: [users.id],
  }),
}));

export const strategyPatternsRelations = relations(strategyPatterns, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [strategyPatterns.workspaceId],
    references: [workspaces.id],
  }),
  team: one(teams, {
    fields: [strategyPatterns.teamId],
    references: [teams.id],
  }),
}));

export const documentsRelations = relations(documents, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [documents.workspaceId],
    references: [workspaces.id],
  }),
  team: one(teams, {
    fields: [documents.teamId],
    references: [teams.id],
  }),
  uploadedBy: one(users, {
    fields: [documents.uploadedByUserId],
    references: [users.id],
  }),
  insights: many(documentInsights),
}));

export const documentInsightsRelations = relations(documentInsights, ({ one }) => ({
  document: one(documents, {
    fields: [documentInsights.documentId],
    references: [documents.id],
  }),
  workspace: one(workspaces, {
    fields: [documentInsights.workspaceId],
    references: [workspaces.id],
  }),
}));

export const alignmentReportsRelations = relations(alignmentReports, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [alignmentReports.workspaceId],
    references: [workspaces.id],
  }),
  sourceDocument: one(documents, {
    fields: [alignmentReports.sourceDocumentId],
    references: [documents.id],
    relationName: "sourceDocument",
  }),
  relatedDocument: one(documents, {
    fields: [alignmentReports.relatedDocumentId],
    references: [documents.id],
    relationName: "relatedDocument",
  }),
  resolvedBy: one(users, {
    fields: [alignmentReports.resolvedByUserId],
    references: [users.id],
  }),
}));

export const agentActionsRelations = relations(agentActions, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [agentActions.workspaceId],
    references: [workspaces.id],
  }),
  initiatedBy: one(users, {
    fields: [agentActions.initiatedByUserId],
    references: [users.id],
    relationName: "initiatedAgentActions",
  }),
  approvedBy: one(users, {
    fields: [agentActions.approvedByUserId],
    references: [users.id],
    relationName: "approvedAgentActions",
  }),
  conversation: one(pulseConversations, {
    fields: [agentActions.conversationId],
    references: [pulseConversations.id],
  }),
  message: one(pulseMessages, {
    fields: [agentActions.messageId],
    references: [pulseMessages.id],
  }),
  linkedInitiative: one(initiatives, {
    fields: [agentActions.linkedInitiativeId],
    references: [initiatives.id],
  }),
  linkedKeyResult: one(keyResults, {
    fields: [agentActions.linkedKeyResultId],
    references: [keyResults.id],
  }),
}));

export const strategyRoomsRelations = relations(strategyRooms, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [strategyRooms.workspaceId],
    references: [workspaces.id],
  }),
  createdBy: one(users, {
    fields: [strategyRooms.createdByUserId],
    references: [users.id],
  }),
  plan: one(plans, {
    fields: [strategyRooms.planId],
    references: [plans.id],
  }),
  team: one(teams, {
    fields: [strategyRooms.teamId],
    references: [teams.id],
  }),
  participants: many(strategyRoomParticipants),
  decisions: many(strategicDecisions),
}));

export const strategyRoomParticipantsRelations = relations(strategyRoomParticipants, ({ one }) => ({
  room: one(strategyRooms, {
    fields: [strategyRoomParticipants.roomId],
    references: [strategyRooms.id],
  }),
  user: one(users, {
    fields: [strategyRoomParticipants.userId],
    references: [users.id],
  }),
}));

export const strategicDecisionsRelations = relations(strategicDecisions, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [strategicDecisions.workspaceId],
    references: [workspaces.id],
  }),
  room: one(strategyRooms, {
    fields: [strategicDecisions.roomId],
    references: [strategyRooms.id],
  }),
  plan: one(plans, {
    fields: [strategicDecisions.planId],
    references: [plans.id],
  }),
  decidedBy: one(users, {
    fields: [strategicDecisions.decidedByUserId],
    references: [users.id],
  }),
  linkedObjective: one(objectives, {
    fields: [strategicDecisions.linkedObjectiveId],
    references: [objectives.id],
  }),
  linkedKeyResult: one(keyResults, {
    fields: [strategicDecisions.linkedKeyResultId],
    references: [keyResults.id],
  }),
  linkedInitiative: one(initiatives, {
    fields: [strategicDecisions.linkedInitiativeId],
    references: [initiatives.id],
  }),
}));

export const krPredictionsRelations = relations(krPredictions, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [krPredictions.workspaceId],
    references: [workspaces.id],
  }),
  keyResult: one(keyResults, {
    fields: [krPredictions.keyResultId],
    references: [keyResults.id],
  }),
}));

export const capacityForecastsRelations = relations(capacityForecasts, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [capacityForecasts.workspaceId],
    references: [workspaces.id],
  }),
  team: one(teams, {
    fields: [capacityForecasts.teamId],
    references: [teams.id],
  }),
}));

export const strategySimulationsRelations = relations(strategySimulations, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [strategySimulations.workspaceId],
    references: [workspaces.id],
  }),
  user: one(users, {
    fields: [strategySimulations.userId],
    references: [users.id],
  }),
}));

export const initiativeDependenciesRelations = relations(initiativeDependencies, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [initiativeDependencies.workspaceId],
    references: [workspaces.id],
  }),
  fromInitiative: one(initiatives, {
    fields: [initiativeDependencies.fromInitiativeId],
    references: [initiatives.id],
    relationName: "fromDeps",
  }),
  toInitiative: one(initiatives, {
    fields: [initiativeDependencies.toInitiativeId],
    references: [initiatives.id],
    relationName: "toDeps",
  }),
}));

// ============================================================================
// PHASE 1 INTEGRATION INTELLIGENCE
// ============================================================================
// Tables backing the Integration Intelligence arc (per spec §5):
//   - workspaceIntegrationKnowledge: per-integration learned facts (OAuth probes,
//     Pace-inferred, user-taught) at workspace or user scope.
//   - workspaceMemories: Fabric §6-aligned memory store for facts/observations/
//     decisions/preferences with optional pgvector embeddings (column added via
//     raw SQL in T3 boot-SQL — Drizzle has no native vector type).
//   - integrationCatalog: catalog-driven adapter source of truth for the Composio
//     and native integration listings.

export const workspaceIntegrationKnowledge = pgTable(
  "workspace_integration_knowledge",
  {
    id: varchar("id", { length: 36 }).primaryKey().default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    // Intentionally varchar (not integrationTypeEnum): the value space is open-ended.
    // Phase 3 (D17) will convert this to a varchar FK to integration_catalog.catalog_key
    // so Composio/MCP adapter keys (e.g. "notion", "salesforce") can land via catalog
    // INSERT rather than a schema migration per integration.
    integrationType: varchar("integration_type", { length: 50 }).notNull(),
    scopeKind: knowledgeScopeKindEnum("scope_kind").notNull().default("workspace"),
    scopeUserId: varchar("scope_user_id", { length: 36 })
      .references(() => users.id, { onDelete: "cascade" }),
    knowledgeKey: varchar("knowledge_key", { length: 200 }).notNull(),
    knowledgeValue: text("knowledge_value").notNull(),
    source: knowledgeSourceEnum("source").notNull(),
    confidence: decimal("confidence", { precision: 3, scale: 2 }).notNull(),
    writtenByUserId: varchar("written_by_user_id", { length: 36 })
      .references(() => users.id, { onDelete: "set null" }),
    writtenAt: timestamp("written_at", { withTimezone: true }).defaultNow().notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    isArchived: boolean("is_archived").default(false).notNull(),
  },
  (table) => [
    index("wik_workspace_integration_idx").on(table.workspaceId, table.integrationType),
    // C6: two partial unique indexes (Postgres NULL gotcha — a single index with a
    // nullable scope_user_id column doesn't enforce uniqueness on workspace-scoped
    // rows where scope_user_id IS NULL, because NULL != NULL).
    uniqueIndex("wik_workspace_active_unique")
      .on(table.workspaceId, table.integrationType, table.knowledgeKey)
      .where(sql`is_archived = false AND scope_kind = 'workspace'`),
    uniqueIndex("wik_user_active_unique")
      .on(table.workspaceId, table.integrationType, table.scopeUserId, table.knowledgeKey)
      .where(sql`is_archived = false AND scope_kind = 'user'`),
  ]
);

export type WorkspaceIntegrationKnowledge = typeof workspaceIntegrationKnowledge.$inferSelect;
export type InsertWorkspaceIntegrationKnowledge = typeof workspaceIntegrationKnowledge.$inferInsert;

export const workspaceMemories = pgTable(
  "workspace_memories",
  {
    id: varchar("id", { length: 36 }).primaryKey().default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    textForEmbedding: text("text_for_embedding"),
    kind: memoryKindEnum("kind").notNull(),
    scopeKind: memoryScopeKindEnum("scope_kind").notNull().default("workspace"),
    scopeTeamId: varchar("scope_team_id", { length: 36 })
      .references(() => teams.id, { onDelete: "cascade" }),
    scopeUserId: varchar("scope_user_id", { length: 36 })
      .references(() => users.id, { onDelete: "cascade" }),
    // Initiative/KR scope FKs left as nullable varchar without FK references for
    // forward-compat — these tables live earlier in the file but tying via FK
    // here would create cascade ambiguity (memories should survive entity
    // archive). Application code resolves the targets.
    scopeInitiativeId: varchar("scope_initiative_id", { length: 36 }),
    scopeKrId: varchar("scope_kr_id", { length: 36 }),
    source: memorySourceEnum("source").notNull(),
    sourceRefs: jsonb("source_refs").notNull().default(sql`'[]'::jsonb`),
    decayPolicy: memoryDecayPolicyEnum("decay_policy").notNull().default("never"),
    confidence: decimal("confidence", { precision: 3, scale: 2 }).notNull().default("1.00"),
    // pgvector embedding column added via raw SQL in boot-SQL (T3); Drizzle has
    // no native vector type. needsEmbedding flags rows awaiting backfill.
    needsEmbedding: boolean("needs_embedding").notNull().default(false),
    supersededBy: varchar("superseded_by", { length: 36 }),
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    createdByUserId: varchar("created_by_user_id", { length: 36 })
      .references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    lastConfirmedAt: timestamp("last_confirmed_at", { withTimezone: true }).defaultNow().notNull(),
    // F3 (boot SQL "F3 memory status"): existing rows default to confirmed and stay live.
    status: memoryStatusEnum("status").notNull().default("confirmed"),
    recallCount: integer("recall_count").notNull().default(0),
    // Soft ref to pace_task_traces.id, no FK: a memory outlives its trace.
    proposedByTaskId: varchar("proposed_by_task_id", { length: 36 }),
  },
  (table) => [
    index("workspace_memories_ws_status_idx").on(table.workspaceId, table.status),
    index("wm_workspace_scope_idx")
      .on(table.workspaceId, table.scopeKind)
      .where(sql`superseded_by IS NULL`),
    index("wm_workspace_kind_idx")
      .on(table.workspaceId, table.kind)
      .where(sql`superseded_by IS NULL`),
  ]
);

export type WorkspaceMemory = typeof workspaceMemories.$inferSelect;
export type InsertWorkspaceMemory = typeof workspaceMemories.$inferInsert;

export const integrationCatalog = pgTable(
  "integration_catalog",
  {
    id: varchar("id", { length: 36 }).primaryKey().default(sql`gen_random_uuid()`),
    catalogKey: varchar("catalog_key", { length: 50 }).notNull().unique(),
    substrate: integrationSubstrateEnum("substrate").notNull(),
    displayName: varchar("display_name", { length: 100 }).notNull(),
    logoUrl: varchar("logo_url", { length: 500 }),
    category: integrationCategoryEnum("category").notNull(),
    status: integrationCatalogStatusEnum("status").notNull().default("request_access"),
    oauthScopesRequired: jsonb("oauth_scopes_required").notNull().default(sql`'[]'::jsonb`),
    // Phase 3A: typed via the shared ActionMapping contract (validated on write).
    supportedActions: jsonb("supported_actions").$type<ActionMapping[]>().notNull().default(sql`'[]'::jsonb`),
    // Phase 3A: the Composio auth config id (ac_…) per app; set in Phase 3B for
    // composio-substrate rows, null for native. Required before connectedAccounts.initiate.
    composioAuthConfigId: varchar("composio_auth_config_id", { length: 50 }),
    capabilityBlurb: varchar("capability_blurb", { length: 280 }),
    notes: text("notes"),
    addedAt: timestamp("added_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    // Reads-only auto-derive: when this app's read actions were last enumerated
    // (idempotency / re-derive window). Boot-SQL ADD COLUMN; nullable.
    actionsDerivedAt: timestamp("actions_derived_at", { withTimezone: true }),
    // Operator health flag: all three null when the row is healthy. Written by
    // server/lib/integrations/catalog/catalog-health.ts, read by System Admin.
    healthIssue: integrationCatalogHealthIssueEnum("health_issue"),
    healthReason: varchar("health_reason", { length: 500 }),
    healthSince: timestamp("health_since", { withTimezone: true }),
  },
  (table) => [
    index("ic_status_idx").on(table.status, table.category),
    index("ic_substrate_idx").on(table.substrate, table.status),
  ]
);

export type IntegrationCatalogEntry = typeof integrationCatalog.$inferSelect;
export type InsertIntegrationCatalogEntry = typeof integrationCatalog.$inferInsert;

// ============================================================================
// AGENTIC METRIC RESOLVER — READ GAPS
// ============================================================================

export const readGapDataTypeEnum = pgEnum("read_gap_data_type", [
  "metric",
  "document",
  "activity",
]);

export const readGapReasonEnum = pgEnum("read_gap_reason", [
  "auth",
  "scope",
  "not_found",
  "ambiguous",
  "unsupported",
  "execution_error",
  "timeout",
  "wrong_value",
]);

export const readGaps = pgTable(
  "read_gaps",
  {
    id: varchar("id", { length: 36 }).primaryKey().default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    conversationId: varchar("conversation_id", { length: 36 }),
    dataType: readGapDataTypeEnum("data_type").notNull(),
    tool: varchar("tool", { length: 80 }).notNull(),
    targetKey: varchar("target_key", { length: 120 }).notNull(),
    targetPhrase: varchar("target_phrase", { length: 300 }).notNull(),
    reason: readGapReasonEnum("reason").notNull(),
    actionName: varchar("action_name", { length: 200 }),
    resolverVersion: varchar("resolver_version", { length: 40 }),
    contextJson: jsonb("context_json"),
    demand: boolean("demand").notNull().default(false),
    occurrenceCount: integer("occurrence_count").notNull().default(1),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // NULLS NOT DISTINCT: resolver_version is nullable, and a plain unique
    // index never dedupes two NULL rows (review L37).
    unique("read_gaps_dedupe_unique")
      .on(
        table.workspaceId,
        table.dataType,
        table.tool,
        table.targetKey,
        table.reason,
        table.resolverVersion,
      )
      .nullsNotDistinct(),
    index("read_gaps_workspace_idx").on(table.workspaceId),
  ]
);

export type ReadGap = typeof readGaps.$inferSelect;
export type InsertReadGap = typeof readGaps.$inferInsert;

// ============================================================================
// F3 BILL FENCE: PACE TASK TRACES (spec 2026-10-15 section 4.1)
// ============================================================================

export const paceTaskKindEnum = pgEnum("pace_task_kind", ["nightly_narrative", "nightly_cycle"]);

export const paceTaskStatusEnum = pgEnum("pace_task_status", [
  "running",
  "completed",
  "skipped",
  "failed",
]);

export const paceTaskTraces = pgTable(
  "pace_task_traces",
  {
    id: varchar("id", { length: 36 }).primaryKey().default(sql`gen_random_uuid()`),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    kind: paceTaskKindEnum("kind").notNull(),
    status: paceTaskStatusEnum("status").notNull().default("running"),
    skipReason: text("skip_reason"), // 'cap', 'no_input', 'not_eligible', 'lock_held'
    tokenCap: integer("token_cap").notNull(), // weighted tokens allowed for this task
    weightedTokens: integer("weighted_tokens").notNull().default(0),
    // [{at, step, kind: model_call|tool_call|memory_hit|verdict|skip, detail}]
    steps: jsonb("steps").notNull().default(sql`'[]'::jsonb`),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    index("pace_task_traces_ws_started_idx").on(table.workspaceId, table.startedAt.desc()),
  ]
);

export type PaceTaskTrace = typeof paceTaskTraces.$inferSelect;
export type InsertPaceTaskTrace = typeof paceTaskTraces.$inferInsert;
