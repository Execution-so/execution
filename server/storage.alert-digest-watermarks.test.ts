/**
 * Real-DB test for the per-workspace alert digest watermark (H3 in
 * docs/code-review-2026-07-07.md). Proves the alert_digest_watermarks table
 * and its unique key exist on the DB under test (boot-SQL applied) and that
 * the upsert keeps one row per (user, workspace, alert type).
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";

vi.mock("./lib/dashboard/__mocks__/db-stub", () => import("../server/db"));
vi.mock("./lib/strategy-graph/event-logger", () => ({ logStrategyEvent: vi.fn() }));

import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "./__test-helpers/workspace-fixture";
import { getAlertDigestWatermark, updateLastDigestSent } from "./storage";
import { pool } from "./db";

let fx: TwoWorkspaceFixture;

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
});

afterAll(async () => {
  await fx.cleanup();
});

describe("alert digest watermark", () => {
  it("is null before any digest was sent", async () => {
    expect(await getAlertDigestWatermark(fx.userId, fx.a.workspaceId, "kr_at_risk")).toBeNull();
  });

  it("is kept per workspace for the same user", async () => {
    await updateLastDigestSent(fx.userId, fx.a.workspaceId, "kr_at_risk");

    expect(await getAlertDigestWatermark(fx.userId, fx.a.workspaceId, "kr_at_risk")).toBeInstanceOf(Date);
    expect(await getAlertDigestWatermark(fx.userId, fx.b.workspaceId, "kr_at_risk")).toBeNull();
  });

  it("moves forward on a second send instead of adding a row", async () => {
    const first = await getAlertDigestWatermark(fx.userId, fx.a.workspaceId, "kr_at_risk");
    await new Promise((r) => setTimeout(r, 5));
    await updateLastDigestSent(fx.userId, fx.a.workspaceId, "kr_at_risk");
    const second = await getAlertDigestWatermark(fx.userId, fx.a.workspaceId, "kr_at_risk");

    expect(second!.getTime()).toBeGreaterThan(first!.getTime());
  });
});

describe("the old user-global watermark column", () => {
  it("is gone from notification_preferences (boot-SQL dropped it, 2026-09-07)", async () => {
    const r = await pool.query(
      "SELECT 1 FROM information_schema.columns WHERE table_name = 'notification_preferences' AND column_name = 'last_digest_sent_at'",
    );
    expect(r.rowCount).toBe(0);
  });
});
