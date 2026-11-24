import { describe, it, expect, vi, beforeEach } from "vitest";
import { fallbackAvatarColor } from "./team-momentum";

vi.mock("@shared/schema", () => ({
  userTeamRoles: { _table: "userTeamRoles", userId: { _col: "userId" }, teamId: { _col: "teamId" }, role: { _col: "role" } },
  users: { _table: "users", id: { _col: "id" } },
  teams: { _table: "teams", id: { _col: "id" }, workspaceId: { _col: "workspaceId" } },
  krCheckins: { _table: "krCheckins", userId: { _col: "userId" }, keyResultId: { _col: "keyResultId" }, createdAt: { _col: "createdAt" } },
  keyResults: { _table: "keyResults", id: { _col: "id" }, objectiveId: { _col: "objectiveId" } },
  objectives: { _table: "objectives", id: { _col: "id" }, planId: { _col: "planId" } },
  plans: { _table: "plans", id: { _col: "id" }, teamId: { _col: "teamId" }, workspaceId: { _col: "workspaceId" } },
  auditLogs: { _table: "auditLogs", userId: { _col: "userId" }, action: { _col: "action" }, entityType: { _col: "entityType" }, entityId: { _col: "entityId" }, metadata: { _col: "metadata" }, createdAt: { _col: "createdAt" }, workspaceId: { _col: "workspaceId" } },
  initiatives: { _table: "initiatives", id: { _col: "id" }, ownerId: { _col: "ownerId" }, teamId: { _col: "teamId" } },
  krRelationships: { _table: "krRelationships", id: { _col: "id" }, krId: { _col: "krId" } },
}));

vi.mock("drizzle-orm", () => ({
  eq: (a: any, b: any) => ({ _eq: true, a, b }),
  and: (...args: any[]) => ({ _and: args }),
  ne: (a: any, b: any) => ({ _ne: true, a, b }),
  inArray: (a: any, b: any) => ({ _inArray: true, a, b }),
  gte: (a: any, b: any) => ({ _gte: true, a, b }),
  lte: (a: any, b: any) => ({ _lte: true, a, b }),
  sql: (strings: TemplateStringsArray, ...vals: any[]) => ({
    _sql: true,
    strings,
    vals,
    as: (alias: string) => ({ _sql: true, alias }),
  }),
}));

let lastQuery: any;

vi.mock("../../db", () => ({
  db: {
    select: vi.fn((cols: any) => ({
      from: (table: any) => ({
        innerJoin: (joinTable: any, onClause: any) => ({
          innerJoin: (joinTable2: any, onClause2: any) => ({
            where: (whereClause: any) => {
              lastQuery = { cols, table, joinTable, joinTable2, onClause, onClause2, whereClause };
              return {
                orderBy: () => Promise.resolve([
                  { id: "u_a", fullName: "Alice", email: "alice@example.com", avatarUrl: "https://example.com/a.png", role: "lead" },
                  { id: "u_b", fullName: "Bob", email: "bob@example.com", avatarUrl: null, role: "editor" },
                  { id: "u_self", fullName: "Caller", email: "caller@example.com", avatarUrl: null, role: "viewer" },
                ]),
              };
            },
          }),
        }),
      }),
    })),
  },
}));

import { resolveTeamMembers, fetchCheckinPoints, fetchInitiativeTransitionPoints, SCORING_WEIGHTS } from "./team-momentum";
import type { RawPointEvent } from "./team-momentum";

