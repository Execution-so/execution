import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";

vi.mock("../dashboard/__mocks__/db-stub", () => import("../../db"));

import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../../__test-helpers/workspace-fixture";
import { db } from "../../db";
import { roadmaps, roadmapShares } from "@shared/schema";
import { findShareByToken, turnOffRoadmapShare, turnOnRoadmapShare } from "./shares";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 90_000 });

let fx: TwoWorkspaceFixture;
let roadmapId: string;

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  [{ id: roadmapId }] = await db.insert(roadmaps).values({ workspaceId: fx.a.workspaceId, name: "Share me" }).returning({ id: roadmaps.id });
});
afterAll(async () => {
  await fx?.cleanup();
});

describe("roadmap shares", () => {
  it("turning on twice leaves only the newest token working", async () => {
    const first = (await turnOnRoadmapShare(roadmapId, fx.a.workspaceId, fx.userId)).token;
    const second = (await turnOnRoadmapShare(roadmapId, fx.a.workspaceId, fx.userId)).token;
    expect(await findShareByToken(first)).toBeNull();
    expect(await findShareByToken(second)).toMatchObject({ roadmapId, workspaceId: fx.a.workspaceId });
  });

  it("the stored hash is not the token", async () => {
    const { token } = await turnOnRoadmapShare(roadmapId, fx.a.workspaceId, fx.userId);
    const [row] = await db.select().from(roadmapShares).where(eq(roadmapShares.roadmapId, roadmapId));
    expect(row.tokenHash).not.toBe(token);
    expect(row.tokenHash).toHaveLength(64);
  });

  it("turn off makes the token open nothing", async () => {
    const { token } = await turnOnRoadmapShare(roadmapId, fx.a.workspaceId, fx.userId);
    await turnOffRoadmapShare(roadmapId, fx.a.workspaceId, fx.userId);
    expect(await findShareByToken(token)).toBeNull();
  });
});
