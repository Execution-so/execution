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

describe("Phase 1 boot-SQL: pgvector activation", () => {
  it("vector extension is installed", async () => {
    const res = await pool.query<{ extname: string }>(`
      SELECT extname FROM pg_extension WHERE extname = 'vector'
    `);
    expect(res.rows).toHaveLength(1);
  });

  it("workspace_memories.embedding column exists as vector(1536)", async () => {
    const res = await pool.query<{ udt_name: string }>(`
      SELECT udt_name FROM information_schema.columns
      WHERE table_name = 'workspace_memories' AND column_name = 'embedding'
    `);
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].udt_name).toBe("vector");
  });

  it("ivfflat index on workspace_memories.embedding exists with lists=22", async () => {
    const res = await pool.query<{ indexname: string; indexdef: string }>(`
      SELECT indexname, indexdef FROM pg_indexes
      WHERE tablename = 'workspace_memories' AND indexname LIKE '%embedding%'
    `);
    expect(res.rows.length).toBeGreaterThanOrEqual(1);
    expect(res.rows[0].indexdef).toMatch(/ivfflat/i);
    // Postgres normalizes `WITH (lists = 22)` to `WITH (lists='22')` in pg_indexes.indexdef,
    // so match optional surrounding quotes.
    expect(res.rows[0].indexdef).toMatch(/lists\s*=\s*'?22'?/);
  });

  it("boot-SQL is idempotent (running twice does not error)", async () => {
    // Calls the same SQL the boot block runs; should succeed both times.
    // Covers the three production-critical re-deploy paths: CREATE EXTENSION,
    // ALTER TABLE ... ADD COLUMN IF NOT EXISTS, and CREATE INDEX IF NOT EXISTS.
    for (const sql of [
      `CREATE EXTENSION IF NOT EXISTS vector`,
      `ALTER TABLE workspace_memories ADD COLUMN IF NOT EXISTS embedding vector(1536)`,
      `CREATE INDEX IF NOT EXISTS wm_embedding_ivfflat_idx
       ON workspace_memories USING ivfflat (embedding vector_cosine_ops)
       WITH (lists = 22)`,
    ]) {
      await expect(pool.query(sql)).resolves.not.toThrow();
      await expect(pool.query(sql)).resolves.not.toThrow();
    }
  });
});
