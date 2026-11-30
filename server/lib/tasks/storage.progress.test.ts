/**
 * Initiative progress from tasks (D3): done / (all but cancelled), computed in the
 * task write's transaction. Real DB.
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";

vi.mock("../dashboard/__mocks__/db-stub", () => import("../../db"));

import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import { db } from "../../db";
import { initiatives, tasks } from "@shared/schema";
import { seedTwoWorkspaces, type TwoWorkspaceFixture } from "../../__test-helpers/workspace-fixture";
import { createTaskInWorkspace, deleteTaskInWorkspace, recomputeInitiativeProgressFromTasks, updateTaskInWorkspace } from "./storage";

let fx: TwoWorkspaceFixture;
beforeAll(async () => {
  fx = await seedTwoWorkspaces();
}, 30_000);
afterAll(async () => {
  await fx.cleanup();
});

async function init(over: Partial<typeof initiatives.$inferInsert> = {}): Promise<string> {
  const id = randomUUID();
  await db.insert(initiatives).values({
    id,
    workspaceId: fx.a.workspaceId,
    teamId: fx.a.teamId,
    title: "Work",
    ownerId: fx.userId,
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    status: "in_progress",
    ...over,
  });
  return id;
}
const mk = (initiativeId: string, status?: "done" | "cancelled" | "todo") =>
  createTaskInWorkspace(fx.a.workspaceId, fx.userId, { teamId: fx.a.teamId, title: "T", initiativeId, status });
const progress = async (id: string) =>
  (await db.select().from(initiatives).where(eq(initiatives.id, id)))[0].progressPercentage;

describe("initiative progress from tasks", () => {
  it("counts done over all but cancelled", async () => {
    const id = await init();
    await mk(id, "done");
    await mk(id, "cancelled");
    await mk(id, "todo");
    expect(await progress(id)).toBe("50.00");
  });

  it("replaces a hand-typed progress when a task arrives", async () => {
    const id = await init({ progressPercentage: "60" });
    await mk(id, "todo");
    expect(await progress(id)).toBe("0.00");
  });

  it("leaves an initiative with an external link alone", async () => {
    const id = await init({ externalLink: "https://x.test/1", progressPercentage: "60" });
    await mk(id, "done");
    expect(await progress(id)).toBe("60.00");
  });

  it("keeps the last value when all tasks are removed", async () => {
    const id = await init();
    const t = await mk(id, "done");
    expect(await progress(id)).toBe("100.00");
    await deleteTaskInWorkspace(t.id, fx.a.workspaceId);
    expect(await progress(id)).toBe("100.00");
  });

  it("moving a task recomputes the old and the new initiative", async () => {
    const a = await init();
    const b = await init();
    const t = await mk(a, "done");
    await mk(a, "todo");
    await updateTaskInWorkspace(t.id, fx.a.workspaceId, { initiativeId: b });
    expect(await progress(a)).toBe("0.00");
    expect(await progress(b)).toBe("100.00");
  });

  it("freezes when closed", async () => {
    for (const status of ["completed", "cancelled"] as const) {
      const id = await init({ status, progressPercentage: "100" });
      const t = await mk(id, "todo");
      await updateTaskInWorkspace(t.id, fx.a.workspaceId, { status: "cancelled" });
      expect(await progress(id)).toBe("100.00");
      await db.update(initiatives).set({ status: "in_progress" }).where(eq(initiatives.id, id));
      await mk(id, "done");
      expect(await progress(id)).toBe("100.00");
      await mk(id, "todo");
      expect(await progress(id)).toBe("50.00");
    }
  });

  it("does not lose a concurrent writer's task", async () => {
    const id = await init();
    let pending!: Promise<unknown>;
    await db.transaction(async (tx) => {
      await tx.insert(tasks).values({ workspaceId: fx.a.workspaceId, teamId: fx.a.teamId, number: 9001, title: "A", initiativeId: id, status: "todo" });
      await recomputeInitiativeProgressFromTasks(id, fx.a.workspaceId, tx); // holds the initiative lock
      pending = mk(id, "done"); // inserts, then waits on the lock
      await new Promise((r) => setTimeout(r, 300));
    });
    await pending;
    expect(await progress(id)).toBe("50.00");
  });
});
