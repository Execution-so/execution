import { describe, it, expect, vi, beforeEach } from "vitest";

// Drizzle queries chain fluently. We model the chain with a Proxy whose `then`
// resolves to the next queued result set. Each await consumes one entry.
let __resultQueue: unknown[][] = [];

function makeChainProxy() {
  const proxy: any = new Proxy(function () {}, {
    get(_target, prop) {
      if (prop === "then") {
        return (resolve: (v: unknown) => void) => {
          const rows = __resultQueue.shift() ?? [];
          resolve(rows);
        };
      }
      return () => proxy;
    },
    apply() {
      return proxy;
    },
  });
  return proxy;
}

vi.mock("./db", () => ({
  db: makeChainProxy(),
  pool: {} as any,
  checkDatabaseConnection: async () => false,
}));

// Side-effect imports that reach into DB — neutralized so storage.ts can load.
vi.mock("./lib/strategy-graph/event-logger", () => ({
  logStrategyEvent: vi.fn(),
}));

import { getDraftOnboardingPlanForWorkspace } from "./storage";

describe("getDraftOnboardingPlanForWorkspace", () => {
  beforeEach(() => {
    __resultQueue = [];
  });

  it("returns null when no draft plan exists", async () => {
    __resultQueue = [
      [], // plans query — no rows
    ];
    const result = await getDraftOnboardingPlanForWorkspace("ws-1");
    expect(result).toBeNull();
  });

  it("returns the full tree when a draft exists", async () => {
    const planId = "plan-1";
    __resultQueue = [
      // 1. plans query
      [
        {
          id: planId,
          name: "12-Month Strategy",
          status: "draft",
          timePeriodStart: "2026-05-10",
          timePeriodEnd: "2027-05-10",
          createdAt: new Date("2026-05-10T12:00:00Z"),
          description: "AI-generated strategy framework. Focus: Retention",
        },
      ],
      // 2. objectives query
      [
        { id: "o1", planId, title: "Obj 1", description: "d1", orderIndex: 0 },
        { id: "o2", planId, title: "Obj 2", description: "d2", orderIndex: 1 },
      ],
      // 3. keyResults query (joined to objectives)
      [
        { id: "kr1", objectiveId: "o1", title: "KR1", target: "100", baseline: "0", unit: "%", orderIndex: 0 },
        { id: "kr2", objectiveId: "o2", title: "KR2", target: "50", baseline: "10", unit: "users", orderIndex: 0 },
      ],
      // 4. initiatives + initiativeKrLinks join
      [
        { id: "i1", title: "Init 1", linkedObjectiveTitle: "Obj 1" },
        { id: "i2", title: "Init 2", linkedObjectiveTitle: "Obj 2" },
      ],
    ];
    const result = await getDraftOnboardingPlanForWorkspace("ws-1");
    expect(result).not.toBeNull();
    expect(result!.planId).toBe(planId);
    expect(result!.planName).toBe("12-Month Strategy");
    expect(result!.objectives).toHaveLength(2);
    expect(result!.objectives[0].keyResults).toHaveLength(1);
    expect(result!.objectives[0].keyResults[0].title).toBe("KR1");
    expect(result!.initiatives).toHaveLength(2);
    expect(result!.initiatives[0].linkedObjectiveTitle).toBe("Obj 1");
    expect(result!.focusArea).toBe("Retention");
  });

  it("focusArea falls back to 'Growth' when description does not include 'Focus:'", async () => {
    __resultQueue = [
      [
        {
          id: "plan-2",
          name: "12-Month Strategy",
          status: "draft",
          timePeriodStart: "2026-05-10",
          timePeriodEnd: "2027-05-10",
          createdAt: new Date(),
          description: "Some other description without the focus marker",
        },
      ],
      [],
      [],
      [],
    ];
    const result = await getDraftOnboardingPlanForWorkspace("ws-1");
    expect(result!.focusArea).toBe("Growth");
  });
});
