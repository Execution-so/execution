/**
 * Pull requests by Key Result, through the routes and against the real DB.
 * REAL requireWorkspace and requireEditor, so a caller's role comes from
 * workspace_members; only requireAuth, GitHub and the model are stubbed
 * (memory security-tests-need-real-db-not-route-harness). Every refusal also
 * asserts the row it was aimed at.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import request from "supertest";
import { randomUUID } from "crypto";

vi.mock("../lib/dashboard/__mocks__/db-stub", () => import("../../server/db"));

const authState = { userId: "" };
vi.mock("../middleware/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../middleware/auth")>();
  return {
    ...actual,
    requireAuth: (req: any, _res: any, next: any) => {
      req.user = { id: authState.userId };
      next();
    },
  };
});

const github = vi.hoisted(() => ({ listRecentPrs: vi.fn(), appConfigured: true }));
vi.mock("../lib/integrations/github-app/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/integrations/github-app/client")>()),
  listRecentPrs: github.listRecentPrs,
  // Not read from the environment: a laptop's .env has an app, CI has none.
  isGithubAppConfigured: () => github.appConfigured,
}));

const ai = vi.hoisted(() => ({ configured: true, create: vi.fn(), roles: [] as string[] }));
vi.mock("../lib/ai/provider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/ai/provider")>()),
  isAiConfigured: async () => ai.configured,
  getModelClient: async (role: string) => (ai.roles.push(role), {
    client: { messages: { create: ai.create } },
    modelId: "test-model",
    provider: "anthropic",
  }),
}));

import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../__test-helpers/workspace-fixture";
import { db, pool } from "../../server/db";
import {
  auditLogs,
  githubInstallations,
  githubPullRequests,
  keyResults,
  objectives,
  plans,
  users,
  workspaceMembers,
  workspaces,
} from "@shared/schema";
import { and, eq, inArray } from "drizzle-orm";
import type { PullRequestList } from "@shared/github-pull-requests";
import { _resetSyncStateForTests } from "../lib/integrations/github-app/pull-requests";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 90_000 });

let fx: TwoWorkspaceFixture;
let app: express.Express;
let ws: string;
const editorId = randomUUID();
const viewerId = randomUUID();
const installationId = `inst-${randomUUID().slice(0, 8)}`;
let draftKrId: string;
let nextNumber = 1;

const as = (userId: string) => {
  authState.userId = userId;
};
const base = (w = ws) => `/api/workspaces/${w}/github/pull-requests`;
const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);

async function pr(
  f: Partial<{
    workspaceId: string;
    title: string;
    headBranch: string;
    state: "open" | "merged" | "closed";
    openedDaysAgo: number;
    mergedDaysAgo: number;
    activeDaysAgo: number;
    keyResultId: string;
    sorted: boolean;
  }> = {},
): Promise<string> {
  const [row] = await db
    .insert(githubPullRequests)
    .values({
      workspaceId: f.workspaceId ?? ws,
      repoFullName: "acme/app",
      number: nextNumber++,
      title: f.title ?? "A pull request",
      headBranch: f.headBranch ?? null,
      state: f.state ?? "open",
      openedAt: daysAgo(f.openedDaysAgo ?? 2),
      mergedAt: f.mergedDaysAgo === undefined ? null : daysAgo(f.mergedDaysAgo),
      lastActivityAt: daysAgo(f.activeDaysAgo ?? 1),
      keyResultId: f.keyResultId ?? null,
      sortedAt: f.sorted ? new Date() : null,
    })
    .returning({ id: githubPullRequests.id });
  return row.id;
}

async function row(id: string) {
  const r = await pool.query(
    `SELECT title, state, key_result_id, sorted_at FROM github_pull_requests WHERE id = $1`,
    [id],
  );
  return r.rows[0] as { title: string; state: string; key_result_id: string | null; sorted_at: Date | null } | undefined;
}

const recent = (over: Record<string, unknown> = {}) => ({
  repo: "acme/app",
  number: 501,
  title: "Speed up checkout",
  authorLogin: "dana",
  headBranch: "feat/checkout",
  state: "open",
  openedAt: daysAgo(3).toISOString(),
  mergedAt: null,
  lastActivityAt: daysAgo(1).toISOString(),
  ...over,
});

const answer = (items: unknown, stopReason = "end_turn") => ({
  content: [{ type: "text", text: JSON.stringify(items) }],
  usage: { input_tokens: 10, output_tokens: 5 },
  stop_reason: stopReason,
});
/** The position the prompt gave a line, so a fake answer can name it the way a model would. */
const position = (prompt: string, prefix: "P" | "K", text: string) => {
  const line = prompt.split("\n").find((l) => l.startsWith(prefix) && l.includes(text));
  return line ? Number(line.slice(1, line.indexOf("."))) : -1;
};
const promptOf = (call = 0) => ai.create.mock.calls[call][0].messages[0].content as string;

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  ws = fx.a.workspaceId;
  await db.insert(users).values(
    [editorId, viewerId].map((id) => ({ id, email: `prkr-${id}@test.local`, fullName: "T", passwordHash: "x" })),
  );
  await db.insert(workspaceMembers).values([
    { workspaceId: ws, userId: editorId, role: "editor" },
    { workspaceId: ws, userId: viewerId, role: "viewer" },
  ]);
  // The fixture's plans are drafts. Make each workspace's plan live, and give A
  // a second, draft plan whose Key Result must not be offered.
  await db.update(plans).set({ status: "active", name: "Live plan" }).where(inArray(plans.id, [fx.a.planId, fx.b.planId]));
  await db.update(keyResults).set({ title: "Checkout conversion reaches 4%" }).where(eq(keyResults.id, fx.a.krId));
  const [draftPlan] = await db
    .insert(plans)
    .values({
      workspaceId: ws,
      teamId: fx.a.teamId,
      name: "Draft plan",
      ownerId: fx.userId,
      timePeriodStart: "2026-01-01",
      timePeriodEnd: "2026-12-31",
    })
    .returning({ id: plans.id });
  const [draftObjective] = await db.insert(objectives).values({ planId: draftPlan.id, title: "Draft objective" }).returning({ id: objectives.id });
  const [draftKr] = await db
    .insert(keyResults)
    .values({ objectiveId: draftObjective.id, title: "A Key Result nobody has committed to", ownerId: fx.userId })
    .returning({ id: keyResults.id });
  draftKrId = draftKr.id;

  const router = (await import("./github-app")).default;
  app = express();
  app.use(express.json());
  app.use("/api/workspaces/:workspaceId/github", router);
});

