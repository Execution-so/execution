import { describe, it, expect, vi, beforeEach } from "vitest";

// Captured-calls pattern: mock the underlying drizzle chain so we can inspect
// which where-conditions reach each branch. We capture `.where(condition)` AND
// distinguish which branch ran (selectDistinct vs select).
//
// Drizzle SQL objects are circular structures (column.table.id.table...), so
// we can't JSON.stringify them. Instead we walk `queryChunks` to extract
// column SQL names and parameter values into a flat array, then assert on it.

interface CapturedCall {
  branch: "with_team_join" | "no_join";
  tokens: string[];
}

const captured: CapturedCall[] = [];
const mockedRows: any[] = [];

function walkSql(node: any, seen: WeakSet<object> = new WeakSet()): string[] {
  if (node === null || node === undefined) return [];
  if (typeof node !== "object") return [];
  if (seen.has(node)) return [];
  seen.add(node);
  const out: string[] = [];
  // Drizzle Column has `.name` (the SQL column name) and a `columnType` marker.
  if (typeof node.name === "string" && typeof node.columnType === "string") {
    out.push("COL:" + node.name);
    return out;
  }
  // Drizzle Param has a `.value`.
  if ("value" in node && typeof node.value !== "object") {
    out.push("VAL:" + String(node.value));
  }
  if (Array.isArray(node)) {
    for (const ch of node) out.push(...walkSql(ch, seen));
  }
  if (Array.isArray(node.queryChunks)) {
    for (const ch of node.queryChunks) out.push(...walkSql(ch, seen));
  }
  return out;
}

function buildChain(branch: "with_team_join" | "no_join") {
  const chain: any = {
    from: () => chain,
    innerJoin: () => chain,
    leftJoin: () => chain,
    where: (cond: any) => {
      captured.push({ branch, tokens: walkSql(cond) });
      return {
        orderBy: () => Promise.resolve([...mockedRows]),
      };
    },
  };
  return chain;
}

vi.mock("./db", () => ({
  db: {
    select: () => buildChain("no_join"),
    selectDistinct: () => buildChain("with_team_join"),
  },
  pool: {} as any,
  checkDatabaseConnection: async () => false,
}));

// Avoid transitive imports pulling real DB / network.
vi.mock("./lib/strategy-graph/event-logger", () => ({
  logStrategyEvent: vi.fn(),
}));

import { listDriftFindings } from "./storage";

function containsCol(tokens: string[], colSqlName: string) {
  return tokens.includes("COL:" + colSqlName);
}
function containsVal(tokens: string[], value: string) {
  return tokens.includes("VAL:" + value);
}

