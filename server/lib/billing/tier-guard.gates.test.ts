/**
 * One real-database check per tier gate.
 *
 * The app below mounts the routers under test the way server/routes.ts does,
 * and the paid ones through the edition seam, with the real requireWorkspace
 * and the real guards. Only requireAuth is replaced, to pick the caller. The
 * tier a gate opens at is read from the matrix, so a packaging change moves
 * these tests with it: what they pin is that each route asks for its feature.
 *
 * Paid routes exist in the Cloud edition only. In the public copy those rows
 * are skipped, and the free routes' gates run against the same matrix.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import request from "supertest";
import { randomUUID } from "crypto";
import { and, eq } from "drizzle-orm";

vi.mock("../dashboard/__mocks__/db-stub", () => import("../../db"));
// Tier gate tests on free, the self-host column: on Cloud free is locked
// (decision 0016), which has its own tests, so the lock is off here.
vi.mock("./trial-manager", async (orig) => ({ ...(await orig<typeof import("./trial-manager")>()), isWorkspaceLocked: () => false }));

const authState = { userId: "" };
vi.mock("../../middleware/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../middleware/auth")>();
  return {
    ...actual,
    requireAuth: (req: any, _res: any, next: any) => {
      req.user = { id: authState.userId };
      next();
    },
  };
});

// A spy in place of the document reader, to see whether Pace's context asks for documents.
const documentContext = vi.hoisted(() => vi.fn(async () => ({ companyInsights: "", teamInsights: "", recentUploads: "" })));
vi.mock("../documents/document-context-builder", () => ({ buildDocumentContext: documentContext }));

import { db } from "../../db";
import { keyResults, krRelationships, objectives, plans, teams, workspaceMembers } from "@shared/schema";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../../__test-helpers/workspace-fixture";
import { isCloud } from "../../test-support/edition";
import { findOrCreateTeamByName, getUserWorkspaces } from "../../storage";
import { keyResultsSpanPlans } from "../../storage-scoped";
import { setWorkspaceTier } from "./trial-manager";
import { getTierConfig, tiersWithFeature, type SubscriptionTier, type TierFeature } from "./tier-config";
import { canAddTeam, getWorkspaceTier, workspacesWithFeature } from "./tier-guard";

const ORDER: SubscriptionTier[] = ["free", "pro", "pro_plus", "enterprise"];
/** The lowest tier with the feature, and the tier just below it (undefined when every tier has it). */
function edge(feature: TierFeature) {
  const open = tiersWithFeature(feature)[0];
  return { open, closed: ORDER[ORDER.indexOf(open) - 1] as SubscriptionTier | undefined };
}

let fx: TwoWorkspaceFixture;
let A: string;
let app: express.Express;
let sameplanKrId: string; // a second Key Result in A's first plan
let otherPlanKrId: string; // a Key Result in A's second plan

const ws = (path: string) => `/api/workspaces/${A}${path}`;
const send = (method: "get" | "post", path: string, body?: object) =>
  method === "get" ? request(app).get(ws(path)) : request(app).post(ws(path)).send(body ?? {});

beforeAll(async () => {
  process.env.STREAM_TOKEN_SECRET ??= "test-secret-at-least-32-chars-long-12345678";
  process.env.SESSION_SECRET ??= "test-secret-at-least-32-chars-long-12345678";
  fx = await seedTwoWorkspaces();
  A = fx.a.workspaceId;
  authState.userId = fx.userId;
  // As in a real workspace, whose first team is the default one.
  await db.update(teams).set({ isDefault: true }).where(eq(teams.id, fx.a.teamId));
  // Team and connector routes are admin-only; the fixture member is an editor.
  await db
    .update(workspaceMembers)
    .set({ role: "owner" })
    .where(and(eq(workspaceMembers.workspaceId, A), eq(workspaceMembers.userId, fx.userId)));

  const [kr] = await db
    .insert(keyResults)
    .values({ objectiveId: fx.a.objectiveId, title: "Second KR", ownerId: fx.userId })
    .returning({ id: keyResults.id });
  sameplanKrId = kr.id;
  const [plan] = await db
    .insert(plans)
    .values({ workspaceId: A, teamId: fx.a.teamId, name: "Second plan", ownerId: fx.userId, timePeriodStart: "2026-01-01", timePeriodEnd: "2026-12-31" })
    .returning({ id: plans.id });
  const [objective] = await db.insert(objectives).values({ planId: plan.id, title: "Objective" }).returning({ id: objectives.id });
  const [otherKr] = await db
    .insert(keyResults)
    .values({ objectiveId: objective.id, title: "Other plan KR", ownerId: fx.userId })
    .returning({ id: keyResults.id });
  otherPlanKrId = otherKr.id;

  app = express();
  app.use(express.json());
  app.use("/api/workspaces", (await import("../../routes/workspaces")).default);
  app.use("/api/workspaces", (await import("../../routes/dashboard")).default);
  app.use("/api/workspaces/:workspaceId/teams", (await import("../../routes/teams")).default);
  app.use("/api/workspaces/:workspaceId/plans", (await import("../../routes/plans")).default);
  app.use("/api/workspaces/:workspaceId/strategy-graph", (await import("../../routes/strategy-graph")).default);
  app.use("/api/workspaces/:workspaceId/integrations", (await import("../../routes/integrations")).default);
  // Nests the paid routers into the free ones above. Does nothing in the public copy.
  (await import("../../edition")).registerEditionRoutes(app);
}, 60_000);