describe("resolveTeamMembers", () => {
  beforeEach(() => {
    lastQuery = null;
  });

  it("returns members joined to users, excluding the caller", async () => {
    const result = await resolveTeamMembers("ws_1", "team_1", "u_self");
    expect(result.members.map(m => m.id)).toEqual(["u_a", "u_b"]); // u_self excluded
    expect(result.totalCount).toBe(3); // unfiltered count INCLUDES caller
  });

  it("populates avatar - uses avatarUrl when present, falls back to color when null", async () => {
    const result = await resolveTeamMembers("ws_1", "team_1", "u_self");
    expect(result.members[0].avatar).toBe("https://example.com/a.png");
    expect(result.members[1].avatar).toMatch(/^#[0-9A-F]{6}$/i); // fallback color
  });

  it("uppercases roles", async () => {
    const result = await resolveTeamMembers("ws_1", "team_1", "u_self");
    expect(result.members[0].role).toBe("LEAD");
    expect(result.members[1].role).toBe("EDITOR");
  });

  it("joins teams with workspace_id filter (D9.7 - defense in depth)", async () => {
    await resolveTeamMembers("ws_1", "team_1", "u_self");
    const whereStr = JSON.stringify(lastQuery.whereClause);
    expect(whereStr).toContain("workspaceId");
  });
});

describe("fallbackAvatarColor", () => {
  it("returns a deterministic color for a given name", () => {
    expect(fallbackAvatarColor("Sohaib")).toBe(fallbackAvatarColor("Sohaib"));
  });

  it("returns a hex color string", () => {
    expect(fallbackAvatarColor("Sohaib")).toMatch(/^#[0-9A-F]{6}$/i);
  });

  it("returns different colors for different first letters", () => {
    const colors = new Set([
      fallbackAvatarColor("Anna"),
      fallbackAvatarColor("Bob"),
      fallbackAvatarColor("Charlie"),
      fallbackAvatarColor("Diane"),
    ]);
    expect(colors.size).toBeGreaterThanOrEqual(3); // not all collapse to one
  });

  it("uses the first character to derive the color (Sohaib and Sam map to same)", () => {
    expect(fallbackAvatarColor("Sohaib")).toBe(fallbackAvatarColor("Sam"));
  });

  it("handles empty string by falling back to a neutral color", () => {
    expect(fallbackAvatarColor("")).toMatch(/^#[0-9A-F]{6}$/i);
  });
});

describe("fetchCheckinPoints", () => {
  beforeEach(() => {
    lastQuery = null;
  });

  it("returns one RawPointEvent per check-in with CHECKIN_POSTED weight", async () => {
    const { db } = await import("../../db");
    (db.select as any).mockReturnValueOnce({
      from: () => ({
        innerJoin: () => ({
          innerJoin: () => ({
            innerJoin: () => ({
              where: () => Promise.resolve([
                { userId: "u_a", createdAt: new Date("2026-05-13T00:00:00Z") },
                { userId: "u_b", createdAt: new Date("2026-05-12T00:00:00Z") },
              ]),
            }),
          }),
        }),
      }),
    });

    const since = new Date("2026-05-01T00:00:00Z");
    const until = new Date("2026-05-14T00:00:00Z");
    const result = await fetchCheckinPoints("ws_1", "team_1", ["u_a", "u_b"], since, until);

    expect(result).toEqual([
      { userId: "u_a", createdAt: expect.any(Date), points: SCORING_WEIGHTS.CHECKIN_POSTED },
      { userId: "u_b", createdAt: expect.any(Date), points: SCORING_WEIGHTS.CHECKIN_POSTED },
    ]);
  });

  it("traverses key_results -> objectives -> plans in the JOIN chain (D2)", async () => {
    const { db } = await import("../../db");
    let joinSequence: string[] = [];

    (db.select as any).mockReturnValueOnce({
      from: () => {
        const chain: any = { _chain: ["from"] };
        chain.innerJoin = (table: any) => {
          joinSequence.push(table._table);
          chain._chain.push(`innerJoin(${table._table})`);
          if (joinSequence.length === 3) {
            return {
              where: () => Promise.resolve([]),
            };
          }
          return chain;
        };
        return chain;
      },
    });

    await fetchCheckinPoints("ws_1", "team_1", ["u_a"], new Date(0), new Date());

    expect(joinSequence).toEqual(["keyResults", "objectives", "plans"]);
  });

  it("WHERE includes plans.teamId = teamId AND plans.workspaceId = wsId (D2)", async () => {
    const { db } = await import("../../db");
    let capturedWhere: any = null;

    (db.select as any).mockReturnValueOnce({
      from: () => ({
        innerJoin: () => ({
          innerJoin: () => ({
            innerJoin: () => ({
              where: (clause: any) => {
                capturedWhere = clause;
                return Promise.resolve([]);
              },
            }),
          }),
        }),
      }),
    });

    await fetchCheckinPoints("ws_1", "team_1", ["u_a"], new Date(0), new Date());

    const whereStr = JSON.stringify(capturedWhere);
    expect(whereStr).toContain("teamId");
    expect(whereStr).toContain("workspaceId");
  });

  it("returns empty array when memberIds is empty (no-op short-circuit)", async () => {
    const result = await fetchCheckinPoints("ws_1", "team_1", [], new Date(0), new Date());
    expect(result).toEqual([]);
  });
});

describe("fetchInitiativeTransitionPoints", () => {
  beforeEach(() => { lastQuery = null; });

  it("credits in_progress as 10 points", async () => {
    const { db } = await import("../../db");
    (db.select as any).mockReturnValueOnce({
      from: () => ({
        innerJoin: () => ({
          where: () => Promise.resolve([
            { userId: "u_a", createdAt: new Date("2026-05-13T00:00:00Z"), entityId: "init_1", targetStatus: "in_progress" },
          ]),
        }),
      }),
    });

    const result = await fetchInitiativeTransitionPoints("ws_1", "team_1", ["u_a"], new Date(0), new Date());
    expect(result).toEqual([
      { userId: "u_a", createdAt: expect.any(Date), points: 10 },
    ]);
  });

  it("credits completed as 25 points", async () => {
    const { db } = await import("../../db");
    (db.select as any).mockReturnValueOnce({
      from: () => ({
        innerJoin: () => ({
          where: () => Promise.resolve([
            { userId: "u_a", createdAt: new Date(), entityId: "init_1", targetStatus: "completed" },
          ]),
        }),
      }),
    });
    const result = await fetchInitiativeTransitionPoints("ws_1", "team_1", ["u_a"], new Date(0), new Date());
    expect(result[0].points).toBe(25);
  });

  it("dedups by (entityId, targetStatus) per window (D9.5 - prevents double-credit on re-save)", async () => {
    const { db } = await import("../../db");
    // 3 rows: 2 are duplicates (same entityId + targetStatus), 1 distinct
    (db.select as any).mockReturnValueOnce({
      from: () => ({
        innerJoin: () => ({
          where: () => Promise.resolve([
            { userId: "u_a", createdAt: new Date("2026-05-13"), entityId: "init_1", targetStatus: "completed" },
            { userId: "u_a", createdAt: new Date("2026-05-14"), entityId: "init_1", targetStatus: "completed" }, // dup - drops
            { userId: "u_a", createdAt: new Date("2026-05-12"), entityId: "init_2", targetStatus: "completed" },
          ]),
        }),
      }),
    });
    const result = await fetchInitiativeTransitionPoints("ws_1", "team_1", ["u_a"], new Date(0), new Date());
    expect(result).toHaveLength(2); // 2 distinct (initId, status) pairs
    expect(result.every(r => r.points === 25)).toBe(true);
  });

  it("returns no rows for backwards transitions (blocked, not_started, cancelled)", async () => {
    const { db } = await import("../../db");
    (db.select as any).mockReturnValueOnce({
      from: () => ({
        innerJoin: () => ({
          where: () => Promise.resolve([]), // SQL filter excludes them server-side
        }),
      }),
    });
    const result = await fetchInitiativeTransitionPoints("ws_1", "team_1", ["u_a"], new Date(0), new Date());
    expect(result).toEqual([]);
  });
});

import { fetchPrMergePoints, fetchMiscAuditPoints, bucketizeAndScore } from "./team-momentum";

describe("fetchPrMergePoints", () => {
  beforeEach(() => { lastQuery = null; });

  it("credits owner of each owned-by-team-member initiative referenced in metadata.initiativeIds", async () => {
    const { db } = await import("../../db");
    // Mock: audit_logs row with initiativeIds = [I1, I2]
    // I1 owned by u_a in this team; I2 owned by u_x in different team.
    (db.select as any).mockReturnValueOnce({
      from: () => ({
        where: () => Promise.resolve([
          { auditLogId: "a1", createdAt: new Date("2026-05-13"), initiativeIds: ["I1", "I2"] },
        ]),
      }),
    });
    // Second call: lookup initiatives I1 + I2
    (db.select as any).mockReturnValueOnce({
      from: () => ({
        where: () => Promise.resolve([
          { id: "I1", ownerId: "u_a", teamId: "team_1" },
          { id: "I2", ownerId: "u_x", teamId: "team_other" }, // different team - drops
        ]),
      }),
    });

    const result = await fetchPrMergePoints("ws_1", "team_1", ["u_a", "u_b"], new Date(0), new Date());
    expect(result).toEqual([
      { userId: "u_a", createdAt: expect.any(Date), points: 12 },
    ]);
  });

});

describe("bucketizeAndScore", () => {
  const now = new Date("2026-05-14T00:00:00Z");
  const dayMs = 24 * 60 * 60 * 1000;

  it("buckets events into current 7d (>= now-7d) vs prior 7d ([now-14d, now-7d))", () => {
    const members = [{ id: "u_a", name: "Alice", role: "LEAD", avatar: "#000000" }];
    const events: RawPointEvent[] = [
      { userId: "u_a", createdAt: new Date(now.getTime() - 3 * dayMs), points: 15 }, // current
      { userId: "u_a", createdAt: new Date(now.getTime() - 10 * dayMs), points: 25 }, // prior
    ];
    const result = bucketizeAndScore(members, events, now);
    expect(result[0].score).toBe(15);
    expect(result[0].delta).toBe("-10"); // 15 - 25
  });

  it("caps score at 100 per window", () => {
    const members = [{ id: "u_a", name: "Alice", role: "LEAD", avatar: "#000000" }];
    const events: RawPointEvent[] = Array.from({ length: 10 }, () => ({
      userId: "u_a", createdAt: new Date(now.getTime() - 1 * dayMs), points: 15,
    })); // 150 raw -> caps at 100
    const result = bucketizeAndScore(members, events, now);
    expect(result[0].score).toBe(100);
  });

  it("status = on-track when score >= 60", () => {
    const members = [{ id: "u_a", name: "Alice", role: "LEAD", avatar: "#000000" }];
    const events: RawPointEvent[] = [
      { userId: "u_a", createdAt: new Date(now.getTime() - 1 * dayMs), points: 60 },
    ];
    const result = bucketizeAndScore(members, events, now);
    expect(result[0].status).toBe("on-track");
  });

  it("status = at-risk when score = 59 (exact boundary)", () => {
    const members = [{ id: "u_a", name: "Alice", role: "LEAD", avatar: "#000000" }];
    const events: RawPointEvent[] = [
      { userId: "u_a", createdAt: new Date(now.getTime() - 1 * dayMs), points: 59 },
    ];
    const result = bucketizeAndScore(members, events, now);
    expect(result[0].status).toBe("at-risk");
  });

  it("formats delta as +X / -X / 0", () => {
    const members = [{ id: "u_a", name: "Alice", role: "LEAD", avatar: "#000000" }];
    // current 30 - prior 20 = +10
    const events: RawPointEvent[] = [
      { userId: "u_a", createdAt: new Date(now.getTime() - 1 * dayMs), points: 30 },
      { userId: "u_a", createdAt: new Date(now.getTime() - 10 * dayMs), points: 20 },
    ];
    expect(bucketizeAndScore(members, events, now)[0].delta).toBe("+10");

    // equal -> 0
    const eq: RawPointEvent[] = [
      { userId: "u_a", createdAt: new Date(now.getTime() - 1 * dayMs), points: 20 },
      { userId: "u_a", createdAt: new Date(now.getTime() - 10 * dayMs), points: 20 },
    ];
    expect(bucketizeAndScore(members, eq, now)[0].delta).toBe("0");
  });

  it("returns 0 score for members with no events in either window", () => {
    const members = [{ id: "u_x", name: "Ghost", role: "VIEWER", avatar: "#fff" }];
    const result = bucketizeAndScore(members, [], now);
    expect(result[0]).toEqual({
      id: "u_x", name: "Ghost", role: "VIEWER", avatar: "#fff",
      score: 0, delta: "0", status: "at-risk",
    });
  });
});

describe("fetchMiscAuditPoints", () => {
  beforeEach(() => { lastQuery = null; });

  it("credits plan_created with 5 points when plan.team_id = teamId", async () => {
    const { db } = await import("../../db");
    // First call: plan_created query (1 innerJoin)
    (db.select as any).mockReturnValueOnce({
      from: () => ({
        innerJoin: () => ({
          where: () => Promise.resolve([
            { userId: "u_a", createdAt: new Date(), action: "plan_created" },
          ]),
        }),
      }),
    });
    // Second call: kr_relationship_created query (4 innerJoins) - returns empty
    (db.select as any).mockReturnValueOnce({
      from: () => ({
        innerJoin: () => ({
          innerJoin: () => ({
            innerJoin: () => ({
              innerJoin: () => ({
                where: () => Promise.resolve([]),
              }),
            }),
          }),
        }),
      }),
    });
    const result = await fetchMiscAuditPoints("ws_1", "team_1", ["u_a"], new Date(0), new Date());
    expect(result).toContainEqual({
      userId: "u_a",
      createdAt: expect.any(Date),
      points: 5,
    });
  });

  it("credits kr_relationship_created with 3 points when KR's plan.team_id = teamId", async () => {
    const { db } = await import("../../db");
    (db.select as any)
      .mockReturnValueOnce({
        from: () => ({
          innerJoin: () => ({
            where: () => Promise.resolve([]),
          }),
        }),
      }) // plan_created: 0
      .mockReturnValueOnce({
        from: () => ({
          innerJoin: () => ({
            innerJoin: () => ({
              innerJoin: () => ({
                innerJoin: () => ({
                  where: () => Promise.resolve([
                    { userId: "u_a", createdAt: new Date() },
                  ]),
                }),
              }),
            }),
          }),
        }),
      }); // kr_rel_created: 1 (4 innerJoins: krRelationships, keyResults, objectives, plans)

    const result = await fetchMiscAuditPoints("ws_1", "team_1", ["u_a"], new Date(0), new Date());
    expect(result).toContainEqual({
      userId: "u_a",
      createdAt: expect.any(Date),
      points: 3,
    });
  });

  it("returns empty array when memberIds is empty", async () => {
    const result = await fetchMiscAuditPoints("ws_1", "team_1", [], new Date(0), new Date());
    expect(result).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// computeTeamMomentum orchestrator
// ---------------------------------------------------------------------------

vi.mock("../teams/team-access", () => ({
  assertCanReadTeam: vi.fn().mockResolvedValue(undefined),
  TeamAccessError: class TeamAccessError extends Error {
    constructor(public readonly code: string) {
      super(code);
      this.name = "TeamAccessError";
    }
  },
}));

import { computeTeamMomentum } from "./team-momentum";
import type { RawMember } from "./team-momentum";

describe("computeTeamMomentum", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const makeMembers = (ids: string[]): RawMember[] =>
    ids.map((id) => ({ id, name: `User_${id}`, role: "EDITOR", avatar: "#123456" }));

  const makeDeps = (overrides: Partial<Record<string, any>> = {}): ComputeMomentumDeps => ({
    resolveTeamMembers: vi.fn().mockResolvedValue({ members: makeMembers(["u_a", "u_b", "u_c"]), totalCount: 4 }),
    fetchCheckinPoints: vi.fn().mockResolvedValue([
      { userId: "u_a", createdAt: new Date(), points: 30 },
      { userId: "u_b", createdAt: new Date(), points: 30 },
    ]),
    fetchInitiativeTransitionPoints: vi.fn().mockResolvedValue([]),
    fetchPrMergePoints: vi.fn().mockResolvedValue([]),
    fetchMiscAuditPoints: vi.fn().mockResolvedValue([]),
    ...overrides,
  });

  it("returns mates sorted by score desc, name asc tiebreak", async () => {
    const deps = makeDeps();

    const result = await computeTeamMomentum("ws_1", "team_1", "u_self", "owner", {}, deps);
    // u_a and u_b each have 30 points (score = 30); u_c has 0
    // Tiebreak: User_u_a < User_u_b alphabetically, then User_u_c with score 0
    expect(result.mates.map((m) => m.name)).toEqual(["User_u_a", "User_u_b", "User_u_c"]);
    expect(result.totalCount).toBe(4);
    expect(result.degraded).toBeUndefined();
  });

  it("populates degraded.sources when one fetcher rejects (D6-revised)", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const deps = makeDeps({
      resolveTeamMembers: vi.fn().mockResolvedValue({ members: makeMembers(["u_a"]), totalCount: 2 }),
      fetchCheckinPoints: vi.fn().mockResolvedValue([
        { userId: "u_a", createdAt: new Date(), points: 30 },
      ]),
      fetchInitiativeTransitionPoints: vi.fn().mockRejectedValue(new Error("db down")),
    });

    const result = await computeTeamMomentum("ws_1", "team_1", "u_self", "owner", {}, deps);
    expect(result.degraded).toBeDefined();
    expect(result.degraded!.sources).toContain("initiative_transitions");
    expect(warnSpy).toHaveBeenCalled();
    expect(result.mates[0].score).toBe(30); // remaining sources still counted
  });

  it("populates degraded.sources with ALL rejected source names when multiple reject", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const deps = makeDeps({
      resolveTeamMembers: vi.fn().mockResolvedValue({ members: makeMembers(["u_a"]), totalCount: 2 }),
      fetchCheckinPoints: vi.fn().mockRejectedValue(new Error("x")),
      fetchInitiativeTransitionPoints: vi.fn().mockRejectedValue(new Error("y")),
    });

    const result = await computeTeamMomentum("ws_1", "team_1", "u_self", "owner", {}, deps);
    expect(result.degraded!.sources).toEqual(
      expect.arrayContaining(["checkins", "initiative_transitions"]),
    );
  });

  it("respects the limit option (default 8, custom 5)", async () => {
    const manyMembers = makeMembers(Array.from({ length: 12 }, (_, i) => `u_${i}`));
    const deps = makeDeps({
      resolveTeamMembers: vi.fn().mockResolvedValue({ members: manyMembers, totalCount: 13 }),
      fetchCheckinPoints: vi.fn().mockResolvedValue([]),
    });

    const defaultResult = await computeTeamMomentum("ws_1", "team_1", "u_self", "owner", {}, deps);
    expect(defaultResult.mates).toHaveLength(8);
    expect(defaultResult.totalCount).toBe(13);

    const limitedResult = await computeTeamMomentum("ws_1", "team_1", "u_self", "owner", { limit: 5 }, deps);
    expect(limitedResult.mates).toHaveLength(5);
  });

  it("calls assertCanReadTeam before any data fetch", async () => {
    const teamAccess = await import("../teams/team-access");
    const assertSpy = vi.mocked(teamAccess.assertCanReadTeam);

    let assertCalledBefore = false;
    const deps = makeDeps({
      resolveTeamMembers: vi.fn().mockImplementation(async () => {
        // By the time resolveTeamMembers is called, assertCanReadTeam must already have been called
        assertCalledBefore = assertSpy.mock.calls.length > 0;
        return { members: [], totalCount: 0 };
      }),
    });

    await computeTeamMomentum("ws_1", "team_1", "u_self", "owner", {}, deps);
    expect(assertSpy).toHaveBeenCalledWith("ws_1", "team_1", "u_self", "owner");
    expect(assertCalledBefore).toBe(true);
  });

  it("propagates TeamAccessError from the access gate", async () => {
    const teamAccess = await import("../teams/team-access");
    vi.mocked(teamAccess.assertCanReadTeam).mockRejectedValueOnce(
      new teamAccess.TeamAccessError("FORBIDDEN"),
    );

    await expect(
      computeTeamMomentum("ws_1", "team_1", "u_self", "viewer", {}, makeDeps()),
    ).rejects.toThrow(/FORBIDDEN/);
  });
});
