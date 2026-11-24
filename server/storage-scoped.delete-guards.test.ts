import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// storage-scoped.ts imports db via "./db", which vitest aliases to the stub.
// These cases assert real Postgres rows, so remap the stub id to the real db.
vi.mock("./lib/dashboard/__mocks__/db-stub", () => import("../server/db"));
vi.mock("./lib/strategy-graph/event-logger", () => ({ logStrategyEvent: vi.fn() }));

import { eq } from "drizzle-orm";
import { db } from "../server/db";
import { keyResults } from "@shared/schema";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "./__test-helpers/workspace-fixture";
import { countTeamInitiativesInWorkspace } from "./storage-scoped";

// Review L31, L34 (2026-09-08): the team delete guard and the widened KR value column.
let fx: TwoWorkspaceFixture;

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
});

afterAll(async () => {
  await fx.cleanup();
});

describe("countTeamInitiativesInWorkspace (L31)", () => {
  it("counts the team's initiatives inside the workspace only", async () => {
    expect(await countTeamInitiativesInWorkspace(fx.a.teamId, fx.a.workspaceId)).toBe(1);
    expect(await countTeamInitiativesInWorkspace(fx.a.teamId, fx.b.workspaceId)).toBe(0);
  });
});

describe("key_results value columns (L34)", () => {
  it("hold a value past the old numeric(10,2) ceiling", async () => {
    await db
      .update(keyResults)
      .set({ currentValue: "250000000.50" })
      .where(eq(keyResults.id, fx.a.krId));
    const [row] = await db.select({ v: keyResults.currentValue }).from(keyResults).where(eq(keyResults.id, fx.a.krId));
    expect(row.v).toBe("250000000.50");
  });
});
