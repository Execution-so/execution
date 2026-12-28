import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the schema imports (tables) — they're just symbols used as identifiers
// in the insert calls; we don't need them to actually do anything.
vi.mock("@shared/schema", () => ({
  plans: { _table: "plans" },
  objectives: { _table: "objectives" },
  keyResults: { _table: "keyResults" },
  initiatives: { _table: "initiatives" },
  initiativeKrLinks: { _table: "initiativeKrLinks" },
}));

// Capture inserts. Each insert returns a chainable: .values(data).returning() → row.
// Tests can assert the order + contents of insertCalls.
let insertCalls: Array<{ table: string; values: any }>;
let mockReturningResults: any[];  // queue of rows to return per insert

const buildTxMock = () => ({
  insert: (table: { _table: string }) => ({
    values: (data: any) => {
      insertCalls.push({ table: table._table, values: data });
      const result = mockReturningResults.shift() ?? { id: `auto_${insertCalls.length}` };
      return {
        returning: async () => [result],
      };
    },
  }),
});

vi.mock("../../../storage", () => ({
  getDefaultTeam: vi.fn(async () => ({ id: "team_default", name: "Company", isDefault: true })),
  // The user's rows of the conversation: where a kept baseline has to come from.
  getPulseMessages: vi.fn(async () => []),
}));

vi.mock("../../strategy-graph/event-logger", () => ({
  logStrategyEvent: vi.fn(),
}));

vi.mock("../../teams/team-access", () => ({
  resolveDefaultTeamId: vi.fn(async () => "team_default"),
  TeamAccessError: class extends Error {
    code: string;
    constructor(code: string, msg: string) { super(msg); this.code = code; }
  },
}));

let txShouldThrowAfterNInserts: number | null = null;

vi.mock("../../../db", () => ({
  db: {
    transaction: async (fn: any) => {
      const tx = buildTxMock();
      // If the test set txShouldThrowAfterNInserts, wrap insert to throw after N.
      if (txShouldThrowAfterNInserts !== null) {
        const realInsert = tx.insert.bind(tx);
        const limit = txShouldThrowAfterNInserts;
        tx.insert = (table) => {
          const chain = realInsert(table);
          const realValues = chain.values.bind(chain);
          chain.values = (data) => {
            const r = realValues(data);
            if (insertCalls.length > limit) {
              throw new Error("simulated mid-tx failure");
            }
            return r;
          };
          return chain;
        };
      }
      return fn(tx);
    },
  },
}));

import { performCreateOkr } from "./create-okr-handler";
import { paceKrParents } from "../../../edition-pace";
import { isCloud } from "../../../test-support/edition";
import * as storage from "../../../storage";
import { TeamAccessError } from "../../teams/team-access";

const ctx = {
  workspaceId: "ws_1",
  userId: "u_1",
  userRole: "owner",
  conversationId: "c_1",
  auditActor: { userId: "u_1" },
};

