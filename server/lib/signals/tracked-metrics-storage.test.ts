import { describe, it, expect, vi, beforeEach } from "vitest";

const whereSpy = vi.fn();
const updateSetSpy = vi.fn();
// NOTE: server/storage.ts imports `db` from "./db"; vitest aliases that to the
// shared db-stub. Mock the stub module, not "../../db" (see storage-signals.test.ts).
vi.mock("../dashboard/__mocks__/db-stub", () => ({
  db: {
    insert: () => ({ values: (v: any) => ({ returning: () => [{ ...v, id: v.id ?? "gen" }] }) }),
    select: (sel: any) => ({
      from: () => ({
        where: (...a: any[]) => {
          whereSpy(...a);
          // Return an iterable empty array with extra chain methods (for destructuring + chaining)
          const result: any[] & { orderBy: any; limit: any } = Object.assign([], {
            orderBy: () => ({ limit: () => [] }),
            limit: () => [],
          });
          return result;
        },
      }),
    }),
    update: () => ({ set: (s: any) => { updateSetSpy(s); return { where: () => ({ returning: () => [] }) }; } }),
  },
}));
import {
  insertTrackedMetric,
  getTrackedMetricsForWorkspace,
  countActiveTrackedMetrics,
  updateTrackedMetricHealth,
} from "../../storage";

beforeEach(() => { whereSpy.mockReset(); updateSetSpy.mockReset(); });

describe("tracked_metrics storage helpers", () => {
  it("insertTrackedMetric returns the inserted row", async () => {
    const row = await insertTrackedMetric({ id: "tm1", workspaceId: "ws1", source: "posthog", label: "WAU", signalKey: "tracked_tm1", unit: "users", metricKind: "count", actionArgs: {}, actionArgsHash: "h" } as any);
    expect(row.id).toBe("tm1");
  });
  it("getTrackedMetricsForWorkspace runs a single filtered select", async () => {
    await getTrackedMetricsForWorkspace("ws1", { status: "active" });
    expect(whereSpy).toHaveBeenCalledTimes(1);
  });
  it("countActiveTrackedMetrics coerces to a number", async () => {
    const n = await countActiveTrackedMetrics("ws1");
    expect(typeof n).toBe("number");
  });
  it("updateTrackedMetricHealth stamps lastRunAt + clears/sets lastError", async () => {
    await updateTrackedMetricHealth("tm1", { lastStatus: "ok", lastValue: 7 });
    const set = updateSetSpy.mock.calls[0][0];
    expect(set.lastStatus).toBe("ok");
    expect(set.lastError).toBeNull();
    expect(set.lastRunAt).toBeInstanceOf(Date);
  });
});
