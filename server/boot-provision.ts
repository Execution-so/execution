// Boot-time schema provisioning + seeds — the single source of truth for the
// idempotent boot-SQL that brings a fresh DB up to app-runtime shape (pgvector
// extension + embedding column, additive columns, enum values, catalog seeds,
// FKs, the pace-system user). Extracted from server/index.ts so the SAME
// sequence runs at app boot AND against the CI test DB
// (server/scripts/provision-test-db.ts) — keeping CI's Postgres in lockstep
// with production, with no drift and no hand-mirrored SQL.
//
// FATAL steps call process.exit(1) (preserves app-boot fail-fast semantics and
// fails the CI provision step on real breakage). Non-fatal steps warn. The
// caller passes the pool to use; the imported seeds use the shared db
// (DATABASE_URL) internally, so set DATABASE_URL before invoking.
import path from "path";
import type { Pool } from "pg";
import { seedPaceSystemUser } from "./scripts/seed-pace-system-user";
import { provisionComposio } from "./edition-apps";
import { getTierConfig, isSelfHosted } from "./lib/billing/tier-config";
import * as schema from "@shared/schema";
import { is, getTableColumns, getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { PgTable, PgTimestamp, PgTimestampString } from "drizzle-orm/pg-core";

/**
 * Builds and upgrades a self-hosted database from the SQL files in ./migrations
 * (`npx drizzle-kit generate` writes them from shared/schema.ts; CI fails when
 * the two drift apart). Each file runs once, recorded in drizzle.__drizzle_migrations.
 *
 * Not `drizzle-kit push`: push compares the schema against the live database
 * and drops what the schema does not declare, which includes every column that
 * only the boot SQL below creates (the pgvector embedding column, for one).
 *
 * FATAL: nothing after this step works without tables.
 */
export async function runSelfHostMigrations(pool: Pool): Promise<void> {
  try {
    await migrate(drizzle(pool), { migrationsFolder: path.resolve(process.cwd(), "migrations") });
    console.log("[migrate] schema is current");
  } catch (err) {
    console.error("[migrate] FATAL: schema migration failed:", err);
    process.exit(1);
  }
}

export async function runBootProvisioning(pool: Pool): Promise<void> {
  // Self-hosted only. Cloud databases follow their own discipline (additive SQL
  // on prod first, then the boot SQL below) and never run the migration files.
  if (isSelfHosted()) await runSelfHostMigrations(pool);

  // Run pending schema migrations (safe to run multiple times)
  try {
    await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS google_id VARCHAR(255)");
    await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS users_google_id_idx ON users (google_id)");
    console.log("[migration] google_id column ensured");
  } catch (migErr) {
    console.warn("[migration] google_id migration warning:", migErr);
  }

  // Backfill onboarding_completed for any workspace that already has content
  // (workspaces created before onboarding tracking was added).
  //
  // Phase 2 fix: exclude workspaces whose ONLY plans are drafts. Phase 2 introduces
  // the draft → commit lifecycle — workspaces with a draft plan but no committed
  // (active/etc.) plan are NOT yet onboarded. Without this filter, every server
  // restart would auto-commit any in-flight draft, defeating Phase 2's gate.
  try {
    const result = await pool.query(`
      UPDATE workspaces
      SET onboarding_completed = true, updated_at = NOW()
      WHERE onboarding_completed = false
      AND id IN (SELECT DISTINCT workspace_id FROM plans WHERE status != 'draft')
    `);
    if (result.rowCount && result.rowCount > 0) {
      console.log(`[migration] backfilled onboarding_completed for ${result.rowCount} workspace(s)`);
    }
  } catch (obErr) {
    console.warn("[migration] onboarding backfill warning:", obErr);
  }

  // Strategic Drift Detector — Phase 4 GitHub event types.
  // Adds 5 new strategy_event_type enum values for GitHub App webhooks.
  // Idempotent via ADD VALUE IF NOT EXISTS (Postgres 9.6+).
  try {
    await pool.query(`ALTER TYPE strategy_event_type ADD VALUE IF NOT EXISTS 'commit_pushed'`);
    await pool.query(`ALTER TYPE strategy_event_type ADD VALUE IF NOT EXISTS 'pr_opened'`);
    await pool.query(`ALTER TYPE strategy_event_type ADD VALUE IF NOT EXISTS 'pr_merged'`);
    await pool.query(`ALTER TYPE strategy_event_type ADD VALUE IF NOT EXISTS 'deployment_completed'`);
    await pool.query(`ALTER TYPE strategy_event_type ADD VALUE IF NOT EXISTS 'release_published'`);
    console.log("[migration] strategy_event_type GitHub values ensured");
  } catch (ghEnumErr) {
    console.warn("[migration] GitHub event-type enum warning:", ghEnumErr);
  }

  // Ensures pace_citation_source enum values that were added schema-only.
  //  - 'documents' (R2, PR #96): get_document_insights cites the documents row.
  //    Added to the schema enum but never to the boot-SQL, so prod (which deploys
  //    via `npm run start`, not `db:push`) was missing it. Dormant until a tool
  //    emits a documents citation; ensured here to close the gap.
  //  - 'github_pr' / 'github_commit' (W22): Pace tools that read PRs and commits
  //    cite GitHub artifacts via the Bucket 2 ch.2 citation contract.
  // Idempotent via ADD VALUE IF NOT EXISTS (Postgres 9.6+).
  try {
    await pool.query(`ALTER TYPE pace_citation_source ADD VALUE IF NOT EXISTS 'documents'`);
    await pool.query(`ALTER TYPE pace_citation_source ADD VALUE IF NOT EXISTS 'github_pr'`);
    await pool.query(`ALTER TYPE pace_citation_source ADD VALUE IF NOT EXISTS 'github_commit'`);
    console.log("[migration] pace_citation_source values ensured (documents, github_pr, github_commit)");
  } catch (pcsEnumErr) {
    console.warn("[migration] pace_citation_source enum warning:", pcsEnumErr);
  }

  // Pace Ch.3 KR-detail surface — enum value + partial unique index.
  // Prod deploys via `npm run start` (not `db:push`), so schema-only additions
  // (Task 2 of the Ch.3 plan) must be ensured here. Idempotent.
  try {
    await pool.query(`ALTER TYPE pace_narrative_surface ADD VALUE IF NOT EXISTS 'kr-detail'`);
    await pool.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS pace_narratives_kr_unique
       ON pace_narratives (workspace_id, surface, surface_entity_id)
       WHERE surface = 'kr-detail' AND user_id IS NULL`,
    );
    console.log("[migration] pace_narrative_surface 'kr-detail' + index ensured");
  } catch (krEnumErr) {
    console.warn("[migration] kr-detail surface migration warning:", krEnumErr);
  }

  // Strategic Drift Detector — Phase 2 enum migration.
  // The legacy `strategic_drift` pattern (counted okr_modified events) is being
  // renamed to `strategy_change_velocity` so the `strategic_drift` name can be
  // reused for the new composite Drift Score. Drizzle has no DSL for renaming
  // an enum value, so this runs as raw SQL at startup. Idempotent: checks
  // pg_enum before acting, and ADD VALUE uses IF NOT EXISTS.
  try {
    await pool.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM pg_enum e
          JOIN pg_type t ON e.enumtypid = t.oid
          WHERE t.typname = 'strategy_pattern_type' AND e.enumlabel = 'strategic_drift'
        ) AND NOT EXISTS (
          SELECT 1 FROM pg_enum e
          JOIN pg_type t ON e.enumtypid = t.oid
          WHERE t.typname = 'strategy_pattern_type' AND e.enumlabel = 'strategy_change_velocity'
        ) THEN
          ALTER TYPE strategy_pattern_type RENAME VALUE 'strategic_drift' TO 'strategy_change_velocity';
        END IF;
      END $$;
    `);
    await pool.query(`ALTER TYPE strategy_pattern_type ADD VALUE IF NOT EXISTS 'strategic_drift'`);
    console.log("[migration] strategy_pattern_type drift rename ensured");
  } catch (driftErr) {
    console.warn("[migration] strategic_drift rename warning:", driftErr);
  }

  // === Phase 1 Integration Intelligence boot-SQL (D2) ===
  // pgvector extension + embedding column on workspace_memories. Idempotent.
  // Drizzle has no native vector type; column lives outside the schema.ts definition.
  try {
    await pool.query(`CREATE EXTENSION IF NOT EXISTS vector`);
    console.log("[boot-sql] pgvector extension ready");
  } catch (err) {
    console.error("[boot-sql] FATAL: pgvector extension activation failed:", err);
    console.error("[boot-sql] Verify Postgres supports pgvector (Neon/Railway managed PG both do)");
    // Note: throw inside the boot async IIFE produces an unhandled rejection (warning only)
    // on Node 20, NOT a process exit. Match server/index.ts:31-36 pattern for fatal boot
    // failures — exit synchronously so the bad state can't propagate.
    process.exit(1);
  }

  try {
    // ADD COLUMN IF NOT EXISTS for idempotency across deploys
    await pool.query(`
      ALTER TABLE workspace_memories
      ADD COLUMN IF NOT EXISTS embedding vector(1536)
    `);
    // ivfflat index for cosine similarity search. lists=22 sized for ~500-row closed beta scale
    // (heuristic: lists ≈ sqrt(N)); REINDEX when row count grows 10x per spec §5.2 P1.
    await pool.query(`
      CREATE INDEX IF NOT EXISTS wm_embedding_ivfflat_idx
      ON workspace_memories USING ivfflat (embedding vector_cosine_ops)
      WITH (lists = 22)
    `);
    console.log("[boot-sql] workspace_memories.embedding + ivfflat index ready");
  } catch (err) {
    console.error("[boot-sql] FATAL: embedding column / index setup failed:", err);
    // See note above: throw is unhandled inside the boot IIFE on Node 20.
    process.exit(1);
  }

  // === T10 R7 refresh-explore: integrations.last_refresh_at + refresh_state ===
  // Boot-SQL (not db:push) because db:push currently trips on the unrelated
  // workspace_memories.embedding data-loss diff (column lives only in boot-SQL,
  // not in shared/schema.ts → drizzle wants to drop the 115-row pgvector data).
  // Columns are also declared in shared/schema.ts so Drizzle queries see them.
  // IF NOT EXISTS for idempotency. Cheap to run on every boot.
  try {
    await pool.query(`
      ALTER TABLE integrations
      ADD COLUMN IF NOT EXISTS last_refresh_at timestamp
    `);
    await pool.query(`
      ALTER TABLE integrations
      ADD COLUMN IF NOT EXISTS refresh_state jsonb DEFAULT '{}'::jsonb
    `);
    console.log("[boot-sql] integrations.last_refresh_at + refresh_state ready");
  } catch (err) {
    console.error("[boot-sql] FATAL: integrations refresh columns setup failed:", err);
    process.exit(1);
  }

  // Catalog health flag (2026-11-12), migrations/0005 on a self-hosted install.
  // Postgres has no CREATE TYPE IF NOT EXISTS, hence the DO block. Nullable
  // columns with no default, so nothing is rewritten.
  //
  // FATAL, and placed before the first catalog seed: Drizzle names every column
  // of `integration_catalog` in each read and insert, so without these three
  // every catalog query answers 42703. A failed boot leaves the previous deploy
  // serving.
  try {
    await pool.query(`DO $$ BEGIN
      CREATE TYPE integration_catalog_health_issue AS ENUM ('recipe_degraded', 'slug_collision', 'slug_unresolved');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;`);
    await pool.query(`ALTER TABLE integration_catalog ADD COLUMN IF NOT EXISTS health_issue integration_catalog_health_issue`);
    await pool.query(`ALTER TABLE integration_catalog ADD COLUMN IF NOT EXISTS health_reason varchar(500)`);
    await pool.query(`ALTER TABLE integration_catalog ADD COLUMN IF NOT EXISTS health_since timestamptz`);
    console.log("[boot-sql] integration_catalog health columns ready");
  } catch (err) {
    console.error("[boot-sql] FATAL: integration_catalog health columns failed:", err);
    process.exit(1);
  }

  // drift_findings.narrative_claimed_at (2026-11-14), migrations/0011 on a
  // self-hosted install. FATAL for the same reason as the catalog columns:
  // Drizzle names every column of drift_findings in each full-row read.
  try {
    await pool.query(`ALTER TABLE drift_findings ADD COLUMN IF NOT EXISTS narrative_claimed_at timestamptz`);
    console.log("[boot-sql] drift_findings.narrative_claimed_at ready");
  } catch (err) {
    console.error("[boot-sql] FATAL: drift_findings.narrative_claimed_at failed:", err);
    process.exit(1);
  }

  // users.session_epoch and refresh_tokens.session_epoch (2026-11-15),
  // migrations/0012 on a self-hosted install. FATAL: every sign in reads them.
  try {
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS session_epoch integer NOT NULL DEFAULT 0`);
    await pool.query(`ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS session_epoch integer NOT NULL DEFAULT 0`);
    console.log("[boot-sql] session_epoch columns ready");
  } catch (err) {
    console.error("[boot-sql] FATAL: session_epoch columns failed:", err);
    process.exit(1);
  }

  // Seed integration catalog with native rows (D17 prep for Phase 2 browse tab)
  try {
    const { seedNativeIntegrationCatalog } = await import("./lib/integrations/catalog/seed-native");
    await seedNativeIntegrationCatalog();
    console.log("[boot-sql] integration catalog seeded with native rows");
  } catch (err) {
    console.error("[boot-sql] integration catalog seeding failed:", err);
    // Non-fatal — catalog is read-only in Phase 1; Phase 2 needs it
  }

  // === Phase 3A Integration Intelligence boot-SQL: additive columns ===
  // Idempotent. integration_substrate enum already exists (integration_catalog).
  try {
    await pool.query(`
      ALTER TABLE integrations
      ADD COLUMN IF NOT EXISTS substrate integration_substrate NOT NULL DEFAULT 'native'
    `);
    await pool.query(`
      ALTER TABLE integrations
      ADD COLUMN IF NOT EXISTS composio_connected_account_id varchar(100)
    `);
    await pool.query(`
      ALTER TABLE integration_catalog
      ADD COLUMN IF NOT EXISTS composio_auth_config_id varchar(50)
    `);
    await pool.query(`
      ALTER TABLE integration_catalog
      ADD COLUMN IF NOT EXISTS actions_derived_at timestamp
    `);
    console.log("[boot-sql] phase3a additive columns ready");
  } catch (err) {
    console.error("[boot-sql] FATAL: phase3a additive columns failed:", err);
    process.exit(1);
  }

  // Plan B (Stream 2): two-tier integration status. Idempotent via ADD VALUE IF NOT EXISTS.
  // FATAL (unlike the strategy_event_type warn-only block): later steps in THIS SAME boot
  // (catalog status-tier sync, composio imports) write 'surface_integration'; proceeding
  // without the enum value would fail those writes row-by-row mid-seed. Fail fast like the
  // pgvector/phase3a structural blocks.
  try {
    await pool.query(`ALTER TYPE integration_catalog_status ADD VALUE IF NOT EXISTS 'surface_integration'`);
    console.log("[boot-sql] integration_catalog_status surface_integration ready");
  } catch (err) {
    console.error("[boot-sql] FATAL: integration_catalog_status extension failed:", err);
    process.exit(1);
  }

  // Composio (paid): seed its catalog launch set and curated actions, then sync
  // the catalog status tiers. Non-fatal; the FK below only needs native rows.
  await provisionComposio();

  // === Phase 3A: integration_type enum -> varchar(50) (FATAL) ===
  // Own try/catch with process.exit — consistent with the additive block above and
  // the other fatal boot-SQL blocks. Runs on a dedicated client inside a transaction
  // so `SET LOCAL lock_timeout` scopes to this work only (bounds the ACCESS EXCLUSIVE
  // lock; codex P1-4) and auto-reverts, instead of leaking onto a pooled connection.
  // Guarded so it runs once. The integration_type pgEnum is NOT dropped —
  // initiatives.external_integration_type still uses it. Authoritative
  // fatal/transactional path is server/scripts/phase3a-prod-migration.sql.
  {
    const conversionClient = await pool.connect();
    try {
      await conversionClient.query("BEGIN");
      await conversionClient.query(`SET LOCAL lock_timeout = '5s'`);
      await conversionClient.query(`
        DO $$
        BEGIN
          IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_name = 'integrations'
              AND column_name = 'integration_type'
              AND udt_name = 'integration_type'
          ) THEN
            ALTER TABLE integrations
              ALTER COLUMN integration_type TYPE varchar(50) USING integration_type::text;
          END IF;
        END $$;
      `);
      await conversionClient.query("COMMIT");
      console.log("[boot-sql] phase3a integration_type -> varchar ready");
    } catch (err) {
      await conversionClient.query("ROLLBACK").catch(() => {});
      console.error("[boot-sql] FATAL: phase3a integration_type conversion failed:", err);
      process.exit(1);
    } finally {
      conversionClient.release();
    }
  }

  // === Phase 3A: FK integrations.integration_type -> integration_catalog (NON-FATAL) ===
  // Own try/catch so a transient first-boot seed miss does NOT abort the rest of
  // boot (the #107 crash-loop shape). Precondition is an ANTI-JOIN: add the FK only
  // when ZERO integrations rows have an integration_type with no catalog match.
  // Constraint-exists scoped to the integrations table.
  try {
    const missing = await pool.query(`
      SELECT count(*)::int AS n
      FROM integrations i
      LEFT JOIN integration_catalog c ON c.catalog_key = i.integration_type
      WHERE c.catalog_key IS NULL
    `);
    if ((missing.rows[0]?.n ?? 0) === 0) {
      await pool.query(`
        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conname = 'integrations_type_catalog_fk'
              AND conrelid = 'integrations'::regclass
          ) THEN
            ALTER TABLE integrations
              ADD CONSTRAINT integrations_type_catalog_fk
              FOREIGN KEY (integration_type) REFERENCES integration_catalog(catalog_key);
          END IF;
        END $$;
      `);
      console.log("[boot-sql] phase3a catalog FK ready");
    } else {
      console.warn(`[boot-sql] phase3a: ${missing.rows[0].n} integration_type value(s) missing a catalog row — deferring FK add to next boot`);
    }
  } catch (err) {
    console.error("[boot-sql] phase3a catalog FK add failed (non-fatal, will retry next boot):", err);
  }

  // Card-bridge tail (a): explicit agent_actions -> pulse_messages link so a
  // still-pending approval card re-renders on conversation reload. Idempotent —
  // column + index unconditional; FK guarded by name in its own non-fatal
  // try/catch (mirrors integrations_type_catalog_fk above).
  try {
    await pool.query(`ALTER TABLE agent_actions ADD COLUMN IF NOT EXISTS message_id varchar(36)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS agent_actions_message_idx ON agent_actions(message_id)`);
    await pool.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'agent_actions_message_id_fk'
            AND conrelid = 'agent_actions'::regclass
        ) THEN
          ALTER TABLE agent_actions
            ADD CONSTRAINT agent_actions_message_id_fk
            FOREIGN KEY (message_id) REFERENCES pulse_messages(id) ON DELETE SET NULL;
        END IF;
      END $$;
    `);
    console.log("[boot-sql] agent_actions.message_id ready");
  } catch (err) {
    console.error("[boot-sql] agent_actions.message_id add failed (non-fatal, will retry next boot):", err);
  }

  // Seed the pace-system user singleton. Idempotent (ON CONFLICT DO NOTHING).
  // Referenced by PaceAuthorTag in RecentDecisionsCard / StrategyCommitLogCard,
  // and by the E5 audit_logs.actor_kind backfill. Must run before any handler
  // that might write a pace-authored row touches the DB.
  try {
    await seedPaceSystemUser();
    console.log("[boot] pace-system user seeded");
  } catch (seedErr) {
    console.warn("[boot] pace-system seed warning:", seedErr);
  }

  // ── Value-feed (2026-06-06): tracked_metrics + ER11 index ──────────────────
  // IRON RULE: boot-SQL lives here only. Idempotent: enum via catch-duplicate
  // DO block (Postgres has no CREATE TYPE IF NOT EXISTS), table + indexes via
  // IF NOT EXISTS. CI gets this through provision-test-db.ts; dev through
  // `npm run dev` boot; prod through deploy boot.
  // NOTE: id has NO DB default (app-generated crypto.randomUUID — signal_key = "tracked_" + id
  // is set in the same insert). Do not "fix" by adding gen_random_uuid().
  try {
    await pool.query(`DO $$ BEGIN
      CREATE TYPE tracked_metric_status AS ENUM ('active','paused');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;`);
    await pool.query(`CREATE TABLE IF NOT EXISTS tracked_metrics (
      id varchar(36) PRIMARY KEY,
      workspace_id varchar(36) NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      source varchar(50) NOT NULL REFERENCES integration_catalog(catalog_key),
      label varchar(120) NOT NULL,
      signal_key varchar(64) NOT NULL,
      unit varchar(32) NOT NULL,
      metric_kind varchar(20) NOT NULL,
      semantics varchar(16) NOT NULL DEFAULT 'snapshot',
      action_args jsonb NOT NULL,
      action_args_hash varchar(64) NOT NULL,
      status tracked_metric_status NOT NULL DEFAULT 'active',
      last_run_at timestamp,
      last_status varchar(16),
      last_error varchar(300),
      last_value double precision,
      created_by_user_id varchar(36) REFERENCES users(id) ON DELETE SET NULL,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now(),
      CONSTRAINT tracked_metrics_workspace_signal_key_unique UNIQUE (workspace_id, signal_key)
    )`);
    await pool.query(`CREATE INDEX IF NOT EXISTS tracked_metrics_workspace_status_idx ON tracked_metrics (workspace_id, status)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS tracked_metrics_workspace_args_hash_idx ON tracked_metrics (workspace_id, source, action_args_hash)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS agent_actions_linked_kr_idx ON agent_actions (linked_key_result_id) WHERE linked_key_result_id IS NOT NULL`);
    console.log("[boot-sql] tracked_metrics table + indexes ready");
  } catch (err) {
    console.error("[boot-sql] tracked_metrics provisioning failed (non-fatal, will retry next boot):", err);
  }

  // CS-signals → Drift Radar (2026-06-06): customer_signal findings anchor on a KR.
  // Idempotent via IF NOT EXISTS. ALTER TYPE ... ADD VALUE cannot run inside a
  // transaction — these are discrete pool.query calls like the blocks above.
  try {
    await pool.query(`ALTER TYPE drift_signal_type ADD VALUE IF NOT EXISTS 'customer_signal'`);
    await pool.query(
      `ALTER TABLE drift_findings ADD COLUMN IF NOT EXISTS key_result_id varchar(36) REFERENCES key_results(id) ON DELETE CASCADE`,
    );
    await pool.query(
      `CREATE INDEX IF NOT EXISTS drift_findings_key_result_idx ON drift_findings (key_result_id)`,
    );
    // The partial unique index for these rows is made by the source_conflict
    // step at the end of this function: it gained signal_type on 2026-11-12,
    // and creating the old one here would bring it back on every boot.
    console.log("[boot-sql] drift_findings customer_signal column + index ready");
  } catch (err) {
    console.error("[boot-sql] drift_findings customer_signal migration failed:", err);
  }

  // ── Agentic metric resolver — read_gaps (2026-06-21) ───────────────────────
  // Logs gaps when Pace cannot confidently read a metric from a connected tool.
  // Two custom enums (duplicate-catch style) + table + unique dedupe index.
  // IRON RULE: boot-SQL lives here only. Idempotent: IF NOT EXISTS everywhere.
  try {
    await pool.query(`DO $$ BEGIN
      CREATE TYPE read_gap_data_type AS ENUM ('metric', 'document', 'activity');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;`);
    await pool.query(`DO $$ BEGIN
      CREATE TYPE read_gap_reason AS ENUM ('auth', 'scope', 'not_found', 'ambiguous', 'unsupported', 'execution_error', 'timeout', 'wrong_value');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;`);
    await pool.query(`CREATE TABLE IF NOT EXISTS read_gaps (
      id varchar(36) PRIMARY KEY DEFAULT gen_random_uuid(),
      workspace_id varchar(36) NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      conversation_id varchar(36),
      data_type read_gap_data_type NOT NULL,
      tool varchar(80) NOT NULL,
      target_key varchar(120) NOT NULL,
      target_phrase varchar(300) NOT NULL,
      reason read_gap_reason NOT NULL,
      action_name varchar(200),
      resolver_version varchar(40),
      context_json jsonb,
      demand boolean NOT NULL DEFAULT false,
      occurrence_count integer NOT NULL DEFAULT 1,
      first_seen_at timestamp NOT NULL DEFAULT now(),
      last_seen_at timestamp NOT NULL DEFAULT now()
    )`);
    // read_gaps_dedupe_unique is added by the L33/L37 block at the end (NULLS NOT DISTINCT).
    await pool.query(`CREATE INDEX IF NOT EXISTS read_gaps_workspace_idx ON read_gaps (workspace_id)`);
    console.log("[boot-sql] read_gaps table + indexes ready");
  } catch (err) {
    console.error("[boot-sql] read_gaps provisioning failed (non-fatal, will retry next boot):", err);
  }

  // Pivot T5: provider-neutral billing labels. ADDITIVE - legacy 'claude-*'
  // values stay valid so a rollback deploy keeps writing without errors.
  //
  // FATAL, deliberately (review decision): every trackAIUsage write now labels
  // its row 'interface'/'engine'. Without these enum values that INSERT raises
  // `invalid input value for enum ai_model`, which storage.ts's retry ladder
  // does not match (it only branches on parent_message_id / total_duration_ms /
  // model_id), so it rethrows and 500s the AI request that triggered it. A
  // half-migrated enum therefore turns every AI call into an opaque 500 - much
  // worse than a loud boot failure, and on Railway a failing boot simply leaves
  // the previous deploy serving. ADD VALUE IF NOT EXISTS is idempotent, so the
  // only way this throws is a genuine environment problem (missing type, or a
  // role that does not own it) that an operator must fix before traffic lands.
  try {
    await pool.query(`ALTER TYPE ai_model ADD VALUE IF NOT EXISTS 'interface'`);
    await pool.query(`ALTER TYPE ai_model ADD VALUE IF NOT EXISTS 'engine'`);
    await pool.query(`ALTER TABLE ai_request_logs ADD COLUMN IF NOT EXISTS model_id varchar(64)`);
    console.log("[boot-sql] ai_model role values + ai_request_logs.model_id ready");
  } catch (err) {
    console.error("[boot-sql] FATAL: ai_model role values migration failed:", err);
    console.error("[boot-sql] Without 'interface'/'engine' every AI usage write raises an enum error and 500s the request");
    // See the pgvector note above: throw is unhandled inside the boot IIFE on Node 20.
    process.exit(1);
  }

  // Pivot T6: per-workspace model policy + BYOK key. Both nullable and additive,
  // so a rollback deploy simply ignores them. The key column holds AES-256-GCM
  // ciphertext produced by oauth-helpers - never plaintext.
  try {
    await pool.query(`ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS model_policy jsonb`);
    await pool.query(`ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS model_api_key_encrypted text`);
    console.log("[boot-sql] workspace model policy columns ready");
  } catch (err) {
    console.error("[boot-sql] workspace model policy columns failed:", err);
  }

  // Backlog item (5), 2026-08-25: shared/schema.ts has had 'composio_execute'
  // in agent_action_type since "Pace reads any tool" Spec 1 (#172), but the
  // value only ever reached prod by hand and the dev DB drifted to 6 values.
  // Idempotent via ADD VALUE IF NOT EXISTS; discrete pool.query like the
  // enum blocks above (ADD VALUE cannot run inside a transaction).
  try {
    await pool.query(`ALTER TYPE agent_action_type ADD VALUE IF NOT EXISTS 'composio_execute'`);
    console.log("[boot-sql] agent_action_type 'composio_execute' ready");
  } catch (err) {
    console.error("[boot-sql] agent_action_type 'composio_execute' failed (non-fatal, will retry next boot):", err);
  }

  // === Code review 2026-07-07 H3 + L29 (2026-08-28) ===
  // H3: the alert digest watermark moves from the user-global
  // notification_preferences.last_digest_sent_at to one row per
  // (user, workspace, alert type). The old column was unread for two months,
  // so it is dropped here (2026-09-07); deploys never run db:push, so this
  // line is what removes it from prod.
  // L29: strategy_events.entity_id holds 40-char GitHub SHAs and
  // "owner/repo:<sha>" deployment ids; varchar(36) dropped them with 22001.
  // All idempotent: CREATE TABLE IF NOT EXISTS, DROP COLUMN IF EXISTS, and
  // widening a varchar is a metadata-only change that re-runs harmlessly.
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS alert_digest_watermarks (
      id varchar(36) PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id varchar(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      workspace_id varchar(36) NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      notification_type notification_type NOT NULL,
      last_sent_at timestamp NOT NULL,
      CONSTRAINT alert_digest_watermark_unique UNIQUE (user_id, workspace_id, notification_type)
    )`);
    await pool.query(`ALTER TABLE notification_preferences DROP COLUMN IF EXISTS last_digest_sent_at`);
    await pool.query(`ALTER TABLE strategy_events ALTER COLUMN entity_id TYPE varchar(255)`);
    console.log("[boot-sql] alert_digest_watermarks + strategy_events.entity_id varchar(255) ready");
  } catch (err) {
    console.error("[boot-sql] alert_digest_watermarks / strategy_events.entity_id failed (non-fatal, will retry next boot):", err);
  }

  // Rebrand phase 2 G3 (2026-08-28): the waitlist card asks company / team size / where work lives.
  try {
    await pool.query(`ALTER TABLE waitlist_signups ADD COLUMN IF NOT EXISTS details jsonb`);
    console.log("[boot-sql] waitlist_signups.details ready");
  } catch (err) {
    console.error("[boot-sql] waitlist_signups.details failed (non-fatal, will retry next boot):", err);
  }

  // F4 E13 (2026-09-22): single-use stream tokens move from a process Map to
  // Postgres so a second replica cannot replay a token the first one spent.
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS consumed_stream_jtis (
      jti varchar(36) PRIMARY KEY,
      expires_at timestamptz NOT NULL
    )`);
    console.log("[boot-sql] consumed_stream_jtis ready");
  } catch (err) {
    console.error("[boot-sql] consumed_stream_jtis failed (non-fatal, will retry next boot):", err);
  }

  // === Code review 2026-07-07 L33 + L37 (2026-09-08): constraint hygiene ===
  // L33: velocity_snapshot_unique treated every NULL plan_id as distinct, so
  // two overlapping job runs could write the same workspace week twice.
  // L37: read_gaps_dedupe_unique had the same hole on resolver_version; the
  // comment-reply FK gains ON DELETE CASCADE; pulse_conversations.strategy_room_id
  // becomes a real FK (SET NULL); two indexes that duplicated a UNIQUE go.
  // Every step reads pg_catalog first, so a re-run is a no-op. Prod was read
  // on 2026-09-08 and held zero duplicate weeks and zero orphan room ids.
  try {
    const uniques = [
      ["velocity_snapshots", "velocity_snapshot_unique", "workspace_id, plan_id, week_start_date"],
      ["read_gaps", "read_gaps_dedupe_unique", "workspace_id, data_type, tool, target_key, reason, resolver_version"],
    ] as const;
    for (const [table, name, cols] of uniques) {
      const cur = await pool.query(
        `SELECT i.indnullsnotdistinct AS nnd, c.conname
           FROM pg_class r
           LEFT JOIN pg_index i ON i.indexrelid = r.oid
           LEFT JOIN pg_constraint c ON c.conindid = r.oid
          WHERE r.relname = $1 AND r.relkind = 'i'`,
        [name],
      );
      const row = cur.rows[0];
      if (row?.nnd === true && row.conname) continue;
      if (row?.conname) await pool.query(`ALTER TABLE ${table} DROP CONSTRAINT ${name}`);
      else if (row) await pool.query(`DROP INDEX ${name}`);
      await pool.query(`ALTER TABLE ${table} ADD CONSTRAINT ${name} UNIQUE NULLS NOT DISTINCT (${cols})`);
    }
    await pool.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'initiative_comments_parent_comment_id_initiative_comments_id_fk'
            AND confdeltype <> 'c'
        ) THEN
          ALTER TABLE initiative_comments
            DROP CONSTRAINT initiative_comments_parent_comment_id_initiative_comments_id_fk;
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'initiative_comments_parent_comment_id_initiative_comments_id_fk'
        ) THEN
          ALTER TABLE initiative_comments
            ADD CONSTRAINT initiative_comments_parent_comment_id_initiative_comments_id_fk
            FOREIGN KEY (parent_comment_id) REFERENCES initiative_comments(id) ON DELETE CASCADE;
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'pulse_conversations_strategy_room_id_strategy_rooms_id_fk'
        ) THEN
          ALTER TABLE pulse_conversations
            ADD CONSTRAINT pulse_conversations_strategy_room_id_strategy_rooms_id_fk
            FOREIGN KEY (strategy_room_id) REFERENCES strategy_rooms(id) ON DELETE SET NULL;
        END IF;
      END $$;
    `);
    await pool.query(`DROP INDEX IF EXISTS users_email_idx`);
    await pool.query(`DROP INDEX IF EXISTS magic_links_token_idx`);
    // L35 (2026-09-12, Sohaib's pick = block): the three links from shared
    // content to its author cascaded, so hard-deleting a user took every room,
    // decision and agent-action audit row with it. They become NO ACTION, the
    // Postgres default, so the delete is refused while the rows exist. Personal
    // rows (sessions, memberships, notifications, own conversations) still cascade.
    const blockOnUserDelete = [
      ["agent_actions", "agent_actions_initiated_by_user_id_users_id_fk", "initiated_by_user_id"],
      ["strategic_decisions", "strategic_decisions_decided_by_user_id_users_id_fk", "decided_by_user_id"],
      ["strategy_rooms", "strategy_rooms_created_by_user_id_users_id_fk", "created_by_user_id"],
    ] as const;
    for (const [table, name, col] of blockOnUserDelete) {
      const cur = await pool.query(`SELECT confdeltype FROM pg_constraint WHERE conname = $1`, [name]);
      const deltype = cur.rows[0]?.confdeltype;
      if (deltype === "a") continue;
      if (deltype) await pool.query(`ALTER TABLE ${table} DROP CONSTRAINT ${name}`);
      await pool.query(`ALTER TABLE ${table} ADD CONSTRAINT ${name} FOREIGN KEY (${col}) REFERENCES users(id)`);
    }
    console.log("[boot-sql] L33/L35/L37 constraint hygiene ready");
  } catch (err) {
    console.error("[boot-sql] L33/L37 constraint hygiene failed (non-fatal, will retry next boot):", err);
  }

  // === Code review 2026-07-07 L34 (2026-09-08): KR values were numeric(10,2) ===
  // A KR past 99,999,999.99 answered 22003 on check-in. Raising precision at the
  // same scale is a catalog-only change in Postgres (no rewrite), and re-running
  // it on a column already at (18,2) is a no-op. shared/kr-value.ts bounds input.
  try {
    for (const col of ["baseline", "target", "current_value"]) {
      await pool.query(`ALTER TABLE key_results ALTER COLUMN ${col} TYPE numeric(18,2)`);
    }
    for (const col of ["previous_value", "new_value"]) {
      await pool.query(`ALTER TABLE kr_checkins ALTER COLUMN ${col} TYPE numeric(18,2)`);
    }
    console.log("[boot-sql] L34 KR value columns numeric(18,2) ready");
  } catch (err) {
    console.error("[boot-sql] L34 KR value columns failed (non-fatal, will retry next boot):", err);
  }

  // === Code review 2026-07-07 L36 (2026-09-10): timestamp columns get a time zone ===
  // See convertNaiveTimestampsToTz below. Non-fatal: a table left naive still
  // reads correctly on a UTC server and is retried next boot.
  try {
    const out = await convertNaiveTimestampsToTz(pool);
    console.log(
      `[boot-sql] L36 timestamptz: ${out.converted} columns converted, ${out.left} left${out.skipped ? " (some tables skipped, lock held elsewhere)" : ""}`,
    );
  } catch (err) {
    console.error("[boot-sql] L36 timestamptz failed (non-fatal, will retry next boot):", err);
  }

  // === Packaging 2026-11-10: stored Pace budgets follow the tier table ===
  try {
    const moved = await alignStoredTokenBudgets(pool);
    console.log(`[boot-sql] Pace budgets: ${moved} workspace(s) moved to their tier's budget`);
  } catch (err) {
    console.error("[boot-sql] Pace budgets failed (non-fatal, will retry next boot):", err);
  }

  // === F3 bill fence (2026-10-16, spec section 4.1) ===
  // Background model calls get their own budget bucket on ai_request_logs and
  // a per-task trace row; workspaces gain an optional nightly cap override.
  // Idempotent: enums via catch-duplicate DO blocks, everything else IF NOT EXISTS.
  try {
    for (const [name, values] of [
      ["budget_bucket", "'chat','background'"],
      ["pace_task_kind", "'nightly_narrative','nightly_cycle'"],
      ["pace_task_status", "'running','completed','skipped','failed'"],
    ] as const) {
      await pool.query(`DO $$ BEGIN
        CREATE TYPE ${name} AS ENUM (${values});
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;`);
    }
    await pool.query(`ALTER TABLE ai_request_logs ADD COLUMN IF NOT EXISTS budget_bucket budget_bucket NOT NULL DEFAULT 'chat'`);
    await pool.query(`ALTER TABLE ai_request_logs ADD COLUMN IF NOT EXISTS parent_task_id varchar(36)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS ai_request_logs_bg_ledger_idx ON ai_request_logs (workspace_id, created_at) WHERE budget_bucket = 'background'`);
    await pool.query(`CREATE TABLE IF NOT EXISTS pace_task_traces (
      id varchar(36) PRIMARY KEY DEFAULT gen_random_uuid(),
      workspace_id varchar(36) NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      kind pace_task_kind NOT NULL,
      status pace_task_status NOT NULL DEFAULT 'running',
      skip_reason text,
      token_cap integer NOT NULL,
      weighted_tokens integer NOT NULL DEFAULT 0,
      steps jsonb NOT NULL DEFAULT '[]',
      started_at timestamptz NOT NULL DEFAULT now(),
      finished_at timestamptz
    )`);
    await pool.query(`CREATE INDEX IF NOT EXISTS pace_task_traces_ws_started_idx ON pace_task_traces (workspace_id, started_at DESC)`);
    await pool.query(`ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS nightly_background_cap integer`);
    console.log("[boot-sql] F3 bill fence ready");
  } catch (err) {
    console.error("[boot-sql] F3 bill fence failed (non-fatal, will retry next boot):", err);
  }

  // Phase 4 arc 2: the auto-promote switch the nightly distiller reads
  // (migration 0009). A constant default, so no table rewrite. FATAL, as
  // initiatives.weight below: Drizzle names every column of `workspaces` in
  // each read, so without this one every workspace query answers 42703, and a
  // failed boot leaves the previous deploy serving.
  try {
    await pool.query(`ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS pace_memory_auto_promote boolean NOT NULL DEFAULT false`);
    console.log("[boot-sql] workspaces.pace_memory_auto_promote ready");
  } catch (err) {
    console.error("[boot-sql] FATAL: workspaces.pace_memory_auto_promote failed:", err);
    process.exit(1);
  }

  // F3 PR 2 (2026-10-16): memory status + recall count. Existing rows default
  // to 'confirmed' so recall is unchanged; nightly-distilled rows land as
  // 'proposed'. proposed_by_task_id is a soft ref to pace_task_traces.id.
  // Idempotent and additive; workspace_memories itself exists by this point.
  try {
    await pool.query(`DO $$ BEGIN
      CREATE TYPE memory_status AS ENUM ('proposed', 'confirmed', 'rejected');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;`);
    await pool.query(`ALTER TABLE workspace_memories
      ADD COLUMN IF NOT EXISTS status memory_status NOT NULL DEFAULT 'confirmed',
      ADD COLUMN IF NOT EXISTS recall_count integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS proposed_by_task_id varchar(36)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS workspace_memories_ws_status_idx
      ON workspace_memories (workspace_id, status)`);
    console.log("[boot-sql] F3 memory status ready");
  } catch (err) {
    console.error("[boot-sql] F3 memory status failed (non-fatal, will retry next boot):", err);
  }

  // F3 PR 4 (2026-10-16): the pace_call proposal type (a nightly card that
  // opens a conversation) and the reject record its 60 s Undo reads (9A).
  // Discrete pool.query calls: ADD VALUE cannot run inside a transaction.
  try {
    await pool.query(`ALTER TYPE agent_action_type ADD VALUE IF NOT EXISTS 'pace_call'`);
    await pool.query(`ALTER TABLE agent_actions
      ADD COLUMN IF NOT EXISTS rejected_by_user_id varchar(36) REFERENCES users(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS rejected_at timestamptz`);
    console.log("[boot-sql] F3 pace_call ready");
  } catch (err) {
    console.error("[boot-sql] F3 pace_call failed (non-fatal, will retry next boot):", err);
  }

  // Pull requests by Key Result (2026-11-10). Cloud gets the table here; a
  // self-hosted install gets it from migrations/0001, and the definitions
  // below are that file's, so both come out the same.
  try {
    await pool.query(`DO $$ BEGIN
      CREATE TYPE github_pr_state AS ENUM ('open', 'merged', 'closed');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;`);
    await pool.query(`CREATE TABLE IF NOT EXISTS github_pull_requests (
      id varchar(36) PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      workspace_id varchar(36) NOT NULL,
      repo_full_name varchar(255) NOT NULL,
      number integer NOT NULL,
      title varchar(500) NOT NULL,
      author_login varchar(255),
      head_branch varchar(255),
      state github_pr_state NOT NULL,
      opened_at timestamptz NOT NULL,
      merged_at timestamptz,
      last_activity_at timestamptz NOT NULL,
      key_result_id varchar(36),
      sorted_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT github_pr_workspace_repo_number_unique UNIQUE (workspace_id, repo_full_name, number),
      CONSTRAINT github_pull_requests_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
      CONSTRAINT github_pull_requests_key_result_id_key_results_id_fk FOREIGN KEY (key_result_id) REFERENCES key_results(id) ON DELETE SET NULL
    )`);
    await pool.query(`CREATE INDEX IF NOT EXISTS github_pr_key_result_idx ON github_pull_requests (key_result_id)`);
    console.log("[boot-sql] github_pull_requests ready");
  } catch (err) {
    console.error("[boot-sql] github_pull_requests failed (non-fatal, will retry next boot):", err);
  }

  // Measures only plans (2026-11-10), migrations/0002 on a self-hosted install.
  // A constant default, so Postgres adds the column without rewriting the table.
  //
  // FATAL, for the reason the ai_model step above gives: Drizzle names every
  // column of `plans` in each read and write, so without this one every plans
  // query answers 42703. A failed boot leaves the previous deploy serving.
  try {
    await pool.query(`ALTER TABLE plans ADD COLUMN IF NOT EXISTS measures_only boolean NOT NULL DEFAULT false`);
    console.log("[boot-sql] plans.measures_only ready");
  } catch (err) {
    console.error("[boot-sql] FATAL: plans.measures_only failed:", err);
    process.exit(1);
  }

  // The Friday digest (2026-11-11), migrations/0003 on a self-hosted install:
  // the preference's type, and the table whose rows claim a week. Only the
  // digest reads either, so a failure here costs the digest and nothing else.
  try {
    await pool.query(`ALTER TYPE notification_type ADD VALUE IF NOT EXISTS 'friday_digest'`);
    await pool.query(`CREATE TABLE IF NOT EXISTS friday_digest_sends (
      id varchar(36) PRIMARY KEY DEFAULT gen_random_uuid(),
      workspace_id varchar(36) NOT NULL,
      week_of date NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT friday_digest_sends_workspace_week_unique UNIQUE (workspace_id, week_of),
      CONSTRAINT friday_digest_sends_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    )`);
    console.log("[boot-sql] friday_digest_sends ready");
  } catch (err) {
    console.error("[boot-sql] friday_digest_sends failed (non-fatal, will retry next boot):", err);
  }

  // Watch rules (2026-11-16), migrations/0013 on a self-hosted install. Only
  // the watch rules job, tool and page read these, so a failure costs watch
  // rules and nothing else. ADD VALUE runs on its own (never in a transaction).
  try {
    await pool.query(`ALTER TYPE notification_type ADD VALUE IF NOT EXISTS 'watch_rule_fired'`);
    for (const [name, values] of [
      ["watch_trigger", "'kr_no_checkin','kr_at_risk','initiative_blocked'"],
      ["watch_action", "'notify','notify_and_slack_dm'"],
      ["watch_rule_status", "'active','paused'"],
    ] as const) {
      await pool.query(`DO $$ BEGIN
        CREATE TYPE ${name} AS ENUM (${values});
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;`);
    }
    await pool.query(`CREATE TABLE IF NOT EXISTS watch_rules (
      id varchar(36) PRIMARY KEY DEFAULT gen_random_uuid(),
      workspace_id varchar(36) NOT NULL,
      created_by_user_id varchar(36),
      "trigger" watch_trigger NOT NULL,
      key_result_id varchar(36),
      initiative_id varchar(36),
      plan_id varchar(36),
      threshold_days integer,
      action watch_action NOT NULL DEFAULT 'notify',
      status watch_rule_status NOT NULL DEFAULT 'active',
      last_fired_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT watch_rules_identity UNIQUE NULLS NOT DISTINCT (workspace_id, "trigger", key_result_id, initiative_id, plan_id, threshold_days, action),
      CONSTRAINT watch_rules_one_target CHECK (num_nonnulls(key_result_id, initiative_id, plan_id) = 1),
      CONSTRAINT watch_rules_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
      CONSTRAINT watch_rules_created_by_user_id_users_id_fk FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT watch_rules_key_result_id_key_results_id_fk FOREIGN KEY (key_result_id) REFERENCES key_results(id) ON DELETE CASCADE,
      CONSTRAINT watch_rules_initiative_id_initiatives_id_fk FOREIGN KEY (initiative_id) REFERENCES initiatives(id) ON DELETE CASCADE,
      CONSTRAINT watch_rules_plan_id_plans_id_fk FOREIGN KEY (plan_id) REFERENCES plans(id) ON DELETE CASCADE
    )`);
    await pool.query(`CREATE INDEX IF NOT EXISTS watch_rules_workspace_idx ON watch_rules (workspace_id)`);
    await pool.query(`CREATE TABLE IF NOT EXISTS watch_rule_firings (
      id varchar(36) PRIMARY KEY DEFAULT gen_random_uuid(),
      rule_id varchar(36) NOT NULL,
      workspace_id varchar(36) NOT NULL,
      entity_id varchar(36) NOT NULL,
      agent_action_id varchar(36),
      fired_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT watch_rule_firings_rule_entity UNIQUE (rule_id, entity_id),
      CONSTRAINT watch_rule_firings_rule_id_watch_rules_id_fk FOREIGN KEY (rule_id) REFERENCES watch_rules(id) ON DELETE CASCADE,
      CONSTRAINT watch_rule_firings_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
      CONSTRAINT watch_rule_firings_agent_action_id_agent_actions_id_fk FOREIGN KEY (agent_action_id) REFERENCES agent_actions(id) ON DELETE SET NULL
    )`);
    console.log("[boot-sql] watch rules tables ready");
  } catch (err) {
    console.error("[boot-sql] watch rules tables failed (non-fatal, will retry next boot):", err);
  }

  // Saved roadmaps (2026-11-25), migrations/0014.
  try {
    await pool.query(`DO $$ BEGIN
      CREATE TYPE roadmap_view_type AS ENUM ('timeline', 'kanban', 'now_next_later');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;`);
    await pool.query(`CREATE TABLE IF NOT EXISTS roadmaps (
      id varchar(36) PRIMARY KEY DEFAULT gen_random_uuid(),
      workspace_id varchar(36) NOT NULL,
      name varchar(120) NOT NULL,
      view_type roadmap_view_type NOT NULL DEFAULT 'timeline',
      config jsonb NOT NULL DEFAULT '{}'::jsonb,
      is_built_in boolean NOT NULL DEFAULT false,
      created_by_user_id varchar(36),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT roadmaps_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
      CONSTRAINT roadmaps_created_by_user_id_users_id_fk FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
    )`);
    await pool.query(`CREATE INDEX IF NOT EXISTS roadmaps_workspace_idx ON roadmaps (workspace_id)`);
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS roadmaps_one_built_in ON roadmaps (workspace_id) WHERE is_built_in`);
    console.log("[boot-sql] roadmaps table ready");
  } catch (err) {
    console.error("[boot-sql] roadmaps table failed (non-fatal, will retry next boot):", err);
  }

  // Roadmap share links (2026-11-27), migrations/0015. Every roadmap read
  // looks up its share row, so without this table no roadmap loads.
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS roadmap_shares (
      id varchar(36) PRIMARY KEY DEFAULT gen_random_uuid(),
      workspace_id varchar(36) NOT NULL,
      roadmap_id varchar(36) NOT NULL,
      created_by_user_id varchar(36),
      token_hash varchar(64) NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT roadmap_shares_roadmap_id_unique UNIQUE (roadmap_id),
      CONSTRAINT roadmap_shares_token_hash_unique UNIQUE (token_hash),
      CONSTRAINT roadmap_shares_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
      CONSTRAINT roadmap_shares_roadmap_id_roadmaps_id_fk FOREIGN KEY (roadmap_id) REFERENCES roadmaps(id) ON DELETE CASCADE,
      CONSTRAINT roadmap_shares_created_by_user_id_users_id_fk FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
    )`);
    console.log("[boot-sql] roadmap_shares table ready");
  } catch (err) {
    console.error("[boot-sql] roadmap_shares table failed (non-fatal, will retry next boot):", err);
  }
  // Cloud also needs migration 0020. Do not serve an older sharing policy on a partial upgrade.
  await pool.query(`
    ALTER TABLE roadmaps ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;
    ALTER TABLE roadmap_shares ADD COLUMN IF NOT EXISTS approved jsonb;
    CREATE TABLE IF NOT EXISTS roadmap_personal_views (
      id varchar(36) PRIMARY KEY DEFAULT gen_random_uuid(),
      roadmap_id varchar(36) NOT NULL REFERENCES roadmaps(id) ON DELETE CASCADE,
      user_id varchar(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name varchar(120) NOT NULL, filters jsonb NOT NULL
    );
    CREATE INDEX IF NOT EXISTS roadmap_personal_user_idx ON roadmap_personal_views(user_id, roadmap_id);
    CREATE TABLE IF NOT EXISTS roadmap_planning (
      workspace_id varchar(36) PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
      revision integer NOT NULL DEFAULT 0, items jsonb NOT NULL DEFAULT '[]'::jsonb
    );
  `);

  // The bridge (2026-11-11), migrations/0004 on a self-hosted install. First
  // the Key Results an invitation names its reader the owner of.
  //
  // FATAL, for the reason the plans.measures_only step gives: Drizzle names
  // every column of `user_invitations` in each read, so without this one no
  // invitation can be listed, sent or accepted. A failed boot leaves the
  // previous deploy serving.
  try {
    await pool.query(`ALTER TABLE user_invitations ADD COLUMN IF NOT EXISTS owned_key_results jsonb`);
    console.log("[boot-sql] user_invitations.owned_key_results ready");
  } catch (err) {
    console.error("[boot-sql] FATAL: user_invitations.owned_key_results failed:", err);
    process.exit(1);
  }

  // Then the share links to pull requests by Key Result. Only sharing reads
  // this table, so a failure here costs share links and nothing else.
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS shared_reports (
      id varchar(36) PRIMARY KEY DEFAULT gen_random_uuid(),
      workspace_id varchar(36) NOT NULL,
      created_by_user_id varchar(36) NOT NULL,
      token_hash varchar(64) NOT NULL,
      report jsonb NOT NULL,
      expires_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT shared_reports_token_hash_unique UNIQUE (token_hash),
      CONSTRAINT shared_reports_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
      CONSTRAINT shared_reports_created_by_user_id_users_id_fk FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE CASCADE
    )`);
    await pool.query(`CREATE INDEX IF NOT EXISTS shared_reports_workspace_idx ON shared_reports (workspace_id)`);
    console.log("[boot-sql] shared_reports ready");
  } catch (err) {
    console.error("[boot-sql] shared_reports failed (non-fatal, will retry next boot):", err);
  }

  // Source conflicts in Drift Radar (2026-11-12), migrations/0006 on a
  // self-hosted install. A Key Result can now hold two KR-anchored findings in
  // one period (customer_signal and source_conflict), so the partial unique
  // index gains signal_type. The wider index is made before the old one is
  // dropped: every row the old key allowed the new key allows too, and the
  // table is never without one of them. Discrete pool.query calls, no
  // transaction, like the enum steps above.
  //
  // Only the nightly detectors write through this index, each Key Result in
  // its own try/catch, so a failure here costs KR-anchored findings and
  // nothing else.
  try {
    await pool.query(`ALTER TYPE drift_signal_type ADD VALUE IF NOT EXISTS 'source_conflict'`);
    await pool.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS drift_findings_kr_type_period_unique_idx
         ON drift_findings (workspace_id, key_result_id, signal_type, period_start)
         WHERE key_result_id IS NOT NULL`,
    );
    await pool.query(`DROP INDEX IF EXISTS drift_findings_kr_period_unique_idx`);
    console.log("[boot-sql] drift_findings source_conflict value + unique index ready");
  } catch (err) {
    console.error("[boot-sql] drift_findings source_conflict failed (non-fatal, will retry next boot):", err);
  }

  // One signal series, newest first (getLatestSignalForSeries and
  // getSignalSeriesHistory), also migrations/0006. An index only: a failure
  // here costs speed and nothing else.
  try {
    await pool.query(
      `CREATE INDEX IF NOT EXISTS ws_signals_series_observed_idx
         ON workspace_signals (workspace_id, source, signal_key, dimensions_hash, observed_at)`,
    );
    console.log("[boot-sql] ws_signals_series_observed_idx ready");
  } catch (err) {
    console.error("[boot-sql] ws_signals_series_observed_idx failed (non-fatal, will retry next boot):", err);
  }

  // key_results.measurement_frequency becomes an enum (2026-11-12),
  // migrations/0007 on a self-hosted install, where the column is already the
  // enum by now and this changes nothing. Only while the column is still
  // varchar: a value outside the three becomes 'weekly' (NULL stays NULL), and
  // the varchar default is dropped first because it cannot be cast to the enum.
  // One DO block, so a failure leaves the column exactly as it was; the lock
  // timeout bounds the table rewrite's ACCESS EXCLUSIVE lock, as in phase3a.
  //
  // Non-fatal: Drizzle reads and writes this column as text either way, so a
  // varchar column left behind loses only the database check, and every write
  // path already takes only the three values. Retried next boot.
  try {
    await pool.query(`DO $$
    BEGIN
      BEGIN
        CREATE TYPE measurement_frequency AS ENUM ('weekly', 'biweekly', 'monthly');
      EXCEPTION WHEN duplicate_object THEN NULL;
      END;
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'key_results'
          AND column_name = 'measurement_frequency'
          AND data_type = 'character varying'
      ) THEN
        SET LOCAL lock_timeout = '5s';
        UPDATE key_results SET measurement_frequency = 'weekly'
          WHERE measurement_frequency NOT IN ('weekly', 'biweekly', 'monthly');
        ALTER TABLE key_results ALTER COLUMN measurement_frequency DROP DEFAULT;
        ALTER TABLE key_results ALTER COLUMN measurement_frequency
          TYPE measurement_frequency USING measurement_frequency::measurement_frequency;
        ALTER TABLE key_results ALTER COLUMN measurement_frequency SET DEFAULT 'weekly';
      END IF;
    END $$;`);
    console.log("[boot-sql] key_results.measurement_frequency enum ready");
  } catch (err) {
    console.error("[boot-sql] key_results.measurement_frequency enum failed (non-fatal, will retry next boot):", err);
  }

  // Weighted initiatives (2026-11-13), migrations/0008 on a self-hosted
  // install. A constant default, so Postgres adds the column without
  // rewriting the table, and every existing initiative reads as weight 1.
  //
  // FATAL, for the reason the plans.measures_only step gives: Drizzle names
  // every column of `initiatives` in each read and write, so without this one
  // every initiatives query answers 42703. Nothing above reads initiatives,
  // and the server listens only after this function returns. A failed boot
  // leaves the previous deploy serving.
  try {
    await pool.query(`ALTER TABLE initiatives ADD COLUMN IF NOT EXISTS weight numeric(3,2) NOT NULL DEFAULT '1.0'`);
    console.log("[boot-sql] initiatives.weight ready");
  } catch (err) {
    console.error("[boot-sql] FATAL: initiatives.weight failed:", err);
    process.exit(1);
  }

  // Domain join requests (2026-11-13), migrations/0010 on a self-hosted
  // install. Only the join request routes read these tables, so a failure here
  // costs join requests and nothing else.
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS workspace_join_domains (
      id varchar(36) PRIMARY KEY DEFAULT gen_random_uuid(),
      workspace_id varchar(36) NOT NULL,
      domain varchar(255) NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT workspace_join_domains_workspace_id_unique UNIQUE (workspace_id),
      CONSTRAINT workspace_join_domains_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    )`);
    await pool.query(`CREATE INDEX IF NOT EXISTS workspace_join_domains_domain_idx ON workspace_join_domains (domain)`);
    await pool.query(`CREATE TABLE IF NOT EXISTS workspace_join_requests (
      id varchar(36) PRIMARY KEY DEFAULT gen_random_uuid(),
      workspace_id varchar(36) NOT NULL,
      user_id varchar(36) NOT NULL,
      declined_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT workspace_join_requests_workspace_user_unique UNIQUE (workspace_id, user_id),
      CONSTRAINT workspace_join_requests_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
      CONSTRAINT workspace_join_requests_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`);
    await pool.query(`CREATE INDEX IF NOT EXISTS workspace_join_requests_user_idx ON workspace_join_requests (user_id)`);
    console.log("[boot-sql] workspace_join_domains / workspace_join_requests ready");
  } catch (err) {
    console.error("[boot-sql] join requests failed (non-fatal, will retry next boot):", err);
  }
}

// === Code review 2026-07-07 L36 (2026-09-10): timestamp columns get a time zone ===
//
//  shared/schema.ts ─walk PgTable columns─> { table, column } where PgTimestamp && withTimezone
//                                                   │
//  information_schema.columns JOIN pg_tables ─────> still 'timestamp without time zone'
//                                                   │  intersect, sorted by table then column
//                                                   ▼
//  per table: BEGIN; SET LOCAL TIME ZONE 'UTC'; SET LOCAL lock_timeout;
//             SET LOCAL statement_timeout;
//             pg_try_advisory_xact_lock(L36_ADVISORY_KEY) ─ false ─> ROLLBACK, skip this table, continue
//             │ true
//             ▼
//             ALTER each column; COMMIT (lock releases at COMMIT or ROLLBACK)
//             on error: ROLLBACK that table, log it, continue with the next
//
// Under a UTC session Postgres 12+ converts timestamp to timestamptz with no
// table rewrite; every index on the altered column is rebuilt inside the
// transaction under the table's exclusive lock, which is milliseconds at our
// row counts but not free. The existing naive wall times are read as UTC,
// which is what every writer (Drizzle toISOString, now()) stored. A
// half-converted database is harmless on a UTC server: old code parses a
// '+00' string correctly and new code parses a naive string as process-local
// time, which is UTC on Railway. So one transaction per table is the right
// footprint: lock_timeout bounds the wait to acquire the table's lock, and
// statement_timeout bounds the ALTER/index rebuild itself, so an over-long
// rebuild rolls back just that table for retry next boot instead of
// stalling the whole run. A 60s aggregate deadline across the whole table
// loop bounds a boot with many tables left naive; anything past it retries
// next boot same as a rolled-back table.

export interface TzColumn {
  table: string;
  column: string;
}

export const L36_ADVISORY_KEY = 636001;

function sortTzColumns(cols: TzColumn[]): TzColumn[] {
  return [...cols].sort(
    (a, b) => a.table.localeCompare(b.table) || a.column.localeCompare(b.column),
  );
}

export function declaredTzColumns(): TzColumn[] {
  const out: TzColumn[] = [];
  for (const value of Object.values(schema)) {
    if (!is(value, PgTable)) continue;
    const table = getTableName(value);
    for (const col of Object.values(getTableColumns(value))) {
      if ((is(col, PgTimestamp) || is(col, PgTimestampString)) && col.withTimezone) {
        out.push({ table, column: col.name });
      }
    }
  }
  return sortTzColumns(out);
}

export async function convertNaiveTimestampsToTz(
  pool: Pool,
  opts: { lockTimeout?: string; columns?: TzColumn[] } = {},
): Promise<{ converted: number; left: number; skipped: boolean }> {
  const lockTimeout = opts.lockTimeout ?? "5s";
  if (!/^\d+(ms|s)$/.test(lockTimeout)) throw new Error(`bad lockTimeout: ${lockTimeout}`);
  const declared = sortTzColumns(opts.columns ?? declaredTzColumns());
  const ident = /^[A-Za-z_][A-Za-z0-9_]*$/;
  for (const c of declared) {
    if (!ident.test(c.table) || !ident.test(c.column)) throw new Error(`bad identifier: ${c.table}.${c.column}`);
  }

  const naive = await pool.query<{ table_name: string; column_name: string }>(`
    SELECT c.table_name, c.column_name
    FROM information_schema.columns c
    JOIN pg_tables t ON t.schemaname = c.table_schema AND t.tablename = c.table_name
    WHERE c.table_schema = 'public' AND c.data_type = 'timestamp without time zone'
  `);
  const naiveSet = new Set(naive.rows.map((r) => `${r.table_name}.${r.column_name}`));
  const todo = declared.filter((c) => naiveSet.has(`${c.table}.${c.column}`));
  if (todo.length === 0) return { converted: 0, left: 0, skipped: false };

  const byTable = new Map<string, string[]>();
  for (const c of todo) byTable.set(c.table, [...(byTable.get(c.table) ?? []), c.column]);

  const client = await pool.connect();
  let converted = 0;
  let skipped = false;
  const deadline = Date.now() + 60_000;
  try {
    for (const [table, columns] of Array.from(byTable)) {
      if (Date.now() > deadline) {
        console.warn("[boot-sql] L36 timestamptz: 60s budget spent, the rest retries next boot");
        break;
      }
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL TIME ZONE 'UTC'");
        await client.query(`SET LOCAL lock_timeout = '${lockTimeout}'`);
        await client.query("SET LOCAL statement_timeout = '30s'");
        const lock = await client.query<{ ok: boolean }>(
          `SELECT pg_try_advisory_xact_lock($1) AS ok`,
          [L36_ADVISORY_KEY],
        );
        if (lock.rows[0]?.ok !== true) {
          await client.query("ROLLBACK");
          skipped = true;
          console.log(`[boot-sql] L36 timestamptz: ${table} skipped, another session holds the lock`);
          continue;
        }
        for (const column of columns) {
          await client.query(`ALTER TABLE "${table}" ALTER COLUMN "${column}" TYPE timestamptz`);
        }
        await client.query("COMMIT");
        converted += columns.length;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        console.error(
          `[boot-sql] L36 timestamptz: ${table} left naive (will retry next boot):`,
          err instanceof Error ? err.message : err,
        );
      }
    }
    return { converted, left: todo.length - converted, skipped };
  } finally {
    client.release();
  }
}

// === Packaging 2026-11-10: stored Pace budgets follow the tier table ===
//
// Every workspace row carries a copy of its tier's monthly budget, taken when
// the tier was set (trial start, trial end, System Admin). The table's numbers
// changed with the packaging, so a copy that still equals the old number moves
// to the new one. A budget set by hand to anything else is left alone.
//
// Cloud only: a self-hosted install meters and never enforces.
// ponytail: runs on every boot and matches nothing after the first. Delete it
// once production has booted on it.
const BUDGETS_BEFORE_PACKAGING = [
  ["free", 50_000],
  ["pro", 500_000], // also every trial in flight
  ["pro_plus", 2_000_000],
  ["enterprise", 10_000_000],
] as const;

export async function alignStoredTokenBudgets(pool: Pick<Pool, "query">): Promise<number> {
  if (isSelfHosted()) return 0;
  let moved = 0;
  for (const [tier, before] of BUDGETS_BEFORE_PACKAGING) {
    const budget = getTierConfig(tier).monthlyTokenBudget;
    if (budget === before) continue;
    const result = await pool.query(
      "UPDATE workspaces SET monthly_token_budget = $1 WHERE subscription_tier::text = $2 AND monthly_token_budget = $3",
      [budget, tier, before],
    );
    moved += result.rowCount ?? 0;
  }
  return moved;
}
