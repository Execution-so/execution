/**
 * The goal owner invite, through the routes and against the real DB (spec
 * 2026-11-11-the-bridge). REAL requireWorkspace and requireAdmin, so a
 * caller's role comes from workspace_members; only requireAuth and the mail
 * transport are stubbed. Every refusal also asserts the row it was aimed at.
 *
 * Contract: an invitation can name Key Results of its own workspace; it is
 * then worded in the sender's name with replies going to them; whoever joins
 * by it takes over each named Key Result whose owner has not changed since.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import request from "supertest";
import { randomUUID } from "crypto";

// server/lib/auth validates JWT_SECRET when it loads.
vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
});

vi.mock("../lib/dashboard/__mocks__/db-stub", () => import("../../server/db"));

const mail = vi.hoisted(() => ({ send: vi.fn(async (..._args: unknown[]) => null) }));
vi.mock("../lib/email", () => ({ sendEmail: mail.send, isEmailConfigured: () => true }));

const authState = { userId: "", fullName: "", email: "" };
vi.mock("../middleware/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../middleware/auth")>();
  return {
    ...actual,
    requireAuth: (req: any, _res: any, next: any) => {
      req.user = { ...authState, id: authState.userId };
      next();
    },
  };
});

import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../__test-helpers/workspace-fixture";
import { db, pool } from "../../server/db";
import { auditLogs, keyResults, userInvitations, users, workspaceMembers, workspaces } from "@shared/schema";
import { and, eq, inArray, like } from "drizzle-orm";
import { BRAND } from "@shared/brand";
import { goalOwnerInviteSubject } from "../lib/email-templates";
import { mergeOwned } from "../lib/goal-owner-invite";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 90_000 });

let fx: TwoWorkspaceFixture;
let app: express.Express;
let A: string;
const run = randomUUID().slice(0, 8);
const person = (name: string, fullName: string) => ({ id: randomUUID(), fullName, email: `${name}-${run}@goal.test.local` });
const ada = person("ada", "Ada Engineer"); // an admin, and the owner of the Key Results below
const ben = person("ben", "Ben Admin"); // a second admin
const eve = person("eve", "Eve Editor");
const existing = person("existing", "Lee Already"); // has an account, is in no workspace
let kr1: string;
let kr2: string;
/** A fresh address for each invitation, so no test meets another's pending row. */
const leader = () => `leader-${randomUUID().slice(0, 8)}-${run}@goal.test.local`;

const as = (who: { id: string; fullName: string; email: string }) => {
  authState.userId = who.id;
  authState.fullName = who.fullName;
  authState.email = who.email;
};
const invite = (body: object) => request(app).post(`/api/workspaces/${A}/members/invite`).send(body);
const invitationFor = async (email: string) =>
  (await db.select().from(userInvitations).where(and(eq(userInvitations.workspaceId, A), eq(userInvitations.email, email))))[0];
const ownerOf = async (id: string) =>
  (await pool.query(`SELECT owner_id FROM key_results WHERE id = $1`, [id])).rows[0]?.owner_id as string | undefined;
/** The one mail sent since the last reset: who to, the subject, the body, the options. */
const sent = async () => {
  expect(mail.send).toHaveBeenCalledTimes(1);
  const [to, subject, html, options] = mail.send.mock.calls[0] as [string, string, Promise<string>, { replyTo?: string; link?: string }];
  // React puts an empty comment between two pieces of text; a reader never sees it.
  return { to, subject, html: (await html).replace(/<!-- -->/g, ""), options };
};

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  A = fx.a.workspaceId;
  await db.insert(users).values([ada, ben, eve, existing].map((p) => ({ ...p, passwordHash: "x" })));
  await db.insert(workspaceMembers).values([
    { workspaceId: A, userId: ada.id, role: "admin" },
    { workspaceId: A, userId: ben.id, role: "admin" },
    { workspaceId: A, userId: eve.id, role: "editor" },
  ]);
  await db.update(workspaces).set({ name: "Acme" }).where(eq(workspaces.id, A));
  kr1 = fx.a.krId;
  await db.update(keyResults).set({ title: "Trial to paid conversion", ownerId: ada.id }).where(eq(keyResults.id, kr1));
  const [second] = await db
    .insert(keyResults)
    .values({ objectiveId: fx.a.objectiveId, title: "Activation rate", ownerId: ada.id })
    .returning({ id: keyResults.id });
  kr2 = second.id;

  app = express();
  app.use(express.json());
  app.use("/api/workspaces", (await import("./workspaces")).default);
});

