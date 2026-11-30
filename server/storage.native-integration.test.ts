import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// Real Postgres (see storage-scoped.test.ts for the remap).
vi.mock("./lib/dashboard/__mocks__/db-stub", () => import("../server/db"));
vi.mock("./lib/strategy-graph/event-logger", () => ({ logStrategyEvent: vi.fn() }));

import { db } from "../server/db";
import { integrations } from "@shared/schema";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "./__test-helpers/workspace-fixture";
import { isNativeIntegrationConnected } from "./storage";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 90_000 });

let fx: TwoWorkspaceFixture;

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  await db.insert(integrations).values([
    { workspaceId: fx.a.workspaceId, integrationType: "linear", credentials: {}, substrate: "composio" },
    { workspaceId: fx.b.workspaceId, integrationType: "linear", credentials: {}, substrate: "native" },
    { workspaceId: fx.b.workspaceId, integrationType: "jira", credentials: {}, substrate: "native", status: "error" },
  ]);
});

afterAll(async () => {
  await fx?.cleanup();
});

describe("isNativeIntegrationConnected", () => {
  // A dogfood workspace's Linear is a Composio row; Pace was offered the native Linear
  // tools for it and said Linear was not connected (prod, 2026-11-28).
  it("does not count a Composio connection", async () => {
    expect(await isNativeIntegrationConnected(fx.a.workspaceId, "linear")).toBe(false);
  });

  it("counts an active native connection, and only an active one", async () => {
    expect(await isNativeIntegrationConnected(fx.b.workspaceId, "linear")).toBe(true);
    expect(await isNativeIntegrationConnected(fx.b.workspaceId, "jira")).toBe(false);
  });
});