afterAll(async () => {
  await fx.cleanup();
});

interface Gate {
  feature: TierFeature;
  method: "get" | "post";
  path: string;
  body?: () => object;
  /** The route exists in the Cloud edition only. */
  cloud?: boolean;
  /** Entitled, the handler would compute, call a model or reach another service: only the refusal is checked. */
  refusalOnly?: boolean;
}

const GATES: Gate[] = [
  // Free routers.
  { feature: "strategyGraph", method: "get", path: "/strategy-graph/patterns" },
  {
    feature: "subPlans",
    method: "post",
    path: "/plans",
    body: () => ({ name: "A sub-plan", parentPlanId: fx.a.planId, timePeriodStart: "2026-01-01", timePeriodEnd: "2026-03-31" }),
    cloud: true,
  },
  {
    feature: "crossPlanLinks",
    method: "post",
    path: "/plans/kr-relationships",
    body: () => ({ krId: otherPlanKrId, relatedKrId: fx.a.krId, relationshipType: "parent" }),
    cloud: true,
  },
  { feature: "slackBot", method: "post", path: "/integrations/slack/connect" },
  { feature: "composioApps", method: "post", path: "/integrations/clickup/connect" },
  // Paid routers.
  { feature: "agentActions", method: "get", path: "/agent-actions", cloud: true },
  { feature: "paceMemory", method: "get", path: "/pace-memory", cloud: true },
  { feature: "documents", method: "get", path: "/documents", cloud: true },
  { feature: "strategyRooms", method: "get", path: "/strategy-rooms", cloud: true },
  { feature: "strategyRooms", method: "get", path: "/decisions", cloud: true },
  { feature: "predictiveIntelligence", method: "get", path: "/predictions/workspace", cloud: true },
  { feature: "driftRadarBasic", method: "get", path: "/drift-radar/findings", cloud: true },
  // GET /drift-radar/focus-drift is gated on driftRadarFull too, but answers 200 with a
  // gated flag in place of a 403: server/routes/drift-radar.focus-drift.test.ts.
  { feature: "paceNarratives", method: "get", path: "/dashboard/pace-narrative?surface=dashboard", cloud: true },
  {
    feature: "paceNarratives",
    method: "post",
    path: "/dashboard/pace-narrative/stream/token",
    body: () => ({ surface: "dashboard" }),
    cloud: true,
  },
  { feature: "signalsFabric", method: "get", path: "/tracked-metrics", cloud: true },
  { feature: "signalsFabric", method: "get", path: "/signal-links", cloud: true },
  { feature: "signalsFabric", method: "post", path: `/signal-links/${randomUUID()}/apply`, cloud: true, refusalOnly: true },
  { feature: "strategyGraph", method: "post", path: "/strategy-graph/compute", cloud: true, refusalOnly: true },
  { feature: "composioApps", method: "get", path: "/integrations/composio/connection-status", cloud: true, refusalOnly: true },
  { feature: "composioApps", method: "post", path: "/integrations/composio/connect", cloud: true, refusalOnly: true },
  { feature: "composioApps", method: "post", path: "/integrations/catalog/notion/rederive", cloud: true, refusalOnly: true },
];