afterAll(async () => {
  await db.delete(auditLogs).where(inArray(auditLogs.workspaceId, [fx.a.workspaceId, fx.b.workspaceId]));
  await fx.cleanup(); // cascades Key Results, invitations and members
  await db.delete(users).where(like(users.email, `%-${run}@goal.test.local`));
});

beforeEach(async () => {
  mail.send.mockClear();
  await db.update(keyResults).set({ ownerId: ada.id }).where(inArray(keyResults.id, [kr1, kr2]));
  as(ada);
});

describe("sending a goal owner invite", () => {
  // fails_when=the invitation forgets what it named, or the mail does not come from the sender
  it("remembers the Key Result and its owner, and goes out in the sender's name", async () => {
    const email = leader();
    const res = await invite({ email, keyResultIds: [kr1] });
    expect(res.status).toBe(201);

    const row = await invitationFor(email);
    expect(row.ownedKeyResults).toEqual([{ keyResultId: kr1, ownerId: ada.id }]);
    expect(row.role).toBe("editor");

    const { to, subject, html, options } = await sent();
    expect(to).toBe(email);
    expect(subject).toBe(`Ada Engineer named you the owner of "Trial to paid conversion" on ${BRAND.name}`);
    expect(options.replyTo).toBe(ada.email);
    expect(options.link).toContain(`/invitations/${row.invitationToken}`);
    expect(html).toContain("Ada Engineer named you the owner of a goal");
    expect(html).toContain("Trial to paid conversion");
    expect(html).toContain("Acme");
    expect(html).toContain(`/invitations/${row.invitationToken}`);
    // Outside the app the word is "goal".
    expect(html).not.toMatch(/OKR|Key Result/);

    const [logged] = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.workspaceId, A), eq(auditLogs.action, "user_invited"), eq(auditLogs.userId, ada.id)));
    expect(logged.metadata).toMatchObject({ email, keyResultIds: [kr1] });
  });

  it("counts the goals when there are several, and lists each", async () => {
    const email = leader();
    expect((await invite({ email, keyResultIds: [kr1, kr2, kr1] })).status).toBe(201);
    expect((await invitationFor(email)).ownedKeyResults).toEqual([
      { keyResultId: kr1, ownerId: ada.id },
      { keyResultId: kr2, ownerId: ada.id },
    ]);
    const { subject, html } = await sent();
    expect(subject).toBe(`Ada Engineer named you the owner of 2 goals on ${BRAND.name}`);
    expect(html).toContain("Trial to paid conversion");
    expect(html).toContain("Activation rate");
  });

  it("leaves a plain invite as it was: its own wording, no reply address, no Key Result", async () => {
    const email = leader();
    expect((await invite({ email })).status).toBe(201);
    expect((await invitationFor(email)).ownedKeyResults).toBeNull();
    const { subject, options } = await sent();
    expect(subject).toBe(`You're invited to join Acme on ${BRAND.name}`);
    expect(options.replyTo).toBeUndefined();
  });

  // fails_when=an id from another workspace is stored, mailed, or answered differently from a made-up one
  it("reads another workspace's Key Result as missing: nothing stored, nothing sent", async () => {
    const email = leader();
    const theirs = await invite({ email, keyResultIds: [kr1, fx.b.krId] });
    const madeUp = await invite({ email, keyResultIds: [randomUUID()] });
    expect(theirs.status).toBe(404);
    expect(theirs.body).toEqual(madeUp.body);
    expect(await invitationFor(email)).toBeUndefined();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it("takes one to ten Key Results", async () => {
    const email = leader();
    expect((await invite({ email, keyResultIds: [] })).status).toBe(400);
    expect((await invite({ email, keyResultIds: Array.from({ length: 11 }, () => randomUUID()) })).status).toBe(400);
    expect(await invitationFor(email)).toBeUndefined();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it("is an admin's to send, like any invitation", async () => {
    as(eve);
    const email = leader();
    expect((await invite({ email, keyResultIds: [kr1] })).status).toBe(403);
    expect(await invitationFor(email)).toBeUndefined();
    expect(mail.send).not.toHaveBeenCalled();
  });

  // fails_when=naming a Key Result downgrades, strips or forgets an invitation that is already out
  it("adds to an invitation that is already out", async () => {
    const email = leader();
    const teams = [{ teamId: fx.a.teamId, role: "lead" }];
    expect((await invite({ email, role: "viewer", teamAssignments: teams })).status).toBe(201);
    const first = await invitationFor(email);

    expect((await invite({ email, keyResultIds: [kr1] })).status).toBe(200);
    let row = await invitationFor(email);
    expect(row.role).toBe("viewer");
    expect(JSON.parse(row.teamAssignments!)).toEqual(teams);
    expect(row.ownedKeyResults).toEqual([{ keyResultId: kr1, ownerId: ada.id }]);
    expect(row.invitationToken).not.toBe(first.invitationToken);
    // The log says what the resend named, and the role it went out with.
    const resent = (await db.select().from(auditLogs).where(and(eq(auditLogs.workspaceId, A), eq(auditLogs.action, "user_invited"))))
      .map((entry) => entry.metadata as Record<string, unknown>)
      .filter((meta) => meta.email === email && meta.resent === true);
    expect(resent).toEqual([expect.objectContaining({ role: "viewer", keyResultIds: [kr1] })]);

    // A second admin names another one. The first stays, with the owner it had.
    await db.update(keyResults).set({ ownerId: ben.id }).where(eq(keyResults.id, kr2));
    as(ben);
    mail.send.mockClear();
    expect((await invite({ email, keyResultIds: [kr2] })).status).toBe(200);
    row = await invitationFor(email);
    expect(row.ownedKeyResults).toEqual([
      { keyResultId: kr1, ownerId: ada.id },
      { keyResultId: kr2, ownerId: ben.id },
    ]);
    expect((await sent()).subject).toContain("Ben Admin named you the owner of");

    // A plain resend changes the role as it always did, and keeps what was named.
    expect((await invite({ email, role: "editor" })).status).toBe(200);
    row = await invitationFor(email);
    expect(row.role).toBe("editor");
    expect(row.ownedKeyResults).toHaveLength(2);
  });
});

describe("the invitation page", () => {
  it("is told which goals the reader was named the owner of", async () => {
    const email = leader();
    await invite({ email, keyResultIds: [kr2, kr1] });
    const named = await request(app).get(`/api/workspaces/invitations/${(await invitationFor(email)).invitationToken}`);
    expect(named.status).toBe(200);
    expect(named.body.data.goals).toEqual(["Activation rate", "Trial to paid conversion"]);

    const plain = leader();
    await invite({ email: plain });
    const bare = await request(app).get(`/api/workspaces/invitations/${(await invitationFor(plain)).invitationToken}`);
    expect(bare.body.data.goals).toEqual([]);
  });
});

describe("joining by a goal owner invite", () => {
  const join = async (email: string) => {
    const res = await request(app)
      .post(`/api/workspaces/invitations/${(await invitationFor(email)).invitationToken}/join`)
      .send({ fullName: "Lena Leader", password: "long-enough-password" });
    expect(res.status).toBe(200);
    return res.body.data.user.id as string;
  };

  // fails_when=the person who joins does not get the goal they were invited to own
  it("makes a new account the owner of what the invite named, and of nothing else", async () => {
    const email = leader();
    await invite({ email, keyResultIds: [kr1] });
    const joined = await join(email);
    expect(await ownerOf(kr1)).toBe(joined);
    expect(await ownerOf(kr2)).toBe(ada.id);
    expect((await invitationFor(email)).acceptedAt).not.toBeNull();
  });

  it("does the same for someone who already has an account", async () => {
    await invite({ email: existing.email, keyResultIds: [kr2] });
    const token = (await invitationFor(existing.email)).invitationToken;
    as(existing);
    const res = await request(app).post(`/api/workspaces/invitations/${token}/accept`);
    expect(res.status).toBe(200);
    expect(await ownerOf(kr2)).toBe(existing.id);
    expect(await ownerOf(kr1)).toBe(ada.id);
  });

  // fails_when=a join takes a goal that was given to someone else after the invite went out
  it("leaves a Key Result that changed hands since, and is not stopped by one that is gone", async () => {
    const [gone] = await db
      .insert(keyResults)
      .values({ objectiveId: fx.a.objectiveId, title: "Dropped since", ownerId: ada.id })
      .returning({ id: keyResults.id });
    const email = leader();
    await invite({ email, keyResultIds: [kr1, gone.id, kr2] });
    const { invitationToken } = await invitationFor(email);
    const page = () => request(app).get(`/api/workspaces/invitations/${invitationToken}`);
    expect((await page()).body.data.goals).toEqual(["Trial to paid conversion", "Dropped since", "Activation rate"]);

    await db.update(keyResults).set({ ownerId: eve.id }).where(eq(keyResults.id, kr1));
    await db.delete(keyResults).where(eq(keyResults.id, gone.id));
    // The invitation page promises only what joining will hand over.
    expect((await page()).body.data.goals).toEqual(["Activation rate"]);

    const joined = await join(email);
    expect(await ownerOf(kr1)).toBe(eve.id);
    expect(await ownerOf(kr2)).toBe(joined);
  });

  // fails_when=an invitation row is enough to take a Key Result in another workspace
  it("never hands over a Key Result outside the invitation's workspace", async () => {
    const email = leader();
    const before = await ownerOf(fx.b.krId);
    await db.insert(userInvitations).values({
      workspaceId: A,
      email,
      role: "editor",
      invitedByUserId: ada.id,
      invitationToken: randomUUID() + randomUUID(),
      ownedKeyResults: [{ keyResultId: fx.b.krId, ownerId: before! }],
      expiresAt: new Date(Date.now() + 60_000),
    });
    await join(email);
    expect(await ownerOf(fx.b.krId)).toBe(before);
  });
});

describe("the subject line", () => {
  it("quotes one goal, on one line, and cuts a long one", () => {
    expect(goalOwnerInviteSubject("Ada", ["Grow\n  revenue\tfast"])).toBe(`Ada named you the owner of "Grow revenue fast" on ${BRAND.name}`);
    const long = goalOwnerInviteSubject("Ada", ["x".repeat(200)]);
    expect(long).toContain(`"${"x".repeat(80)}"`);
    expect(long).not.toContain("x".repeat(81));
    expect(goalOwnerInviteSubject("Ada\r\nBcc: someone@else.test", ["A goal"])).not.toMatch(/[\r\n]/);
  });
});

describe("what a second invite adds to the first", () => {
  it("keeps earlier entries, and the newer one wins for a Key Result named twice", () => {
    const earlier = [
      { keyResultId: "a", ownerId: "old" },
      { keyResultId: "b", ownerId: "old" },
    ];
    expect(mergeOwned(earlier, [{ keyResultId: "a", ownerId: "new" }])).toEqual([
      { keyResultId: "b", ownerId: "old" },
      { keyResultId: "a", ownerId: "new" },
    ]);
    expect(mergeOwned(earlier, [])).toEqual(earlier);
    expect(mergeOwned(null, [])).toBeNull();
  });
});
