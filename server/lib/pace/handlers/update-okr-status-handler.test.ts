import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@shared/schema", () => ({
  keyResults: { _table: "keyResults" },
  krCheckins: { _table: "krCheckins" },
  objectives: { _table: "objectives" },
  plans: { _table: "plans" },
}));

let insertCalls: Array<{ table: string; values: any }>;
let updateCalls: Array<{ table: string; values: any; whereRef?: unknown }>;
let mockReturningResults: any[];
let mockLookups: {
  kr?: any;
  objective?: any;
  plan?: any;
};

const buildTxMock = () => ({
  insert: (table: { _table: string }) => ({
    values: (data: any) => {
      insertCalls.push({ table: table._table, values: data });
      const result = mockReturningResults.shift() ?? { id: `auto_${insertCalls.length}` };
      return { returning: async () => [result] };
    },
  }),
  update: (table: { _table: string }) => ({
    set: (data: any) => ({
      where: (whereRef: unknown) => {
        updateCalls.push({ table: table._table, values: data, whereRef });
        const result = mockReturningResults.shift() ?? { id: "auto_update" };
        return { returning: async () => [result] };
      },
    }),
  }),
});

vi.mock("../../strategy-graph/event-logger", () => ({
  logStrategyEvent: vi.fn(),
}));

// The handler reaches the narratives through the edition seam (empty in the public copy).
vi.mock("../../../edition-pace", async (orig) => ({
  ...(await orig<typeof import("../../../edition-pace")>()),
  markPlanNarrativeStaleForEntities: vi.fn(),
  markKrNarrativeStaleForEntities: vi.fn(),
}));

// The Key Result lookup is scoped to the caller's workspace; the real-database
// proof is in write-tools.scoping.test.ts. Here it answers from mockLookups.kr.
vi.mock("../../../storage-scoped", () => ({
  getKeyResultInWorkspace: vi.fn(async () => mockLookups.kr),
}));

let txShouldThrowOnInsert = false;

vi.mock("../../../db", () => ({
  db: {
    select: () => ({
      from: (table: { _table: string }) => ({
        where: () => ({
          limit: async () => {
            if (table._table === "keyResults") return mockLookups.kr ? [mockLookups.kr] : [];
            if (table._table === "objectives") return mockLookups.objective ? [mockLookups.objective] : [];
            if (table._table === "plans") return mockLookups.plan ? [mockLookups.plan] : [];
            return [];
          },
        }),
      }),
    }),
    transaction: async (fn: any) => {
      const tx = buildTxMock();
      if (txShouldThrowOnInsert) {
        const realInsert = tx.insert.bind(tx);
        tx.insert = (table) => {
          const chain = realInsert(table);
          const realValues = chain.values.bind(chain);
          chain.values = (data) => {
            const r = realValues(data);
            throw new Error("simulated mid-tx insert failure");
          };
          return chain;
        };
      }
      return fn(tx);
    },
  },
}));

import { performUpdateOkrStatus } from "./update-okr-status-handler";

const ctx = {
  workspaceId: "ws_1",
  userId: "u_1",
  userRole: "owner",
  conversationId: "c_1",
  auditActor: { userId: "u_1" },
};

