import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock schema tables — they're symbols in insert calls; we just need identifiers.
vi.mock("@shared/schema", () => ({
  initiatives: { _table: "initiatives" },
  initiativeKrLinks: { _table: "initiativeKrLinks" },
}));

// Capture inserts inside the tx. Each insert returns a chainable
// .values(data).returning() that yields a row from mockReturningResults.
let insertCalls: Array<{ table: string; values: any }>;
let mockReturningResults: any[];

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

vi.mock("../../strategy-graph/event-logger", () => ({
  logStrategyEvent: vi.fn(),
}));

vi.mock("../../teams/team-access", () => ({
  canAssignToTeam: vi.fn(async () => true),
  resolveDefaultTeamId: vi.fn(async () => "team_default"),
  TeamAccessError: class extends Error {
    code: string;
    constructor(code: string, msg: string) { super(msg); this.code = code; }
  },
}));

// The Key Result lookup is scoped to the caller's workspace; the real-database
// proof is in write-tools.scoping.test.ts. Here it finds the row unless a case says not.
const krLookup = vi.hoisted(() => ({ found: true }));
vi.mock("../../../storage-scoped", () => ({
  getKeyResultInWorkspace: vi.fn(async (id: string) => (krLookup.found ? { id } : undefined)),
}));

let txShouldThrowAfterNInserts: number | null = null;

