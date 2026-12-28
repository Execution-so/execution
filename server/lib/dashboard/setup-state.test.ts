// Load .env before importing server/db so DATABASE_URL is populated.
// Vitest does not auto-load .env, and the project's pg Pool reads
// process.env.DATABASE_URL at module load time.
import "dotenv/config";
import { describe, it, expect, beforeEach } from "vitest";
// Bypass the vitest db-stub alias by using a path that does not literally
// match the alias keys ("../db" / "./db"). See vitest.config.ts comment.
import { db } from "../../../server/db";
import {
  workspaces,
  plans,
  teams,
  workspaceMembers,
  users,
  integrations,
  githubInstallations,
  userInvitations,
} from "../../../shared/schema";
import { eq } from "drizzle-orm";
import { getWorkspaceSetupState } from "./setup-state";

const ws = "ws-test-setup";
const ownerId = "u-test-setup-owner";

// Future expiry for "pending" invitations — userInvitations has no `status`
// column; pending = acceptedAt IS NULL AND expiresAt > now().
const futureExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

async function clean() {
  // FK-respecting teardown.
  await db.delete(githubInstallations).where(eq(githubInstallations.workspaceId, ws));
  await db.delete(integrations).where(eq(integrations.workspaceId, ws));
  await db.delete(userInvitations).where(eq(userInvitations.workspaceId, ws));
  await db.delete(workspaceMembers).where(eq(workspaceMembers.workspaceId, ws));
  await db.delete(plans).where(eq(plans.workspaceId, ws));
  await db.delete(teams).where(eq(teams.workspaceId, ws));
  await db.delete(workspaces).where(eq(workspaces.id, ws));
  // The owner user is shared across tests — delete last so FK references in
  // workspaceMembers / userInvitations / plans are gone first.
  await db.delete(users).where(eq(users.id, ownerId));
}

