/**
 * Workspace-scoped task storage against the real DB: keys, counters under
 * concurrency, the key clash retry (D5), cycles (D11), scoping and counts (D4).
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";

vi.mock("../dashboard/__mocks__/db-stub", () => import("../../db"));

import { randomUUID } from "crypto";
import { eq, inArray } from "drizzle-orm";
import { db } from "../../db";
import { cycles, initiatives, tasks, teams, workspaces, workspaceMembers } from "@shared/schema";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../../__test-helpers/workspace-fixture";
import { cycleEnd, firstCycleStart, workspaceTimeZone, workspaceToday } from "./cycles";
import {
  NotFoundError,
  addTaskCommentInWorkspace,
  createTaskInWorkspace,
  deleteTaskCommentInWorkspace,
  deleteTaskInWorkspace,
  getTaskByKeyInWorkspace,
  listTaskCommentsInWorkspace,
  listTasksInWorkspace,
  updateTaskInWorkspace,
} from "./storage";

let fx: TwoWorkspaceFixture;
const extraWorkspaces: string[] = [];

beforeAll(async () => {
  fx = await seedTwoWorkspaces();
}, 30_000);

afterAll(async () => {
  if (extraWorkspaces.length) await db.delete(workspaces).where(inArray(workspaces.id, extraWorkspaces));
  await fx.cleanup();
});

/** A fresh workspace with the fixture user as a member, so team names never clash. */
async function freshWorkspace(): Promise<string> {
  const id = randomUUID();
  await db.insert(workspaces).values({ id, name: `ws-${id.slice(0, 8)}`, slug: `ws-${id.slice(0, 8)}` });
  await db.insert(workspaceMembers).values({ workspaceId: id, userId: fx.userId, role: "editor" });
  extraWorkspaces.push(id);
  return id;
}

async function team(workspaceId: string, name: string, cycleWeeks: number | null = null): Promise<string> {
  const id = randomUUID();
  await db.insert(teams).values({ id, workspaceId, name, cycleWeeks });
  return id;
}

async function currentCycle(workspaceId: string, teamId: string): Promise<string> {
  const start = firstCycleStart(workspaceToday(new Date(), "UTC"), 1);
  const id = randomUUID();
  await db.insert(cycles).values({ id, workspaceId, teamId, number: 1, startsOn: start, endsOn: cycleEnd(start, 2) });
  return id;
}

const list = (workspaceId: string, f: Partial<Parameters<typeof listTasksInWorkspace>[1]> = {}) =>
  listTasksInWorkspace(workspaceId, { limit: 50, offset: 0, ...f });