vi.mock("../../../db", () => ({
  db: {
    transaction: async (fn: any) => {
      const tx = buildTxMock();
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

import { performCreateInitiative } from "./create-initiative-handler";
import * as teamAccess from "../../teams/team-access";
import { TeamAccessError } from "../../teams/team-access";

const ctx = {
  workspaceId: "ws_1",
  userId: "u_1",
  userRole: "owner",
  conversationId: "c_1",
  auditActor: { userId: "u_1" },
};

describe("performCreateInitiative", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    insertCalls = [];
    mockReturningResults = [];
    txShouldThrowAfterNInserts = null;
    krLookup.found = true;
  });

  it.each([
    ["2030-02-29", "2030-03-16"],
    ["2030-03-16", "2030-03-15"],
    ["2030-03-16", "later"],
  ])("refuses invalid dates %s to %s before saving", async (startDate, endDate) => {
    await expect(performCreateInitiative({ title: "Dispatch", keyResultId: "kr", startDate, endDate }, ctx))
      .rejects.toThrow(/date/);
    expect(insertCalls).toEqual([]);
  });

  it("writes nothing when the Key Result is not one of this workspace's", async () => {
    krLookup.found = false;

    await expect(
      performCreateInitiative({ title: "Ship billing v2", keyResultId: "kr_elsewhere" }, ctx),
    ).rejects.toThrow(/couldn't find the key result/);

    expect(insertCalls).toEqual([]);
    expect(teamAccess.resolveDefaultTeamId).not.toHaveBeenCalled();
  });

  it("creates an initiative and links it to the KR (happy path, default team)", async () => {
    mockReturningResults = [
      { id: "init_1", title: "Ship billing v2", workspaceId: "ws_1", ownerId: "u_1", teamId: "team_default", status: "not_started" },
      { id: "link_1" },
    ];

    const result = await performCreateInitiative(
      {
        title: "Ship billing v2",
        description: "Migrate billing to Stripe",
        keyResultId: "kr_42",
      },
      ctx,
    );

    expect(result.initiativeId).toBe("init_1");
    expect(result.linkedKeyResultId).toBe("kr_42");
    expect(result.teamId).toBe("team_default");
    expect(result.summary).toContain("Ship billing v2");
    // Both inserts went through the tx, in order.
    expect(insertCalls.map((c) => c.table)).toEqual(["initiatives", "initiativeKrLinks"]);
  });

  it("defaults startDate to today and endDate to today + 90 days when omitted", async () => {
    mockReturningResults = [
      { id: "init_2", title: "X", workspaceId: "ws_1", ownerId: "u_1", teamId: "team_default", status: "not_started" },
      { id: "link_2" },
    ];

    await performCreateInitiative(
      { title: "X", keyResultId: "kr_1" },
      ctx,
    );

    const initInsert = insertCalls.find((c) => c.table === "initiatives");
    const today = new Date().toISOString().split("T")[0];
    const ninetyDaysOut = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000)
      .toISOString()
      .split("T")[0];
    expect(initInsert!.values.startDate).toBe(today);
    expect(initInsert!.values.endDate).toBe(ninetyDaysOut);
    expect(initInsert!.values.status).toBe("not_started");
  });

  it("honors explicit dates + status + description from input", async () => {
    mockReturningResults = [
      { id: "init_3", title: "Y", workspaceId: "ws_1", ownerId: "u_1", teamId: "team_default", status: "in_progress" },
      { id: "link_3" },
    ];

    await performCreateInitiative(
      {
        title: "Y",
        description: "Specific scope",
        keyResultId: "kr_1",
        status: "in_progress",
        startDate: "2026-05-01",
        endDate: "2026-08-15",
      },
      ctx,
    );

    const initInsert = insertCalls.find((c) => c.table === "initiatives");
    expect(initInsert!.values).toMatchObject({
      title: "Y",
      description: "Specific scope",
      status: "in_progress",
      startDate: "2026-05-01",
      endDate: "2026-08-15",
    });
  });

  it("uses input.teamId when provided and canAssignToTeam allows", async () => {
    mockReturningResults = [
      { id: "init_4", title: "Z", workspaceId: "ws_1", ownerId: "u_1", teamId: "team_pricing", status: "not_started" },
      { id: "link_4" },
    ];
    (teamAccess.canAssignToTeam as any).mockResolvedValueOnce(true);

    const result = await performCreateInitiative(
      { title: "Z", keyResultId: "kr_1", teamId: "team_pricing" },
      ctx,
    );

    expect(result.teamId).toBe("team_pricing");
    expect(teamAccess.canAssignToTeam).toHaveBeenCalledWith("u_1", "ws_1", "owner", "team_pricing");
    // resolveDefaultTeamId NOT called when input.teamId is supplied
    expect(teamAccess.resolveDefaultTeamId).not.toHaveBeenCalled();
  });

  it("throws when input.teamId is provided but canAssignToTeam returns false", async () => {
    (teamAccess.canAssignToTeam as any).mockResolvedValueOnce(false);

    await expect(
      performCreateInitiative(
        { title: "Z", keyResultId: "kr_1", teamId: "team_bogus" },
        ctx,
      ),
    ).rejects.toThrow(/team_bogus/);
    // No inserts attempted — failed before transaction opens.
    expect(insertCalls).toEqual([]);
  });

  it("throws with a Pace-shaped message when user belongs to multiple teams (TEAM_REQUIRED)", async () => {
    (teamAccess.resolveDefaultTeamId as any).mockRejectedValueOnce(
      new TeamAccessError("TEAM_REQUIRED", "multiple teams"),
    );

    await expect(
      performCreateInitiative(
        { title: "X", keyResultId: "kr_1" },
        ctx,
      ),
    ).rejects.toThrow(/multiple teams/);
    // No inserts attempted — failed before tx opens.
    expect(insertCalls).toEqual([]);
  });

  it("rolls back BOTH inserts when the link insert throws mid-tx", async () => {
    mockReturningResults = [
      { id: "init_5", title: "Rollback test", workspaceId: "ws_1", ownerId: "u_1", teamId: "team_default", status: "not_started" },
    ];
    // Throw after the first insert (initiatives) — second insert (link) explodes
    txShouldThrowAfterNInserts = 1;

    await expect(
      performCreateInitiative(
        { title: "Rollback test", keyResultId: "kr_doomed" },
        ctx,
      ),
    ).rejects.toThrow(/simulated mid-tx failure/);

    // Both inserts attempted (one succeeded, second threw) — the transaction
    // wrapper would roll the first one back in real Postgres. We assert here
    // that the handler did NOT swallow the error and proceed.
    expect(insertCalls.length).toBeGreaterThanOrEqual(2);
  });

  it("emits initiative_created strategy event after successful commit", async () => {
    const eventLogger = await import("../../strategy-graph/event-logger");
    mockReturningResults = [
      { id: "init_6", title: "Audit me", workspaceId: "ws_1", ownerId: "u_1", teamId: "team_default", status: "not_started" },
      { id: "link_6" },
    ];

    await performCreateInitiative(
      { title: "Audit me", keyResultId: "kr_1" },
      ctx,
    );

    expect(eventLogger.logStrategyEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws_1",
        eventType: "initiative_created",
        entityType: "initiative",
        entityId: "init_6",
        source: "pace_tool",
        payload: expect.objectContaining({
          title: "Audit me",
          keyResultId: "kr_1",
        }),
      }),
    );
  });
});
