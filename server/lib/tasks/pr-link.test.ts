/**
 * Pull requests link and move tasks (spec "GitHub", D2): key matching, the
 * created-at rule, act on change only, and the webhook and sync sharing one
 * stored state. Real DB; only GitHub's read is stubbed.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";

vi.mock("../dashboard/__mocks__/db-stub", () => import("../../db"));

const github = vi.hoisted(() => ({ listRecentPrs: vi.fn() }));
vi.mock("../integrations/github-app/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../integrations/github-app/client")>()),
  listRecentPrs: github.listRecentPrs,
}));

import { randomUUID } from "crypto";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../../db";
import {
  auditLogs,
  githubInstallations,
  githubPullRequests,
  initiatives,
  tasks,
  teams,
  workspaceMembers,
  workspaces,
} from "@shared/schema";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../../__test-helpers/workspace-fixture";
import { createTaskInWorkspace, updateTaskInWorkspace } from "./storage";
import { applyPullRequestToTask, findTaskKeys } from "./pr-link";
import { handlePullRequest } from "../integrations/github-app/event-handlers";
import { _resetSyncStateForTests, storedPullRequests, syncPullRequests, upsertPullRequestRows } from "../integrations/github-app/pull-requests";

vi.setConfig({ testTimeout: 30_000 });

let fx: TwoWorkspaceFixture;
const extraWorkspaces: string[] = [];

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
}, 30_000);

afterAll(async () => {
  if (extraWorkspaces.length) await db.delete(workspaces).where(inArray(workspaces.id, extraWorkspaces));
  await fx.cleanup();
});

beforeEach(() => {
  github.listRecentPrs.mockReset();
  _resetSyncStateForTests();
});

/** A fresh workspace with one team keyed ENG, so keys never clash across tests. */
async function setup(): Promise<{ ws: string; teamId: string }> {
  const ws = randomUUID();
  await db.insert(workspaces).values({ id: ws, name: `ws-${ws.slice(0, 8)}`, slug: `ws-${ws.slice(0, 8)}`, subscriptionTier: "pro", plan: "pro" });
  await db.insert(workspaceMembers).values({ workspaceId: ws, userId: fx.userId, role: "editor" });
  extraWorkspaces.push(ws);
  const teamId = randomUUID();
  await db.insert(teams).values({ id: teamId, workspaceId: ws, name: "Engineering", taskKey: "ENG" });
  return { ws, teamId };
}

const statusOf = async (id: string) => (await db.select().from(tasks).where(eq(tasks.id, id)))[0].status;
const future = () => new Date(Date.now() + 60_000);

function input(ws: string, over: Partial<Parameters<typeof applyPullRequestToTask>[0]> = {}) {
  return {
    workspaceId: ws,
    title: "ENG-1 fix invite",
    headBranch: null,
    openedAt: future(),
    state: "open" as const,
    previousState: null,
    linkedTaskId: null,
    fromFork: false,
    ...over,
  };
}

describe("findTaskKeys", () => {
  const keys = new Set(["ENG"]);
  it("reads the title", () => expect(findTaskKeys("ENG-41 fix invite", null, keys)).toEqual(["ENG-41"]));
  it("reads the branch in any case", () => expect(findTaskKeys("fix invite", "eng-41-fix", keys)).toEqual(["ENG-41"]));
  it("keeps only known team keys", () => expect(findTaskKeys("ABC-1", null, keys)).toEqual([]));
  it("reads the title only as written in upper case", () => expect(findTaskKeys("eng-41 fix", null, keys)).toEqual([]));
  it("puts title matches first", () =>
    expect(findTaskKeys("ENG-2 and ENG-3", "feat/eng-9", keys)).toEqual(["ENG-2", "ENG-3", "ENG-9"]));
});

