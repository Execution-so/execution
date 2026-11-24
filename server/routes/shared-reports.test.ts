/**
 * Share links to pull requests by Key Result, through the routes and against
 * the real DB (spec 2026-11-11-the-bridge). REAL requireWorkspace and
 * requireEditor, so a caller's role comes from workspace_members; only
 * requireAuth is stubbed. Every refusal also asserts the row it was aimed at.
 *
 * Contract: an editor freezes the list and gets a token once; the token alone
 * opens that frozen report, with no sign in, until it expires or is revoked;
 * the report names no person and shows one workspace; the database holds the
 * token's hash and nothing that opens a link.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import request from "supertest";
import { createHash, randomUUID } from "crypto";

vi.mock("../lib/dashboard/__mocks__/db-stub", () => import("../../server/db"));

const authState = { userId: "", fullName: "Dana Engineer", email: "dana.private@test.local" };
vi.mock("../middleware/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../middleware/auth")>();
  return {
    ...actual,
    requireAuth: (req: any, _res: any, next: any) => {
      req.user = { id: authState.userId, fullName: authState.fullName, email: authState.email };
      next();
    },
  };
});

import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../__test-helpers/workspace-fixture";
import { db, pool } from "../../server/db";
import {
  auditLogs,
  githubPullRequests,
  keyResults,
  objectives,
  plans,
  sharedReports,
  users,
  workspaceMembers,
  workspaces,
} from "@shared/schema";
import { and, eq, inArray } from "drizzle-orm";
import { SHARE_DAYS, SHARE_MAX_LIVE, type SharedReport, type SharedReportLink } from "@shared/shared-report";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 90_000 });

const DAY = 24 * 60 * 60 * 1000;
let fx: TwoWorkspaceFixture;
let app: express.Express;
let A: string;
let B: string;
const editorId = randomUUID();
const viewerId = randomUUID();
let quietKrId: string;
let draftKrId: string;
let nextNumber = 1;

const as = (userId: string, fullName = "Dana Engineer") => {
  authState.userId = userId;
  authState.fullName = fullName;
};
const shares = (w = A) => `/api/workspaces/${w}/github/pull-requests/shares`;
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

async function pr(f: {
  workspaceId?: string;
  title: string;
  state?: "open" | "merged";
  keyResultId?: string;
  sorted?: boolean;
}): Promise<{ id: string; number: number }> {
  const number = nextNumber++;
  const [row] = await db
    .insert(githubPullRequests)
    .values({
      workspaceId: f.workspaceId ?? A,
      repoFullName: "acme/app",
      number,
      title: f.title,
      authorLogin: "dana-login",
      headBranch: "feat/secret-branch",
      state: f.state ?? "open",
      openedAt: new Date(Date.now() - 2 * DAY),
      mergedAt: f.state === "merged" ? new Date(Date.now() - DAY) : null,
      lastActivityAt: new Date(Date.now() - DAY),
      keyResultId: f.keyResultId ?? null,
      sortedAt: f.sorted || f.keyResultId ? new Date() : null,
    })
    .returning({ id: githubPullRequests.id });
  return { id: row.id, number };
}

/** A link's row, put there directly: for the cases a route cannot reach (an old link, twenty links). */
async function linkRow(workspaceId: string, expiresAt: Date, token = randomUUID()): Promise<{ id: string; token: string }> {
  const [row] = await db
    .insert(sharedReports)
    .values({
      workspaceId,
      createdByUserId: fx.userId,
      tokenHash: sha256(token),
      report: { sharedBy: "Earlier Person", keyResults: [], unlinked: [] },
      expiresAt,
    })
    .returning({ id: sharedReports.id });
  return { id: row.id, token };
}

const rowsOf = async (workspaceId: string) =>
  (await pool.query(`SELECT id FROM shared_reports WHERE workspace_id = $1`, [workspaceId])).rows.map((r) => r.id as string);

