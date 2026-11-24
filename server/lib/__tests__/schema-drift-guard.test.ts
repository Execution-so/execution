// Load .env before importing server/db so DATABASE_URL is populated.
// Vitest does not auto-load .env, and the project's pg Pool reads
// process.env.DATABASE_URL at module load time.
import "dotenv/config";
import { describe, it, expect } from "vitest";
// NOTE: vitest.config.ts aliases the literal import strings "../db" and "./db"
// to a stub for unit tests. We need the REAL pool here, so we use "../../db"
// (which resolves to server/db.ts on disk but doesn't match the alias key).
// See the long comment in vitest.config.ts for context.
import { pool } from "../../db";

describe("Phase 1 schema drift-guard", () => {
  it("workspace_integration_knowledge table exists with all required columns", async () => {
    const res = await pool.query<{ column_name: string; data_type: string; is_nullable: string }>(`
      SELECT column_name, data_type, is_nullable
      FROM information_schema.columns
      WHERE table_name = 'workspace_integration_knowledge'
      ORDER BY ordinal_position
    `);
    const cols = res.rows.map((r) => r.column_name);
    expect(cols).toEqual(
      expect.arrayContaining([
        "id", "workspace_id", "integration_type", "scope_kind", "scope_user_id",
        "knowledge_key", "knowledge_value", "source", "confidence",
        "written_by_user_id", "written_at", "last_used_at", "is_archived",
      ])
    );
  });

  it("workspace_memories table exists with Fabric §6-aligned columns", async () => {
    const res = await pool.query<{ column_name: string }>(`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'workspace_memories'
    `);
    const cols = res.rows.map((r) => r.column_name);
    expect(cols).toEqual(
      expect.arrayContaining([
        "id", "workspace_id", "content", "text_for_embedding", "kind",
        "scope_kind", "scope_team_id", "scope_user_id", "scope_initiative_id", "scope_kr_id",
        "source", "source_refs", "decay_policy", "confidence",
        "needs_embedding", "superseded_by", "superseded_at",
        "created_by_user_id", "created_at", "last_confirmed_at",
      ])
    );
  });

  it("integration_catalog table exists with status enum", async () => {
    const res = await pool.query<{ column_name: string }>(`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'integration_catalog'
    `);
    const cols = res.rows.map((r) => r.column_name);
    expect(cols).toEqual(
      expect.arrayContaining([
        "id", "catalog_key", "substrate", "display_name", "logo_url",
        "category", "status", "oauth_scopes_required", "supported_actions",
        "capability_blurb", "notes", "added_at", "updated_at",
      ])
    );
  });

  it("documents.visibility column exists with default workspace", async () => {
    const res = await pool.query<{ column_default: string }>(`
      SELECT column_default FROM information_schema.columns
      WHERE table_name = 'documents' AND column_name = 'visibility'
    `);
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].column_default).toMatch(/workspace/);
  });

  it("wik_active_unique uses TWO partial indexes (C6 NULL fix)", async () => {
    const res = await pool.query<{ indexname: string; indexdef: string }>(`
      SELECT indexname, indexdef FROM pg_indexes
      WHERE tablename = 'workspace_integration_knowledge'
        AND indexname LIKE 'wik%unique%'
    `);
    expect(res.rows.length).toBeGreaterThanOrEqual(2);
    const defs = res.rows.map((r) => r.indexdef).join("\n");
    expect(defs).toMatch(/scope_kind = 'workspace'/);
    expect(defs).toMatch(/scope_kind = 'user'/);
  });

  it("ON DELETE CASCADE configured on scope_user_id FKs (D7)", async () => {
    const res = await pool.query<{ table_name: string; delete_rule: string; referenced_table: string }>(`
      SELECT tc.table_name, rc.delete_rule, ccu.table_name AS referenced_table
      FROM information_schema.table_constraints tc
      JOIN information_schema.referential_constraints rc ON tc.constraint_name = rc.constraint_name
      JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name
      JOIN information_schema.constraint_column_usage ccu ON rc.unique_constraint_name = ccu.constraint_name
      WHERE tc.constraint_type = 'FOREIGN KEY'
        AND kcu.column_name = 'scope_user_id'
        AND tc.table_name IN ('workspace_integration_knowledge', 'workspace_memories')
    `);
    expect(res.rows.length).toBeGreaterThanOrEqual(2);
    for (const row of res.rows) {
      expect(row.delete_rule).toBe("CASCADE");
      expect(row.referenced_table).toBe("users");
    }
  });
});