describe("performCreateOkr", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    insertCalls = [];
    mockReturningResults = [];
    txShouldThrowAfterNInserts = null;
  });

  it.each([
    [[], undefined],
    [["Growth", "Retention"], undefined],
    [["Growth", "Retention"], "Wrong title"],
    [["Growth", "Growth"], "Growth"],
  ] as const)("rejects unresolved links before writing a plan (%j, %s)", async (titles, linkedKrTitle) => {
    await expect(performCreateOkr({
      objective: { title: "Improve service" },
      keyResults: titles.map(title => ({ title, target: 5, unit: "count" })),
      initiatives: [{ title: "Faster dispatch", linkedKrTitle }],
    }, ctx)).rejects.toThrow(/Key Result/);
    expect(insertCalls).toEqual([]);
  });

  it("links by title to the second Key Result and uses the specified start for its default end", async () => {
    mockReturningResults = [{ id: "p" }, { id: "o" }, { id: "k1" }, { id: "k2" }, { id: "i" }, { id: "link" }];
    await performCreateOkr({
      objective: { title: "Improve service" },
      keyResults: ["Growth", "Retention"].map(title => ({ title, target: 5, unit: "count" })),
      initiatives: [{ title: "Faster dispatch", linkedKrTitle: "Retention", startDate: "2030-01-01" }],
    }, ctx);
    expect(insertCalls.at(-1)?.values).toMatchObject({ initiativeId: "i", keyResultId: "k2" });
    expect(insertCalls.at(-2)?.values.endDate).toBe("2030-04-01");
  });

  it("creates plan + objective + KRs (happy path, no initiatives)", async () => {
    mockReturningResults = [
      { id: "plan_1", name: "Test Plan", workspaceId: "ws_1", ownerId: "u_1", teamId: "team_default", status: "active" },
      { id: "obj_1", title: "Grow revenue", ownerId: "u_1" },
      { id: "kr_0" },
      { id: "kr_1" },
    ];
    const result = await performCreateOkr(
      {
        objective: { title: "Grow revenue", description: "" },
        keyResults: [
          { title: "MRR to $100k", target: 100000, baseline: 50000, unit: "$" },
          { title: "Churn below 3%", target: 3, baseline: 5, unit: "%" },
        ],
      },
      ctx,
    );

    expect(result.planId).toBe("plan_1");
    expect(result.objectiveId).toBe("obj_1");
    expect(result.keyResultIds).toEqual(["kr_0", "kr_1"]);
    expect(result.initiativeIds).toEqual([]);
    expect(result.summary).toContain("2 KR(s)");
    expect(result.summary).toContain("0 initiative(s)");
    // Patch #12: verify ALL writes went through tx (insertCalls), not the global db.
    expect(insertCalls.map((c) => c.table)).toEqual(["plans", "objectives", "keyResults", "keyResults"]);
  });

  // fails_when=create_okr stops asking the seam, or links outside the transaction.
  it.runIf(isCloud)("asks which parents it may link before the transaction, then links each Key Result inside it", async () => {
    const seam = paceKrParents!;
    const linkable = vi.spyOn(seam, "linkable").mockResolvedValue(new Set(["parent_1"]));
    const link = vi.spyOn(seam, "link").mockResolvedValue();
    mockReturningResults = [{ id: "plan_1", name: "P", workspaceId: "ws_1" }, { id: "obj_1", title: "O" }, { id: "kr_0" }, { id: "kr_1" }];
    try {
      await performCreateOkr(
        {
          objective: { title: "Grow revenue", description: "" },
          keyResults: [
            { title: "A", target: 1, unit: "count", seamField: "parent_1" }, // the paid seam reads its own field
            { title: "B", target: 2, unit: "count" },
          ],
        } as any,
        ctx,
      );
      expect(linkable).toHaveBeenCalledTimes(1);
      expect(linkable.mock.calls[0][0]).toBe("ws_1");
      expect(link).toHaveBeenCalledTimes(2);
      const [tx, krId, kr, allowed] = link.mock.calls[0];
      expect(tx).toHaveProperty("insert");
      expect(krId).toBe("kr_0");
      expect(kr).toMatchObject({ title: "A", seamField: "parent_1" });
      expect(allowed).toEqual(new Set(["parent_1"]));
    } finally {
      linkable.mockRestore();
      link.mockRestore();
    }
  });

  it("creates initiatives with resolved default team", async () => {
    mockReturningResults = [
      { id: "plan_1", name: "Test", workspaceId: "ws_1", ownerId: "u_1", teamId: null, status: "active" },
      { id: "obj_1", title: "Q2 obj", ownerId: "u_1" },
      { id: "kr_0" },
      { id: "init_A" },
      // initiativeKrLinks insert for init_A
      { id: "link_A" },
      { id: "init_B" },
      // initiativeKrLinks insert for init_B
      { id: "link_B" },
    ];
    const result = await performCreateOkr(
      {
        objective: { title: "Q2 obj" },
        keyResults: [{ title: "KR1", target: 100, baseline: 0, unit: "count" }],
        initiatives: [
          { title: "Initiative A" },
          { title: "Initiative B" },
        ],
      },
      ctx,
    );

    expect(result.initiativeIds).toHaveLength(2);
    // Verify two initiative inserts happened inside the tx.
    expect(insertCalls.filter((c) => c.table === "initiatives")).toHaveLength(2);
    // Verify two initiativeKrLinks inserts happened inside the tx.
    expect(insertCalls.filter((c) => c.table === "initiativeKrLinks")).toHaveLength(2);
  });

  it("throws when user belongs to multiple teams (TeamAccessError TEAM_REQUIRED)", async () => {
    const teamAccess = await import("../../teams/team-access");
    (teamAccess.resolveDefaultTeamId as any).mockRejectedValueOnce(
      new TeamAccessError("TEAM_REQUIRED", "multiple teams"),
    );

    await expect(
      performCreateOkr(
        {
          objective: { title: "Test" },
          keyResults: [{ title: "KR", target: 1, baseline: 0, unit: "count" }],
          initiatives: [{ title: "X" }],
        },
        ctx,
      ),
    ).rejects.toThrow(/multiple teams/);
    // Patch #12: TeamAccessError fails BEFORE the transaction opens, so no
    // inserts should have been attempted at all.
    expect(insertCalls).toEqual([]);
  });

  // Patch #12 (2026-05-08): the rollback test that the original plan promised
  // but didn't actually verify. With the fake-transaction implementation, this
  // test would have failed silently — partial commits on mid-tx failure.
  it("rolls back ALL writes if a mid-transaction insert throws (Patch #12 verification)", async () => {
    mockReturningResults = [
      { id: "plan_1", name: "Tx Rollback Test", workspaceId: "ws_1", ownerId: "u_1", teamId: null, status: "active" },
      { id: "obj_1", title: "X", ownerId: "u_1" },
      { id: "kr_0" },
    ];
    // Throw on the 4th insert (the second KR), AFTER plan + objective + KR1 wrote.
    txShouldThrowAfterNInserts = 3;

    await expect(
      performCreateOkr(
        {
          objective: { title: "Tx Rollback Test" },
          keyResults: [
            { title: "KR1", target: 1, baseline: 0, unit: "count" },
            { title: "KR2", target: 1, baseline: 0, unit: "count" },
          ],
        },
        ctx,
      ),
    ).rejects.toThrow(/simulated mid-tx failure/);

    // The mock tx threw, so Drizzle would call the underlying ROLLBACK on a
    // real DB. In our mock, we can't observe rollback directly, but we CAN
    // observe that the post-commit logStrategyEvent calls did NOT fire — they
    // only run after the transaction returns successfully. If they fired, the
    // implementation moved logStrategyEvent inside the tx (regression).
    const eventLogger = await import("../../strategy-graph/event-logger");
    expect(eventLogger.logStrategyEvent).not.toHaveBeenCalled();
  });
});
