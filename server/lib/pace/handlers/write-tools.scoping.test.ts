/**
 * Real-DB proof that Pace's write tools stay inside the caller's workspace.
 * Every id here is the model's, and before this three of them were used
 * unchecked:
 *  - update_okr_status changed any Key Result by id, in any workspace
 *  - create_initiative linked the new initiative to any Key Result by id
 *  - invite_team_member stored any team id, and an owner or admin could file
 *    a plan or initiative under another workspace's team (canAssignToTeam)
 *
 * Same harness as get-kr-details-handler.scoping.test.ts: the db-stub alias is
 * remapped to the real db as the FIRST mock, two workspaces are seeded, and
 * each case asserts the victim row, not only the answer.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { randomUUID } from "crypto";

vi.mock("../../dashboard/__mocks__/db-stub", () => import("../../../../server/db"));
// Nothing here may send mail.
vi.mock("../../email", () => ({ sendEmail: vi.fn(async () => null), isEmailConfigured: () => true }));

import { db } from "../../../../server/db";
import { initiatives, initiativeKrLinks, keyResults, krCheckins, userInvitations } from "@shared/schema";
import { and, eq } from "drizzle-orm";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../../../__test-helpers/workspace-fixture";
import { canAssignToTeam, teamIdsInWorkspace } from "../../teams/team-access";
import { performUpdateOkrStatus } from "./update-okr-status-handler";
import { performCreateInitiative } from "./create-initiative-handler";
import { performInviteTeamMember } from "./invite-team-member-handler";
import { performCreateTask } from "./create-task-handler";
import { performListTasks } from "./list-tasks-handler";
import { createTaskInWorkspace } from "../../tasks/storage";
import { tasks, auditLogs, users } from "@shared/schema";
import { createAgentMember, removeAgentMember } from "../../agent-members/storage";

let fx: TwoWorkspaceFixture;

/** The caller: an owner of workspace A. The role is what the chat route read from the member row. */
const inA = () =>
  ({
    workspaceId: fx.a.workspaceId,
    userId: fx.userId,
    userRole: "owner",
    conversationId: "c_test",
    auditActor: { userId: fx.userId },
  }) as any;

const kr = async (id: string) => (await db.select().from(keyResults).where(eq(keyResults.id, id)))[0];
const checkinsOf = (id: string) => db.select().from(krCheckins).where(eq(krCheckins.keyResultId, id));
const linksTo = (id: string) => db.select().from(initiativeKrLinks).where(eq(initiativeKrLinks.keyResultId, id));
const initiativesTitled = (title: string) => db.select().from(initiatives).where(eq(initiatives.title, title));
const invitationsFor = (email: string) => db.select().from(userInvitations).where(eq(userInvitations.email, email));

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
}, 30_000);

afterAll(async () => {
  await fx.cleanup();
});