// protects=every paid route asks for its feature: below the tier it answers 403 with where to upgrade, at the tier it lets the request in;
// fails_when=a route loses its guard, asks for the wrong feature, or a paid router mounts outside its guard;
// no_claim=which tier has which feature (tier-config.test.ts), or what a route does once it lets the request in.
describe("each gated route follows its feature", () => {
  for (const gate of GATES) {
    const { open, closed } = edge(gate.feature);
    const title = `${gate.method.toUpperCase()} ${gate.path} needs ${gate.feature}`;

    it.runIf(closed && (isCloud || !gate.cloud))(`${title}: refused on ${closed}`, async () => {
      await setWorkspaceTier(A, closed!);
      const res = await send(gate.method, gate.path, gate.body?.());
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({
        error: "Feature not available on your plan",
        feature: gate.feature,
        currentTier: closed,
        upgradeUrl: expect.stringContaining("/settings?section=billing"),
      });
    });

    it.runIf(!gate.refusalOnly && (isCloud || !gate.cloud))(`${title}: let in on ${open}`, async () => {
      await setWorkspaceTier(A, open);
      const res = await send(gate.method, gate.path, gate.body?.());
      // Past the guard the handler answers for itself (a connect with no client id set is a 501).
      expect(res.status).not.toBe(403);
      expect(res.status).not.toBe(500);
    });
  }
});

// protects=what stays free stays reachable on Cloud Free, next to a gated neighbour on the same router;
// fails_when=a guard is widened to the whole router or to a prefix that covers a free route.
describe("free routes beside a gate stay open on the free tier", () => {
  beforeAll(() => setWorkspaceTier(A, "free"));

  // `status` is null where the answer depends on the server's settings (a connect needs a client id).
  it.each([
    ["the event log, beside the patterns", "get", "/strategy-graph/events", undefined, 200],
    ["the integration catalog, beside the app catalog's connect", "get", "/integrations/catalog", undefined, 200],
    ["a Linear connect, beside Slack's", "post", "/integrations/linear/connect", undefined, null],
    ["a plan", "post", "/plans", () => ({ name: "A top-level plan", timePeriodStart: "2026-04-01", timePeriodEnd: "2026-06-30" }), 201],
    ["a link inside one plan", "post", "/plans/kr-relationships", () => ({ krId: sameplanKrId, relatedKrId: fx.a.krId, relationshipType: "related" }), 201],
    ["the team list, beside team creation", "get", "/teams", undefined, 200],
  ] as const)("%s", async (_what, method, path, body, status) => {
    const res = await send(method, path, body?.());
    expect(res.status).not.toBe(403);
    expect(res.body.feature).toBeUndefined();
    if (status) expect(res.status).toBe(status);
  });

  // A Key Result of another workspace must read as missing, not as a paid feature.
  it("a link to another workspace's Key Result is a 404, never an upgrade prompt", async () => {
    const res = await send("post", "/plans/kr-relationships", { krId: fx.a.krId, relatedKrId: fx.b.krId, relationshipType: "parent" });
    expect(res.status).toBe(404);
  });
});

describe("keyResultsSpanPlans", () => {
  it("is true only for two Key Results of this workspace in different plans", async () => {
    expect(await keyResultsSpanPlans(A, fx.a.krId, otherPlanKrId)).toBe(true);
    expect(await keyResultsSpanPlans(A, fx.a.krId, sameplanKrId)).toBe(false);
    expect(await keyResultsSpanPlans(A, fx.a.krId, fx.b.krId)).toBe(false);
    expect(await keyResultsSpanPlans(A, fx.a.krId, undefined)).toBe(false);
  });
});

