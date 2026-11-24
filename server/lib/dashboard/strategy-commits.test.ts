// Load .env before importing server/db so DATABASE_URL is populated.
// Vitest does not auto-load .env, and the project's pg Pool reads
// process.env.DATABASE_URL at module load time.
import "dotenv/config";
import { describe, it, expect, beforeEach } from "vitest";
// Bypass the vitest db-stub alias by using a path that does not literally
// match the alias keys ("../db" / "./db"). See vitest.config.ts comment.
import { db } from "../../../server/db";
import {
  workspaces,
  users,
  auditLogs,
  strategyEvents,
} from "../../../shared/schema";
import { eq } from "drizzle-orm";
import { getStrategyCommits } from "./strategy-commits";
import { PACE_SYSTEM_USER_ID } from "../../scripts/seed-pace-system-user";

const ws = "ws-test-commits";

describe("getStrategyCommits", () => {
  beforeEach(async () => {
    await db.delete(auditLogs).where(eq(auditLogs.workspaceId, ws));
    await db.delete(strategyEvents).where(eq(strategyEvents.workspaceId, ws));
    await db.delete(workspaces).where(eq(workspaces.id, ws));
    await db
      .insert(workspaces)
      .values({ id: ws, name: "W", slug: "w-commits" });
    // Seed mira + pace-system if missing
    await db
      .insert(users)
      .values({ id: "u-mira", email: "mira@x", fullName: "Mira K." })
      .onConflictDoNothing();
    await db
      .insert(users)
      .values({
        id: PACE_SYSTEM_USER_ID,
        email: "pace@system.getvelocity.ai",
        fullName: "Pace",
      })
      .onConflictDoNothing();
  });

  it("returns empty list when no high-signal events exist", async () => {
    const out = await getStrategyCommits(ws, 10);
    expect(out.commits).toEqual([]);
  });

  it("reads plan rows from audit_logs (the complete plan source)", async () => {
    await db.insert(auditLogs).values([
      {
        id: "audit-1234567",
        workspaceId: ws,
        userId: "u-mira",
        entityType: "plan",
        entityId: "p1",
        action: "plan_created",
        actorKind: "user",
      },
    ] as any);
    const out = await getStrategyCommits(ws, 10);
    expect(out.commits.length).toBe(1);
    expect(out.commits[0].title).toBe("Created new strategy plan");
    expect(out.commits[0].diff).toBe("+1 plan");
    expect(out.commits[0].sha.length).toBe(6);
    expect(out.commits[0].author.isPace).toBe(false);
    expect(out.commits[0].author.name).toBe("Mira K.");
  });

  // fails_when=the dashboard prints an audit action's name for a plan made
  // without the interview ("plan · onboarding_quick_start_created")
  it("names the quick start plan and the sample plan in words", async () => {
    await db.insert(auditLogs).values([
      {
        id: "audit-qs-00001",
        workspaceId: ws,
        userId: "u-mira",
        entityType: "plan",
        entityId: "p1",
        action: "onboarding_quick_start_created",
        actorKind: "user",
      },
      {
        id: "audit-sd-00002",
        workspaceId: ws,
        userId: "u-mira",
        entityType: "plan",
        entityId: "p2",
        action: "onboarding_sample_data_created",
        actorKind: "user",
      },
    ] as any);
    const out = await getStrategyCommits(ws, 10);
    expect(out.commits.map((c) => c.title).sort()).toEqual([
      "Created a plan from Key Results",
      "Created the sample plan",
    ]);
    expect(out.commits.map((c) => c.diff)).toEqual(["+1 plan", "+1 plan"]);
  });

  it("reads decision rows from strategy_events (the only source for decisions)", async () => {
    // Pre-2026-05-17 this test wrote decision rows to audit_logs and they
    // surfaced because the read-side filter accepted entity_type='decision'.
    // In prod, no writer ever puts a decision in audit_logs — they all go to
    // strategy_events via logStrategyEvent (see storage.ts:3867). The
    // reconciliation now reads decisions from their actual table-of-record.
    //
    // userId omitted so we don't race with seed-pace-system-user.test.ts
    // (which deletes the pace-system row in parallel and would FK-fail this
    // insert). source='pace' is sufficient for isPace detection.
    await db.insert(strategyEvents).values([
      {
        id: "se-decision-abc",
        workspaceId: ws,
        entityType: "decision",
        entityId: "d1",
        eventType: "decision_made",
        source: "pace",
        payload: { title: "Pivot to enterprise", impact: "high" },
      },
    ] as any);
    const out = await getStrategyCommits(ws, 10);
    expect(out.commits.length).toBe(1);
    expect(out.commits[0].title).toBe("Captured strategy decision");
    expect(out.commits[0].diff).toBe("+1 decision");
    expect(out.commits[0].author.isPace).toBe(true);
  });

  it("reads key_result created events from strategy_events", async () => {
    await db.insert(strategyEvents).values([
      {
        id: "se-kr-created",
        workspaceId: ws,
        userId: "u-mira",
        entityType: "key_result",
        entityId: "kr1",
        eventType: "okr_created",
        source: "manual",
        payload: { title: "NDR target", target: "120%" },
      },
    ] as any);
    const out = await getStrategyCommits(ws, 10);
    expect(out.commits.length).toBe(1);
    expect(out.commits[0].title).toBe("Added new key result");
    expect(out.commits[0].diff).toBe("+1 KR");
  });

  it("treats okr_modified with newStatus in payload as a status change", async () => {
    // storage.ts:756 (updateKeyResult) emits okr_modified with oldStatus +
    // newStatus in payload ONLY when the modification is a status flip.
    // Other updates (title, baseline, target, current value) leave those
    // fields out. The reader uses payload.newStatus presence to discriminate.
    await db.insert(strategyEvents).values([
      {
        id: "se-kr-status",
        workspaceId: ws,
        userId: "u-mira",
        entityType: "key_result",
        entityId: "kr2",
        eventType: "okr_modified",
        source: "manual",
        payload: { newStatus: "at_risk", oldStatus: "on_track" },
      },
      {
        id: "se-kr-titled",
        workspaceId: ws,
        userId: "u-mira",
        entityType: "key_result",
        entityId: "kr3",
        eventType: "okr_modified",
        source: "manual",
        payload: { changes: ["title"] },
      },
    ] as any);
    const out = await getStrategyCommits(ws, 10);
    const statusRow = out.commits.find((c) => c.id === "se-kr-status");
    const titleRow = out.commits.find((c) => c.id === "se-kr-titled");
    expect(statusRow?.title).toBe("KR status updated");
    expect(titleRow?.title).toBe("Updated key result");
  });

  it("reads agent_action completion events from strategy_events", async () => {
    // agent-router.ts:167 emits eventType="initiative_completed" under
    // entity_type='agent_action' when Pace executes an approved action.
    // Read translates that to action='executed' so titleFor matches.
    // userId omitted to avoid the parallel seed-pace-system-user race.
    await db.insert(strategyEvents).values([
      {
        id: "se-aa-done",
        workspaceId: ws,
        entityType: "agent_action",
        entityId: "aa1",
        eventType: "initiative_completed",
        source: "pace",
        payload: { actionType: "jira_create_issues", externalIds: ["GV-1"] },
      },
    ] as any);
    const out = await getStrategyCommits(ws, 10);
    expect(out.commits.length).toBe(1);
    expect(out.commits[0].title).toBe("Pace executed action");
    expect(out.commits[0].diff).toBe("+1 action");
    expect(out.commits[0].author.isPace).toBe(true);
  });

  it("merges audit_logs (plans) and strategy_events (KRs/decisions/agent_actions) ordered newest-first", async () => {
    const now = Date.now();
    const mkDate = (msAgo: number) => new Date(now - msAgo);
    await db.insert(auditLogs).values([
      {
        id: "audit-plan-old",
        workspaceId: ws,
        userId: "u-mira",
        entityType: "plan",
        entityId: "p-old",
        action: "plan_created",
        actorKind: "user",
        createdAt: mkDate(60_000), // 1 min ago
      },
      {
        id: "audit-plan-new",
        workspaceId: ws,
        userId: "u-mira",
        entityType: "plan",
        entityId: "p-new",
        action: "plan_updated",
        actorKind: "user",
        createdAt: mkDate(10_000), // 10s ago — newest of all
      },
    ] as any);
    await db.insert(strategyEvents).values([
      {
        id: "se-kr-mid",
        workspaceId: ws,
        userId: "u-mira",
        entityType: "key_result",
        entityId: "kr-mid",
        eventType: "okr_created",
        source: "manual",
        createdAt: mkDate(30_000), // 30s ago — middle
      },
      {
        id: "se-decision-oldest",
        workspaceId: ws,
        // userId omitted to avoid the parallel seed-pace-system-user race.
        entityType: "decision",
        entityId: "d-old",
        eventType: "decision_made",
        source: "pace",
        createdAt: mkDate(120_000), // 2 min ago — oldest
      },
    ] as any);
    const out = await getStrategyCommits(ws, 10);
    expect(out.commits.length).toBe(4);
    // Newest first: plan_updated (10s), kr_created (30s), plan_created (60s), decision (2min)
    expect(out.commits.map((c) => c.id)).toEqual([
      "audit-plan-new",
      "se-kr-mid",
      "audit-plan-old",
      "se-decision-oldest",
    ]);
  });

  it("does not leak rows from other workspaces", async () => {
    const otherWs = "ws-test-commits-other";
    await db.delete(auditLogs).where(eq(auditLogs.workspaceId, otherWs));
    await db.delete(strategyEvents).where(eq(strategyEvents.workspaceId, otherWs));
    await db.delete(workspaces).where(eq(workspaces.id, otherWs));
    await db
      .insert(workspaces)
      .values({ id: otherWs, name: "W2", slug: "w-commits-other" });
    await db.insert(strategyEvents).values([
      {
        id: "se-leak-attempt",
        workspaceId: otherWs, // different workspace!
        userId: "u-mira",
        entityType: "decision",
        entityId: "d-leak",
        eventType: "decision_made",
        source: "pace",
        payload: {},
      },
    ] as any);
    const out = await getStrategyCommits(ws, 10);
    expect(out.commits).toEqual([]);
  });
});
