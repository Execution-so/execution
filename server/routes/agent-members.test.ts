/**
 * Agent members in Settings (plan PR 3) against the real DB: the agents
 * routes, the members routes that must leave agents alone, and assignment
 * of a removed agent. Same auth harness as tasks.test.ts.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import request from "supertest";

vi.mock("../lib/dashboard/__mocks__/db-stub", () => import("../../server/db"));
const { sendEmail } = vi.hoisted(() => ({ sendEmail: vi.fn(async () => null) }));
vi.mock("../lib/email", async (orig) => ({ ...(await orig<typeof import("../lib/email")>()), sendEmail }));

vi.mock("../lib/strategy-graph/event-logger", () => ({ logStrategyEvent: vi.fn() }));
// Fire-and-forget side effects of the initiative routes; they would outlive the fixture.
vi.mock("../edition-pace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../edition-pace")>()),
  recomputeDrift: vi.fn(async () => {}),
  markDashboardStale: vi.fn(async () => {}),
  markTeamDashboardStale: vi.fn(async () => {}),
  markPlanNarrativeStaleForEntities: vi.fn(async () => {}),
  markKrNarrativeStaleForEntities: vi.fn(async () => {}),
}));

const authState = { userId: "", workspaceId: "", role: "admin" };
vi.mock("../middleware/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../middleware/auth")>()),
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: authState.userId, fullName: "Test User", email: "u@test.local" };
    next();
  },
  requireWorkspace: (req: any, _res: any, next: any) => {
    req.workspaceId = authState.workspaceId;
    req.workspaceRole = authState.role;
    next();
  },
}));

import { eq, inArray, sql } from "drizzle-orm";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../__test-helpers/workspace-fixture";
import { db } from "../../server/db";
import { teams, users, workspaceApiKeys, workspaces } from "@shared/schema";
import { createTaskInWorkspace, NotFoundError, updateTaskInWorkspace } from "../lib/tasks/storage";
import { findNonWorkspaceMembers, keepAssignableInTx } from "../lib/workspace/validate-members";
import { removeAgentMember } from "../lib/agent-members/storage";
import { getInitiativeAssignees, setInitiativeAssignees } from "../lib/initiatives/assignees";
import { AGENT_NAME_TAKEN_ERROR } from "@shared/agent-members";

let fx: TwoWorkspaceFixture;
let app: express.Express;
const agentIds: string[] = [];

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  authState.userId = fx.userId;
  authState.workspaceId = fx.a.workspaceId;
  app = express();
  app.use(express.json());
  app.use("/api/workspaces", (await import("./agent-members")).default);
  app.use("/api/workspaces", (await import("./workspaces")).default);
  app.use("/api/workspaces/:workspaceId/teams", (await import("./teams")).default);
  app.use("/api/initiatives", (await import("./initiatives")).default);
}, 30_000);
afterAll(async () => {
  await fx.cleanup();
  if (agentIds.length) await db.delete(users).where(inArray(users.id, agentIds));
});

const ws = () => `/api/workspaces/${authState.workspaceId}`;
async function addAgent(name = "Claude Code", teamId = fx.a.teamId) {
  const res = await request(app).post(`${ws()}/agents`).send({ name, teamId });
  if (res.status === 201) agentIds.push(res.body.data.agentUserId);
  return res;
}

describe("agent member routes", () => {
  // protects=plan PR 3, owners and admins only; fails_when=an editor mints a key that acts in the workspace
  it("refuses an editor on every route", async () => {
    authState.role = "editor";
    try {
      expect((await request(app).get(`${ws()}/agents`)).status).toBe(403);
      expect((await addAgent()).status).toBe(403);
      expect((await request(app).post(`${ws()}/agents/x/regenerate-key`)).status).toBe(403);
      expect((await request(app).delete(`${ws()}/agents/x`)).status).toBe(403);
    } finally {
      authState.role = "admin";
    }
  });

  // protects=the key and connect line shown once, and the row Settings lists; fails_when=the list misses the team, sponsor or the key leaks into it
  it("adds an agent, returns its key and connect line, and lists it", async () => {
    const res = await addAgent();
    expect(res.status).toBe(201);
    const { rawKey, connectLine, agentUserId } = res.body.data;
    expect(connectLine).toMatch(/^claude mcp add --transport http execution https?:\/\/[^\s/]+(\/[^\s]*)?\/mcp --header "Authorization: Bearer [^"]+"$/);
    expect(connectLine.endsWith(`Bearer ${rawKey}"`)).toBe(true);
    expect(connectLine).not.toContain("//mcp");
    const list = await request(app).get(`${ws()}/agents`);
    expect(list.status).toBe(200);
    const row = list.body.data.items.find((a: { userId: string }) => a.userId === agentUserId);
    expect(row).toMatchObject({ name: "Claude Code", teamId: fx.a.teamId, lastUsedAt: null });
    expect(row.teamName).toBeTruthy();
    expect(row.sponsorName).toBeTruthy();
    expect(JSON.stringify(list.body)).not.toContain(rawKey);
  });

  // protects=the key's name column is 100 long; fails_when=a long name answers 500
  it("refuses a name over 100 characters or on two lines, and another workspace's team", async () => {
    expect((await addAgent("x".repeat(101))).status).toBe(400);
    // The name goes into email subjects: a line break would end the subject early.
    expect((await addAgent("Claude\nCode")).status).toBe(400);
    expect((await addAgent("Cursor", fx.b.teamId)).status).toBe(404);
  });

  // protects=Sohaib 2026-12-03, notices say "<name> proposed"; fails_when=an agent's proposal reads as Pace's or a member's
  it("refuses Pace's name or a member's, in any case; a non-member's name is fine", async () => {
    expect((await addAgent("pace")).status).toBe(409);
    const taken = await addAgent(" SYS ");
    expect(taken.status).toBe(409);
    expect(taken.body.error).toBe(AGENT_NAME_TAKEN_ERROR);
    expect((await addAgent("Outsider")).status).toBe(201);
  });

  // protects=the limit message (plan PR 3 step 4); fails_when=the client cannot tell a full tier from an error
  it("answers the tier's limit with agent_limit", async () => {
    authState.workspaceId = fx.b.workspaceId;
    await db.update(workspaces).set({ subscriptionTier: "free", plan: "free" }).where(eq(workspaces.id, fx.b.workspaceId));
    try {
      expect((await addAgent("One", fx.b.teamId)).status).toBe(201);
      const second = await addAgent("Two", fx.b.teamId);
      expect(second.status).toBe(403);
      expect(second.body).toMatchObject({ success: false, code: "agent_limit", limit: 1 });
    } finally {
      authState.workspaceId = fx.a.workspaceId;
    }
  });

  // protects=regenerate revokes the old key; fails_when=a leaked key keeps working after a new one is made
  it("regenerates a key and revokes the old one; another workspace's agent is not found", async () => {
    const { agentUserId, rawKey } = (await addAgent("Codex")).body.data;
    const again = await request(app).post(`${ws()}/agents/${agentUserId}/regenerate-key`);
    expect(again.status).toBe(200);
    expect(again.body.data.rawKey).not.toBe(rawKey);
    const keys = await db.select().from(workspaceApiKeys).where(eq(workspaceApiKeys.agentUserId, agentUserId));
    expect(keys.filter((k) => k.revokedAt === null)).toHaveLength(1);

    authState.workspaceId = fx.b.workspaceId;
    try {
      expect((await request(app).post(`${ws()}/agents/${agentUserId}/regenerate-key`)).status).toBe(404);
      expect((await request(app).delete(`${ws()}/agents/${agentUserId}`)).status).toBe(404);
    } finally {
      authState.workspaceId = fx.a.workspaceId;
    }
  });

  // protects=agents are managed only under /agents (PR 1 review); fails_when=an admin promotes an agent, or removes it without revoking its key
  it("keeps the members routes off agents, and lists them with kind", async () => {
    const { agentUserId } = (await addAgent("Aider")).body.data;
    expect((await request(app).patch(`${ws()}/members/${agentUserId}`).send({ role: "admin" })).status).toBe(404);
    expect((await request(app).delete(`${ws()}/members/${agentUserId}`)).status).toBe(404);
    const members = await request(app).get(`${ws()}/members`);
    expect(members.body.data.members.find((m: { userId: string }) => m.userId === agentUserId)).toMatchObject({ kind: "agent", status: "active" });
    const person = members.body.data.members.find((m: { userId: string }) => m.userId === fx.userId);
    expect(person).toMatchObject({ kind: "person" });
    expect(person.status).toBeUndefined();
  });

  // protects=decision 0015, an agent keeps the one team it was added to, as an editor; fails_when=a lead moves, promotes or drops it through Teams
  it("keeps the team member routes off agents, and lists them with kind", async () => {
    const { agentUserId } = (await addAgent("Cline")).body.data;
    const [other] = await db.insert(teams).values({ workspaceId: fx.a.workspaceId, name: `Other ${agentUserId}` }).returning({ id: teams.id });
    try {
      const team = `${ws()}/teams/${fx.a.teamId}/members`;
      expect((await request(app).post(`${ws()}/teams/${other.id}/members`).send({ userId: agentUserId, role: "editor" })).status).toBe(404);
      expect((await request(app).patch(`${team}/${agentUserId}`).send({ role: "lead" })).status).toBe(404);
      expect((await request(app).delete(`${team}/${agentUserId}`)).status).toBe(404);
      const list = await request(app).get(team);
      expect(list.body.data.members.find((m: { userId: string }) => m.userId === agentUserId)).toMatchObject({ kind: "agent", role: "editor" });
    } finally {
      await db.delete(teams).where(eq(teams.id, other.id));
    }
  });

  // protects=a self-hosted key goes to its own server; fails_when=with no APP_URL the line points at the Cloud host
  it("builds the connect line from the request when APP_URL is unset", async () => {
    const saved = process.env.APP_URL;
    delete process.env.APP_URL;
    try {
      const { connectLine } = (await addAgent("Goose")).body.data;
      expect(connectLine).toMatch(/ http:\/\/127\.0\.0\.1:\d+\/mcp /);
    } finally {
      if (saved !== undefined) process.env.APP_URL = saved;
    }
  });

  // protects=Sohaib 2026-12-02, a removed agent keeps its tasks but takes no new one; fails_when=work is assigned to an agent nobody can run
  it("removes an agent: gone from the list, no new assignment, old tasks keep it", async () => {
    const { agentUserId } = (await addAgent("Devin")).body.data;
    const kept = await createTaskInWorkspace(fx.a.workspaceId, fx.userId, { teamId: fx.a.teamId, title: "Kept", assigneeId: agentUserId });
    expect((await request(app).delete(`${ws()}/agents/${agentUserId}`)).status).toBe(200);
    expect((await request(app).delete(`${ws()}/agents/${agentUserId}`)).status).toBe(404);
    const list = await request(app).get(`${ws()}/agents`);
    expect(list.body.data.items.map((a: { userId: string }) => a.userId)).not.toContain(agentUserId);

    await expect(
      createTaskInWorkspace(fx.a.workspaceId, fx.userId, { teamId: fx.a.teamId, title: "New", assigneeId: agentUserId }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(await findNonWorkspaceMembers(fx.a.workspaceId, [agentUserId])).toEqual([agentUserId]);
    expect(await findNonWorkspaceMembers(fx.a.workspaceId, [agentUserId], [agentUserId])).toEqual([]);
    // Editing a task it already has (the same assignee sent back) still works.
    const edited = await updateTaskInWorkspace(kept.id, fx.a.workspaceId, { title: "Kept, renamed", assigneeId: agentUserId });
    expect(edited?.after.assigneeId).toBe(agentUserId);
  });
});

describe("agents and the work they can be given", () => {
  // protects=TD-062, spec D5: an agent owns nothing in v1; fails_when=the API makes an agent or a stranger an initiative owner
  it("refuses an agent or a non-member as an initiative owner, on create and edit", async () => {
    const { agentUserId } = (await addAgent("Owner bot")).body.data;
    const patch = (ownerId: string) => request(app).patch(`/api/initiatives/${fx.a.initiativeId}`).send({ ownerId });
    expect((await patch(agentUserId)).status).toBe(400);
    expect((await patch(fx.outsiderUserId)).status).toBe(400);
    expect((await patch(fx.userId)).status).toBe(200);
    // Another field still saves while the owner is unchanged.
    expect((await request(app).patch(`/api/initiatives/${fx.a.initiativeId}`).send({ ownerId: fx.userId, title: "Renamed" })).status).toBe(200);

    const create = await request(app).post("/api/initiatives").send({
      title: "Agent owned",
      ownerId: agentUserId,
      teamId: fx.a.teamId,
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      keyResultIds: [fx.a.krId],
    });
    expect(create.status).toBe(400);
    expect(create.body.error).toBe("The owner must be a person in this workspace");
  });

  // protects=TD-061; fails_when=a removal that commits between the check and the write leaves new work on a removed agent
  it("makes a removal wait for an assignment in flight, and drops an agent removed before it", async () => {
    const { agentUserId } = (await addAgent("Racer")).body.data;
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    let kept: string[] = [];
    const write = db.transaction(async (tx) => {
      kept = await keepAssignableInTx(tx, [agentUserId, fx.userId]);
      locked();
      await held;
    });
    let removed = false;
    let removal: Promise<unknown> = Promise.resolve();
    try {
      await isLocked;
      expect(kept).toEqual([agentUserId, fx.userId]);
      removal = removeAgentMember(fx.a.workspaceId, agentUserId, fx.userId).then(() => (removed = true));
      // gstack-timing-ok: can only pass falsely (a slow removal); without the lock the removal finishes well inside this.
      await new Promise((r) => setTimeout(r, 300));
      expect(removed).toBe(false); // waits on the write's share lock
    } finally {
      release();
      await write;
      await removal;
    }
    expect(removed).toBe(true);

    // Removed now: an assignment that passed its check earlier leaves it out.
    expect(await db.transaction((tx) => keepAssignableInTx(tx, [agentUserId, fx.userId]))).toEqual([fx.userId]);
    const result = await setInitiativeAssignees(fx.a.initiativeId, [agentUserId], fx.userId);
    expect(result.added).toEqual([]);
    expect((await getInitiativeAssignees(fx.a.initiativeId)).map((a) => a.userId)).not.toContain(agentUserId);
  });
  // A removal that holds the agent's row while a task write waits on it, then suspends it and commits.
  async function removeWhileWaiting(start: () => Promise<unknown>, agentUserId: string) {
    let go!: () => void;
    const gate = new Promise<void>((r) => (go = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const removal = db.transaction(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, agentUserId)).for("update");
      locked();
      await gate;
      await tx.update(users).set({ status: "suspended" }).where(eq(users.id, agentUserId));
    });
    try {
      await isLocked;
      const write = start();
      write.catch(() => {}); // asserted below
      // The write passed its unlocked check and now waits on the share lock.
      for (let i = 0; i < 50; i++) {
        const { rows } = await db.execute(sql`select 1 from pg_stat_activity where wait_event_type = 'Lock' and query ilike '%for share%'`);
        if (rows.length > 0) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      go();
      await removal;
      return await write.then(() => null, (e: unknown) => e);
    } finally {
      go();
      await removal.catch(() => {});
    }
  }

  // protects=TD-061 on tasks; fails_when=a task create or reassignment that raced the removal lands on the removed agent
  it("refuses a task create or reassignment to an agent removed while it waited", async () => {
    const a = (await addAgent("Late create")).body.data.agentUserId;
    const created = await removeWhileWaiting(
      () => createTaskInWorkspace(fx.a.workspaceId, fx.userId, { teamId: fx.a.teamId, title: "Raced", assigneeId: a }),
      a,
    );
    expect(created).toBeInstanceOf(NotFoundError);

    const b = (await addAgent("Late update")).body.data.agentUserId;
    const task = await createTaskInWorkspace(fx.a.workspaceId, fx.userId, { teamId: fx.a.teamId, title: "Person's", assigneeId: fx.userId });
    const updated = await removeWhileWaiting(() => updateTaskInWorkspace(task.id, fx.a.workspaceId, { assigneeId: b }), b);
    expect(updated).toBeInstanceOf(NotFoundError);
  });
});
