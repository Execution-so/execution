// Real-DB tests for the L36 boot step: naive timestamp columns become
// timestamptz, table by table, without losing the instant. Each test owns a
// scratch table named per run and drops it, so parallel suites never collide
// and the dev DB is never converted by a test (the boot step does that).
import "dotenv/config";
import { describe, it, expect, afterAll, beforeAll, vi } from "vitest";
import { randomBytes } from "crypto";

vi.mock("./lib/dashboard/__mocks__/db-stub", () => import("../server/db"));
import { pool } from "../server/db";
import {
  convertNaiveTimestampsToTz,
  declaredTzColumns,
  L36_ADVISORY_KEY,
} from "./boot-provision";
import * as schema from "@shared/schema";
import { is, getTableColumns } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";

const suffix = randomBytes(4).toString("hex");
const scratch = `l36_scratch_${suffix}`;
const scratchWithView = `l36_scratch_view_${suffix}`;
const scratchLocked = `l36_scratch_lock_${suffix}`;
const view = `l36_view_${suffix}`;

async function columnType(table: string, column: string): Promise<string | undefined> {
  const r = await pool.query<{ data_type: string }>(
    `SELECT data_type FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`,
    [table, column],
  );
  return r.rows[0]?.data_type;
}

afterAll(async () => {
  await pool.query(`DROP VIEW IF EXISTS "${view}"`);
  for (const t of [scratch, scratchWithView, scratchLocked]) {
    await pool.query(`DROP TABLE IF EXISTS "${t}"`);
  }
});

describe("declaredTzColumns", () => {
  it("lists every timestamp column in shared/schema.ts, sorted, sessions.expire included", () => {
    const cols = declaredTzColumns();

    // Direction-correct guard: independently walk the schema for every column
    // whose SQL type starts with "timestamp" (with or without a time zone).
    // Task 1 made every declared timestamp column withTimezone: true, so this
    // count should equal declaredTzColumns()'s count without hardcoding a
    // number that goes stale the next time a column is added or removed.
    let expectedCount = 0;
    for (const value of Object.values(schema)) {
      if (!is(value, PgTable)) continue;
      for (const col of Object.values(getTableColumns(value))) {
        if (col.getSQLType().startsWith("timestamp")) expectedCount++;
      }
    }
    expect(cols.length).toBe(expectedCount);

    expect(cols).toContainEqual({ table: "sessions", column: "expire" });
    expect(cols).toContainEqual({ table: "workspaces", column: "created_at" });
    const keys = cols.map((c) => `${c.table}.${c.column}`);
    expect(keys).toEqual([...keys].sort());
  });
});