const make = async (w = A) => {
  const res = await request(app).post(shares(w));
  expect(res.status).toBe(201);
  return res.body.data as SharedReportLink & { token: string };
};
const read = (body: unknown) => request(app).post("/api/shared-reports/read").send(body as object);
const open = async (token: string) => {
  const res = await read({ token });
  expect(res.status).toBe(200);
  return res.body.data as SharedReport;
};

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  A = fx.a.workspaceId;
  B = fx.b.workspaceId;
  await db.insert(users).values(
    [editorId, viewerId].map((id) => ({ id, email: `share-${id}@test.local`, fullName: "T", passwordHash: "x" })),
  );
  await db.insert(workspaceMembers).values([
    { workspaceId: A, userId: editorId, role: "editor" },
    { workspaceId: A, userId: viewerId, role: "viewer" },
  ]);
  await db.update(workspaces).set({ name: "Acme" }).where(eq(workspaces.id, A));
  // The fixture's plans are drafts. Make each workspace's plan live.
  await db.update(plans).set({ status: "active", name: "Live plan" }).where(inArray(plans.id, [fx.a.planId, fx.b.planId]));
  await db
    .update(keyResults)
    .set({ title: "Checkout conversion reaches 4%", status: "at_risk", orderIndex: 0 })
    .where(eq(keyResults.id, fx.a.krId));
  await db.update(keyResults).set({ title: "B secret goal" }).where(eq(keyResults.id, fx.b.krId));
  const [quiet] = await db
    .insert(keyResults)
    .values({ objectiveId: fx.a.objectiveId, title: "Activation rate", status: "on_track", ownerId: fx.userId, orderIndex: 1 })
    .returning({ id: keyResults.id });
  quietKrId = quiet.id;
  // A second plan in A, still a draft.
  const [draftPlan] = await db
    .insert(plans)
    .values({
      workspaceId: A,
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
    .values({ objectiveId: draftObjective.id, title: "A goal nobody has committed to", ownerId: fx.userId })
    .returning({ id: keyResults.id });
  draftKrId = draftKr.id;

  app = express();
  app.use(express.json());
  app.use("/api/workspaces/:workspaceId/github", (await import("./github-app")).default);
  app.use("/api/shared-reports", (await import("./shared-reports")).default);
});

afterAll(async () => {
  const ids = [editorId, viewerId];
  await db.delete(auditLogs).where(inArray(auditLogs.userId, [...ids, fx.userId, fx.outsiderUserId]));
  await fx.cleanup(); // cascades pull requests, share links, plans and members
  await db.delete(users).where(inArray(users.id, ids));
});

let linkedNumber: number;
beforeEach(async () => {
  await db.delete(sharedReports).where(inArray(sharedReports.workspaceId, [A, B]));
  await db.delete(githubPullRequests).where(inArray(githubPullRequests.workspaceId, [A, B]));
  linkedNumber = (await pr({ title: "Speed up checkout", state: "merged", keyResultId: fx.a.krId })).number;
  await pr({ title: "Bump dependencies", sorted: true });
  await pr({ title: "Fix a flaky test" });
  await pr({ workspaceId: B, title: "B secret pull request", keyResultId: fx.b.krId });
  as(editorId);
});