describe("update_okr_status", () => {
  it("does not touch another workspace's Key Result, and says what it says for a missing one", async () => {
    const before = await kr(fx.b.krId);

    const foreign = await performUpdateOkrStatus(
      { keyResultId: fx.b.krId, status: "achieved", comment: "written from workspace A" },
      inA(),
    ).catch((e: Error) => e.message);
    const missing = await performUpdateOkrStatus(
      { keyResultId: randomUUID(), status: "achieved" },
      inA(),
    ).catch((e: Error) => e.message);

    expect(foreign).toMatch(/couldn't find the key result/);
    expect(foreign).toBe(missing);
    const after = await kr(fx.b.krId);
    expect(after.status).toBe(before.status);
    expect(after.updatedAt).toEqual(before.updatedAt);
    expect(await checkinsOf(fx.b.krId)).toEqual([]);
  });

  it("still updates the caller's own Key Result, with the comment as a check-in", async () => {
    const out = await performUpdateOkrStatus(
      { keyResultId: fx.a.krId, status: "at_risk", comment: "own workspace" },
      inA(),
    );

    expect(out.newStatus).toBe("at_risk");
    expect((await kr(fx.a.krId)).status).toBe("at_risk");
    expect((await checkinsOf(fx.a.krId)).map((c) => c.comment)).toEqual(["own workspace"]);
  });
});

describe("create_initiative", () => {
  it("does not link to another workspace's Key Result, and creates nothing", async () => {
    const title = `foreign-kr-${randomUUID()}`;

    const foreign = await performCreateInitiative({ title, keyResultId: fx.b.krId }, inA()).catch(
      (e: Error) => e.message,
    );
    const missing = await performCreateInitiative({ title, keyResultId: randomUUID() }, inA()).catch(
      (e: Error) => e.message,
    );

    expect(foreign).toMatch(/couldn't find the key result/);
    expect(foreign).toBe(missing);
    expect(await initiativesTitled(title)).toEqual([]);
    // The one link the fixture seeded, and no other.
    expect((await linksTo(fx.b.krId)).map((l) => l.initiativeId)).toEqual([fx.b.initiativeId]);
  });

  it("does not file an initiative under another workspace's team, even for an owner", async () => {
    const title = `foreign-team-${randomUUID()}`;

    await expect(
      performCreateInitiative({ title, keyResultId: fx.a.krId, teamId: fx.b.teamId }, inA()),
    ).rejects.toThrow(/Cannot assign initiative to team/);

    expect(await initiativesTitled(title)).toEqual([]);
  });

  it("still creates one on the caller's own Key Result and team", async () => {
    const title = `own-${randomUUID()}`;

    const out = await performCreateInitiative(
      { title, keyResultId: fx.a.krId, teamId: fx.a.teamId },
      inA(),
    );

    const [row] = await initiativesTitled(title);
    expect(row).toMatchObject({ id: out.initiativeId, workspaceId: fx.a.workspaceId, teamId: fx.a.teamId });
    expect((await linksTo(fx.a.krId)).map((l) => l.initiativeId)).toContain(out.initiativeId);
  });
});

describe("create_task and list_tasks", () => {
  it("does not link a task to another workspace's initiative, and creates nothing", async () => {
    const title = `foreign-init-${randomUUID()}`;

    await expect(
      performCreateTask({ title, teamId: fx.a.teamId, initiativeId: fx.b.initiativeId }, inA()),
    ).rejects.toThrow(/Initiative not found/);

    expect(await db.select().from(tasks).where(eq(tasks.title, title))).toEqual([]);
  });

  it("does not file a task under another workspace's team", async () => {
    await expect(performCreateTask({ title: "x", teamId: fx.b.teamId }, inA())).rejects.toThrow(
      /Cannot assign task to team/,
    );
  });

  it("creates a task on the caller's team and writes the audit row", async () => {
    const title = `own-${randomUUID()}`;
    const out = await performCreateTask({ title, teamId: fx.a.teamId, initiativeId: fx.a.initiativeId }, inA());
    const [row] = await db.select().from(tasks).where(eq(tasks.title, title));
    expect(row).toMatchObject({ id: out.taskId, workspaceId: fx.a.workspaceId, creatorId: fx.userId });
    const audit = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, out.taskId), eq(auditLogs.action, "task.created")));
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ workspaceId: fx.a.workspaceId, entityType: "task" });
  });

  it("looks up an exact built-in key only in the caller's workspace", async () => {
    const own = await createTaskInWorkspace(fx.a.workspaceId, fx.userId, { teamId: fx.a.teamId, title: "Own task" });
    await createTaskInWorkspace(fx.b.workspaceId, fx.userId, { teamId: fx.b.teamId, title: "Other workspace" });
    const key = own.key.toLowerCase();
    const result = await performListTasks({ key }, inA());
    expect(result).toMatchObject({ total: 1, tasks: [{ key: own.key, title: "Own task" }] });
    expect(await performListTasks({ key: "ABC-2147483647" }, inA())).toEqual({ total: 0, tasks: [] });
    await expect(performListTasks({ key: "ABC-9999999999" }, inA())).rejects.toThrow(/key/);
    await expect(performListTasks({ key, cycle: "none" }, inA())).rejects.toThrow(/without other filters/);
  });

  it("never lists workspace B's tasks", async () => {
    const title = `b-only-${randomUUID()}`;
    await createTaskInWorkspace(fx.b.workspaceId, fx.userId, { teamId: fx.b.teamId, title });
    const out = await performListTasks({}, inA());
    expect(out.tasks.map((t) => t.title)).not.toContain(title);
  });

  // fails_when=Pace names an agent member's task as if a person held it, or a removed agent as still working
  it("names an agent assignee as an agent, and a removed one as removed", async () => {
    const { agentUserId } = await createAgentMember(fx.a.workspaceId, { name: "Claude Code", teamId: fx.a.teamId, sponsorUserId: fx.userId });
    try {
      const title = `agent-task-${randomUUID()}`;
      await createTaskInWorkspace(fx.a.workspaceId, fx.userId, { teamId: fx.a.teamId, title, assigneeId: agentUserId });
      const assignee = async () => {
        const t = (await performListTasks({ assigneeId: agentUserId }, inA())).tasks.find((x) => x.title === title);
        return [t?.assignee, t?.assigneeKind];
      };
      expect(await assignee()).toEqual(["Claude Code", "agent"]);
      await removeAgentMember(fx.a.workspaceId, agentUserId, fx.userId);
      expect(await assignee()).toEqual(["Claude Code", "removed agent"]);
    } finally {
      await db.delete(tasks).where(eq(tasks.assigneeId, agentUserId));
      await db.delete(users).where(eq(users.id, agentUserId));
    }
  });

  it("refuses a malformed list_tasks input instead of passing it to storage", async () => {
    await expect(performListTasks({ status: ["shipped"] } as any, inA())).rejects.toThrow(/Invalid list_tasks input: status/);
    await expect(performListTasks({ limit: "10" } as any, inA())).rejects.toThrow(/limit/);
  });
});

