/**
 * Who is told when a workspace's AI budget crosses a line, against the real DB.
 *
 * A call with no person behind it (an API key, the Slack bot, a nightly job) is
 * charged to the Pace system user. The warning for such a call used to be
 * addressed to that user, so nobody read it.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";

vi.mock("../dashboard/__mocks__/db-stub", () => import("../../db"));

import { randomUUID } from "crypto";
import { eq, inArray } from "drizzle-orm";
import { db } from "../../db";
import { aiRequestLogs, notifications, users, workspaceAiUsage, workspaceMembers, workspaces } from "@shared/schema";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../../__test-helpers/workspace-fixture";
import { seedPaceSystemUser, PACE_SYSTEM_USER_ID } from "../../scripts/seed-pace-system-user";
import { consumeTokens } from "./token-tracker";

let fx: TwoWorkspaceFixture;
let A: string;
let B: string;
const run = randomUUID().slice(0, 8);
const person = (name: string) => ({ id: randomUUID(), email: `${name}-${run}@budget.test.local`, fullName: name });
const owner = person("owner");
const admin = person("admin");
const viewer = person("viewer");
const otherOwner = person("other-owner");
const people = [owner, admin, viewer, otherOwner];

/** The workspace has used this share of a 1,000 token budget. */
const usedSoFar = (workspaceId: string, used: number) =>
  db.update(workspaces).set({ monthlyTokenBudget: 1000, monthlyTokensUsed: used, monthlyOverageTokens: 0 }).where(eq(workspaces.id, workspaceId));

/** An interface call of 100 tokens: 10 points of that budget. */
const spend = (workspaceId: string, userId: string) =>
  consumeTokens({ workspaceId, userId, model: "interface", requestType: "test", promptTokens: 60, completionTokens: 40 });

const notices = async () =>
  (await db.select().from(notifications).where(inArray(notifications.workspaceId, [A, B])))
    .map((row) => ({ workspace: row.workspaceId, to: row.userId, type: row.type }))
    .sort((x, y) => `${x.type}${x.to}`.localeCompare(`${y.type}${y.to}`));

beforeAll(async () => {
  await seedPaceSystemUser();
  fx = await seedTwoWorkspaces();
  A = fx.a.workspaceId;
  B = fx.b.workspaceId;
  await db.insert(users).values(people.map((p) => ({ ...p, passwordHash: "x" })));
  await db.insert(workspaceMembers).values([
    { workspaceId: A, userId: owner.id, role: "owner" },
    { workspaceId: A, userId: admin.id, role: "admin" },
    { workspaceId: A, userId: viewer.id, role: "viewer" },
    { workspaceId: B, userId: otherOwner.id, role: "owner" },
  ]);
});

afterEach(async () => {
  const ids = [A, B];
  await db.delete(notifications).where(inArray(notifications.workspaceId, ids));
  await db.delete(aiRequestLogs).where(inArray(aiRequestLogs.workspaceId, ids));
  await db.delete(workspaceAiUsage).where(inArray(workspaceAiUsage.workspaceId, ids));
});

afterAll(async () => {
  await fx.cleanup(); // cascades members and notifications
  await db.delete(users).where(inArray(users.id, people.map((p) => p.id)));
});

describe("who hears that the AI budget crossed a line", () => {
  // fails_when=a warning raised by an API key, the Slack bot or a nightly job is addressed to nobody
  it("a call with no person behind it tells the workspace's owners and admins", async () => {
    await usedSoFar(A, 750);
    await spend(A, PACE_SYSTEM_USER_ID); // 75% to 85%

    const sent = await notices();
    expect(sent).toEqual(
      [owner.id, admin.id]
        .map((to) => ({ workspace: A, to, type: "token_budget_warning" }))
        .sort((x, y) => x.to.localeCompare(y.to)),
    );
    // Not the system user, not a viewer, not the editor, and nobody in another workspace.
    expect(sent.map((n) => n.to)).not.toContain(PACE_SYSTEM_USER_ID);
  });

  it("does the same when the budget runs out", async () => {
    await usedSoFar(A, 950);
    await spend(A, PACE_SYSTEM_USER_ID); // 95% to 100%
    const sent = await notices();
    expect(sent.map((n) => n.type)).toEqual(["token_budget_exhausted", "token_budget_exhausted"]);
    expect(sent.map((n) => n.to).sort()).toEqual([owner.id, admin.id].sort());
  });

  it("a person's own call still tells that person, and only them", async () => {
    await usedSoFar(A, 750);
    await spend(A, viewer.id);
    expect(await notices()).toEqual([{ workspace: A, to: viewer.id, type: "token_budget_warning" }]);
  });

  it("says nothing when no line is crossed", async () => {
    await usedSoFar(A, 100);
    await spend(A, PACE_SYSTEM_USER_ID); // 10% to 20%
    await usedSoFar(A, 850);
    await spend(A, PACE_SYSTEM_USER_ID); // 85% to 95%: the warning line was crossed earlier
    expect(await notices()).toEqual([]);
  });

  it("keeps to the workspace that was charged", async () => {
    await usedSoFar(B, 750);
    await spend(B, PACE_SYSTEM_USER_ID);
    expect(await notices()).toEqual([{ workspace: B, to: otherOwner.id, type: "token_budget_warning" }]);
  });
});