describe("convertNaiveTimestampsToTz", () => {
  it("converts a naive column and keeps the instant (naive wall time was UTC)", async () => {
    await pool.query(`CREATE TABLE "${scratch}" (id int primary key, at timestamp, at2 timestamp)`);
    await pool.query(`INSERT INTO "${scratch}" VALUES (1, '2026-01-01 12:00:00', '2026-01-01 12:00:00')`);
    expect(await columnType(scratch, "at")).toBe("timestamp without time zone");
    expect(await columnType(scratch, "at2")).toBe("timestamp without time zone");

    const out = await convertNaiveTimestampsToTz(pool, {
      columns: [
        { table: scratch, column: "at" },
        { table: scratch, column: "at2" },
      ],
    });

    expect(out).toEqual({ converted: 2, left: 0, skipped: false });
    expect(await columnType(scratch, "at")).toBe("timestamp with time zone");
    expect(await columnType(scratch, "at2")).toBe("timestamp with time zone");
    const epoch = await pool.query<{ e: string }>(
      `SELECT extract(epoch from at)::text AS e FROM "${scratch}" WHERE id = 1`,
    );
    expect(Number(epoch.rows[0].e)).toBe(Date.UTC(2026, 0, 1, 12) / 1000);
  });

  it("is idempotent: a second run converts nothing", async () => {
    const out = await convertNaiveTimestampsToTz(pool, {
      columns: [
        { table: scratch, column: "at" },
        { table: scratch, column: "at2" },
      ],
    });
    expect(out).toEqual({ converted: 0, left: 0, skipped: false });
  });

  it("rolls back one table on failure and reports it as left, without throwing", async () => {
    await pool.query(`CREATE TABLE "${scratchWithView}" (id int primary key, at timestamp)`);
    await pool.query(`CREATE VIEW "${view}" AS SELECT at FROM "${scratchWithView}"`);

    const out = await convertNaiveTimestampsToTz(pool, {
      columns: [{ table: scratchWithView, column: "at" }],
    });

    expect(out).toEqual({ converted: 0, left: 1, skipped: false });
    expect(await columnType(scratchWithView, "at")).toBe("timestamp without time zone");
  });

  it("skips a table whose advisory lock another session holds", async () => {
    await pool.query(`CREATE TABLE "${scratchLocked}" (id int primary key, at timestamp)`);
    const other = await pool.connect();
    // BEGIN keeps this client pinned to one backend for the whole block. The
    // dev DB URL is Neon's transaction-mode pooler, which otherwise hands the
    // backend that just ran "other"'s single autocommit statement to the very
    // next query on the pool (including ours below), so the lock check would
    // land on the same Postgres session that already holds the lock and
    // trivially re-acquire it. A real second boot process on a non-pooled
    // connection (Railway prod) holds its backend for the lock's lifetime by
    // construction; this open transaction reproduces that here. The function
    // itself now takes a transaction-scoped lock per table
    // (pg_try_advisory_xact_lock), which needs no such wrapping in production
    // since the lock lives and dies with each table's own transaction; only
    // this test's session-level holder needs the wrap, because the dev DB's
    // pooler is transaction-mode.
    try {
      await other.query("BEGIN");
      await other.query(`SELECT pg_advisory_lock($1)`, [L36_ADVISORY_KEY]);
      const out = await convertNaiveTimestampsToTz(pool, {
        columns: [{ table: scratchLocked, column: "at" }],
      });
      expect(out).toEqual({ converted: 0, left: 1, skipped: true });
      expect(await columnType(scratchLocked, "at")).toBe("timestamp without time zone");
    } finally {
      await other.query("COMMIT").catch(() => undefined);
      await other.query(`SELECT pg_advisory_unlock($1)`, [L36_ADVISORY_KEY]).catch(() => undefined);
      other.release();
    }
  });

  it("rejects a lockTimeout that is not a bare duration, before touching any table", async () => {
    await expect(
      convertNaiveTimestampsToTz(pool, {
        lockTimeout: "5 seconds; DROP TABLE x" as string,
        columns: [],
      }),
    ).rejects.toThrow(/bad lockTimeout/);
  });

  it("rejects a column with a non-identifier table name, before touching any table", async () => {
    await expect(
      convertNaiveTimestampsToTz(pool, {
        columns: [{ table: 'x"; DROP TABLE y; --', column: "at" }],
      }),
    ).rejects.toThrow(/bad identifier/);
  });
});

const scratchAmman = `l36_scratch_amman_${suffix}`;

describe("a converted column keeps an instant written from a +03:00 process", () => {
  let prevTz: string | undefined;
  beforeAll(() => {
    prevTz = process.env.TZ;
    process.env.TZ = "Asia/Amman";
  });
  afterAll(async () => {
    if (prevTz === undefined) delete process.env.TZ;
    else process.env.TZ = prevTz;
    await pool.query(`DROP TABLE IF EXISTS "${scratchAmman}"`);
  });

  it("reads server-written UTC text as the true instant from a +03:00 process", async () => {
    // Control: the pin took. Amman is UTC+3 all year since 2022.
    expect(new Date(2026, 0, 1, 12).getTimezoneOffset()).toBe(-180);

    await pool.query(`CREATE TABLE "${scratchAmman}" (id int primary key, at timestamp)`);
    await convertNaiveTimestampsToTz(pool, { columns: [{ table: scratchAmman, column: "at" }] });

    // Server-written UTC wall time as raw text, no offset in the literal
    // (this is what Drizzle's toISOString()/now() writers actually send).
    // On a naive column pg stores the text verbatim and returns it with no
    // offset, so the pg driver's date parser falls back to the local Date
    // constructor and reads it as Amman local time: 09:00Z, three hours
    // early. On the converted column the text is interpreted and returned
    // with a "+00" offset, so the driver parses it exactly and the instant
    // is right.
    await pool.query(`INSERT INTO "${scratchAmman}" VALUES (1, '2026-01-01 12:00:00')`);
    const back = await pool.query<{ at: Date }>(`SELECT at FROM "${scratchAmman}" WHERE id = 1`);
    expect(back.rows[0].at.getTime()).toBe(Date.UTC(2026, 0, 1, 12));
  });
});
