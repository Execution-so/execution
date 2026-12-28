/**
 * The cycle job against the real DB: making the current and next cycle (D9),
 * realigning cycles not yet started (D10, ruling R-D), rollover of open tasks,
 * and the workspace time zone.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";

vi.mock("../dashboard/__mocks__/db-stub", () => import("../../db"));

import { randomUUID } from "crypto";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../../db";
import { cycles, tasks, teams, workspaces, workspaceMembers } from "@shared/schema";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../../__test-helpers/workspace-fixture";
import { ensureCyclesForTeam, rollOverTeam, runCycleJob } from "./cycles";

let fx: TwoWorkspaceFixture;
const extraWorkspaces: string[] = [];

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
}, 30_000);

afterAll(async () => {
  if (extraWorkspaces.length) await db.delete(workspaces).where(inArray(workspaces.id, extraWorkspaces));
  await fx.cleanup();
});

async function freshWorkspace(timezone = "UTC", trial: { trialEndsAt?: Date } = {}): Promise<string> {
  const id = randomUUID();
  // Pinned to a paid tier: the column default is free, which a Cloud server locks (decision 0016).
  await db.insert(workspaces).values({
    id,
    name: `ws-${id.slice(0, 8)}`,
    slug: `ws-${id.slice(0, 8)}`,
    timezone,
    subscriptionTier: "pro",
    plan: "pro",
    ...trial,
  });
  await db.insert(workspaceMembers).values({ workspaceId: id, userId: fx.userId, role: "editor" });
  extraWorkspaces.push(id);
  return id;
}

async function team(workspaceId: string, cycleWeeks: number | null, cycleStartDay = 1): Promise<string> {
  const id = randomUUID();
  await db.insert(teams).values({ id, workspaceId, name: `T-${id.slice(0, 6)}`, cycleWeeks, cycleStartDay });
  return id;
}

const at = (day: string) => new Date(`${day}T12:00:00Z`);

async function teamCycles(teamId: string) {
  const rows = await db
    .select({ id: cycles.id, number: cycles.number, startsOn: cycles.startsOn, endsOn: cycles.endsOn })
    .from(cycles)
    .where(eq(cycles.teamId, teamId))
    .orderBy(cycles.number);
  return rows;
}

const span = (rows: Awaited<ReturnType<typeof teamCycles>>) => rows.map((c) => `${c.number}:${c.startsOn}..${c.endsOn}`);

let taskNumber = 0;
async function task(workspaceId: string, teamId: string, cycleId: string, status: "backlog" | "todo" | "in_progress" | "done" | "cancelled") {
  const id = randomUUID();
  await db.insert(tasks).values({ id, workspaceId, teamId, number: ++taskNumber, title: status, status, cycleId });
  return id;
}

const cycleOf = async (taskId: string) =>
  (await db.select({ cycleId: tasks.cycleId }).from(tasks).where(eq(tasks.id, taskId)))[0].cycleId;

describe("cycle job", () => {
  it("turned on a Thursday makes the cycle from this Monday and the next one", async () => {
    const ws = await freshWorkspace();
    const t = await team(ws, 2);
    await ensureCyclesForTeam(t, ws, at("2026-11-26"));
    expect(span(await teamCycles(t))).toEqual(["1:2026-11-23..2026-12-06", "2:2026-12-07..2026-12-20"]);
  });

  it("restarts after a pause", async () => {
    const ws = await freshWorkspace();
    const t = await team(ws, 2);
    await ensureCyclesForTeam(t, ws, at("2026-11-26"));
    await ensureCyclesForTeam(t, ws, at("2027-01-21"));
    const rows = span(await teamCycles(t));
    expect(rows.slice(0, 2)).toEqual(["1:2026-11-23..2026-12-06", "2:2026-12-07..2026-12-20"]);
    expect(rows[2]).toBe("3:2027-01-18..2027-01-31");
    expect(rows[3]).toBe("4:2027-02-01..2027-02-14");
  });

  it("stretches one cycle for a new start day", async () => {
    const ws = await freshWorkspace();
    const t = await team(ws, 2);
    await ensureCyclesForTeam(t, ws, at("2026-11-26"));
    await db.update(teams).set({ cycleStartDay: 3 }).where(eq(teams.id, t));
    await ensureCyclesForTeam(t, ws, at("2026-11-26"));
    expect(span(await teamCycles(t))).toEqual(["1:2026-11-23..2026-12-06", "2:2026-12-07..2026-12-22"]);
    await ensureCyclesForTeam(t, ws, at("2026-12-08"));
    expect(span(await teamCycles(t))[2]).toBe("3:2026-12-23..2027-01-05");
  });

  it("rolls open tasks into the new current cycle", async () => {
    const ws = await freshWorkspace();
    const t = await team(ws, 2);
    await ensureCyclesForTeam(t, ws, at("2026-11-26"));
    const [c1, c2] = await teamCycles(t);
    const open = await Promise.all((["backlog", "todo", "in_progress"] as const).map((s) => task(ws, t, c1.id, s)));
    const closed = await Promise.all((["done", "cancelled"] as const).map((s) => task(ws, t, c1.id, s)));

    await runCycleJob(at("2026-12-07"), ws);

    expect(span(await teamCycles(t))[2]).toBe("3:2026-12-21..2027-01-03");
    for (const id of open) expect(await cycleOf(id)).toBe(c2.id);
    for (const id of closed) expect(await cycleOf(id)).toBe(c1.id);
    expect(await rollOverTeam(t, ws, "2026-12-07")).toEqual({ moved: 0 });
  });

  it("running twice creates no duplicate cycles", async () => {
    const ws = await freshWorkspace();
    const t = await team(ws, 2);
    await Promise.all([ensureCyclesForTeam(t, ws, at("2026-11-26")), ensureCyclesForTeam(t, ws, at("2026-11-26"))]);
    await runCycleJob(at("2026-11-26"), ws);
    await runCycleJob(at("2026-11-26"), ws);
    expect(span(await teamCycles(t))).toEqual(["1:2026-11-23..2026-12-06", "2:2026-12-07..2026-12-20"]);
  });

  it("a new cycle length rewrites only the cycle not yet started", async () => {
    const ws = await freshWorkspace();
    const t = await team(ws, 2);
    await ensureCyclesForTeam(t, ws, at("2026-11-26"));
    const before = await teamCycles(t);
    await db.update(teams).set({ cycleWeeks: 1 }).where(eq(teams.id, t));
    await ensureCyclesForTeam(t, ws, at("2026-11-26"));
    const after = await teamCycles(t);
    expect(span(after)).toEqual(["1:2026-11-23..2026-12-06", "2:2026-12-07..2026-12-13"]);
    expect(after.map((c) => c.id)).toEqual(before.map((c) => c.id));
  });

  it("leaves open tasks in place once cycles are turned off", async () => {
    const ws = await freshWorkspace();
    const t = await team(ws, 2);
    await ensureCyclesForTeam(t, ws, at("2026-11-26"));
    const [c1] = await teamCycles(t);
    const open = await task(ws, t, c1.id, "todo");
    await db.update(teams).set({ cycleWeeks: null }).where(eq(teams.id, t));

    await runCycleJob(at("2026-12-08"), ws);

    expect(await cycleOf(open)).toBe(c1.id);
    expect(await teamCycles(t)).toHaveLength(2);
  });

  it("rolls over on the workspace's local date, not the UTC date", async () => {
    const ws = await freshWorkspace("Asia/Amman");
    const t = await team(ws, 2);
    await ensureCyclesForTeam(t, ws, at("2026-11-26"));
    const [c1, c2] = await teamCycles(t);
    const open = await task(ws, t, c1.id, "todo");

    // 21:30 UTC on 6 Dec is 00:30 on 7 Dec in Amman (UTC+3): cycle 1 has ended there.
    await runCycleJob(new Date("2026-12-06T21:30:00Z"), ws);

    expect(await cycleOf(open)).toBe(c2.id);
  });

  it("makes no cycles for a team with cycles off", async () => {
    const ws = await freshWorkspace();
    const t = await team(ws, null);
    await ensureCyclesForTeam(t, ws, at("2026-11-26"));
    await runCycleJob(at("2026-11-26"), ws);
    expect(await teamCycles(t)).toHaveLength(0);
  });

  // protects=a locked workspace's board stays as its members left it (D9);
  // fails_when=the cycle job ignores the trial end lock.
  it("makes no cycles for a workspace whose trial ended unpaid", async () => {
    const ws = await freshWorkspace("UTC", { trialEndsAt: at("2026-11-01") });
    const t = await team(ws, 2);
    await runCycleJob(at("2026-11-26"), ws);
    expect(await teamCycles(t)).toHaveLength(0);
  });

  it("never touches another workspace's team", async () => {
    const ws = await freshWorkspace();
    const t = await team(ws, 2);
    await ensureCyclesForTeam(t, fx.a.workspaceId, at("2026-11-26"));
    expect(
      await db.select().from(cycles).where(and(eq(cycles.teamId, t), eq(cycles.workspaceId, fx.a.workspaceId))),
    ).toHaveLength(0);
    expect(await teamCycles(t)).toHaveLength(0);
  });
});