describe("getWorkspaceSetupState", () => {
  beforeEach(async () => {
    await clean();
    // Seed an owner user used by plans.ownerId (NOT NULL) and
    // userInvitations.invitedByUserId (NOT NULL).
    await db.insert(users).values({
      id: ownerId,
      email: "owner@setup.test",
      fullName: "Owner",
    });
    await db.insert(workspaces).values({ id: ws, name: "W", slug: "w-setup", subscriptionTier: "pro_plus", plan: "pro_plus" });
  });

  it("returns all-false for a brand-new workspace", async () => {
    const state = await getWorkspaceSetupState(ws);
    expect(state).toEqual({
      reviewedDrafts: false,
      createdTeam: false,
      invitedTeammates: false,
      connectedTools: false,
      teamStep: true,
      isComplete: false,
    });
  });

  it("reviewedDrafts = true when an active plan exists", async () => {
    await db.insert(plans).values({
      id: "p-active",
      workspaceId: ws,
      name: "Plan",
      ownerId,
      timePeriodStart: "2026-01-01",
      timePeriodEnd: "2026-03-31",
      status: "active",
    });
    const s = await getWorkspaceSetupState(ws);
    expect(s.reviewedDrafts).toBe(true);
  });

  it("createdTeam = true when a non-default team exists", async () => {
    await db.insert(teams).values({
      id: "t-eng",
      workspaceId: ws,
      name: "Eng",
      isDefault: false,
    });
    const s = await getWorkspaceSetupState(ws);
    expect(s.createdTeam).toBe(true);
  });

  it("createdTeam = false when only the default Company team exists", async () => {
    await db.insert(teams).values({
      id: "t-company",
      workspaceId: ws,
      name: "Company",
      isDefault: true,
    });
    const s = await getWorkspaceSetupState(ws);
    expect(s.createdTeam).toBe(false);
  });

  it("invitedTeammates = true when a non-owner member exists", async () => {
    // Owner user already seeded in beforeEach.
    const mateId = "u-test-setup-mate";
    // Hoist cleanup of this specific user since clean() only targets ownerId.
    await db.delete(workspaceMembers).where(eq(workspaceMembers.userId, mateId));
    await db.delete(users).where(eq(users.id, mateId));

    await db.insert(users).values({
      id: mateId,
      email: "mate@setup.test",
      fullName: "Mate",
    });
    await db
      .insert(workspaceMembers)
      .values({ workspaceId: ws, userId: ownerId, role: "owner" });
    await db
      .insert(workspaceMembers)
      .values({ workspaceId: ws, userId: mateId, role: "editor" });
    const s = await getWorkspaceSetupState(ws);
    expect(s.invitedTeammates).toBe(true);

    // Local teardown so the next test's clean() doesn't trip on the mate user
    // (workspaceMembers cascades on workspace delete, but the user row itself
    // would leak).
    await db.delete(workspaceMembers).where(eq(workspaceMembers.userId, mateId));
    await db.delete(users).where(eq(users.id, mateId));
  });

  // protects=spec D7; fails_when=an agent member ticks "invite a teammate" for a solo owner
  it("invitedTeammates stays false when the only other member is an agent", async () => {
    const agentId = "u-test-setup-agent";
    await db.delete(workspaceMembers).where(eq(workspaceMembers.userId, agentId));
    await db.delete(users).where(eq(users.id, agentId));
    await db.insert(users).values({ id: agentId, email: "agent@setup.invalid", fullName: "Claude Code", kind: "agent", status: "active" });
    await db.insert(workspaceMembers).values({ workspaceId: ws, userId: ownerId, role: "owner" });
    await db.insert(workspaceMembers).values({ workspaceId: ws, userId: agentId, role: "editor" });
    try {
      expect((await getWorkspaceSetupState(ws)).invitedTeammates).toBe(false);
    } finally {
      await db.delete(workspaceMembers).where(eq(workspaceMembers.userId, agentId));
      await db.delete(users).where(eq(users.id, agentId));
    }
  });

  it("invitedTeammates = true when only a pending invite exists", async () => {
    await db.insert(userInvitations).values({
      workspaceId: ws,
      email: "pending@setup.test",
      invitedByUserId: ownerId,
      invitationToken: `tok-${Date.now()}-${Math.random()}`,
      expiresAt: futureExpiry,
    });
    const s = await getWorkspaceSetupState(ws);
    expect(s.invitedTeammates).toBe(true);
  });

  it("connectedTools = true when at least one integration is active", async () => {
    await db.insert(integrations).values({
      id: "i-jira",
      workspaceId: ws,
      integrationType: "jira",
      credentials: {},
      status: "active",
    });
    const s = await getWorkspaceSetupState(ws);
    expect(s.connectedTools).toBe(true);
  });

  // fails_when=a workspace that connected GitHub is still asked to connect its tools
  it("connectedTools = true when the only tool is the GitHub App", async () => {
    await db.insert(githubInstallations).values({
      workspaceId: ws,
      installationId: "setup-state-test-1",
      accountLogin: "acme-labs",
      accountType: "Organization",
    });
    const s = await getWorkspaceSetupState(ws);
    expect(s.connectedTools).toBe(true);
  });

  // fails_when=one workspace's GitHub installation ticks the step for every workspace
  it("connectedTools stays false when only another workspace has the GitHub App", async () => {
    const other = "ws-test-setup-other";
    // The installation goes with its workspace (ON DELETE CASCADE).
    await db.delete(workspaces).where(eq(workspaces.id, other));
    await db.insert(workspaces).values({ id: other, name: "Other", slug: "w-setup-other", subscriptionTier: "pro_plus", plan: "pro_plus" });
    await db.insert(githubInstallations).values({
      workspaceId: other,
      installationId: "setup-state-test-2",
      accountLogin: "other-labs",
      accountType: "Organization",
    });
    try {
      const s = await getWorkspaceSetupState(ws);
      expect(s.connectedTools).toBe(false);
    } finally {
      await db.delete(workspaces).where(eq(workspaces.id, other));
    }
  });

  // Every step but the team one: a live plan, a teammate, a connected tool.
  const mateId = "u-test-setup-complete-mate";
  async function seedOtherSteps() {
    await db.insert(plans).values({
      id: "p-complete",
      workspaceId: ws,
      name: "P",
      ownerId,
      timePeriodStart: "2026-01-01",
      timePeriodEnd: "2026-03-31",
      status: "active",
    });
    await db.delete(workspaceMembers).where(eq(workspaceMembers.userId, mateId));
    await db.delete(users).where(eq(users.id, mateId));
    await db.insert(users).values({
      id: mateId,
      email: "complete-mate@setup.test",
      fullName: "Mate",
    });
    await db
      .insert(workspaceMembers)
      .values({ workspaceId: ws, userId: mateId, role: "editor" });
    await db.insert(integrations).values({
      id: "i-complete",
      workspaceId: ws,
      integrationType: "jira",
      credentials: {},
      status: "active",
    });
  }
  async function dropMate() {
    await db.delete(workspaceMembers).where(eq(workspaceMembers.userId, mateId));
    await db.delete(users).where(eq(users.id, mateId));
  }

  it("isComplete = true only when all four are true", async () => {
    await seedOtherSteps();
    expect((await getWorkspaceSetupState(ws)).isComplete).toBe(false);
    await db.insert(teams).values({
      id: "t-complete",
      workspaceId: ws,
      name: "Eng",
      isDefault: false,
    });
    const s = await getWorkspaceSetupState(ws);
    expect(s).toEqual({
      reviewedDrafts: true,
      createdTeam: true,
      invitedTeammates: true,
      connectedTools: true,
      teamStep: true,
      isComplete: true,
    });
    await dropMate();
  });

  // Cloud Free allows one team and the default Company team is it, so
  // "Create your first team" could never be done there.
  it("leaves the team step off on a tier with one team, and completes without it", async () => {
    await db.update(workspaces).set({ subscriptionTier: "free" }).where(eq(workspaces.id, ws));
    await db.insert(teams).values({ id: "t-company", workspaceId: ws, name: "Company", isDefault: true });
    await seedOtherSteps();
    const s = await getWorkspaceSetupState(ws);
    expect(s).toEqual({
      reviewedDrafts: true,
      createdTeam: false,
      invitedTeammates: true,
      connectedTools: true,
      teamStep: false,
      isComplete: true,
    });
    await dropMate();
  });

  it("leaves the team step off on a self-hosted install, whatever the tier column says", async () => {
    const was = process.env.SELF_HOSTED;
    process.env.SELF_HOSTED = "true";
    try {
      const s = await getWorkspaceSetupState(ws);
      expect(s.teamStep).toBe(false);
    } finally {
      if (was === undefined) delete process.env.SELF_HOSTED;
      else process.env.SELF_HOSTED = was;
    }
  });
});