describe("invite_team_member", () => {
  it("does not store another workspace's team, and says what it says for a missing one", async () => {
    const email = `foreign-team-${randomUUID()}@test.local`;

    const foreign = await performInviteTeamMember({ email, teamId: fx.b.teamId }, inA()).catch(
      (e: Error) => e.message,
    );
    const missing = await performInviteTeamMember({ email, teamId: randomUUID() }, inA()).catch(
      (e: Error) => e.message,
    );

    expect(foreign).toMatch(/couldn't find that team in this workspace/);
    expect(foreign).toBe(missing);
    expect(await invitationsFor(email)).toEqual([]);
  });

  it("still invites to the caller's own team, at the role asked for", async () => {
    const email = `own-team-${randomUUID()}@test.local`;

    const out = await performInviteTeamMember({ email, role: "admin", teamId: fx.a.teamId }, inA());

    expect(out.status).toBe("invited");
    const [row] = await invitationsFor(email);
    expect(row).toMatchObject({ workspaceId: fx.a.workspaceId, role: "admin", invitedByUserId: fx.userId });
    expect(JSON.parse(row.teamAssignments!)).toEqual([{ teamId: fx.a.teamId, role: "editor" }]);
  });

  it("leaves no row behind when it refuses the owner role", async () => {
    const email = `owner-role-${randomUUID()}@test.local`;

    await expect(performInviteTeamMember({ email, role: "owner" }, inA())).rejects.toThrow(
      /Nobody can be invited as an owner/,
    );

    expect(await invitationsFor(email)).toEqual([]);
  });
});

describe("team-access", () => {
  it("canAssignToTeam: an owner or admin may assign to this workspace's teams only", async () => {
    for (const role of ["owner", "admin"] as const) {
      expect(await canAssignToTeam(fx.userId, fx.a.workspaceId, role, fx.a.teamId)).toBe(true);
      expect(await canAssignToTeam(fx.userId, fx.a.workspaceId, role, fx.b.teamId)).toBe(false);
      expect(await canAssignToTeam(fx.userId, fx.a.workspaceId, role, randomUUID())).toBe(false);
    }
  });

  it("teamIdsInWorkspace keeps this workspace's teams and drops the rest", async () => {
    const own = await teamIdsInWorkspace([fx.a.teamId, fx.b.teamId, randomUUID()], fx.a.workspaceId);

    expect(Array.from(own)).toEqual([fx.a.teamId]);
    expect((await teamIdsInWorkspace([], fx.a.workspaceId)).size).toBe(0);
  });

  it("both workspaces still have exactly the team the fixture gave them", async () => {
    // Control for the cases above: B's team exists, so "not found" was the scoping, not a missing row.
    const b = await teamIdsInWorkspace([fx.b.teamId], fx.b.workspaceId);
    expect(b.has(fx.b.teamId)).toBe(true);
    const rows = await db
      .select({ id: initiatives.id })
      .from(initiatives)
      .where(and(eq(initiatives.workspaceId, fx.b.workspaceId), eq(initiatives.teamId, fx.b.teamId)));
    expect(rows.map((r) => r.id)).toEqual([fx.b.initiativeId]);
  });
});