describe("applyPullRequestToTask", () => {
  it("does not link a pull request opened before the task", async () => {
    const { ws, teamId } = await setup();
    const task = await createTaskInWorkspace(ws, fx.userId, { teamId, title: "T" });
    expect(await applyPullRequestToTask(input(ws, { openedAt: new Date(Date.now() - 60_000) }))).toBeNull();
    expect(await statusOf(task.id)).toBe("todo");
  });

  it("moves a todo task to in progress on first link, then to done on merge", async () => {
    const { ws, teamId } = await setup();
    const task = await createTaskInWorkspace(ws, fx.userId, { teamId, title: "T" });
    expect(await applyPullRequestToTask(input(ws))).toBe(task.id);
    expect(await statusOf(task.id)).toBe("in_progress");
    const merged = { state: "merged" as const, previousState: "open" as const, linkedTaskId: task.id };
    expect(await applyPullRequestToTask(input(ws, merged))).toBe(task.id);
    expect(await statusOf(task.id)).toBe("done");
  });

  it("a fork pull request links but never moves a task to in progress; its merge still moves it to done", async () => {
    const { ws, teamId } = await setup();
    const task = await createTaskInWorkspace(ws, fx.userId, { teamId, title: "T" });
    expect(await applyPullRequestToTask(input(ws, { fromFork: true }))).toBe(task.id);
    expect(await statusOf(task.id)).toBe("todo");
    const merged = { state: "merged" as const, previousState: "open" as const, linkedTaskId: task.id, fromFork: true };
    expect(await applyPullRequestToTask(input(ws, merged))).toBe(task.id);
    expect(await statusOf(task.id)).toBe("done");
  });

  it("moves to done when first linked merged", async () => {
    const { ws, teamId } = await setup();
    const task = await createTaskInWorkspace(ws, fx.userId, { teamId, title: "T" });
    expect(await applyPullRequestToTask(input(ws, { state: "merged" }))).toBe(task.id);
    expect(await statusOf(task.id)).toBe("done");
  });

  it("never moves a done task back to in progress", async () => {
    const { ws, teamId } = await setup();
    const task = await createTaskInWorkspace(ws, fx.userId, { teamId, title: "T", status: "done" });
    expect(await applyPullRequestToTask(input(ws, { state: "open", previousState: "closed" }))).toBe(task.id);
    expect(await statusOf(task.id)).toBe("done");
  });

  it("leaves a cancelled task cancelled", async () => {
    const { ws, teamId } = await setup();
    const task = await createTaskInWorkspace(ws, fx.userId, { teamId, title: "T", status: "cancelled" });
    await applyPullRequestToTask(input(ws, { state: "merged" }));
    expect(await statusOf(task.id)).toBe("cancelled");
  });

  it("changes nothing when closed without a merge", async () => {
    const { ws, teamId } = await setup();
    const task = await createTaskInWorkspace(ws, fx.userId, { teamId, title: "T" });
    expect(await applyPullRequestToTask(input(ws, { state: "closed" }))).toBe(task.id);
    expect(await statusOf(task.id)).toBe("todo");
  });

  it("does not re-apply when stored state is unchanged", async () => {
    const { ws, teamId } = await setup();
    const task = await createTaskInWorkspace(ws, fx.userId, { teamId, title: "T", status: "done" });
    await updateTaskInWorkspace(task.id, ws, { status: "todo" });
    const same = { state: "merged" as const, previousState: "merged" as const, linkedTaskId: task.id };
    expect(await applyPullRequestToTask(input(ws, same))).toBeNull();
    expect(await statusOf(task.id)).toBe("todo");
  });

  it("acts on the linked task and never overwrites the link", async () => {
    const { ws, teamId } = await setup();
    const named = await createTaskInWorkspace(ws, fx.userId, { teamId, title: "Named in title" });
    const linked = await createTaskInWorkspace(ws, fx.userId, { teamId, title: "Linked by a person" });
    const r = await applyPullRequestToTask(input(ws, { linkedTaskId: linked.id, previousState: "closed" }));
    expect(r).toBe(linked.id);
    expect(await statusOf(linked.id)).toBe("in_progress");
    expect(await statusOf(named.id)).toBe("todo");
  });

  it("never matches a key from another workspace's team", async () => {
    const a = await setup();
    const b = await setup();
    const theirs = await createTaskInWorkspace(b.ws, fx.userId, { teamId: b.teamId, title: "Theirs" });
    // Workspace A has the key ENG but no ENG-1 task.
    expect(await applyPullRequestToTask(input(a.ws))).toBeNull();
    expect(await statusOf(theirs.id)).toBe("todo");
  });

  it("links and moves only the first match", async () => {
    const { ws, teamId } = await setup();
    const one = await createTaskInWorkspace(ws, fx.userId, { teamId, title: "One" });
    const two = await createTaskInWorkspace(ws, fx.userId, { teamId, title: "Two" });
    expect(await applyPullRequestToTask(input(ws, { title: "ENG-1 and ENG-2" }))).toBe(one.id);
    expect(await statusOf(two.id)).toBe("todo");
  });

  it("recomputes initiative progress and writes a github audit row with no actor", async () => {
    const { ws, teamId } = await setup();
    const initiativeId = randomUUID();
    await db.insert(initiatives).values({
      id: initiativeId,
      workspaceId: ws,
      teamId,
      title: "Work",
      ownerId: fx.userId,
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      status: "in_progress",
    });
    const task = await createTaskInWorkspace(ws, fx.userId, { teamId, title: "T", initiativeId });
    await applyPullRequestToTask(input(ws, { state: "merged" }));
    const [init] = await db.select().from(initiatives).where(eq(initiatives.id, initiativeId));
    expect(init.progressPercentage).toBe("100.00");
    const audits = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, task.id), eq(auditLogs.action, "task.status_changed")));
    expect(audits).toHaveLength(1);
    expect(audits[0].userId).toBeNull();
    expect(audits[0].actorKind).toBeNull();
    expect(audits[0].metadata).toEqual({ from: "todo", to: "done", source: "github" });
  });
});

