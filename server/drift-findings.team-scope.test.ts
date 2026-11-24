/**
 * Real-database check of the two team-scoped drift readers: listDriftFindings
 * (server/storage.ts) and getPaceNudges (server/lib/dashboard/pace-nudges.ts).
 *
 * A finding belongs to a team through a Key Result: the one it is anchored on
 * (initiative_id null, key_result_id set) or one its initiative links to.
 */
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// storage.ts imports "./db", which vitest.config.ts aliases to the stub.
// Point the stub at the real module so the joins below run on Postgres.
vi.mock("./lib/dashboard/__mocks__/db-stub", () => import("../server/db"));
vi.mock("./lib/strategy-graph/event-logger", () => ({ logStrategyEvent: vi.fn() }));

import { randomUUID } from "crypto";
import { db } from "../server/db";
import { driftFindings, initiativeKrLinks, keyResults, objectives, plans, teams } from "@shared/schema";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "./__test-helpers/workspace-fixture";
import { listDriftFindings } from "./storage";
import { getPaceNudges } from "./lib/dashboard/pace-nudges";

type NewFinding = typeof driftFindings.$inferInsert;

let fx: TwoWorkspaceFixture;
let otherTeamId: string; // a second team in workspace A, with its own plan and Key Result
const id = {
  initiative: randomUUID(), // A, on A's initiative, which links to two Key Results of A's first team
  ownKr: randomUUID(), // A, anchored on a Key Result of A's first team
  otherTeamKr: randomUUID(), // A, anchored on a Key Result of A's second team
  otherWorkspaceKr: randomUUID(), // B, anchored on B's Key Result
};

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  const { a, b, userId } = fx;

  // A second Key Result on the first team, linked to the same initiative: the
  // join meets the initiative's finding twice.
  const [secondKr] = await db
    .insert(keyResults)
    .values({ objectiveId: a.objectiveId, title: "Second KR", ownerId: userId })
    .returning({ id: keyResults.id });
  await db.insert(initiativeKrLinks).values({ initiativeId: a.initiativeId, keyResultId: secondKr.id });

  const [team] = await db.insert(teams).values({ workspaceId: a.workspaceId, name: "Growth" }).returning({ id: teams.id });
  otherTeamId = team.id;
  const [plan] = await db
    .insert(plans)
    .values({
      workspaceId: a.workspaceId,
      teamId: otherTeamId,
      name: "Growth plan",
      ownerId: userId,
      timePeriodStart: "2026-01-01",
      timePeriodEnd: "2026-12-31",
    })
    .returning({ id: plans.id });
  const [objective] = await db.insert(objectives).values({ planId: plan.id, title: "Objective" }).returning({ id: objectives.id });
  const [otherTeamKr] = await db
    .insert(keyResults)
    .values({ objectiveId: objective.id, title: "Growth KR", ownerId: userId })
    .returning({ id: keyResults.id });

  const finding = (row: Pick<NewFinding, "id" | "workspaceId" | "severity"> & Partial<NewFinding>): NewFinding => ({
    driftScore: "50.00",
    signalBreakdown: {},
    claim: "claim",
    periodStart: "2026-05-01",
    periodEnd: "2026-05-08",
    ...row,
  });
  await db.insert(driftFindings).values([
    // Initiative-anchored. Its key_result_id names the other team's Key Result
    // on purpose: with an initiative set, the initiative decides the team.
    finding({
      id: id.initiative,
      workspaceId: a.workspaceId,
      severity: "high",
      initiativeId: a.initiativeId,
      keyResultId: otherTeamKr.id,
      periodStart: "2026-04-24",
    }),
    finding({ id: id.ownKr, workspaceId: a.workspaceId, severity: "medium", keyResultId: a.krId, signalType: "customer_signal" }),
    // KR-anchored with the default signal type: the anchor decides, not the type's name.
    finding({ id: id.otherTeamKr, workspaceId: a.workspaceId, severity: "low", keyResultId: otherTeamKr.id }),
    finding({ id: id.otherWorkspaceKr, workspaceId: b.workspaceId, severity: "high", keyResultId: b.krId, signalType: "customer_signal" }),
  ]);
}, 30_000);

afterAll(async () => {
  await fx.cleanup();
});

// Each reader as "the ids a team gets, in order". Exact arrays below, so a
// finding that comes back twice or out of order fails too.
const readers: [string, (workspaceId: string, teamId: string) => Promise<string[]>][] = [
  ["listDriftFindings", async (workspaceId, teamId) => (await listDriftFindings(workspaceId, { teamId })).map((f) => f.id)],
  ["getPaceNudges", async (workspaceId, teamId) => (await getPaceNudges({ workspaceId, teamId })).nudges.map((n) => n.id)],
];

// protects=a team's drift surfaces show the findings anchored on its Key Results, next to those on its initiatives;
// fails_when=a reader joins through the initiative only, drops a workspace or team filter, or returns a finding once per linked Key Result.
describe.each(readers)("%s, scoped to a team", (_name, idsFor) => {
  it("returns the team's initiative-anchored finding once and its KR-anchored finding", async () => {
    expect(await idsFor(fx.a.workspaceId, fx.a.teamId)).toEqual([id.initiative, id.ownKr]);
  });

  it("leaves out a finding anchored on another team's Key Result", async () => {
    expect(await idsFor(fx.a.workspaceId, otherTeamId)).toEqual([id.otherTeamKr]);
  });

  it("leaves out another workspace's findings", async () => {
    expect(await idsFor(fx.b.workspaceId, fx.b.teamId)).toEqual([id.otherWorkspaceKr]);
    // A team id from the other workspace reads as a team with nothing.
    expect(await idsFor(fx.a.workspaceId, fx.b.teamId)).toEqual([]);
    expect(await idsFor(fx.b.workspaceId, fx.a.teamId)).toEqual([]);
  });
});
