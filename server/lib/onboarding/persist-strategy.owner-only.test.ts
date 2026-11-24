// Real-DB: the creator's draft is the owner's alone (spec joiner-onboarding
// 4.1). persistOnboardingStrategy used to let any member, a viewer included,
// replace the owner's onboarding draft and become lead of an existing team by
// naming it (addUserToTeam upserts the role). Anyone but the owner is now
// refused with code "not_owner" before any write.
//
// storage.ts imports "./db", which vitest aliases to a stub: remap the stub
// to the real db first.
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "crypto";

vi.mock("../dashboard/__mocks__/db-stub", async () => await import("../../db"));

import { db } from "../../db";
import { workspaces, teams, plans, users, userTeamRoles, workspaceMembers } from "../../../shared/schema";
import { and, eq } from "drizzle-orm";
import { ONBOARDING_PLAN_NAMES } from "@shared/onboarding";
import { persistOnboardingStrategy } from "./persist-strategy";

const run = randomUUID().slice(0, 8);
const WS = randomUUID();
const ownerId = randomUUID();
const editorId = randomUUID();
const viewerId = randomUUID();
const engId = randomUUID();
const draftId = randomUUID();

const data = {
  focusArea: "Growth",
  insight: "",
  objectives: [{ title: "Win", description: "", keyResults: [{ title: "Ship", target: "10", baseline: "0", unit: "" }] }],
  initiatives: [],
} as any;

const persistAs = (userId: string, workspaceRole: "editor" | "viewer") =>
  persistOnboardingStrategy({
    workspaceId: WS,
    userId,
    workspaceRole,
    data,
    planStart: new Date("2026-11-01T00:00:00Z"),
    planEnd: new Date("2027-02-01T00:00:00Z"),
    okrScope: "team",
    teamName: "Eng",
    userRole: "Head of everything",
  });

const teamRole = async (userId: string) =>
  (await db.select().from(userTeamRoles).where(and(eq(userTeamRoles.userId, userId), eq(userTeamRoles.teamId, engId))))[0]
    ?.role;
const workspacePlans = () => db.select().from(plans).where(eq(plans.workspaceId, WS));

beforeAll(async () => {
  await db.insert(workspaces).values({ id: WS, name: `oo-${run}`, slug: `oo-${run}` });
  await db.insert(users).values(
    [ownerId, editorId, viewerId].map((id, i) => ({ id, email: `oo-${i}-${run}@test.local`, fullName: `Person ${i}`, passwordHash: "x" })),
  );
  await db.insert(workspaceMembers).values([
    { workspaceId: WS, userId: ownerId, role: "owner" },
    { workspaceId: WS, userId: editorId, role: "editor" },
    { workspaceId: WS, userId: viewerId, role: "viewer" },
  ]);
  await db.insert(teams).values([
    { id: randomUUID(), workspaceId: WS, name: "Company", isDefault: true },
    { id: engId, workspaceId: WS, name: "Eng", isDefault: false },
  ]);
  await db.insert(userTeamRoles).values([
    { userId: editorId, teamId: engId, role: "editor" },
    { userId: viewerId, teamId: engId, role: "viewer" },
  ]);
  // The owner's onboarding draft, which a refine would replace.
  await db.insert(plans).values({
    id: draftId,
    workspaceId: WS,
    name: ONBOARDING_PLAN_NAMES.quarter,
    ownerId,
    timePeriodStart: "2026-11-01",
    timePeriodEnd: "2027-02-01",
    status: "draft",
  });
}, 30_000);

afterAll(async () => {
  // The workspace cascades to its plans, teams, team roles and members.
  await db.delete(workspaces).where(eq(workspaces.id, WS));
  for (const id of [ownerId, editorId, viewerId]) await db.delete(users).where(eq(users.id, id));
});

describe("persistOnboardingStrategy is the owner's alone", () => {
  it.each([
    ["an editor", editorId, "editor"],
    ["a viewer", viewerId, "viewer"],
  ] as const)("refuses %s naming an existing team, and writes nothing", async (_who, userId, role) => {
    await expect(persistAs(userId, role)).rejects.toMatchObject({ code: "not_owner" });

    // Still the role they had, not lead.
    expect(await teamRole(userId)).toBe(role);
    // The owner's draft is still there, and nothing was added beside it.
    const rows = await workspacePlans();
    expect(rows.map((p) => p.id)).toEqual([draftId]);
    expect(rows[0].status).toBe("draft");
    // The job title the interview gave was not saved either.
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    expect(user.jobTitle).toBeNull();
  });
});