afterAll(async () => {
  const ids = [editorId, viewerId];
  await db.delete(auditLogs).where(inArray(auditLogs.userId, [...ids, fx.userId]));
  await fx.cleanup(); // cascades pull requests, the installation, plans and members
  await db.delete(users).where(inArray(users.id, ids));
});

beforeEach(async () => {
  await db.delete(githubPullRequests).where(inArray(githubPullRequests.workspaceId, [fx.a.workspaceId, fx.b.workspaceId]));
  _resetSyncStateForTests();
  github.listRecentPrs.mockReset();
  ai.create.mockReset();
  ai.roles = [];
  ai.configured = true;
  as(editorId);
});

describe("before GitHub is connected", () => {
  it("lists nothing and says so", async () => {
    const res = await request(app).get(base());
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ connected: false, pullRequests: [], total: 0, windowDays: 30 });
  });

  it("says whether this server has a GitHub App to connect to", async () => {
    github.appConfigured = false;
    expect((await request(app).get(base())).body.data.appConfigured).toBe(false);
    github.appConfigured = true;
    expect((await request(app).get(base())).body.data.appConfigured).toBe(true);
  });

  it("does not ask GitHub for anything", async () => {
    const res = await request(app).post(`${base()}/sync`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ status: "not_connected" });
    expect(github.listRecentPrs).not.toHaveBeenCalled();
  });
});

