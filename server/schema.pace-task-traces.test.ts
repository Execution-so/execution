/**
 * Real-DB smoke for the F3 bill fence schema (spec 4.1): the pace_task_traces
 * table exists on the DB under test (boot SQL applied) with the defaults the
 * background budget code relies on, and a workspace delete takes its traces.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";

vi.mock("./lib/dashboard/__mocks__/db-stub", () => import("../server/db"));
vi.mock("./lib/strategy-graph/event-logger", () => ({ logStrategyEvent: vi.fn() }));

import { eq } from "drizzle-orm";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "./__test-helpers/workspace-fixture";
import { db } from "./db";
import { paceTaskTraces, workspaces } from "@shared/schema";

let fx: TwoWorkspaceFixture;

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
});

afterAll(async () => {
  await fx.cleanup();
});

describe("pace_task_traces", () => {
  // protects=the table and its column defaults (status running, 0 tokens, empty steps, started_at now) exist on the DB;
  // fails_when=the boot SQL or the dev DB migration is missing, or a default drifts from spec 4.1;
  // no_claim=nothing about the ledger, the cap or who writes traces (Task 1.2).
  it("inserts one trace with only the required fields and reads the defaults back", async () => {
    const [row] = await db
      .insert(paceTaskTraces)
      .values({ workspaceId: fx.a.workspaceId, kind: "nightly_narrative", tokenCap: 60_000 })
      .returning();

    const [read] = await db.select().from(paceTaskTraces).where(eq(paceTaskTraces.id, row.id));
    expect(read.id).toHaveLength(36);
    expect(read.status).toBe("running");
    expect(read.weightedTokens).toBe(0);
    expect(read.steps).toEqual([]);
    expect(read.skipReason).toBeNull();
    expect(read.finishedAt).toBeNull();
    expect(read.startedAt).toBeInstanceOf(Date);
  });

  // protects=ON DELETE CASCADE from workspaces;
  // fails_when=the FK is created without CASCADE, so deleting a workspace is refused or leaves orphans;
  // no_claim=nothing about other child tables.
  it("is deleted with its workspace", async () => {
    await db
      .insert(paceTaskTraces)
      .values({ workspaceId: fx.b.workspaceId, kind: "nightly_cycle", tokenCap: 1 });
    await db.delete(workspaces).where(eq(workspaces.id, fx.b.workspaceId));

    const left = await db
      .select()
      .from(paceTaskTraces)
      .where(eq(paceTaskTraces.workspaceId, fx.b.workspaceId));
    expect(left).toHaveLength(0);
  });
});
