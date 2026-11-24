import { describe, it, expect } from "vitest";
import {
  formatEventCounts,
  formatSinceRelative,
  hoursSinceIso,
  shouldShowStrip,
} from "./momentum-strip";

describe("hoursSinceIso", () => {
  const now = new Date("2026-05-02T12:00:00Z");

  it("returns null for null/undefined/garbage", () => {
    expect(hoursSinceIso(null, now)).toBeNull();
    expect(hoursSinceIso(undefined, now)).toBeNull();
    expect(hoursSinceIso("not-a-date", now)).toBeNull();
  });

  it("returns hours elapsed for a real timestamp", () => {
    expect(hoursSinceIso("2026-05-02T10:00:00Z", now)).toBe(2);
    expect(hoursSinceIso("2026-05-01T12:00:00Z", now)).toBe(24);
  });
});

describe("shouldShowStrip", () => {
  const now = new Date("2026-05-02T12:00:00Z");

  it("hides when lastLoginAt is null (first-ever session)", () => {
    expect(shouldShowStrip({ lastLoginAt: null, lastVisitDismissedAt: null, now })).toBe(false);
  });

  it("hides when user logged in less than 24h ago", () => {
    expect(
      shouldShowStrip({
        lastLoginAt: "2026-05-02T08:00:00Z", // 4h ago
        lastVisitDismissedAt: null,
        now,
      }),
    ).toBe(false);
  });

  it("shows when user has been gone > 24h and never dismissed", () => {
    expect(
      shouldShowStrip({
        lastLoginAt: "2026-04-29T08:00:00Z", // 3 days ago
        lastVisitDismissedAt: null,
        now,
      }),
    ).toBe(true);
  });

  it("hides when user dismissed AFTER their last login (already snoozed this run)", () => {
    expect(
      shouldShowStrip({
        lastLoginAt: "2026-04-29T08:00:00Z",
        lastVisitDismissedAt: "2026-04-29T08:30:00Z",
        now,
      }),
    ).toBe(false);
  });

  it("shows again when user dismissed before THIS login (a fresh session after a previous dismissal)", () => {
    expect(
      shouldShowStrip({
        lastLoginAt: "2026-05-01T08:00:00Z", // > 24h ago, this is the new session
        lastVisitDismissedAt: "2026-04-15T08:00:00Z", // dismissed 2 weeks earlier
        now,
      }),
    ).toBe(true);
  });
});

describe("formatEventCounts", () => {
  it("returns an empty array when counts is empty", () => {
    expect(formatEventCounts({})).toEqual([]);
  });

  it("formats well-known event types with singular/plural copy", () => {
    expect(formatEventCounts({ checkin_submitted: 1 })).toEqual(["1 check-in logged"]);
    expect(formatEventCounts({ checkin_submitted: 4 })).toEqual(["4 check-ins logged"]);
    expect(formatEventCounts({ commit_pushed: 12 })).toEqual(["12 commits landed"]);
  });

  it("orders by count descending and caps at limit (default 3)", () => {
    const result = formatEventCounts({
      okr_modified: 7,
      checkin_submitted: 2,
      commit_pushed: 5,
      pr_merged: 1,
    });
    // Top 3 by count: okr_modified=7, commit_pushed=5, checkin_submitted=2
    expect(result).toEqual(["7 KRs updated", "5 commits landed", "2 check-ins logged"]);
  });

  it("respects a custom limit", () => {
    const result = formatEventCounts(
      { okr_modified: 5, commit_pushed: 3, checkin_submitted: 1 },
      2,
    );
    expect(result).toHaveLength(2);
  });

  it("excludes low-signal event types from the strip", () => {
    expect(formatEventCounts({ velocity_snapshot: 999 })).toEqual([]);
    expect(formatEventCounts({ document_processed: 50 })).toEqual([]);
  });

  it("filters out zero-count entries even if the type is mappable", () => {
    expect(formatEventCounts({ okr_modified: 0, checkin_submitted: 1 })).toEqual([
      "1 check-in logged",
    ]);
  });
});

describe("formatSinceRelative", () => {
  const now = new Date("2026-05-02T12:00:00Z"); // Saturday

  it("returns 'yesterday' for ~24h", () => {
    expect(formatSinceRelative("2026-05-01T12:00:00Z", now)).toBe("yesterday");
  });

  it("returns weekday for 2-7 days ago", () => {
    expect(formatSinceRelative("2026-04-28T12:00:00Z", now)).toMatch(
      /Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday/,
    );
  });

  it("returns 'Mon DD' for >7 days ago", () => {
    expect(formatSinceRelative("2026-04-15T12:00:00Z", now)).toMatch(/Apr 15/);
  });
});