describe("task storage", () => {
  it("assigns a unique key on first task", async () => {
    const ws = await freshWorkspace();
    const t = await team(ws, "Engineering");
    const first = await createTaskInWorkspace(ws, fx.userId, { teamId: t, title: "One" });
    const second = await createTaskInWorkspace(ws, fx.userId, { teamId: t, title: "Two" });
    expect(first.key).toBe("ENGIN-1");
    expect(second.key).toBe("ENGIN-2");
    expect(first.initiativeTitle).toBeNull();
  });

  it("creates distinct numbers under concurrency", async () => {
    const ws = await freshWorkspace();
    const t = await team(ws, "Design");
    const made = await Promise.all(
      [1, 2, 3, 4, 5].map((i) => createTaskInWorkspace(ws, fx.userId, { teamId: t, title: `T${i}` })),
    );
    expect(new Set(made.map((m) => m.number))).toEqual(new Set([1, 2, 3, 4, 5]));
    expect(new Set(made.map((m) => m.key.split("-")[0])).size).toBe(1);
  });

  it("retries a key clash", async () => {
    const ws = await freshWorkspace();
    const eng = await team(ws, "Engineering");
    const engines = await team(ws, "Engines");
    const [a, b] = await Promise.all([
      createTaskInWorkspace(ws, fx.userId, { teamId: eng, title: "A" }),
      createTaskInWorkspace(ws, fx.userId, { teamId: engines, title: "B" }),
    ]);
    const prefixA = a.key.split("-")[0];
    const prefixB = b.key.split("-")[0];
    expect(prefixA).not.toBe(prefixB);
    const again = await createTaskInWorkspace(ws, fx.userId, { teamId: eng, title: "A2" });
    expect(again.key).toBe(`${prefixA}-2`);
  });

  it("retries when another team takes the key while it creates", async () => {
    // Deterministic clash: hold ENGIN uncommitted so the create picks it, blocks, then hits 23505.
    const ws = await freshWorkspace();
    const eng = await team(ws, "Engineering");
    const engines = await team(ws, "Engines");
    let pending!: Promise<Awaited<ReturnType<typeof createTaskInWorkspace>>>;
    await db.transaction(async (tx) => {
      await tx.update(teams).set({ taskKey: "ENGIN" }).where(eq(teams.id, eng));
      pending = createTaskInWorkspace(ws, fx.userId, { teamId: engines, title: "B" });
      await new Promise((r) => setTimeout(r, 300));
    });
    expect((await pending).key).toBe("ENGIA-1");
    expect((await createTaskInWorkspace(ws, fx.userId, { teamId: eng, title: "A" })).key).toBe("ENGIN-1");
  });

  it("puts todo tasks in the current cycle when cycles are on", async () => {
    const ws = await freshWorkspace();
    const t = await team(ws, "Cyclers", 2);
    const cycleId = await currentCycle(ws, t);
    const todo = await createTaskInWorkspace(ws, fx.userId, { teamId: t, title: "Todo" });
    const backlog = await createTaskInWorkspace(ws, fx.userId, { teamId: t, title: "Later", status: "backlog" });
    expect(todo.cycleId).toBe(cycleId);
    expect(backlog.cycleId).toBeNull();
    // Made straight as Done, or moved from Backlog to Done: done in this cycle, so it shows on its board.
    const done = await createTaskInWorkspace(ws, fx.userId, { teamId: t, title: "Done", status: "done" });
    expect(done.cycleId).toBe(cycleId);
    expect((await updateTaskInWorkspace(backlog.id, ws, { status: "done" }))?.after.cycleId).toBe(cycleId);

    await db.update(teams).set({ cycleWeeks: null }).where(eq(teams.id, t));
    const off = await createTaskInWorkspace(ws, fx.userId, { teamId: t, title: "Off" });
    expect(off.cycleId).toBeNull();
  });

  it("reads a stored time zone the runtime does not know as UTC, so task creation still works", async () => {
    const ws = await freshWorkspace();
    await db.update(workspaces).set({ timezone: "Mars/Olympus" }).where(eq(workspaces.id, ws));
    expect(await workspaceTimeZone(ws)).toBe("UTC");
    const t = await team(ws, "Zoners", 2);
    await expect(createTaskInWorkspace(ws, fx.userId, { teamId: t, title: "Z" })).resolves.toMatchObject({ title: "Z" });
  });

  it("lists each team's last ended cycle for cycle previous", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-03-10T12:00:00Z"));
      const ws = await freshWorkspace();
      const today = workspaceToday(new Date(), "UTC");
      const mk = async (w: string, teamId: string, number: number, startsOn: string, endsOn: string) => {
        const id = randomUUID();
        await db.insert(cycles).values({ id, workspaceId: w, teamId, number, startsOn, endsOn });
        await createTaskInWorkspace(w, fx.userId, { teamId, title: `T${number}`, status: "backlog", cycleId: id });
        return id;
      };
      const a = await team(ws, "Alpha", 2);
      await mk(ws, a, 10, "2025-12-22", "2026-01-04");
      const last = await mk(ws, a, 11, "2026-01-05", "2026-01-18");
      await currentCycle(ws, a).then((id) => createTaskInWorkspace(ws, fx.userId, { teamId: a, title: "Now", cycleId: id }));
      const b = await team(ws, "Bravo", 2);
      const lastB = await mk(ws, b, 1, "2026-02-02", "2026-02-15");
      const c = await team(ws, "Charlie", 2);
      const start = new Date(`${today}T00:00:00Z`);
      start.setUTCDate(start.getUTCDate() - 13);
      await mk(ws, c, 1, start.toISOString().slice(0, 10), today);
      const d = await team(ws, "Delta", null);
      await mk(ws, d, 1, "2026-01-05", "2026-01-18");
      const other = await freshWorkspace();
      await mk(other, await team(other, "Echo", 2), 1, "2026-01-05", "2026-01-18");

      expect((await list(ws, { cycle: "previous" })).items.map((t) => t.cycleId).sort()).toEqual([last, lastB].sort());
      expect((await list(ws, { cycle: "previous", teamId: a })).items.map((t) => t.cycleId)).toEqual([last]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("joins the current cycle when leaving backlog", async () => {
    const ws = await freshWorkspace();
    const t = await team(ws, "Joiners", 2);
    const cycleId = await currentCycle(ws, t);
    const backlog = await createTaskInWorkspace(ws, fx.userId, { teamId: t, title: "B", status: "backlog" });
    const moved = await updateTaskInWorkspace(backlog.id, ws, { status: "todo" });
    expect(moved?.before.cycleId).toBeNull();
    expect(moved?.after.cycleId).toBe(cycleId);

    // A cycle the person already chose is kept.
    const other = randomUUID();
    await db.insert(cycles).values({ id: other, workspaceId: ws, teamId: t, number: 2, startsOn: "2030-01-07", endsOn: "2030-01-20" });
    const chosen = await createTaskInWorkspace(ws, fx.userId, { teamId: t, title: "C", status: "backlog", cycleId: other });
    const kept = await updateTaskInWorkspace(chosen.id, ws, { status: "todo" });
    expect(kept?.after.cycleId).toBe(other);

    await db.update(teams).set({ cycleWeeks: null }).where(eq(teams.id, t));
    const offTask = await createTaskInWorkspace(ws, fx.userId, { teamId: t, title: "D", status: "backlog" });
    const offMoved = await updateTaskInWorkspace(offTask.id, ws, { status: "todo" });
    expect(offMoved?.after.cycleId).toBeNull();
  });

  it("sets and clears completedAt", async () => {
    const t = await createTaskInWorkspace(fx.a.workspaceId, fx.userId, { teamId: fx.a.teamId, title: "Done soon" });
    const done = await updateTaskInWorkspace(t.id, fx.a.workspaceId, { status: "done" });
    expect(done?.after.completedAt).toBeInstanceOf(Date);
    const back = await updateTaskInWorkspace(t.id, fx.a.workspaceId, { status: "todo" });
    expect(back?.after.completedAt).toBeNull();
    const bornDone = await createTaskInWorkspace(fx.a.workspaceId, fx.userId, { teamId: fx.a.teamId, title: "Already done", status: "done" });
    expect(bornDone.completedAt).toBeInstanceOf(Date);
  });

  it("rejects an initiative or assignee from another workspace", async () => {
    const A = fx.a.workspaceId;
    await expect(
      createTaskInWorkspace(A, fx.userId, { teamId: fx.a.teamId, title: "X", initiativeId: fx.b.initiativeId }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      createTaskInWorkspace(A, fx.userId, { teamId: fx.a.teamId, title: "X", assigneeId: fx.outsiderUserId }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      createTaskInWorkspace(A, fx.userId, { teamId: fx.b.teamId, title: "X" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    const t = await createTaskInWorkspace(A, fx.userId, { teamId: fx.a.teamId, title: "Y" });
    await expect(updateTaskInWorkspace(t.id, A, { initiativeId: fx.b.initiativeId })).rejects.toBeInstanceOf(NotFoundError);
    expect(await updateTaskInWorkspace(t.id, fx.b.workspaceId, { title: "Z" })).toBeUndefined();
    expect(await deleteTaskInWorkspace(t.id, fx.b.workspaceId)).toBeUndefined();

    const linked = await createTaskInWorkspace(A, fx.userId, { teamId: fx.a.teamId, title: "L", initiativeId: fx.a.initiativeId, assigneeId: fx.userId });
    expect(linked.initiativeTitle).toBe("Initiative");
  });

  it("scopes reads", async () => {
    const t = await createTaskInWorkspace(fx.a.workspaceId, fx.userId, { teamId: fx.a.teamId, title: "Mine" });
    expect((await getTaskByKeyInWorkspace(fx.a.workspaceId, t.key))?.id).toBe(t.id);
    expect(await getTaskByKeyInWorkspace(fx.b.workspaceId, t.key)).toBeUndefined();
  });

  it("filters unlinked", async () => {
    const ws = await freshWorkspace();
    const t = await team(ws, "Filters");
    const init = randomUUID();
    await db.insert(initiatives).values({ id: init, workspaceId: ws, teamId: t, title: "I", ownerId: fx.userId, startDate: "2026-01-01", endDate: "2026-12-31" });
    const plain = await createTaskInWorkspace(ws, fx.userId, { teamId: t, title: "Plain" });
    await createTaskInWorkspace(ws, fx.userId, { teamId: t, title: "Linked", initiativeId: init });
    const res = await list(ws, { initiativeId: "none" });
    expect(res.items.map((i) => i.id)).toEqual([plain.id]);
    expect(res.total).toBe(1);
  });

  it("counts only", async () => {
    const ws = await freshWorkspace();
    const t = await team(ws, "Counters");
    const low = await createTaskInWorkspace(ws, fx.userId, { teamId: t, title: "Low", priority: "low" });
    const urgent = await createTaskInWorkspace(ws, fx.userId, { teamId: t, title: "Urgent", priority: "urgent" });
    const old = await createTaskInWorkspace(ws, fx.userId, { teamId: t, title: "Old" });
    expect((await list(ws)).items.map((i) => i.id)).toEqual([urgent.id, low.id, old.id]);
    expect(await list(ws, { teamId: t, limit: 0 })).toEqual({ items: [], total: 3 });

    await updateTaskInWorkspace(low.id, ws, { status: "done" });
    await updateTaskInWorkspace(old.id, ws, { status: "done" });
    await db.update(tasks).set({ completedAt: new Date("2026-01-01T12:00:00Z") }).where(eq(tasks.id, old.id));
    const recent = await list(ws, { status: ["done"], completedSince: "2026-06-01" });
    expect(recent.items.map((i) => i.id)).toEqual([low.id]);
  });

  it("adds, lists and deletes comments in the workspace only", async () => {
    const t = await createTaskInWorkspace(fx.a.workspaceId, fx.userId, { teamId: fx.a.teamId, title: "Talk" });
    await expect(addTaskCommentInWorkspace(t.id, fx.b.workspaceId, fx.userId, "no")).rejects.toBeInstanceOf(NotFoundError);
    const c = await addTaskCommentInWorkspace(t.id, fx.a.workspaceId, fx.userId, "hello");
    expect((await listTaskCommentsInWorkspace(t.id, fx.a.workspaceId, 50, 0)).items.map((x) => x.body)).toEqual(["hello"]);
    expect(await deleteTaskCommentInWorkspace(c.id, fx.b.workspaceId)).toBeUndefined();
    expect((await deleteTaskCommentInWorkspace(c.id, fx.a.workspaceId))?.id).toBe(c.id);
    expect((await listTaskCommentsInWorkspace(t.id, fx.a.workspaceId, 50, 0)).total).toBe(0);
  });
});
