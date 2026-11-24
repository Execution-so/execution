import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./queries", () => ({
  selectUpcomingMilestones: vi.fn(),
  selectUpcomingCheckinsDue: vi.fn(),
  selectUpcomingPlanReviews: vi.fn(),
}));

vi.mock("../../storage", () => ({
  getUserVisiblePlans: vi.fn(),
  getUserTeams: vi.fn(async () => [{ team: { id: "team1" } }]),
}));

import * as queries from "./queries";
import * as storage from "../../storage";
import { getWorkspaceUpcoming } from "./index";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getWorkspaceUpcoming", () => {
  it("merges three source lists into a capped UpcomingItem[]", async () => {
    (storage.getUserVisiblePlans as any).mockResolvedValue([{ id: "p1" }, { id: "p2" }]);
    (queries.selectUpcomingMilestones as any).mockResolvedValue([
      { id: "m1", title: "M1", type: "milestone", dueAt: new Date("2026-05-14"), teamLabel: null, href: "/initiatives/m1" },
    ]);
    (queries.selectUpcomingCheckinsDue as any).mockResolvedValue([
      { id: "kr1", title: "KR1", type: "check-in", dueAt: new Date("2026-05-15"), teamLabel: null, href: "/plans/p1?kr=kr1" },
    ]);
    (queries.selectUpcomingPlanReviews as any).mockResolvedValue([
      { id: "p1", title: "P1", type: "review", dueAt: new Date("2026-05-16"), teamLabel: null, href: "/plans/p1" },
    ]);

    const out = await getWorkspaceUpcoming("ws1", "u1", "admin", new Date("2026-05-13"));
    expect(out).toHaveLength(3);
    // Items should be UpcomingItem shape (the component contract), not row shape.
    expect(out[0]).toHaveProperty("when");
    expect(out[0]).toHaveProperty("href");
  });

  it("returns surviving sources when one query rejects (Promise.allSettled)", async () => {
    (storage.getUserVisiblePlans as any).mockResolvedValue([{ id: "p1" }]);
    (queries.selectUpcomingMilestones as any).mockResolvedValue([
      { id: "m1", title: "M1", type: "milestone", dueAt: new Date("2026-05-14"), teamLabel: null, href: "/initiatives/m1" },
    ]);
    (queries.selectUpcomingCheckinsDue as any).mockRejectedValue(new Error("boom"));
    (queries.selectUpcomingPlanReviews as any).mockResolvedValue([]);

    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await getWorkspaceUpcoming("ws1", "u1", "admin", new Date("2026-05-13"));
    expect(out).toHaveLength(1);
    expect(out[0].type).toBe("milestone");
    expect(consoleErr).toHaveBeenCalledWith(
      expect.stringContaining("[upcoming]"),
      expect.any(Error),
    );
    consoleErr.mockRestore();
  });

  it("returns [] when all sources return empty arrays", async () => {
    (storage.getUserVisiblePlans as any).mockResolvedValue([]);
    (queries.selectUpcomingMilestones as any).mockResolvedValue([]);
    (queries.selectUpcomingCheckinsDue as any).mockResolvedValue([]);
    (queries.selectUpcomingPlanReviews as any).mockResolvedValue([]);
    const out = await getWorkspaceUpcoming("ws1", "u1", "admin", new Date("2026-05-13"));
    expect(out).toEqual([]);
  });
});
