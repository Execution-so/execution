// The first mock sends the db stub back to Postgres (see the alias note in
// vitest.config.ts). The bug this file was written for was a foreign key, and
// only a real database refuses one.
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";

vi.mock("../dashboard/__mocks__/db-stub", () => import("../../../server/db"));

import { eq } from "drizzle-orm";
import { db } from "../../../server/db";
import { keyResults, krCheckins } from "@shared/schema";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../../__test-helpers/workspace-fixture";
import { seedPaceSystemUser } from "../../scripts/seed-pace-system-user";
import { reportProgress } from "./progress-reporter";

let fx: TwoWorkspaceFixture;
const checkinsOn = (krId: string) => db.select().from(krCheckins).where(eq(krCheckins.keyResultId, krId));

beforeAll(async () => {
  await seedPaceSystemUser();
  fx = await seedTwoWorkspaces();
  await db.update(keyResults).set({ baseline: "0", target: "100" }).where(eq(keyResults.id, fx.a.krId));
}, 30_000);

afterAll(async () => {
  await fx.cleanup();
});

describe("reportProgress", () => {
  // fails_when=the check-in is written under an id that is no user: the insert
  // fails its foreign key and every report with a metric answers 500
  it("records a check-in on a linked key result and moves its value", async () => {
    const result = await reportProgress(fx.a.workspaceId, {
      initiativeId: fx.a.initiativeId,
      metrics: [{ keyResultId: fx.a.krId, currentValue: 40, note: "from the deploy job" }],
    });

    expect(result?.krUpdates).toEqual([{ keyResultId: fx.a.krId, newValue: 40 }]);
    expect(result?.message).toBe("Recorded 1 check-in(s).");
    const [checkin] = await checkinsOn(fx.a.krId);
    expect(checkin).toMatchObject({ comment: "from the deploy job", isAutomated: true });
    expect(Number(checkin.newValue)).toBe(40);
    const [kr] = await db.select().from(keyResults).where(eq(keyResults.id, fx.a.krId));
    expect(Number(kr.currentValue)).toBe(40);
  });

  // fails_when=a key for one workspace can write a check-in on another workspace's key result
  it("skips a key result the initiative is not linked to, and says so", async () => {
    const result = await reportProgress(fx.a.workspaceId, {
      initiativeId: fx.a.initiativeId,
      metrics: [{ keyResultId: fx.b.krId, currentValue: 99 }],
    });

    expect(result?.krUpdates).toEqual([]);
    expect(result?.message).toMatch(/^Nothing was recorded.* Skipped 1 metric/);
    expect(await checkinsOn(fx.b.krId)).toEqual([]);
  });

  // fails_when=an agent that sent only text is told its progress was recorded
  it("says nothing was recorded when there is no metric", async () => {
    const result = await reportProgress(fx.a.workspaceId, {
      initiativeId: fx.a.initiativeId,
      progressUpdate: "Shipped the first slice",
    });

    expect(result?.krUpdates).toEqual([]);
    expect(result?.message).toMatch(/^Nothing was recorded/);
  });

  // fails_when=another workspace's initiative answers differently from one that does not exist
  it("answers null for another workspace's initiative, as for one that does not exist", async () => {
    const metrics = [{ keyResultId: fx.b.krId, currentValue: 7 }];
    expect(await reportProgress(fx.a.workspaceId, { initiativeId: fx.b.initiativeId, metrics })).toBeNull();
    expect(await reportProgress(fx.a.workspaceId, { initiativeId: "no-such-initiative", metrics })).toBeNull();
    expect(await checkinsOn(fx.b.krId)).toEqual([]);
  });
});
