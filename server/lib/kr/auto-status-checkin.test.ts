// Real-DB seam suite: createKRCheckin auto-derives KR.status from the plan period
// when a check-in carries no explicit status (and respects an explicit one).
// Harness idioms mirror server/lib/signals/value-feed-integration.test.ts.
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "crypto";

// Route storage.ts's "./db" (aliased → stub by vitest.config) to the REAL db.
vi.mock("../dashboard/__mocks__/db-stub", async () => {
  return await import("../../db");
});

// Real db + pool (bypass path — not aliased).
import { db, pool } from "../../db";
import { workspaces, plans, objectives, keyResults, krCheckins, users } from "../../../shared/schema";
import { eq } from "drizzle-orm";

// System under test (real, now backed by real db via the mock above).
import { createKRCheckin, createUser } from "../../storage";
import { getKeyResultInWorkspace } from "../../storage-scoped";

const suffix = randomUUID().slice(-8);
const WS_ID = `kras-ws-${suffix}`;
const USR_ID = `kras-usr-${suffix}`;
const PLAN_ID = `kras-pln-${suffix}`;
const OBJ_ID = `kras-obj-${suffix}`;
const KR_ID = `kras-kr-${suffix}`;

const DAY = 86_400_000;
// Window straddling "now" so elapsed ≈ 0.5 — relative to now, so the test is not
// a time-bomb. timePeriod* are `date` columns → YYYY-MM-DD strings.
const START_ISO = new Date(Date.now() - 91 * DAY).toISOString().slice(0, 10);
const END_ISO = new Date(Date.now() + 91 * DAY).toISOString().slice(0, 10);

describe("createKRCheckin auto-status (real DB)", () => {
  beforeAll(async () => {
    await db.insert(workspaces).values({
      id: WS_ID, name: `KRAS Workspace ${suffix}`, slug: `kras-ws-${suffix}`, plan: "free",
    } as any);
    await createUser({ id: USR_ID, email: `kras-${suffix}@test.invalid`, fullName: `KRAS User ${suffix}` } as any);
    await db.insert(plans).values({
      id: PLAN_ID, workspaceId: WS_ID, name: `KRAS Plan ${suffix}`, ownerId: USR_ID,
      timePeriodStart: START_ISO, timePeriodEnd: END_ISO,
    } as any);
    await db.insert(objectives).values({
      id: OBJ_ID, planId: PLAN_ID, title: `KRAS Objective ${suffix}`, ownerId: USR_ID,
    } as any);
    await db.insert(keyResults).values({
      id: KR_ID, objectiveId: OBJ_ID, title: `KRAS KR ${suffix}`, ownerId: USR_ID,
      unit: "users", baseline: "0", target: "100", currentValue: "0", status: "not_started",
    } as any);
  });

  afterAll(async () => {
    await db.delete(krCheckins).where(eq(krCheckins.keyResultId, KR_ID));
    await db.delete(keyResults).where(eq(keyResults.id, KR_ID));
    await db.delete(objectives).where(eq(objectives.id, OBJ_ID));
    await db.delete(plans).where(eq(plans.id, PLAN_ID));
    await db.delete(users).where(eq(users.id, USR_ID));
    await db.delete(workspaces).where(eq(workspaces.id, WS_ID));
    await pool.end();
  });

  it("auto-derives status (behind) when no explicit status is passed", async () => {
    // newValue 27 → progress 0.27; elapsed ≈ 0.5; 0.27 < 0.35 → behind.
    await createKRCheckin({
      keyResultId: KR_ID, userId: USR_ID, previousValue: "0", newValue: "27",
      comment: "auto", isAutomated: true,
    } as any);
    const kr = await getKeyResultInWorkspace(KR_ID, WS_ID);
    expect(kr?.status).toBe("behind");
    expect(kr?.currentValue).toBe("27.00");
  });

  it("respects an explicit status (does not auto-compute)", async () => {
    await createKRCheckin({
      keyResultId: KR_ID, userId: USR_ID, previousValue: "27", newValue: "30",
      status: "on_track", comment: "manual", isAutomated: false,
    } as any);
    const kr = await getKeyResultInWorkspace(KR_ID, WS_ID);
    expect(kr?.status).toBe("on_track");
  });

  // protects=a Key Result made with no baseline moves on its first check-in, which sets where it
  // starts. fails_when=the check-in is saved and the Key Result keeps a null baseline and current.
  it("the first check-in on a Key Result with no baseline sets baseline and current, progress 0", async () => {
    const id = `kras-kr-nob-${suffix}`;
    await db.insert(keyResults).values({
      id, objectiveId: OBJ_ID, title: "No baseline yet", ownerId: USR_ID,
      unit: "users", baseline: null, target: "900", currentValue: null, status: "not_started",
    });
    await createKRCheckin({ keyResultId: id, userId: USR_ID, previousValue: null, newValue: "31", isAutomated: false });
    const kr = await getKeyResultInWorkspace(id, WS_ID);
    expect(kr).toMatchObject({ baseline: "31.00", currentValue: "31.00", progressPercentage: "0.00", status: "not_started" });
  });

  // fails_when=a Key Result with no target ignores its check-ins.
  it("a check-in on a Key Result with no target still sets current", async () => {
    const id = `kras-kr-not-${suffix}`;
    await db.insert(keyResults).values({
      id, objectiveId: OBJ_ID, title: "No target", ownerId: USR_ID,
      unit: "count", baseline: "10", target: null, currentValue: "10", status: "not_started",
    });
    await createKRCheckin({ keyResultId: id, userId: USR_ID, previousValue: "10", newValue: "14", isAutomated: false });
    const kr = await getKeyResultInWorkspace(id, WS_ID);
    expect(kr).toMatchObject({ baseline: "10.00", currentValue: "14.00", status: "not_started" });
  });
});