describe("making a link", () => {
  // fails_when=the token opens something other than the list as the editor saw it
  it("an editor gets a token, and the token opens the list as it stands", async () => {
    const before = Date.now();
    const made = await make();
    expect(made.token.length).toBeGreaterThanOrEqual(40);
    expect(made.sharedBy).toBe("Dana Engineer");
    const ends = new Date(made.expiresAt).getTime();
    expect(ends).toBeGreaterThanOrEqual(before + SHARE_DAYS * DAY - 1000);
    expect(ends).toBeLessThanOrEqual(Date.now() + SHARE_DAYS * DAY + 1000);

    const report = await open(made.token);
    expect(report).toMatchObject({ workspaceName: "Acme", sharedBy: "Dana Engineer", windowDays: 30, total: 3 });
    expect(report.expiresAt).toBe(made.expiresAt);
    expect(report.keyResults).toEqual([
      {
        title: "Checkout conversion reaches 4%",
        planName: "Live plan",
        status: "at_risk",
        pullRequests: [{ repo: "acme/app", number: linkedNumber, title: "Speed up checkout", state: "merged" }],
      },
      { title: "Activation rate", planName: "Live plan", status: "on_track", pullRequests: [] },
    ]);
    expect(report.unlinked.map((p) => p.title).sort()).toEqual(["Bump dependencies", "Fix a flaky test"]);
    expect(report.unlinked.every((p) => p.state === "open")).toBe(true);
  });

  // fails_when=a public page carries a login, a branch, an address or an id that works elsewhere
  it("leaves the people and the ids out of the report", async () => {
    const text = JSON.stringify(await open((await make()).token));
    for (const kept of ["dana-login", "feat/secret-branch", authState.email, editorId, A, fx.a.krId, fx.a.planId]) {
      expect(text).not.toContain(kept);
    }
  });

  it("names a person with no name as a teammate, not by their address", async () => {
    as(editorId, "");
    const made = await make();
    expect(made.sharedBy).toBe("A teammate");
    expect(JSON.stringify(await open(made.token))).not.toContain(authState.email);
  });

  // fails_when=a copy of the table is enough to open a link
  it("stores the token's hash and nothing that opens the link", async () => {
    const made = await make();
    const { rows } = await pool.query(`SELECT token_hash, row_to_json(s)::text AS whole FROM shared_reports s WHERE id = $1`, [made.id]);
    expect(rows[0].token_hash).toBe(sha256(made.token));
    expect(rows[0].whole).not.toContain(made.token);
  });

  // fails_when=the link shows today's workspace, not the day it was made
  it("is a snapshot: later changes do not reach it", async () => {
    const made = await make();
    const first = await open(made.token);
    await db.update(githubPullRequests).set({ title: "Renamed since" }).where(eq(githubPullRequests.workspaceId, A));
    await pr({ title: "Opened since" });
    await db.update(keyResults).set({ status: "behind" }).where(eq(keyResults.id, fx.a.krId));
    expect(await open(made.token)).toEqual(first);
    // The change is real: a new link sees it.
    const later = await open((await make()).token);
    expect(later.total).toBe(4);
    expect(later.keyResults[0].status).toBe("behind");
    await db.update(keyResults).set({ status: "at_risk" }).where(eq(keyResults.id, fx.a.krId));
  });

  it("shows this workspace and no other", async () => {
    const text = JSON.stringify(await open((await make()).token));
    expect(text).not.toContain("B secret");
    // And B's own link shows B's.
    as(fx.userId);
    expect(JSON.stringify(await open((await make(B)).token))).toContain("B secret pull request");
  });

  it("lists a draft plan's Key Result only once a pull request sits under it", async () => {
    expect(JSON.stringify(await open((await make()).token))).not.toContain("A goal nobody has committed to");
    await pr({ title: "Early work", keyResultId: draftKrId });
    const report = await open((await make()).token);
    expect(report.keyResults.find((kr) => kr.title === "A goal nobody has committed to")?.pullRequests.map((p) => p.title)).toEqual([
      "Early work",
    ]);
  });

  it("logs who made it", async () => {
    const made = await make();
    const logged = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.action, "report_shared"), eq(auditLogs.entityId, made.id)));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ workspaceId: A, userId: editorId, entityType: "shared_report" });
  });

  // fails_when=someone who can only read, or who is not in the workspace, publishes it
  it("refuses a viewer and an outsider, and makes nothing", async () => {
    as(viewerId);
    expect((await request(app).post(shares())).status).toBe(403);
    as(fx.outsiderUserId);
    expect((await request(app).post(shares())).status).toBe(403);
    expect(await rowsOf(A)).toEqual([]);
  });
});

describe("reading a link", () => {
  // fails_when=an answer tells a guesser which tokens once existed
  it("gives one answer to every token that opens nothing", async () => {
    const expired = await linkRow(A, new Date(Date.now() - 1000));
    const revoked = await make();
    expect((await request(app).delete(`${shares()}/${revoked.id}`)).status).toBe(200);

    const answers = await Promise.all([
      read({ token: randomUUID() + randomUUID() }),
      read({ token: "short" }),
      read({ token: 12345678901234567890 }),
      read({}),
      read({ token: expired.token }),
      read({ token: revoked.token }),
    ]);
    for (const res of answers) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual(answers[0].body);
    }
    expect(answers[0].body.data).toBeUndefined();
  });

  it("opens until the moment it expires", async () => {
    const live = await linkRow(A, new Date(Date.now() + 60_000));
    expect((await read({ token: live.token })).status).toBe(200);
    await db.update(sharedReports).set({ expiresAt: new Date(Date.now() - 1) }).where(eq(sharedReports.id, live.id));
    expect((await read({ token: live.token })).status).toBe(404);
  });

  it("needs no sign in, and is never cached or indexed", async () => {
    const made = await make();
    as("");
    for (const res of [await read({ token: made.token }), await read({ token: randomUUID() + randomUUID() })]) {
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.headers["x-robots-tag"]).toContain("noindex");
    }
    expect((await read({ token: made.token })).status).toBe(200);
  });
});

