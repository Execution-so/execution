import "dotenv/config";
import { describe, it, expect, vi, afterEach } from "vitest";
import { pool } from "../../db";
import { withXactJobLock, withSessionJobLock } from "./lock";

// Session advisory locks need one backend per client. The dev Neon URL is
// the "-pooler" endpoint (PgBouncer transaction mode), where two
// pool.connect() clients can share a backend PID, so the isolation tests
// below cannot pass there. CI and prod use direct Postgres and run them.
const POOLED = (process.env.DATABASE_URL ?? "").includes("-pooler");

describe("job locks (D3)", () => {
  afterEach(() => vi.restoreAllMocks());

  // In CI the database is direct Postgres; the guard must not fire there.
  if (process.env.CI) {
    it("CI runs the session isolation tests (POOLED guard is off)", () => {
      expect(POOLED).toBe(false);
    });
  }

  it("xact: a second caller with the same name gets null while the first holds it, and runs afterwards", async () => {
    const order: string[] = [];
    let acquired!: () => void;
    const entered = new Promise<void>((r) => { acquired = r; });
    let release!: () => void;
    const released = new Promise<void>((r) => { release = r; });
    const first = withXactJobLock("lock-test-xact", async () => {
      order.push("first-start");
      acquired();
      await released;
      order.push("first-end");
      return "one";
    });
    await entered;
    const second = await withXactJobLock("lock-test-xact", async () => { order.push("second-ran"); return "two"; });
    release();
    expect(second).toBeNull();
    expect(await first).toBe("one");
    expect(await withXactJobLock("lock-test-xact", async () => "three")).toBe("three");
    expect(order).toEqual(["first-start", "first-end"]);
  });

  it("xact: a throw rolls back and frees the lock", async () => {
    await expect(withXactJobLock("lock-test-xact-throw", async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(await withXactJobLock("lock-test-xact-throw", async () => "ok")).toBe("ok");
  });

  it("xact: the body runs inside a transaction on the lock's client", async () => {
    const inTx = await withXactJobLock("lock-test-xact-tx", async (client) => {
      const r = await client.query<{ n: string }>("SELECT txid_current()::text AS n");
      return r.rows[0].n;
    });
    expect(inTx).toMatch(/^\d+$/);
  });

  describe.skipIf(POOLED)("session lock isolation (direct Postgres only)", () => {
    it("session: a second caller gets null while the first holds it; different names do not block", async () => {
      let acquired!: () => void;
      const entered = new Promise<void>((r) => { acquired = r; });
      let release!: () => void;
      const released = new Promise<void>((r) => { release = r; });
      const first = withSessionJobLock("lock-test-session", async () => {
        acquired();
        await released;
        return "one";
      });
      await entered;
      expect(await withSessionJobLock("lock-test-session", async () => "two")).toBeNull();
      expect(await withSessionJobLock("lock-test-session-other", async () => "other")).toBe("other");
      release();
      expect(await first).toBe("one");
      expect(await withSessionJobLock("lock-test-session", async () => "three")).toBe("three");
    });

    it("session: a throw in the body still unlocks", async () => {
      await expect(withSessionJobLock("lock-test-session-throw", async () => { throw new Error("boom"); })).rejects.toThrow("boom");
      expect(await withSessionJobLock("lock-test-session-throw", async () => "ok")).toBe("ok");
    });
  });

  it("session: when the unlock query fails the client is destroyed, not returned to the pool", async () => {
    const release = vi.fn();
    const query = vi.fn(async (text: string) => {
      if (text.includes("pg_try_advisory_lock")) return { rows: [{ got: true }] };
      if (text.includes("pg_advisory_unlock")) throw new Error("connection lost");
      return { rows: [] };
    });
    vi.spyOn(pool, "connect").mockResolvedValueOnce({ query, release } as any);
    expect(await withSessionJobLock("lock-test-session-broken", async () => "ran")).toBe("ran");
    expect(release).toHaveBeenCalledWith(true);
  });
});
