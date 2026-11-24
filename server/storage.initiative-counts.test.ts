import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the db client BEFORE importing storage. The Drizzle query builder is a
// fluent chain — each step returns `this` until `.groupBy()` resolves. We stub
// every chained method to return the same proxy, ending with whatever `db`
// returns when treated as a thenable (controlled per-test via setRows).
let __nextRows: Array<{ planId: string; count: number | string }> = [];

function makeChainProxy() {
  const proxy: any = new Proxy(function () {}, {
    get(_target, prop) {
      // `then` is what `await` checks for. When awaited, resolve with the
      // canned rows for this test.
      if (prop === "then") {
        return (resolve: (v: unknown) => void) => resolve(__nextRows);
      }
      return () => proxy;
    },
    apply() {
      return proxy;
    },
  });
  return proxy;
}

vi.mock("./db", () => {
  return {
    db: makeChainProxy(),
    pool: {} as any,
    checkDatabaseConnection: async () => false,
  };
});

// Avoid the strategy-graph event logger pulling real DB during import.
vi.mock("./lib/strategy-graph/event-logger", () => ({
  logStrategyEvent: vi.fn(),
}));

import { getInitiativeCountsByPlan } from "./storage";

describe("getInitiativeCountsByPlan", () => {
  beforeEach(() => {
    __nextRows = [];
  });

  it("returns one row per plan with a numeric count", async () => {
    __nextRows = [
      { planId: "planA", count: 3 },
      { planId: "planB", count: 0 },
    ];
    const result = await getInitiativeCountsByPlan("ws1");
    expect(result).toEqual([
      { planId: "planA", count: 3 },
      { planId: "planB", count: 0 },
    ]);
  });

  it("coerces stringified COUNT() values to numbers", async () => {
    // PostgreSQL's COUNT() returns bigint which the driver may surface as a
    // string. The helper casts via `::int` in SQL but we belt-and-suspenders
    // with Number() — verify the coercion.
    __nextRows = [{ planId: "planA", count: "5" as any }];
    const result = await getInitiativeCountsByPlan("ws1");
    expect(result).toEqual([{ planId: "planA", count: 5 }]);
    expect(typeof result[0].count).toBe("number");
  });

  it("returns an empty array when the workspace has no plans", async () => {
    __nextRows = [];
    const result = await getInitiativeCountsByPlan("ws-empty");
    expect(result).toEqual([]);
  });
});