describe("listing and revoking", () => {
  it("lists the live links, newest first, with nothing that opens one", async () => {
    await linkRow(A, new Date(Date.now() - 1000)); // expired
    await linkRow(B, new Date(Date.now() + DAY)); // someone else's
    const first = await make();
    as(editorId, "Second Person");
    const second = await make();
    // Past its date and not swept yet (making a link is what sweeps): not listed either.
    const lapsed = await make();
    await db.update(sharedReports).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sharedReports.id, lapsed.id));

    const res = await request(app).get(shares());
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      { id: second.id, sharedBy: "Second Person", createdAt: second.createdAt, expiresAt: second.expiresAt },
      { id: first.id, sharedBy: "Dana Engineer", createdAt: first.createdAt, expiresAt: first.expiresAt },
    ]);
    expect(JSON.stringify(res.body)).not.toContain(first.token);
    expect(JSON.stringify(res.body)).not.toContain(sha256(first.token));
  });

  it("does not list for a viewer", async () => {
    await make();
    as(viewerId);
    const res = await request(app).get(shares());
    expect(res.status).toBe(403);
    expect(res.body.data).toBeUndefined();
  });

  // fails_when=a revoked link still opens, or its report stays in the database
  it("revoking deletes the row, and the token opens nothing from then on", async () => {
    const made = await make();
    const kept = await make();
    expect((await request(app).delete(`${shares()}/${made.id}`)).status).toBe(200);
    expect(await rowsOf(A)).toEqual([kept.id]);
    expect((await read({ token: made.token })).status).toBe(404);
    expect((await read({ token: kept.token })).status).toBe(200);
    // Gone is gone: a second revoke finds nothing.
    expect((await request(app).delete(`${shares()}/${made.id}`)).status).toBe(404);
    const logged = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.action, "report_share_revoked"), eq(auditLogs.entityId, made.id)));
    expect(logged).toHaveLength(1);
    expect(logged[0].userId).toBe(editorId);
  });

  it("a viewer cannot revoke", async () => {
    const made = await make();
    as(viewerId);
    expect((await request(app).delete(`${shares()}/${made.id}`)).status).toBe(403);
    expect(await rowsOf(A)).toEqual([made.id]);
  });

  // fails_when=an editor of one workspace can end, or learn of, another workspace's link
  it("cannot reach another workspace's link", async () => {
    const theirs = await linkRow(B, new Date(Date.now() + DAY));
    // Through its own workspace's address: the same answer as a link that does not exist.
    const viaOwn = await request(app).delete(`${shares()}/${theirs.id}`);
    const missing = await request(app).delete(`${shares()}/${randomUUID()}`);
    expect(viaOwn.status).toBe(404);
    expect(viaOwn.body).toEqual(missing.body);
    // Through B's address: not a member.
    expect((await request(app).delete(`${shares(B)}/${theirs.id}`)).status).toBe(403);
    expect((await request(app).get(shares(B))).status).toBe(403);
    expect(await rowsOf(B)).toEqual([theirs.id]);
    expect((await read({ token: theirs.token })).status).toBe(200);
  });

  it("holds twenty live links for a workspace, and clears expired rows as it goes", async () => {
    for (let i = 0; i < SHARE_MAX_LIVE; i++) await linkRow(A, new Date(Date.now() + DAY));
    const old = await linkRow(B, new Date(Date.now() - 1000));

    const full = await request(app).post(shares());
    expect(full.status).toBe(409);
    expect(full.body.code).toBe("share_limit");
    expect(await rowsOf(A)).toHaveLength(SHARE_MAX_LIVE);
    // Making a link sweeps out every workspace's expired rows.
    expect(await rowsOf(B)).not.toContain(old.id);

    // One of the twenty runs out: there is room again, and its row is gone.
    const [first] = await rowsOf(A);
    await db.update(sharedReports).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sharedReports.id, first));
    const made = await make();
    const now = await rowsOf(A);
    expect(now).toHaveLength(SHARE_MAX_LIVE);
    expect(now).toContain(made.id);
    expect(now).not.toContain(first);
    // B is not counted against A.
    as(fx.userId);
    await make(B);
  });
});

// Last in the file: it uses up the address's allowance for the public read.
describe("the public read's limit", () => {
  it("answers 429 once one address has asked sixty times in the window", async () => {
    let limited = 0;
    for (let i = 0; i < 70; i++) {
      if ((await read({ token: "x" })).status === 429) limited++;
    }
    expect(limited).toBeGreaterThan(0);
    expect(limited).toBeLessThanOrEqual(70);
    expect((await read({ token: "x" })).status).toBe(429);
  });
});
