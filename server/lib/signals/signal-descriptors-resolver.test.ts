// Tests for loadDescriptorResolver — in a separate file because vi.mock is
// file-scoped/hoisted and would interfere with the pure-lookup tests in
// signal-descriptors.test.ts.
import { describe, it, expect, vi, beforeEach } from "vitest";

const getTrackedMock = vi.fn();
vi.mock("../../storage", () => ({
  getTrackedMetricsForWorkspace: (...a: any[]) => getTrackedMock(...a),
}));
import { loadDescriptorResolver } from "./signal-descriptors";

beforeEach(() => {
  getTrackedMock.mockReset();
});

// ── loadDescriptorResolver (value-feed §6) ──
describe("loadDescriptorResolver", () => {
  it("resolves static keys without consulting tracked rows, tracked keys from rows", async () => {
    getTrackedMock.mockResolvedValue([
      { source: "posthog", signalKey: "tracked_abc", label: "WAU", metricKind: "count", unit: "users", semantics: "snapshot" },
    ]);
    const resolve = await loadDescriptorResolver("ws1");
    expect(getTrackedMock).toHaveBeenCalledTimes(1); // ONE batched query
    expect(resolve("linear", "linear_open_issue_count")?.feedsValueEligible).toBe(true);
    const tracked = resolve("posthog", "tracked_abc");
    expect(tracked).toMatchObject({ label: "WAU", unit: "users", linkable: true, feedsValueEligible: true, semantics: "snapshot" });
    expect(resolve("posthog", "tracked_missing")).toBeNull();
  });
  it("non-snapshot tracked semantics are not feeds-value eligible (R11)", async () => {
    getTrackedMock.mockResolvedValue([
      { source: "metabase", signalKey: "tracked_x", label: "LTD Rev", metricKind: "currency", unit: "$", semantics: "cumulative" },
    ]);
    const resolve = await loadDescriptorResolver("ws1");
    expect(resolve("metabase", "tracked_x")?.feedsValueEligible).toBe(false);
  });
});
