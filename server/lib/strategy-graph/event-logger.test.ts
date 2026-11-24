/**
 * Real-DB test for L29 (docs/code-review-2026-07-07.md): strategy_events.entity_id
 * was varchar(36), but the GitHub App logs commits with the 40-char SHA (and
 * deployments with "owner/repo:<sha>") as the entity id. The insert failed with
 * 22001, logStrategyEvent swallowed it, and the Drift signal was silently lost.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";

vi.mock("../dashboard/__mocks__/db-stub", () => import("../../db"));

import { db } from "../../db";
import { strategyEvents } from "@shared/schema";
import { eq } from "drizzle-orm";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../../__test-helpers/workspace-fixture";
import { logStrategyEvent } from "./event-logger";

let fx: TwoWorkspaceFixture;
const SHA = "a".repeat(40);
const DEPLOY_ID = `octocat/hello-world:${SHA}`;

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
});

afterAll(async () => {
  await fx.cleanup();
});

describe("logStrategyEvent entity ids", () => {
  it("stores a 40-char commit SHA as the entity id", async () => {
    await logStrategyEvent({
      workspaceId: fx.a.workspaceId,
      eventType: "commit_pushed",
      entityType: "commit",
      entityId: SHA,
      source: "integration",
    });

    const rows = await db.select().from(strategyEvents).where(eq(strategyEvents.entityId, SHA));
    expect(rows.map((r) => r.workspaceId)).toContain(fx.a.workspaceId);
  });

  it("stores an owner/repo:<sha> deployment id", async () => {
    await logStrategyEvent({
      workspaceId: fx.a.workspaceId,
      eventType: "deployment_completed",
      entityType: "deployment",
      entityId: DEPLOY_ID,
      source: "integration",
    });

    const rows = await db.select().from(strategyEvents).where(eq(strategyEvents.entityId, DEPLOY_ID));
    expect(rows.map((r) => r.workspaceId)).toContain(fx.a.workspaceId);
  });
});
