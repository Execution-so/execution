/**
 * The public read of a shared roadmap, against the real DB. Anything this
 * answer holds, an outsider with the link can read: the tests seed private
 * fields with marker strings and every database id, and assert none of them
 * reaches the answer.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { randomUUID } from "crypto";
import { eq, inArray } from "drizzle-orm";

vi.mock("../dashboard/__mocks__/db-stub", () => import("../../db"));

import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../../__test-helpers/workspace-fixture";
import { db } from "../../db";
import {
  initiativeDependencies,
  initiativeKrLinks,
  initiatives,
  keyResults,
  objectives,
  plans,
  roadmaps,
  teams,
  users,
  workspaces,
} from "@shared/schema";
import { parseRoadmapConfig, type RoadmapConfig } from "@shared/roadmaps";
import type { PublicRoadmap, PublicRoadmapInitiative } from "@shared/shared-roadmap";
import { turnOnRoadmapShare } from "./shares";
import { readPublicRoadmap, previewRoadmap } from "./public-roadmap";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 90_000 });

const DAY = 24 * 60 * 60 * 1000;
const MARKERS = {
  ownerName: "Ownername Marker Person",
  ownerEmail: "owner-marker-zq@test.local",
  blocker: "BLOCKER-MARKER-zq",
  description: "DESCRIPTION-MARKER-zq",
  link: "https://LINK-MARKER-zq.example",
  plan: "PLAN-NAME-MARKER-zq",
  objective: "OBJECTIVE-MARKER-zq",
};

let fx: TwoWorkspaceFixture;
let A: string;
const ownerId = randomUUID();
const ids: string[] = [];
let alphaTeamId: string;
let betaTeamId: string;
const initId: Record<string, string> = {};

type Ok = Extract<PublicRoadmap, { status: "ok" }>;
type Timeline = Extract<Ok, { viewType: "timeline" }>;
type Board = Exclude<Ok, Timeline>;

async function initiative(
  title: string,
  f: { status: string; teamId: string; krId: string; progress?: string; stale?: boolean },
): Promise<string> {
  const stamp = f.stale ? new Date(Date.now() - 60 * DAY) : new Date();
  const [row] = await db
    .insert(initiatives)
    .values({
      workspaceId: A,
      teamId: f.teamId,
      title,
      ownerId,
      status: f.status as "not_started",
      startDate: "2026-11-01",
      endDate: "2027-01-31",
      progressPercentage: f.progress ?? "0",
      description: MARKERS.description,
      blockerReason: MARKERS.blocker,
      externalLink: MARKERS.link,
      createdAt: stamp,
      updatedAt: stamp,
    })
    .returning({ id: initiatives.id });
  await db.insert(initiativeKrLinks).values({ initiativeId: row.id, keyResultId: f.krId });
  ids.push(row.id);
  initId[title] = row.id;
  return row.id;
}

async function share(viewType: "timeline" | "kanban" | "now_next_later", raw: Record<string, unknown> = {}) {
  const [row] = await db
    .insert(roadmaps)
    .values({ workspaceId: A, name: `Shared ${viewType}`, viewType, config: parseRoadmapConfig(raw) })
    .returning({ id: roadmaps.id });
  ids.push(row.id);
  const { token } = await turnOnRoadmapShare(row.id, A, fx.userId, (await previewRoadmap(row.id,A,true)).approved);
  return { token, roadmapId: row.id };
}

async function read(token: string): Promise<PublicRoadmap | null> {
  return readPublicRoadmap(token, new Date());
}
const timeline = async (token: string) => (await read(token)) as Timeline;
const board = async (token: string) => (await read(token)) as Board;
const titlesOf = (r: Timeline) => r.rows.flatMap((row) => row.initiatives.map((i) => i.title));

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
  A = fx.a.workspaceId;
  for (const s of [fx.a, fx.b]) ids.push(s.workspaceId, s.teamId, s.planId, s.objectiveId, s.krId, s.initiativeId);
  await db.insert(users).values({ id: ownerId, email: MARKERS.ownerEmail, fullName: MARKERS.ownerName, passwordHash: "x" });
  ids.push(ownerId);
  await db.update(workspaces).set({ name: "Acme" }).where(eq(workspaces.id, A));
  await db.update(plans).set({ name: MARKERS.plan }).where(eq(plans.id, fx.a.planId));
  await db.update(objectives).set({ title: MARKERS.objective }).where(eq(objectives.id, fx.a.objectiveId));
  await db.update(keyResults).set({ title: "Checkout conversion reaches 4%" }).where(eq(keyResults.id, fx.a.krId));
  await db.update(initiatives).set({ ownerId }).where(eq(initiatives.id, fx.a.initiativeId));

  [{ id: alphaTeamId }] = await db.insert(teams).values({ workspaceId: A, name: "Alpha", orderIndex: 1 }).returning({ id: teams.id });
  [{ id: betaTeamId }] = await db.insert(teams).values({ workspaceId: A, name: "Beta", orderIndex: 2 }).returning({ id: teams.id });
  ids.push(alphaTeamId, betaTeamId);
  const [stale] = await db
    .insert(keyResults)
    .values({ objectiveId: fx.a.objectiveId, title: "Quiet goal", ownerId, orderIndex: 1 })
    .returning({ id: keyResults.id });
  ids.push(stale.id);

  const kr = fx.a.krId;
  await initiative("Shown work", { status: "in_progress", teamId: betaTeamId, krId: kr, progress: "40" });
  await initiative("Queued work", { status: "not_started", teamId: betaTeamId, krId: kr });
  await initiative("Finished work", { status: "completed", teamId: betaTeamId, krId: kr });
  await initiative("Dropped work", { status: "cancelled", teamId: betaTeamId, krId: kr });
  await initiative("Stale work", { status: "in_progress", teamId: betaTeamId, krId: stale.id, stale: true });
  const deps = await db
    .insert(initiativeDependencies)
    .values([
      { workspaceId: A, fromInitiativeId: initId["Shown work"], toInitiativeId: initId["Queued work"] },
      { workspaceId: A, fromInitiativeId: initId["Shown work"], toInitiativeId: initId["Finished work"] },
    ])
    .returning({ id: initiativeDependencies.id });
  ids.push(...deps.map((d) => d.id));
});

afterAll(async () => {
  await fx?.cleanup();
  await db.delete(users).where(inArray(users.id, [ownerId]));
});

describe("readPublicRoadmap", () => {
  it("a private plan's lanes never reach the answer, timeline or board", async () => {
    const SYS = "b1c2d3e4-f5a6-7890-bcde-f01234567890";
    const [plan] = await db
      .insert(plans)
      .values({ workspaceId: A, teamId: betaTeamId, name: "PRIVATE-PLAN-NAME-zq", ownerId: SYS, visibility: "private", timePeriodStart: "2026-01-01", timePeriodEnd: "2026-12-31" })
      .returning({ id: plans.id });
    const [obj] = await db.insert(objectives).values({ planId: plan.id, title: "Private objective" }).returning({ id: objectives.id });
    const [kr] = await db.insert(keyResults).values({ objectiveId: obj.id, title: "PRIVATE-KR-TITLE-zq", ownerId: SYS }).returning({ id: keyResults.id });
    ids.push(plan.id, obj.id, kr.id);
    await initiative("PRIVATE-INIT-MARKER-zq", { status: "in_progress", teamId: betaTeamId, krId: kr.id });
    const answers = [
      await read((await share("timeline", { showInactiveLanes: true })).token),
      await read((await share("timeline", { groupBy: "plan", showInactiveLanes: true })).token),
      await read((await share("kanban")).token),
    ];
    const text = JSON.stringify(answers);
    expect(text).toContain("Shown work");
    for (const m of ["PRIVATE-INIT-MARKER-zq", "PRIVATE-PLAN-NAME-zq", "PRIVATE-KR-TITLE-zq"]) expect(text).not.toContain(m);
  });

  it("a default workspace name answers null, a renamed one answers its name", async () => {
    const { token } = await share("timeline");
    try {
      for (const name of ["Sara's Workspace", "Sara\u2019s Workspace", "Sara\u02bcs workspace "]) {
        await db.update(workspaces).set({ name }).where(eq(workspaces.id, A));
        expect(((await read(token)) as Timeline).workspaceName).toBeNull();
      }
    } finally {
      await db.update(workspaces).set({ name: "Acme" }).where(eq(workspaces.id, A));
    }
    expect(((await read(token)) as Timeline).workspaceName).toBe("Acme");
  });

  it("an initiative the status filter hides is absent", async () => {
    const titles = titlesOf(await timeline((await share("timeline", { filters: { statuses: ["in_progress"] } })).token));
    expect(titles).toContain("Shown work");
    expect(titles).not.toContain("Queued work");
  });

  it("a row with no update in 30 days is absent unless showInactiveLanes", async () => {
    const hidden = await timeline((await share("timeline")).token);
    expect(hidden.rows.map((r) => r.title)).toEqual(["Checkout conversion reaches 4%"]);
    expect(titlesOf(hidden)).not.toContain("Stale work");
    const shown = await timeline((await share("timeline", { showInactiveLanes: true })).token);
    expect(shown.rows.map((r) => r.title)).toEqual(["Checkout conversion reaches 4%", "Quiet goal"]);
    expect(titlesOf(shown)).toContain("Stale work");
  });

  it("the answer holds no database id", async () => {
    const answers = [
      await read((await share("timeline", { showInactiveLanes: true })).token),
      await read((await share("timeline", { groupBy: "team", showInactiveLanes: true })).token),
      await read((await share("timeline", { groupBy: "plan" })).token),
      await read((await share("kanban", { filters: { statuses: ["not_started", "in_progress", "blocked", "completed", "cancelled"] } })).token),
    ];
    const text = JSON.stringify(answers);
    expect(text).toContain("Shown work");
    for (const id of ids) expect(text).not.toContain(id);
  });

  it("a board answer's keys are exactly the board shape", async () => {
    const answer = await board((await share("kanban")).token);
    expect(Object.keys(answer).sort()).toEqual(["cards", "colorBy", "name", "status", "statuses", "teams", "viewType", "workspaceName"]);
    expect(answer.cards.length).toBeGreaterThan(0);
    for (const card of answer.cards) {
      expect(Object.keys(card).sort()).toEqual(["endDate", "key", "keyResultTitle", "progress", "startDate", "status", "team", "title"]);
    }
    const text = JSON.stringify(answer);
    expect(text).not.toContain(MARKERS.plan);
    expect(text).not.toContain(MARKERS.objective);
  });

  it("team rows carry the team's paletteIndex from the full team list", async () => {
    const answer = await timeline((await share("timeline", { groupBy: "team" })).token);
    const beta = answer.rows.find((r) => r.title === "Beta");
    expect(beta?.team).not.toBeNull();
    expect(answer.teams[beta!.team!]).toEqual({ name: "Beta", color: null, paletteIndex: 2 });
    // Alpha has no initiative, so it is not sent.
    expect(answer.teams.map((t) => t.name)).not.toContain("Alpha");
    // Coloured by status, the bars carry no team.
    expect(beta!.initiatives.every((i) => i.team === null)).toBe(true);
  });

  it("team colouring gives each initiative its team", async () => {
    const answer = await timeline((await share("timeline", { colorBy: "team" })).token);
    const shown = answer.rows.flatMap((r) => r.initiatives).find((i) => i.title === "Shown work");
    expect(answer.teams[shown!.team!]).toEqual({ name: "Beta", color: null, paletteIndex: 2 });
  });

  it("colored by status and not grouped by team, no team name is sent", async () => {
    const tl = await timeline((await share("timeline", { groupBy: "key_result", colorBy: "status", showInactiveLanes: true })).token);
    expect(tl.teams).toEqual([]);
    expect(tl.rows.flatMap((r) => r.initiatives).every((i) => i.team === null)).toBe(true);
    const kb = await board((await share("kanban", { colorBy: "status" })).token);
    expect(kb.teams).toEqual([]);
    expect(kb.cards.every((c) => c.team === null)).toBe(true);
    const text = JSON.stringify([tl, kb]);
    expect(text).toContain("Shown work");
    for (const name of ["Company", "Alpha", "Beta"]) expect(text).not.toContain(name);
  });

  it("the response JSON contains no owner name, email, blocker reason, description or external link", async () => {
    const answers = [
      await read((await share("timeline", { groupBy: "objective", showInactiveLanes: true })).token),
      await read((await share("now_next_later")).token),
    ];
    const text = JSON.stringify(answers);
    for (const marker of [MARKERS.ownerName, MARKERS.ownerEmail, MARKERS.blocker, MARKERS.description, MARKERS.link]) {
      expect(text).not.toContain(marker);
    }
  });

  it("a filter changed after sharing applies on the next read", async () => {
    const { token, roadmapId } = await share("timeline");
    expect(titlesOf(await timeline(token))).toContain("Queued work");
    const config: RoadmapConfig = parseRoadmapConfig({ filters: { statuses: ["in_progress"] } });
    await db.update(roadmaps).set({ config }).where(eq(roadmaps.id, roadmapId));
    expect(titlesOf(await timeline(token))).not.toContain("Queued work");
  });

  it("owner grouping answers unavailable with no lanes", async () => {
    const { token, roadmapId } = await share("timeline");
    await db.update(roadmaps).set({ config: parseRoadmapConfig({ groupBy: "owner" }) }).where(eq(roadmaps.id, roadmapId));
    expect(await read(token)).toEqual({ status: "unavailable", workspaceName: "Acme", name: "Shared timeline" });
  });

  it("a deleted roadmap reads null", async () => {
    const { token, roadmapId } = await share("timeline");
    await db.delete(roadmaps).where(eq(roadmaps.id, roadmapId));
    expect(await read(token)).toBeNull();
  });

  it("default Kanban sends no cancelled, default Now, Next, Later sends no completed", async () => {
    const kanban = (await board((await share("kanban")).token)).cards.map((c) => c.status);
    expect(kanban).toContain("completed");
    expect(kanban).not.toContain("cancelled");
    const nnl = (await board((await share("now_next_later")).token)).cards.map((c) => c.status);
    expect(nnl).toContain("in_progress");
    expect(nnl).not.toContain("completed");
    expect(nnl).not.toContain("cancelled");
  });

  it("progress is null when the card hides progress", async () => {
    const find = (r: Timeline) => r.rows.flatMap((row) => row.initiatives).find((i) => i.title === "Shown work") as PublicRoadmapInitiative;
    expect(find(await timeline((await share("timeline")).token)).progress).toBe(40);
    const hidden = await timeline((await share("timeline", { card: { owner: true, progress: false } })).token);
    expect(hidden.rows.flatMap((row) => row.initiatives).every((i) => i.progress === null)).toBe(true);
  });

  it("a dependency to a hidden initiative is dropped", async () => {
    const answer = await timeline((await share("timeline", { filters: { statuses: ["in_progress", "not_started"] } })).token);
    const keyOf = (title: string) => answer.rows.flatMap((r) => r.initiatives).find((i) => i.title === title)?.key;
    expect(keyOf("Finished work")).toBeUndefined();
    expect(answer.dependencies).toEqual([{ from: keyOf("Shown work"), to: keyOf("Queued work") }]);
  });
});

it("requires an explicit draft opt-in, omits new and relinked work and rechecks archived plans", async () => {
  const { token, roadmapId } = await share("timeline", { showInactiveLanes: true });
  expect((await previewRoadmap(roadmapId, A, false)).approved.pairs).toEqual([]);
  expect(titlesOf(await timeline(token))).toContain("Shown work");
  const added = await initiative("Future item", { status: "in_progress", teamId: betaTeamId, krId: fx.a.krId });
  expect(titlesOf(await timeline(token))).not.toContain("Future item");
  const rotated = await turnOnRoadmapShare(
    roadmapId,
    A,
    fx.userId,
    (await previewRoadmap(roadmapId, A, true)).approved,
  );
  expect(titlesOf(await timeline(rotated.token))).toContain("Future item");
  await db.delete(initiativeKrLinks).where(eq(initiativeKrLinks.initiativeId, added));
  await db.insert(initiativeKrLinks).values({ initiativeId: added, keyResultId: fx.a.krId });
  expect(titlesOf(await timeline(rotated.token))).not.toContain("Future item");
  for (const state of [
    { visibility: "private" as const },
    { visibility: "public" as const, status: "archived" as const },
  ]) {
    await db.update(plans).set(state).where(eq(plans.id, fx.a.planId));
    expect(titlesOf(await timeline(rotated.token))).toEqual([]);
  }
  vi.stubEnv("DISABLE_ROADMAP_SHARING", "true");
  try {
    expect(await read(rotated.token)).toBeNull();
  } finally {
    vi.unstubAllEnvs();
  }
});