describe("performUpdateOkrStatus", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    insertCalls = [];
    updateCalls = [];
    mockReturningResults = [];
    mockLookups = {};
    txShouldThrowOnInsert = false;
  });

  it("updates the KR status (no comment) and emits okr_modified event", async () => {
    mockLookups.kr = {
      id: "kr_1",
      title: "Revenue",
      status: "at_risk",
      currentValue: "100",
      objectiveId: "obj_1",
      ownerId: "owner_u",
    };
    mockLookups.objective = { id: "obj_1", planId: "plan_1" };
    mockLookups.plan = { id: "plan_1", workspaceId: "ws_1", teamId: "team_1" };
    mockReturningResults = [
      { id: "kr_1", title: "Revenue", status: "on_track", currentValue: "100", objectiveId: "obj_1", ownerId: "owner_u" },
    ];

    const result = await performUpdateOkrStatus(
      { keyResultId: "kr_1", status: "on_track" },
      ctx,
    );

    expect(result.keyResultId).toBe("kr_1");
    expect(result.newStatus).toBe("on_track");
    expect(result.summary).toContain("Revenue");
    expect(updateCalls.map((c) => c.table)).toEqual(["keyResults"]);
    expect(updateCalls[0].values).toMatchObject({ status: "on_track" });
    expect(updateCalls[0].values.updatedAt).toBeInstanceOf(Date);
    // No check-in when comment omitted
    expect(insertCalls).toEqual([]);

    const eventLogger = await import("../../strategy-graph/event-logger");
    expect(eventLogger.logStrategyEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws_1",
        eventType: "okr_modified",
        entityType: "key_result",
        entityId: "kr_1",
        teamId: "team_1",
        source: "pace_tool",
        payload: expect.objectContaining({ oldStatus: "at_risk", newStatus: "on_track" }),
      }),
    );
  });

  it("inserts a krCheckin when a comment is supplied", async () => {
    mockLookups.kr = {
      id: "kr_1",
      title: "Revenue",
      status: "at_risk",
      currentValue: "100",
      objectiveId: "obj_1",
      ownerId: "owner_u",
    };
    mockLookups.objective = { id: "obj_1", planId: "plan_1" };
    mockLookups.plan = { id: "plan_1", workspaceId: "ws_1", teamId: null };
    mockReturningResults = [
      { id: "kr_1", title: "Revenue", status: "on_track" },
      { id: "checkin_1" },
    ];

    await performUpdateOkrStatus(
      { keyResultId: "kr_1", status: "on_track", comment: "Closed two enterprise deals." },
      ctx,
    );

    expect(updateCalls.map((c) => c.table)).toEqual(["keyResults"]);
    expect(insertCalls.map((c) => c.table)).toEqual(["krCheckins"]);
    expect(insertCalls[0].values).toMatchObject({
      keyResultId: "kr_1",
      userId: "u_1",
      previousValue: "100",
      newValue: "100",
      status: "on_track",
      comment: "Closed two enterprise deals.",
    });
  });

  it("throws a Pace-shaped error when the KR does not exist", async () => {
    mockLookups.kr = undefined;

    await expect(
      performUpdateOkrStatus({ keyResultId: "kr_missing", status: "on_track" }, ctx),
    ).rejects.toThrow(/couldn't find/i);

    // No tx writes attempted.
    expect(insertCalls).toEqual([]);
    expect(updateCalls).toEqual([]);
  });

  it("does NOT emit strategy event when the check-in insert fails mid-tx", async () => {
    mockLookups.kr = {
      id: "kr_1",
      title: "Revenue",
      status: "at_risk",
      currentValue: "100",
      objectiveId: "obj_1",
      ownerId: "owner_u",
    };
    mockLookups.objective = { id: "obj_1", planId: "plan_1" };
    mockLookups.plan = { id: "plan_1", workspaceId: "ws_1", teamId: null };
    mockReturningResults = [{ id: "kr_1", title: "Revenue", status: "on_track" }];
    txShouldThrowOnInsert = true;

    await expect(
      performUpdateOkrStatus(
        { keyResultId: "kr_1", status: "on_track", comment: "Will fail" },
        ctx,
      ),
    ).rejects.toThrow(/simulated mid-tx/);

    // Update was attempted inside the tx (rolled back in real Postgres).
    // Strategy event is post-commit only — it must NOT have fired.
    const eventLogger = await import("../../strategy-graph/event-logger");
    expect(eventLogger.logStrategyEvent).not.toHaveBeenCalled();
  });

  it("marks the plan-detail and kr-detail narratives stale for the KR after a successful status update", async () => {
    mockLookups.kr = {
      id: "kr_1",
      title: "Revenue",
      status: "at_risk",
      currentValue: "100",
      objectiveId: "obj_1",
      ownerId: "owner_u",
    };
    mockLookups.objective = { id: "obj_1", planId: "plan_1" };
    mockLookups.plan = { id: "plan_1", workspaceId: "ws_1", teamId: "team_1" };
    mockReturningResults = [
      { id: "kr_1", title: "Revenue", status: "on_track" },
    ];

    await performUpdateOkrStatus(
      { keyResultId: "kr_1", status: "on_track" },
      ctx,
    );

    const planStale = await import("../../../edition-pace");
    const krStale = await import("../../../edition-pace");
    expect(planStale.markPlanNarrativeStaleForEntities).toHaveBeenCalledWith(
      "kr",
      "kr_1",
      "ws_1",
    );
    expect(krStale.markKrNarrativeStaleForEntities).toHaveBeenCalledWith(
      "kr",
      "kr_1",
      "ws_1",
    );
  });

  it("does not fail the handler when the staleness mark throws (best-effort, warn-only)", async () => {
    mockLookups.kr = {
      id: "kr_1",
      title: "Revenue",
      status: "at_risk",
      currentValue: "100",
      objectiveId: "obj_1",
      ownerId: "owner_u",
    };
    mockLookups.objective = { id: "obj_1", planId: "plan_1" };
    mockLookups.plan = { id: "plan_1", workspaceId: "ws_1", teamId: "team_1" };
    mockReturningResults = [
      { id: "kr_1", title: "Revenue", status: "on_track" },
    ];

    const krStale = await import("../../../edition-pace");
    (krStale.markKrNarrativeStaleForEntities as any).mockRejectedValueOnce(
      new Error("staleness boom"),
    );

    const result = await performUpdateOkrStatus(
      { keyResultId: "kr_1", status: "on_track" },
      ctx,
    );

    expect(result.keyResultId).toBe("kr_1");
  });
});