describe("with GitHub connected", () => {
  beforeAll(async () => {
    await db.insert(githubInstallations).values({
      workspaceId: ws,
      installationId,
      accountLogin: "acme",
      accountType: "Organization",
    });
  });

  describe("sync", () => {
    it("stores what GitHub returns, once, and does not ask again inside a minute", async () => {
      // The same pull request twice: search pages can overlap.
      github.listRecentPrs.mockResolvedValue([recent(), recent({ number: 502, title: "Cache the catalog" }), recent()]);

      const first = await request(app).post(`${base()}/sync`);
      expect(first.status).toBe(200);
      expect(first.body.data).toEqual({ status: "synced", count: 2 });
      const [calledWith, opts] = github.listRecentPrs.mock.calls[0];
      expect(calledWith).toBe(installationId);
      expect(opts).toMatchObject({ accountLogin: "acme", accountType: "Organization" });
      const sinceDays = (Date.now() - (opts.since as Date).getTime()) / 86_400_000;
      expect(sinceDays).toBeGreaterThan(29.9);
      expect(sinceDays).toBeLessThan(30.1);

      const second = await request(app).post(`${base()}/sync`);
      expect(second.body.data).toEqual({ status: "fresh" });
      expect(github.listRecentPrs).toHaveBeenCalledTimes(1);

      const list = await request(app).get(base());
      const data = list.body.data as PullRequestList;
      expect(data.connected).toBe(true);
      expect(data.pullRequests.map((p) => `${p.repo}#${p.number} ${p.title}`).sort()).toEqual([
        "acme/app#501 Speed up checkout",
        "acme/app#502 Cache the catalog",
      ]);
      expect(data.pullRequests[0]).toMatchObject({ state: "open", authorLogin: "dana", keyResultId: null, sorted: false });
    });

    it("a later sync updates the pull request and keeps the Key Result a person gave it", async () => {
      github.listRecentPrs.mockResolvedValue([recent()]);
      await request(app).post(`${base()}/sync`);
      const [stored] = await db.select().from(githubPullRequests).where(eq(githubPullRequests.workspaceId, ws));
      const put = await request(app)
        .put(`${base()}/key-results`)
        .send({ assignments: [{ pullRequestId: stored.id, keyResultId: fx.a.krId }] });
      expect(put.status).toBe(200);

      _resetSyncStateForTests();
      github.listRecentPrs.mockResolvedValue([
        recent({ title: "Speed up checkout (rebased)", state: "merged", mergedAt: daysAgo(0).toISOString() }),
      ]);
      const again = await request(app).post(`${base()}/sync`);
      expect(again.body.data).toEqual({ status: "synced", count: 1 });

      const after = await row(stored.id);
      expect(after).toMatchObject({ title: "Speed up checkout (rebased)", state: "merged", key_result_id: fx.a.krId });
      expect(after!.sorted_at).not.toBeNull();
    });

    it("answers 502 when GitHub cannot be read, and tries again on the next call", async () => {
      github.listRecentPrs.mockRejectedValueOnce(new Error("Bad credentials"));
      const failed = await request(app).post(`${base()}/sync`);
      expect(failed.status).toBe(502);
      expect(failed.body).toEqual({ success: false, error: "Could not read pull requests from GitHub" });

      github.listRecentPrs.mockResolvedValueOnce([recent()]);
      const retried = await request(app).post(`${base()}/sync`);
      expect(retried.body.data).toEqual({ status: "synced", count: 1 });
    });
  });

  describe("the list", () => {
    it("shows what merged in the window and what is open and still active, newest first", async () => {
      await pr({ title: "merged long ago", state: "merged", mergedDaysAgo: 40, activeDaysAgo: 40 });
      await pr({ title: "open but silent", state: "open", openedDaysAgo: 60, activeDaysAgo: 40 });
      await pr({ title: "closed without a merge", state: "closed", activeDaysAgo: 1 });
      await pr({ title: "old and still moving", state: "open", openedDaysAgo: 90, activeDaysAgo: 2 });
      await pr({ title: "merged this week", state: "merged", mergedDaysAgo: 1, activeDaysAgo: 1 });
      await pr({ title: "another workspace's", workspaceId: fx.b.workspaceId });

      const res = await request(app).get(base());
      const data = res.body.data as PullRequestList;
      expect(data.pullRequests.map((p) => p.title)).toEqual(["merged this week", "old and still moving"]);
      expect(data.pullRequests.map((p) => p.state)).toEqual(["merged", "open"]);
      expect(data.total).toBe(2);

      const one = await request(app).get(`${base()}?limit=1`);
      expect(one.body.data.pullRequests.map((p: { title: string }) => p.title)).toEqual(["merged this week"]);
      expect(one.body.data.total).toBe(2);
    });

    it("offers the Key Results of live plans, plus one a pull request already sits under", async () => {
      await pr({ title: "unsorted" });
      const before = (await request(app).get(base())).body.data as PullRequestList;
      expect(before.keyResults).toEqual([
        { id: fx.a.krId, title: "Checkout conversion reaches 4%", planId: fx.a.planId, planName: "Live plan" },
      ]);
      expect(before.canSort).toBe(true);

      await pr({ title: "sorted under the draft plan", keyResultId: draftKrId, sorted: true });
      const after = (await request(app).get(base())).body.data as PullRequestList;
      expect(after.keyResults.map((k) => k.id).sort()).toEqual([draftKrId, fx.a.krId].sort());
      // Never the other workspace's, live or not.
      expect(after.keyResults.map((k) => k.id)).not.toContain(fx.b.krId);
    });

    it("tells a viewer they cannot sort", async () => {
      as(viewerId);
      const res = await request(app).get(base());
      expect(res.status).toBe(200);
      expect(res.body.data.canSort).toBe(false);
    });

    it("refuses a limit outside 1 to 500", async () => {
      expect((await request(app).get(`${base()}?limit=0`)).status).toBe(400);
      expect((await request(app).get(`${base()}?limit=501`)).status).toBe(400);
      expect((await request(app).get(`${base()}?limit=abc`)).status).toBe(400);
    });
  });

  describe("sorting by hand", () => {
    it("an editor places one pull request under a Key Result and another under none", async () => {
      const a = await pr();
      const b = await pr();
      const res = await request(app)
        .put(`${base()}/key-results`)
        .send({ assignments: [{ pullRequestId: a, keyResultId: fx.a.krId }, { pullRequestId: b, keyResultId: null }] });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, data: { updated: 2 } });

      expect(await row(a)).toMatchObject({ key_result_id: fx.a.krId });
      expect((await row(a))!.sorted_at).not.toBeNull();
      expect(await row(b)).toMatchObject({ key_result_id: null });
      expect((await row(b))!.sorted_at).not.toBeNull();

      const list = (await request(app).get(base())).body.data as PullRequestList;
      expect(list.pullRequests.find((p) => p.id === a)).toMatchObject({ keyResultId: fx.a.krId, sorted: true });
      expect(list.pullRequests.find((p) => p.id === b)).toMatchObject({ keyResultId: null, sorted: true });

      const audit = await db
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.workspaceId, ws), eq(auditLogs.action, "github_pull_requests_sorted")));
      expect(audit.some((entry) => entry.userId === editorId)).toBe(true);
    });

    it("a viewer gets 403 and the pull request stays where it was", async () => {
      const id = await pr();
      const before = await row(id);
      as(viewerId);
      const res = await request(app)
        .put(`${base()}/key-results`)
        .send({ assignments: [{ pullRequestId: id, keyResultId: fx.a.krId }] });
      expect(res.status).toBe(403);
      expect(await row(id)).toEqual(before);
    });

    it("another workspace's pull request reads as missing and stays as it was", async () => {
      const victim = await pr({ workspaceId: ws });
      const before = await row(victim);
      // The fixture's user is an editor of both workspaces: a real member of B,
      // naming A's pull request and B's own Key Result through B's URL.
      as(fx.userId);
      const res = await request(app)
        .put(`${base(fx.b.workspaceId)}/key-results`)
        .send({ assignments: [{ pullRequestId: victim, keyResultId: fx.b.krId }] });
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ success: false, error: "Pull request or Key Result not found" });
      expect(await row(victim)).toEqual(before);

      // The same answer for an id nobody has.
      const missing = await request(app)
        .put(`${base(fx.b.workspaceId)}/key-results`)
        .send({ assignments: [{ pullRequestId: randomUUID(), keyResultId: null }] });
      expect(missing.status).toBe(404);
      expect(missing.body).toEqual(res.body);
    });

    it("another workspace's Key Result reads as missing, and nothing in the request is written", async () => {
      const mine = await pr();
      const alsoMine = await pr();
      const before = [await row(mine), await row(alsoMine)];
      const res = await request(app)
        .put(`${base()}/key-results`)
        .send({
          assignments: [
            { pullRequestId: mine, keyResultId: fx.a.krId }, // fine on its own
            { pullRequestId: alsoMine, keyResultId: fx.b.krId }, // not this workspace's
          ],
        });
      expect(res.status).toBe(404);
      expect([await row(mine), await row(alsoMine)]).toEqual(before);
    });

    it("refuses a body that is not a list of 1 to 200 assignments", async () => {
      const put = (body: unknown) => request(app).put(`${base()}/key-results`).send(body as object);
      expect((await put({})).status).toBe(400);
      expect((await put({ assignments: [] })).status).toBe(400);
      expect((await put({ assignments: [{ pullRequestId: "", keyResultId: null }] })).status).toBe(400);
      expect((await put({ assignments: [{ pullRequestId: "x" }] })).status).toBe(400);
      const tooMany = Array.from({ length: 201 }, () => ({ pullRequestId: randomUUID(), keyResultId: null }));
      expect((await put({ assignments: tooMany })).status).toBe(400);
    });
  });

  describe("ask Pace to sort", () => {
    it("returns a preview by list position and stores nothing", async () => {
      const checkout = await pr({ title: "Speed up checkout", headBranch: "feat/checkout" });
      const vague = await pr({ title: "Bump dependencies" });
      const placed = await pr({ title: "Already under a Key Result", keyResultId: fx.a.krId, sorted: true });
      const setAside = await pr({ title: "Set aside by a person", sorted: true });
      const stale = await pr({ title: "Merged long ago", state: "merged", mergedDaysAgo: 40, activeDaysAgo: 40 });
      const before = await Promise.all([checkout, vague, placed, setAside, stale].map(row));

      ai.create.mockImplementation(async (params: { messages: Array<{ content: string }> }) => {
        const prompt = params.messages[0].content;
        return answer([
          { pr: position(prompt, "P", "Speed up checkout"), kr: position(prompt, "K", "Checkout conversion"), evidence: "checkout", confidence: 0.92 },
          { pr: position(prompt, "P", "Bump dependencies"), kr: position(prompt, "K", "Checkout conversion"), evidence: "dependencies", confidence: 0.3 },
          { pr: 99, kr: 1, evidence: "checkout", confidence: 0.99 },
          { pr: 1, kr: 99, evidence: "checkout", confidence: 0.99 },
        ]);
      });

      const res = await request(app).post(`${base()}/suggest`);
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({
        asked: 2,
        unread: 0,
        suggestions: [{ pullRequestId: checkout, keyResultId: fx.a.krId, confidence: 0.92 }],
      });

      // Only the two nobody has sorted reach the model, with the live Key Result only.
      const prompt = promptOf();
      expect(prompt).toContain("Speed up checkout");
      expect(prompt).toContain("Bump dependencies");
      expect(prompt).not.toContain("Already under a Key Result");
      expect(prompt).not.toContain("Set aside by a person");
      expect(prompt).not.toContain("Merged long ago");
      expect(prompt).toContain("Checkout conversion reaches 4%");
      expect(prompt).not.toContain("A Key Result nobody has committed to");

      expect(await Promise.all([checkout, vague, placed, setAside, stale].map(row))).toEqual(before);
    });

    it("reads the newest 100 and says how many more wait for the next ask", async () => {
      await Promise.all(Array.from({ length: 102 }, () => pr()));
      ai.create.mockResolvedValue(answer([]));
      const res = await request(app).post(`${base()}/suggest`);
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ asked: 100, unread: 2, suggestions: [] });
    });

    it("asks the engine model, and the interface model once 80% of the budget is used", async () => {
      await pr();
      ai.create.mockResolvedValue(answer([]));
      await request(app).post(`${base()}/suggest`);
      const [{ budget }] = await db.select({ budget: workspaces.monthlyTokenBudget }).from(workspaces).where(eq(workspaces.id, ws));
      await db.update(workspaces).set({ monthlyTokenBudget: 1000, monthlyTokensUsed: 850 }).where(eq(workspaces.id, ws));
      try {
        await request(app).post(`${base()}/suggest`);
      } finally {
        await db.update(workspaces).set({ monthlyTokenBudget: budget, monthlyTokensUsed: 0 }).where(eq(workspaces.id, ws));
      }
      expect(ai.roles).toEqual(["engine", "interface"]);
    });

    it("asks nothing when every pull request is already sorted", async () => {
      await pr({ keyResultId: fx.a.krId, sorted: true });
      const res = await request(app).post(`${base()}/suggest`);
      expect(res.body.data).toEqual({ asked: 0, unread: 0, suggestions: [] });
      expect(ai.create).not.toHaveBeenCalled();
    });

    it("says so when no AI key is configured, without calling a model", async () => {
      await pr();
      ai.configured = false;
      const res = await request(app).post(`${base()}/suggest`);
      expect(res.status).toBe(503);
      expect(res.body.code).toBe("ai_not_configured");
      expect(ai.create).not.toHaveBeenCalled();
    });

    it("answers 429 when the workspace's token budget is used up", async () => {
      await pr();
      await db.update(workspaces).set({ monthlyTokensUsed: 2_000_000_000 }).where(eq(workspaces.id, ws));
      try {
        const res = await request(app).post(`${base()}/suggest`);
        expect(res.status).toBe(429);
        expect(ai.create).not.toHaveBeenCalled();
      } finally {
        await db.update(workspaces).set({ monthlyTokensUsed: 0 }).where(eq(workspaces.id, ws));
      }
    });

    it("returns status locked (402 TRIAL_ENDED) instead of budget (429) when the workspace is locked", async () => {
      await pr();
      const [orig] = await db
        .select({
          subscriptionTier: workspaces.subscriptionTier,
          trialEndsAt: workspaces.trialEndsAt,
          trialConverted: workspaces.trialConverted,
        })
        .from(workspaces)
        .where(eq(workspaces.id, ws));
      await db
        .update(workspaces)
        .set({ subscriptionTier: "pro", trialEndsAt: new Date(Date.now() - 60_000), trialConverted: false })
        .where(eq(workspaces.id, ws));
      try {
        const { suggestKeyResults } = await import("../lib/integrations/github-app/pull-requests");
        expect(await suggestKeyResults(ws, editorId)).toEqual({ status: "locked" });
        const res = await request(app).post(`${base()}/suggest`);
        expect(res.status).toBe(402);
        expect(res.body.code).toBe("TRIAL_ENDED");
        expect(ai.create).not.toHaveBeenCalled();
      } finally {
        await db.update(workspaces).set(orig).where(eq(workspaces.id, ws));
      }
    });

    it("answers 503 when the model fails", async () => {
      await pr();
      ai.create.mockRejectedValue(new Error("provider down"));
      const res = await request(app).post(`${base()}/suggest`);
      expect(res.status).toBe(503);
      expect(res.body.code).toBe("ai_unavailable");
    });

    it("trusts nothing in an answer that was cut off", async () => {
      await pr({ title: "Speed up checkout" });
      ai.create.mockResolvedValue(answer([{ pr: 1, kr: 1, evidence: "pull request", confidence: 0.9 }], "max_tokens"));
      const res = await request(app).post(`${base()}/suggest`);
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ asked: 1, unread: 0, suggestions: [] });
    });

    it("a viewer gets 403 and no model is called", async () => {
      await pr();
      as(viewerId);
      const res = await request(app).post(`${base()}/suggest`);
      expect(res.status).toBe(403);
      expect(ai.create).not.toHaveBeenCalled();
    });
  });
});