describe("listDriftFindings opts extension (D3)", () => {
  beforeEach(() => {
    captured.length = 0;
    mockedRows.length = 0;
  });

  it("severity filter reaches WHERE in the no-team branch", async () => {
    await listDriftFindings("ws_1", { severity: "high" });
    expect(captured).toHaveLength(1);
    expect(captured[0].branch).toBe("no_join");
    expect(containsCol(captured[0].tokens, "severity")).toBe(true);
    expect(containsVal(captured[0].tokens, "high")).toBe(true);
  });

  it("severity filter reaches WHERE in the team-joined branch", async () => {
    await listDriftFindings("ws_1", { teamId: "t_1", severity: "high" });
    expect(captured).toHaveLength(1);
    expect(captured[0].branch).toBe("with_team_join");
    expect(containsCol(captured[0].tokens, "severity")).toBe(true);
    expect(containsVal(captured[0].tokens, "high")).toBe(true);
    // teamId filter must also be present in the team-joined branch.
    expect(containsCol(captured[0].tokens, "team_id")).toBe(true);
    expect(containsVal(captured[0].tokens, "t_1")).toBe(true);
  });

  it("entityType='initiative' + entityId filters by initiativeId in both branches", async () => {
    await listDriftFindings("ws_1", { entityType: "initiative", entityId: "i_1" });
    expect(containsCol(captured[0].tokens, "initiative_id")).toBe(true);
    expect(containsVal(captured[0].tokens, "i_1")).toBe(true);
    captured.length = 0;
    await listDriftFindings("ws_1", { teamId: "t_1", entityType: "initiative", entityId: "i_1" });
    expect(captured[0].branch).toBe("with_team_join");
    expect(containsCol(captured[0].tokens, "initiative_id")).toBe(true);
    expect(containsVal(captured[0].tokens, "i_1")).toBe(true);
  });

  it("entityType='objective' + entityId filters by objectiveId in both branches", async () => {
    await listDriftFindings("ws_1", { entityType: "objective", entityId: "o_1" });
    expect(containsCol(captured[0].tokens, "objective_id")).toBe(true);
    expect(containsVal(captured[0].tokens, "o_1")).toBe(true);
    captured.length = 0;
    await listDriftFindings("ws_1", { teamId: "t_1", entityType: "objective", entityId: "o_1" });
    expect(containsCol(captured[0].tokens, "objective_id")).toBe(true);
    expect(containsVal(captured[0].tokens, "o_1")).toBe(true);
  });

  it("limit is applied AFTER post-query dedup, not in SQL", async () => {
    // 3 findings, 2 distinct initiatives → post-dedup yields 2. With limit=1,
    // expect exactly 1 row out. This proves limit is post-dedup, since SQL
    // LIMIT 1 on 3 raw rows would also yield 1 — but the row would be the
    // RAW first row (d1), and the dedup would still produce 1 from 1. The
    // critical check here is that we keep at most `limit` items AFTER dedup,
    // i.e. the limit doesn't apply to the raw 3-row result before dedup.
    mockedRows.push(
      { id: "d1", initiativeId: "i_1", status: "new" },
      { id: "d2", initiativeId: "i_1", status: "new" },
      { id: "d3", initiativeId: "i_2", status: "new" },
    );
    const result = await listDriftFindings("ws_1", { limit: 1 });
    expect(result).toHaveLength(1);
    // The dedup keeps first-seen per initiative, so d1 should win over d2.
    expect(result[0].id).toBe("d1");
  });

  it("limit larger than dedup-count returns full dedup-count", async () => {
    mockedRows.push(
      { id: "d1", initiativeId: "i_1", status: "new" },
      { id: "d2", initiativeId: "i_1", status: "new" },
      { id: "d3", initiativeId: "i_2", status: "new" },
    );
    const result = await listDriftFindings("ws_1", { limit: 50 });
    // 3 rows → dedup → 2 distinct initiatives → 2 rows out.
    expect(result).toHaveLength(2);
  });

  it("existing callers (no new opts) get unchanged behavior", async () => {
    await listDriftFindings("ws_1");
    expect(captured).toHaveLength(1);
    expect(captured[0].branch).toBe("no_join");
    // No severity / initiative_id / objective_id filter tokens should appear.
    expect(containsCol(captured[0].tokens, "severity")).toBe(false);
    expect(containsCol(captured[0].tokens, "initiative_id")).toBe(false);
    expect(containsCol(captured[0].tokens, "objective_id")).toBe(false);
  });

  // Task 8 — KR filter + C6 dedupe key
  it("entityType='key_result' + entityId filters by keyResultId in both branches", async () => {
    await listDriftFindings("ws_1", { entityType: "key_result", entityId: "kr_1" });
    expect(containsCol(captured[0].tokens, "key_result_id")).toBe(true);
    expect(containsVal(captured[0].tokens, "kr_1")).toBe(true);
    captured.length = 0;
    await listDriftFindings("ws_1", { teamId: "t_1", entityType: "key_result", entityId: "kr_1" });
    expect(captured[0].branch).toBe("with_team_join");
    expect(containsCol(captured[0].tokens, "key_result_id")).toBe(true);
    expect(containsVal(captured[0].tokens, "kr_1")).toBe(true);
  });

  it("C6 dedupe: two CS rows same keyResultId collapse to one (key = initiativeId ?? keyResultId ?? id)", async () => {
    // Both rows have no initiativeId (customer-signal rows); same keyResultId → same dedupe key.
    // First-seen survives (status "new"), second (status "acknowledged") is dropped.
    mockedRows.push(
      { id: "d1", initiativeId: null, keyResultId: "kr_1", status: "new" },
      { id: "d2", initiativeId: null, keyResultId: "kr_1", status: "acknowledged" },
    );
    const result = await listDriftFindings("ws_1", { limit: 50 });
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("d1");
  });

  it("two KR-anchored types on one keyResultId both survive; two rows of one type still collapse", async () => {
    mockedRows.push(
      { id: "cs1", initiativeId: null, keyResultId: "kr_1", signalType: "customer_signal", status: "new" },
      { id: "sc1", initiativeId: null, keyResultId: "kr_1", signalType: "source_conflict", status: "new" },
      { id: "sc2", initiativeId: null, keyResultId: "kr_1", signalType: "source_conflict", status: "new" },
    );
    const result = await listDriftFindings("ws_1", { limit: 50 });
    expect(result.map((r) => r.id)).toEqual(["cs1", "sc1"]);
  });

  it("REGRESSION: initiative rows still dedupe by initiativeId, not keyResultId", async () => {
    // Composite (initiative-anchored) rows: initiativeId takes priority in dedupe key.
    mockedRows.push(
      { id: "d1", initiativeId: "i_1", keyResultId: "kr_1", status: "new" },
      { id: "d2", initiativeId: "i_1", keyResultId: "kr_2", status: "new" },
    );
    const result = await listDriftFindings("ws_1", { limit: 50 });
    // same initiativeId → same dedupe key → 1 row survives
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("d1");
  });

  it("team-joined branch must include keyResultId in select for C6 dedupe key to work", async () => {
    // Dedupe key works on team-joined results (the select-shape itself isn't
    // assertable through this mock; keyResultId presence there is covered by tsc).
    mockedRows.push(
      { id: "d1", initiativeId: null, keyResultId: "kr_1", status: "new" },
      { id: "d2", initiativeId: null, keyResultId: "kr_1", status: "acknowledged" },
    );
    const result = await listDriftFindings("ws_1", { teamId: "t_1", limit: 50 });
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("d1");
  });
});