// protects=the team limit of each tier, on the route and in onboarding, which creates teams from a strategy;
// fails_when=the count or the limit is wrong, or onboarding makes a team the tier has no room for;
// no_claim=the limits themselves (tier-config.test.ts).
describe("team limit", () => {
  const teamCount = async () => (await db.select({ id: teams.id }).from(teams).where(eq(teams.workspaceId, A))).length;
  const addTeam = (name: string) => send("post", "/teams", { name });

  it("refuses a team past the tier's limit and creates one within it", async () => {
    await setWorkspaceTier(A, "free");
    expect(getTierConfig("free").maxTeams).toBe(await teamCount()); // the fixture has the one default team
    const refused = await addTeam("Growth");
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({
      error: "Team limit reached",
      currentCount: 1,
      limit: 1,
      currentTier: "free",
      upgradeUrl: expect.stringContaining("/settings?section=billing"),
    });
    expect(await teamCount()).toBe(1);

    await setWorkspaceTier(A, "pro");
    const limit = getTierConfig("pro").maxTeams;
    for (let n = 1; n < limit; n++) expect((await addTeam(`Team ${n}`)).status).toBe(201);
    expect(await teamCount()).toBe(limit);
    expect((await addTeam("One too many")).body).toMatchObject({ error: "Team limit reached", currentCount: limit, limit });

    await setWorkspaceTier(A, "pro_plus");
    expect((await addTeam("No limit here")).status).toBe(201);
  });

  // protects=the client learns what the plan allows from the server (self-host aware), never from the stored tier;
  // fails_when=the workspace list stops carrying the tier's features or its team limit, so the client cannot say why a create is refused.
  it("sends the tier's features and team limit with the workspace", async () => {
    const mine = async () => (await getUserWorkspaces(fx.userId)).find((w) => w.id === A)!;
    await setWorkspaceTier(A, "free");
    expect(await mine()).toMatchObject({ maxTeams: 1, features: getTierConfig("free").features });
    await setWorkspaceTier(A, "pro");
    expect(await mine()).toMatchObject({ maxTeams: 3, features: getTierConfig("pro").features });
    vi.stubEnv("SELF_HOSTED", "true");
    try {
      expect(await mine()).toMatchObject({ maxTeams: 1, features: getTierConfig("free").features });
      expect((await mine()).features.slackBot).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("onboarding puts a team's plan on the default team when the tier has no room", async () => {
    await setWorkspaceTier(A, "free");
    const before = await teamCount();
    const team = await findOrCreateTeamByName(A, "Brand new team", () => canAddTeam(A));
    expect(team.id).toBe(fx.a.teamId);
    expect(await teamCount()).toBe(before);

    await setWorkspaceTier(A, "pro_plus");
    const created = await findOrCreateTeamByName(A, "Brand new team", () => canAddTeam(A));
    expect(created.name).toBe("Brand new team");
    expect(await teamCount()).toBe(before + 1);
  });
});

// protects=a move down a tier locks the paid parts and deletes nothing, and a move back up returns them;
// fails_when=a downgrade removes rows, or a locked route stays reachable, or the rows are gone after the upgrade.
describe("a downgrade locks and never deletes", () => {
  it("keeps the teams, refuses new ones, and serves them again after an upgrade", async () => {
    await setWorkspaceTier(A, "pro_plus");
    const teamCountOf = async () => (await db.select({ id: teams.id }).from(teams).where(eq(teams.workspaceId, A))).length;
    const before = await teamCountOf();
    expect(before).toBeGreaterThan(1);

    await setWorkspaceTier(A, "free");
    expect(await teamCountOf()).toBe(before);
    expect((await send("post", "/teams", { name: "Refused" })).status).toBe(403);
    // What was made before the move is still read.
    const listed = await send("get", "/teams");
    expect(listed.status).toBe(200);
    expect(listed.body.success).toBe(true);
    expect(JSON.stringify(listed.body.data.teams)).toContain("No limit here");

    await setWorkspaceTier(A, "pro_plus");
    expect(await teamCountOf()).toBe(before);
    expect((await send("post", "/teams", { name: "Welcome back" })).status).toBe(201);
  });

  it.runIf(isCloud)("keeps the sub-plan and the cross-plan link, refuses new ones, and keeps them after an upgrade", async () => {
    await setWorkspaceTier(A, "pro_plus");
    const subPlan = await send("post", "/plans", { name: "Kept sub-plan", parentPlanId: fx.a.planId, timePeriodStart: "2026-01-01", timePeriodEnd: "2026-03-31" });
    expect(subPlan.status).toBe(201);
    expect(subPlan.body.data.plan.parentPlanId).toBe(fx.a.planId);
    const link = await send("post", "/plans/kr-relationships", { krId: otherPlanKrId, relatedKrId: sameplanKrId, relationshipType: "dependency" });
    expect(link.status).toBe(201);
    const stored = async () => ({
      plans: (await db.select({ id: plans.id }).from(plans).where(eq(plans.workspaceId, A))).length,
      link: (await db.select({ id: krRelationships.id }).from(krRelationships).where(eq(krRelationships.id, link.body.data.krRelationship.id))).length,
    });
    const before = await stored();

    await setWorkspaceTier(A, "free");
    expect(await stored()).toEqual(before);
    expect((await send("post", "/plans", { name: "Refused", parentPlanId: fx.a.planId, timePeriodStart: "2026-01-01", timePeriodEnd: "2026-03-31" })).status).toBe(403);

    await setWorkspaceTier(A, "pro_plus");
    expect(await stored()).toEqual(before);
  });

  // protects=a sub-plan goes only under a plan of the same workspace;
  // fails_when=the parent id is stored without the workspace check.
  it.runIf(isCloud)("refuses another workspace's plan as the parent with a 404", async () => {
    await setWorkspaceTier(A, "pro_plus");
    const res = await send("post", "/plans", { name: "Stray", parentPlanId: fx.b.planId, timePeriodStart: "2026-01-01", timePeriodEnd: "2026-03-31" });
    expect(res.status).toBe(404);
  });

  // fails_when=a parent id that is not a plan id is ignored or stored.
  it.runIf(isCloud)("refuses a parent that is not a plan id with a 400, as the create schema did", async () => {
    await setWorkspaceTier(A, "pro_plus");
    for (const parentPlanId of ["not-a-plan", null, 42]) {
      const res = await send("post", "/plans", { name: "Odd parent", parentPlanId, timePeriodStart: "2026-01-01", timePeriodEnd: "2026-03-31" });
      expect(res.status).toBe(400);
    }
  });

  // protects=the free edition has no sub-plans and no links across plans, whatever the tier says;
  // fails_when=the public seam passes a parent plan or a cross-plan link through.
  it.runIf(!isCloud)("the free edition makes a plan with no parent and refuses a link across plans", async () => {
    await setWorkspaceTier(A, "pro_plus");
    const res = await send("post", "/plans", { name: "No parent", parentPlanId: fx.a.planId, timePeriodStart: "2026-01-01", timePeriodEnd: "2026-03-31" });
    expect(res.status).toBe(201);
    expect(res.body.data.plan.parentPlanId).toBeNull();
    const link = await send("post", "/plans/kr-relationships", { krId: otherPlanKrId, relatedKrId: sameplanKrId, relationshipType: "dependency" });
    expect(link.status).toBe(400);
  });

  it.runIf(isCloud)("a paid page's rows outlive the move down and come back with the move up", async () => {
    const { strategicDecisions } = await import("@shared/schema");
    await setWorkspaceTier(A, "pro");
    const [decision] = await db
      .insert(strategicDecisions)
      .values({ workspaceId: A, title: "Kept decision", decidedByUserId: fx.userId })
      .returning({ id: strategicDecisions.id });

    await setWorkspaceTier(A, "free");
    expect((await send("get", "/decisions")).status).toBe(403);
    expect(await db.select({ id: strategicDecisions.id }).from(strategicDecisions).where(eq(strategicDecisions.id, decision.id))).toHaveLength(1);

    await setWorkspaceTier(A, "pro");
    const back = await send("get", "/decisions");
    expect(back.status).toBe(200);
    expect(JSON.stringify(back.body)).toContain("Kept decision");
  });
});

// protects=a scheduled job that asks which workspaces have a feature gets the entitled ones only;
// fails_when=the tier filter is dropped, so a nightly job runs (and spends) for a free workspace.
describe("workspacesWithFeature", () => {
  it("lists a workspace while its tier has the feature and drops it when it does not", async () => {
    const { open, closed } = edge("strategyGraph");
    const listed = async () => (await workspacesWithFeature("strategyGraph")).some((w) => w.id === A);
    await setWorkspaceTier(A, open);
    expect(await listed()).toBe(true);
    await setWorkspaceTier(A, closed!);
    expect(await listed()).toBe(false);
  });

  it("reads a workspace it cannot find as free", async () => {
    expect(await getWorkspaceTier(randomUUID())).toBe("free");
  });
});

// protects=Pace's context reads documents only for a tier with documents, as its tools do;
// fails_when=the context builder stops asking the tier, so a workspace that moved down is still served its documents.
describe("Pace's context follows the tier", () => {
  it("asks for documents on a tier with them and not below it", async () => {
    const { buildWorkspaceContext } = await import("../../routes/pulse");
    const { open, closed } = edge("documents");
    await setWorkspaceTier(A, closed!);
    await buildWorkspaceContext(A, fx.userId, "owner");
    expect(documentContext).not.toHaveBeenCalled();
    await setWorkspaceTier(A, open);
    await buildWorkspaceContext(A, fx.userId, "owner");
    expect(documentContext).toHaveBeenCalledTimes(1);
  });
});
