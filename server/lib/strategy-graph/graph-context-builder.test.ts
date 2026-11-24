// Real database: the builder reads strategy_events. Its own "../../db" import
// is not one the vitest alias redirects, so it already talks to Postgres.
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { db } from "../../../server/db";
import { strategyEvents } from "@shared/schema";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../../__test-helpers/workspace-fixture";
import { buildStrategyGraphContext } from "./graph-context-builder";

let fx: TwoWorkspaceFixture;

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
}, 30_000);

afterAll(async () => {
  await fx.cleanup();
});

describe("buildStrategyGraphContext, recent activity", () => {
  // fails_when=the agent API's own query events count as activity: twelve
  // polls fill all ten lines and the check-in is never shown
  it("leaves out the agent API's own calls, so they cannot crowd out real work", async () => {
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
    await db.insert(strategyEvents).values([
      {
        workspaceId: fx.a.workspaceId,
        eventType: "checkin_submitted",
        entityType: "key_result",
        payload: { title: "Activation rate" },
        createdAt: hourAgo,
      },
      ...Array.from({ length: 12 }, () => ({
        workspaceId: fx.a.workspaceId,
        eventType: "control_plane_query" as const,
        source: "control_plane",
        payload: { endpoint: "priorities" },
      })),
    ]);

    const { recentActivity } = await buildStrategyGraphContext(fx.a.workspaceId);

    expect(recentActivity).toContain("Check-in submitted: Activation rate");
    expect(recentActivity).not.toContain("control plane query");
  });

  it("says so when there is nothing to show", async () => {
    const { recentActivity } = await buildStrategyGraphContext(fx.b.workspaceId);
    expect(recentActivity).toBe("No recent strategy events in the last 7 days.");
  });
});