describe("webhook and sync", () => {
  async function connect(ws: string): Promise<number> {
    const installationId = Math.floor(Math.random() * 1e9);
    await db.insert(githubInstallations).values({
      workspaceId: ws,
      installationId: String(installationId),
      accountLogin: "acme",
      accountType: "Organization",
    });
    return installationId;
  }

  const event = (installationId: number, action: string, merged: boolean, headRepo: string | null = "acme/app") => ({
    action,
    installation: { id: installationId },
    repository: { full_name: "acme/app" },
    pull_request: {
      id: 9001,
      number: 7,
      title: "ENG-1 fix invite",
      state: action === "closed" ? ("closed" as const) : ("open" as const),
      merged,
      head: { ref: "feat/invite", repo: headRepo ? { full_name: headRepo } : null },
      base: { ref: "main" },
      user: { login: "dana" },
      created_at: future().toISOString(),
      merged_at: merged ? future().toISOString() : null,
    },
  });

  const storedRow = async (ws: string) =>
    (await db.select().from(githubPullRequests).where(eq(githubPullRequests.workspaceId, ws)))[0];

  it("pauses inbound work during a Cloud lock and keeps self-host sync available", async () => {
    const { ws, teamId } = await setup();
    const inst = await connect(ws);
    const task = await createTaskInWorkspace(ws, fx.userId, { teamId, title: "T" });
    await db.update(workspaces).set({ subscriptionTier: "free" }).where(eq(workspaces.id, ws));
    try {
      vi.stubEnv("SELF_HOSTED", "false");
      await handlePullRequest(event(inst, "opened", false));
      expect(await storedRow(ws)).toBeUndefined();
      vi.stubEnv("SELF_HOSTED", "true");
      await handlePullRequest(event(inst, "opened", false));
      expect((await storedRow(ws)).taskId).toBe(task.id);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("webhook stores the row and links the task", async () => {
    const { ws, teamId } = await setup();
    const inst = await connect(ws);
    const task = await createTaskInWorkspace(ws, fx.userId, { teamId, title: "T" });
    await handlePullRequest(event(inst, "opened", false));
    const row = await storedRow(ws);
    expect(row).toMatchObject({ repoFullName: "acme/app", number: 7, state: "open", headBranch: "feat/invite", taskId: task.id });
    expect(await statusOf(task.id)).toBe("in_progress");
    await handlePullRequest(event(inst, "closed", true));
    expect((await storedRow(ws)).state).toBe("merged");
    expect(await statusOf(task.id)).toBe("done");
  });

  it("sync after webhook does not re-apply", async () => {
    const { ws, teamId } = await setup();
    const inst = await connect(ws);
    const task = await createTaskInWorkspace(ws, fx.userId, { teamId, title: "T" });
    const merged = event(inst, "closed", true);
    await handlePullRequest(merged);
    expect(await statusOf(task.id)).toBe("done");
    await updateTaskInWorkspace(task.id, ws, { status: "todo" });
    github.listRecentPrs.mockResolvedValue([
      {
        repo: "acme/app",
        number: 7,
        title: "ENG-1 fix invite",
        authorLogin: "dana",
        headBranch: "feat/invite",
        fromFork: false,
        state: "merged",
        openedAt: merged.pull_request.created_at,
        mergedAt: merged.pull_request.merged_at,
        lastActivityAt: new Date().toISOString(),
      },
    ]);
    expect(await syncPullRequests(ws)).toEqual({ status: "synced", count: 1 });
    expect(await statusOf(task.id)).toBe("todo");
  });

  it("the stored read returns only the pull requests asked for, not the whole repository", async () => {
    const { ws } = await setup();
    const row = (number: number) => ({
      workspaceId: ws, repoFullName: "acme/app", number, title: "x", authorLogin: null, headBranch: null,
      state: "open" as const, openedAt: new Date(), mergedAt: null, lastActivityAt: new Date(),
    });
    await upsertPullRequestRows([row(7), row(8), row(9)]);
    const stored = await storedPullRequests(ws, [{ repoFullName: "acme/app", number: 8 }]);
    expect(Array.from(stored.keys())).toEqual(["acme/app#8"]);
  });

  it("sync links and moves a task on a new row", async () => {
    const { ws, teamId } = await setup();
    await connect(ws);
    const task = await createTaskInWorkspace(ws, fx.userId, { teamId, title: "T" });
    github.listRecentPrs.mockResolvedValue([
      {
        repo: "acme/app",
        number: 8,
        title: "Fix invite",
        authorLogin: "dana",
        headBranch: "eng-1-fix",
        fromFork: false,
        state: "open",
        openedAt: future().toISOString(),
        mergedAt: null,
        lastActivityAt: new Date().toISOString(),
      },
    ]);
    await syncPullRequests(ws);
    expect((await storedRow(ws)).taskId).toBe(task.id);
    expect(await statusOf(task.id)).toBe("in_progress");
  });

  it("webhook: a pull request from a fork, or from a deleted fork, does not move the task", async () => {
    const { ws, teamId } = await setup();
    const inst = await connect(ws);
    const task = await createTaskInWorkspace(ws, fx.userId, { teamId, title: "T" });
    await handlePullRequest(event(inst, "opened", false, "mallory/app"));
    expect((await storedRow(ws)).taskId).toBe(task.id);
    expect(await statusOf(task.id)).toBe("todo");
    await handlePullRequest(event(inst, "reopened", false, null));
    expect(await statusOf(task.id)).toBe("todo");
  });

  it("sync: a pull request from a fork does not move the task", async () => {
    const { ws, teamId } = await setup();
    await connect(ws);
    const task = await createTaskInWorkspace(ws, fx.userId, { teamId, title: "T" });
    github.listRecentPrs.mockResolvedValue([
      {
        repo: "acme/app",
        number: 9,
        title: "ENG-1 fix invite",
        authorLogin: "mallory",
        headBranch: "patch-1",
        fromFork: true,
        state: "open",
        openedAt: future().toISOString(),
        mergedAt: null,
        lastActivityAt: new Date().toISOString(),
      },
    ]);
    await syncPullRequests(ws);
    expect((await storedRow(ws)).taskId).toBe(task.id);
    expect(await statusOf(task.id)).toBe("todo");
  });
});
