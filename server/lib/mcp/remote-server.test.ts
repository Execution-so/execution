/**
 * Remote MCP at /mcp (decision 0015, plan PR 2). Real database and a real MCP
 * client over HTTP: the tool list each key sees, and that an agent writes only
 * its own tasks, as itself, and proposes check-ins it cannot apply.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "net";
import type { Server } from "http";

vi.mock("../dashboard/__mocks__/db-stub", () => import("../../db"));
// Tier gate tests on free, the self-host column: on Cloud free is locked
// (decision 0016), which has its own tests, so the lock is off here.
vi.mock("../billing/trial-manager", async (orig) => ({ ...(await orig<typeof import("../billing/trial-manager")>()), isWorkspaceLocked: () => false }));
const { sendEmail } = vi.hoisted(() => ({ sendEmail: vi.fn(async () => null) }));
vi.mock("../email", async (orig) => ({ ...(await orig<typeof import("../email")>()), sendEmail }));
// The limiter has its own tests (agent-members.test.ts); here it would cut the suite off at 60 calls a minute.
vi.mock("../control-plane/rate-limiter", () => ({ controlPlaneRateLimiter: (_q: unknown, _s: unknown, next: () => void) => next() }));
const { checkTokenBudget } = vi.hoisted(() => ({ checkTokenBudget: vi.fn(async () => ({ allowed: true })) }));
vi.mock("../billing/token-tracker", async (orig) => ({ ...(await orig<typeof import("../billing/token-tracker")>()), checkTokenBudget }));

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../../db";
import { agentActions, auditLogs, tasks, teams, users, workspaceApiKeys, workspaceMembers, workspaces } from "@shared/schema";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../../__test-helpers/workspace-fixture";
import { newApiKey } from "../control-plane/new-api-key";
import { AgentRemovedError, createAgentMember } from "../agent-members/storage";
import { NotFoundError, addTaskCommentInWorkspace, createTaskInWorkspace, updateTaskInWorkspace } from "../tasks/storage";
import { sql } from "drizzle-orm";
import mcpRoutes from "../../routes/mcp";

let fx: TwoWorkspaceFixture;
let http: Server;
let base: string;
const agentIds: string[] = [];
let workspaceKey: string;
let agentA: { agentUserId: string; rawKey: string };
let agentB: { agentUserId: string; rawKey: string };
let mine: string; // ENG task assigned to agent A
let theirs: string; // ENG task assigned to no one

async function connect(key: string) {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
  return client;
}
const toolNames = async (key: string) => {
  const client = await connect(key);
  try {
    return (await client.listTools()).tools.map((t) => t.name).sort();
  } finally {
    await client.close();
  }
};
async function call(key: string, name: string, args: Record<string, unknown>) {
  const client = await connect(key);
  try {
    const r = (await client.callTool({ name, arguments: args })) as CallToolResult;
    const text = (r.content[0] as { text: string }).text;
    return { isError: !!r.isError, text, data: r.isError ? undefined : JSON.parse(text) };
  } finally {
    await client.close();
  }
}

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  await db.update(teams).set({ taskKey: "ENG" }).where(eq(teams.id, fx.a.teamId));
  await db.update(teams).set({ taskKey: "OPS" }).where(eq(teams.id, fx.b.teamId));
  await db.update(workspaces).set({ subscriptionTier: "free", plan: "free" }).where(eq(workspaces.id, fx.b.workspaceId));

  agentA = await createAgentMember(fx.a.workspaceId, { name: "Claude Code", teamId: fx.a.teamId, sponsorUserId: fx.userId });
  agentB = await createAgentMember(fx.b.workspaceId, { name: "Codex", teamId: fx.b.teamId, sponsorUserId: fx.userId });
  agentIds.push(agentA.agentUserId, agentB.agentUserId);

  const k = newApiKey();
  await db.insert(workspaceApiKeys).values({ workspaceId: fx.a.workspaceId, name: "ci", keyPrefix: k.keyPrefix, keyHash: k.keyHash, createdByUserId: fx.userId });
  workspaceKey = k.rawKey;

  mine = (await createTaskInWorkspace(fx.a.workspaceId, fx.userId, { teamId: fx.a.teamId, title: "Mine", assigneeId: agentA.agentUserId })).key;
  theirs = (await createTaskInWorkspace(fx.a.workspaceId, fx.userId, { teamId: fx.a.teamId, title: "Theirs", initiativeId: fx.a.initiativeId })).key;

  const app = express().use(express.json()).use("/mcp", mcpRoutes);
  http = app.listen(0);
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
}, 30_000);

afterAll(async () => {
  http?.close();
  await fx.cleanup();
  if (agentIds.length) await db.delete(users).where(inArray(users.id, agentIds));
});

const AGENT_TASK_TOOLS = ["check_alignment", "comment_on_task", "get_context", "get_priorities", "get_task", "list_my_tasks", "update_task"];
// get_capacity comes from the paid seam, so it is left out of exact lists that must hold in both editions.
const withoutCapacity = (names: string[]) => names.filter((n) => n !== "get_capacity");

describe("tool list", () => {
  // protects=spec D3, only agent keys reach tasks; fails_when=a workspace-wide key can write tasks
  it("gives a workspace key the read tools and no task tools", async () => {
    const names = await toolNames(workspaceKey);
    expect(names).toEqual(expect.arrayContaining(["check_alignment", "get_context", "get_priorities", "report_progress"]));
    expect(names).not.toContain("list_my_tasks");
    expect(names).not.toContain("propose_checkin");
  });

  // protects=D4 tools for an agent on a tier with approvals; fails_when=a tool goes missing or report progress writes directly
  it("gives a paid agent exactly its task tools and proposals, and nothing that approves", async () => {
    expect(withoutCapacity(await toolNames(agentA.rawKey))).toEqual([...AGENT_TASK_TOOLS, "propose_checkin", "report_progress"].sort());
  });

  // protects=R5 on self-host, which runs every workspace as Free; fails_when=a self-hosted row left on a paid tier offers proposals no route can approve
  it("gives a self-hosted agent tasks only, whatever tier its row holds", async () => {
    vi.stubEnv("SELF_HOSTED", "true");
    try {
      expect(withoutCapacity(await toolNames(agentA.rawKey))).toEqual(AGENT_TASK_TOOLS);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  // protects=approval needs Pace on (requireWorkspacePaceEnabled); fails_when=an agent proposes into a workspace where nothing can approve it
  it("offers no proposals when the workspace has Pace turned off", async () => {
    await db.update(workspaces).set({ paceEnabled: false }).where(eq(workspaces.id, fx.a.workspaceId));
    try {
      expect(withoutCapacity(await toolNames(agentA.rawKey))).toEqual(AGENT_TASK_TOOLS);
    } finally {
      await db.update(workspaces).set({ paceEnabled: true }).where(eq(workspaces.id, fx.a.workspaceId));
    }
  });

  // protects=R5, Free agents work tasks only; fails_when=a Free agent is offered a proposal no one can approve
  it("gives a Free agent tasks only", async () => {
    expect(await toolNames(agentB.rawKey)).toEqual(AGENT_TASK_TOOLS);
  });
});

describe("tasks", () => {
  // protects=list_my_tasks scope; fails_when=an agent sees tasks assigned to others
  it("lists only the agent's own tasks", async () => {
    const r = await call(agentA.rawKey, "list_my_tasks", {});
    expect(r.data.items.map((t: { key: string }) => t.key)).toEqual([mine]);
  });

  // protects=D4 direct writes only on its own tasks; fails_when=an agent moves someone else's task
  it("refuses another task as not found and writes nothing", async () => {
    const r = await call(agentA.rawKey, "update_task", { key: theirs, status: "in_progress" });
    expect(r).toMatchObject({ isError: true, text: expect.stringMatching(/not found/i) });
    const [row] = await db.select({ status: tasks.status }).from(tasks).where(and(eq(tasks.workspaceId, fx.a.workspaceId), eq(tasks.title, "Theirs")));
    expect(row.status).toBe("todo");
    expect((await call(agentA.rawKey, "comment_on_task", { key: theirs, body: "hi" })).isError).toBe(true);
  });

  // protects=D5 audit names the agent; fails_when=an agent's write is anonymous or missing from the log
  it("moves its own task and audits it as the agent via mcp", async () => {
    const r = await call(agentA.rawKey, "update_task", { key: mine, status: "in_progress" });
    expect(r.data.status).toBe("in_progress");
    const c = await call(agentA.rawKey, "comment_on_task", { key: mine, body: "Started" });
    expect(c.data.authorId).toBe(agentA.agentUserId);
    const rows = await db
      .select({ action: auditLogs.action, metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(and(eq(auditLogs.workspaceId, fx.a.workspaceId), eq(auditLogs.userId, agentA.agentUserId), eq(auditLogs.entityType, "task")));
    expect(rows).toEqual(
      expect.arrayContaining([
        { action: "task.status_changed", metadata: expect.objectContaining({ via: "mcp", from: "todo", to: "in_progress" }) },
        { action: "task.commented", metadata: expect.objectContaining({ via: "mcp" }) },
      ]),
    );
  });

  // protects=spec D4, get_task carries the Key Result an agent proposes against; fails_when=the agent cannot find the Key Result id
  it("returns a task with its initiative's Key Results", async () => {
    const r = await call(agentA.rawKey, "get_task", { key: theirs });
    expect(r.data.keyResults).toEqual([expect.objectContaining({ id: fx.a.krId })]);
  });

  // protects=no internals in tool errors; fails_when=a database error's SQL text reaches the caller
  it("answers a failing tool with a plain error, not the database's text", async () => {
    const r = await call(agentA.rawKey, "get_task", { key: "ENG-99999999999999" });
    expect(r.isError).toBe(true);
    expect(r.text).not.toMatch(/query|select|params|range/i);
  });

  // protects=canWrite, the only stop for a viewer agent; fails_when=an agent demoted to viewer still writes
  it("refuses every write from an agent demoted to viewer", async () => {
    const member = and(eq(workspaceMembers.workspaceId, fx.a.workspaceId), eq(workspaceMembers.userId, agentA.agentUserId));
    await db.update(workspaceMembers).set({ role: "viewer" }).where(member);
    try {
      for (const [name, args] of [
        ["update_task", { key: mine, description: "x" }],
        ["comment_on_task", { key: mine, body: "x" }],
        ["propose_checkin", { keyResultId: fx.a.krId, currentValue: 1 }],
        ["report_progress", { initiativeId: fx.a.initiativeId, metrics: [{ keyResultId: fx.a.krId, currentValue: 1 }] }],
      ] as const) {
        expect(await call(agentA.rawKey, name, args)).toMatchObject({ isError: true, text: expect.stringMatching(/no longer make changes/) });
      }
    } finally {
      await db.update(workspaceMembers).set({ role: "editor" }).where(member);
    }
  });

  // protects=the assignee check under the row lock for comments; fails_when=a comment lands on a task reassigned away from the agent
  it("refuses a comment when the task is not assigned to the given agent", async () => {
    const [row] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.workspaceId, fx.a.workspaceId), eq(tasks.title, "Theirs")));
    const asAgent = { userId: agentA.agentUserId, audit: async () => {} };
    await expect(addTaskCommentInWorkspace(row.id, fx.a.workspaceId, agentA.agentUserId, "x", asAgent)).rejects.toBeInstanceOf(NotFoundError);
  });

  // protects=a change and its audit row commit together (Codex review 2026-12-03); fails_when=a saved agent write has no audit entry
  it("rolls an agent's write back when its audit row cannot be written", async () => {
    const [row] = await db.select({ id: tasks.id, description: tasks.description }).from(tasks).where(and(eq(tasks.workspaceId, fx.a.workspaceId), eq(tasks.title, "Mine")));
    const failing = { userId: agentA.agentUserId, audit: async () => { throw new Error("audit down"); } };
    await expect(updateTaskInWorkspace(row.id, fx.a.workspaceId, { description: "lost?" }, failing)).rejects.toThrow("audit down");
    await expect(addTaskCommentInWorkspace(row.id, fx.a.workspaceId, agentA.agentUserId, "lost?", failing)).rejects.toThrow("audit down");
    const [after] = await db.select({ description: tasks.description }).from(tasks).where(eq(tasks.id, row.id));
    expect(after.description).toBe(row.description);
    const comments = await db.execute(sql`select 1 from task_comments where task_id = ${row.id} and body = 'lost?'`);
    expect(comments.rows).toHaveLength(0);
  });

  // protects=removal and an agent's write take turns (Codex review 2026-12-03); fails_when=a write waiting on a lock lands after the agent was removed
  it("fails a write that was waiting while the agent was removed", async () => {
    const agentC = await createAgentMember(fx.a.workspaceId, { name: "Cursor", teamId: fx.a.teamId, sponsorUserId: fx.userId });
    agentIds.push(agentC.agentUserId);
    const task = await createTaskInWorkspace(fx.a.workspaceId, fx.userId, { teamId: fx.a.teamId, title: "Cursor's", assigneeId: agentC.agentUserId });
    let write!: Promise<unknown>;
    // As removeAgentMember does: lock the agent's row, then suspend it, in one transaction.
    await db.transaction(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, agentC.agentUserId)).for("update");
      write = updateTaskInWorkspace(task.id, fx.a.workspaceId, { status: "done" }, { userId: agentC.agentUserId, audit: async () => {} }).then(
        () => "written",
        (err) => err,
      );
      // Until the write is waiting on that lock (or 2 s, when it never takes one).
      for (let i = 0; i < 100; i++) {
        const r = await db.execute(sql`select 1 from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()`);
        if (r.rows.length > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await tx.update(users).set({ status: "suspended" }).where(eq(users.id, agentC.agentUserId));
    });
    expect(await write).toBeInstanceOf(AgentRemovedError);
    const [after] = await db.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, task.id));
    expect(after.status).not.toBe("done");
  });

  // protects=workspace scope; fails_when=an agent key reads another workspace's task
  it("cannot read another workspace's task", async () => {
    const other = await createTaskInWorkspace(fx.b.workspaceId, fx.userId, { teamId: fx.b.teamId, title: "B" });
    expect((await call(agentA.rawKey, "get_task", { key: other.key })).isError).toBe(true);
  });
});

describe("check_alignment", () => {
  // protects=the monthly AI allowance over MCP; fails_when=an agent spends model tokens after the budget is used up
  it("stops before the model when the allowance is used up", async () => {
    checkTokenBudget.mockResolvedValueOnce({ allowed: false } as never);
    const r = await call(agentA.rawKey, "check_alignment", { description: "Ship the importer" });
    expect(r).toMatchObject({ isError: true, text: expect.stringMatching(/AI allowance/) });
  });
});

describe("proposals", () => {
  // protects=R3, an agent's check-in waits for a person; fails_when=it is recorded directly or as someone else
  it("stores a proposed check-in initiated by the agent", async () => {
    const r = await call(agentA.rawKey, "propose_checkin", { keyResultId: fx.a.krId, currentValue: 42 });
    expect(r.data.status).toBe("proposed");
    const [row] = await db.select().from(agentActions).where(eq(agentActions.id, r.data.agentActionId));
    expect(row).toMatchObject({ status: "proposed", actionType: "auto_checkin", initiatedByUserId: agentA.agentUserId, linkedKeyResultId: fx.a.krId });
  });

  // protects=zero leakage across workspaces; fails_when=a foreign Key Result id is proposed against
  it("refuses another workspace's Key Result as not found", async () => {
    const r = await call(agentA.rawKey, "propose_checkin", { keyResultId: fx.b.krId, currentValue: 1 });
    expect(r).toMatchObject({ isError: true, text: expect.stringMatching(/not found/i) });
  });

  // protects=R3 for report progress; fails_when=an agent's report records a check-in with no approval
  it("turns an agent's progress report into proposals for linked Key Results only", async () => {
    const r = await call(agentA.rawKey, "report_progress", {
      initiativeId: fx.a.initiativeId,
      metrics: [{ keyResultId: fx.a.krId, currentValue: 7 }, { keyResultId: fx.b.krId, currentValue: 8 }],
    });
    expect(r.data.proposed).toHaveLength(1);
    expect(r.data.message).toMatch(/Skipped 1/);
  });

  // protects=Sohaib 2026-12-03, one pending proposal per agent and Key Result, one notice; fails_when=a looping agent floods approvers with proposals and emails
  it("keeps one pending proposal per Key Result, with the latest value", async () => {
    await call(agentA.rawKey, "propose_checkin", { keyResultId: fx.a.krId, currentValue: 50 });
    await call(agentA.rawKey, "report_progress", {
      initiativeId: fx.a.initiativeId,
      metrics: [{ keyResultId: fx.a.krId, currentValue: 60 }, { keyResultId: fx.a.krId, currentValue: 61 }],
    });
    const mine = and(eq(agentActions.initiatedByUserId, agentA.agentUserId), eq(agentActions.linkedKeyResultId, fx.a.krId));
    const pending = await db.select().from(agentActions).where(and(mine, eq(agentActions.status, "proposed")));
    expect(pending).toHaveLength(1);
    expect(pending[0].actionPayload).toMatchObject({ currentValue: 61 });
    // Every earlier one was replaced, never edited: its value stays what a person may have seen.
    const replaced = await db.select().from(agentActions).where(and(mine, eq(agentActions.status, "expired")));
    expect(replaced.length).toBeGreaterThan(0);
    expect(replaced.map((r) => (r.actionPayload as { currentValue: number }).currentValue)).not.toContain(61);
  });
});

describe("transport", () => {
  // protects=stateless server; fails_when=GET opens a stream the server never closes
  it("answers GET with 405", async () => {
    const res = await fetch(`${base}/mcp`, { headers: { Authorization: `Bearer ${agentA.rawKey}` } });
    expect(res.status).toBe(405);
  });

  // protects=the per-request rate limit; fails_when=one POST carries a batch of calls past the 60 a minute limit
  it("refuses a JSON-RPC batch", async () => {
    const res = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { Authorization: `Bearer ${agentA.rawKey}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify([1, 2].map((id) => ({ jsonrpc: "2.0", id, method: "tools/list" }))),
    });
    expect(res.status).toBe(400);
  });

  // protects=the batch refusal and the body limit; fails_when=a JSON-like Content-Type express.json skips lets the SDK read a batch itself
  it("refuses a body express.json did not parse", async () => {
    const res = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { Authorization: `Bearer ${agentA.rawKey}`, "Content-Type": "application/json-rpc", Accept: "application/json, text/event-stream" },
      body: JSON.stringify([1, 2].map((id) => ({ jsonrpc: "2.0", id, method: "tools/list" }))),
    });
    expect(res.status).toBe(415);
  });

  // protects=key auth on /mcp; fails_when=an unauthenticated caller lists tools
  it("refuses a call with no key", async () => {
    const res = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(401);
  });
});
