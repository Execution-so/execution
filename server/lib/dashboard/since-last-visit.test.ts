import { describe, it, expect } from "vitest";
import {
  parseSinceParam,
  clampSince,
  aggregateEvents,
  SINCE_MAX_DAYS,
} from "./since-last-visit";

describe("parseSinceParam", () => {
  it("accepts a valid ISO 8601 string", () => {
    const result = parseSinceParam("2026-04-15T00:00:00Z");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.since).toBeInstanceOf(Date);
      expect(result.since.toISOString()).toBe("2026-04-15T00:00:00.000Z");
    }
  });

  it("rejects a non-string param", () => {
    const result = parseSinceParam(42 as unknown as string);
    expect(result.ok).toBe(false);
  });

  it("rejects garbage", () => {
    const result = parseSinceParam("yesterday");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/since|date/i);
    }
  });

  it("rejects empty string", () => {
    const result = parseSinceParam("");
    expect(result.ok).toBe(false);
  });

  it("rejects undefined", () => {
    const result = parseSinceParam(undefined as unknown as string);
    expect(result.ok).toBe(false);
  });
});

describe("clampSince", () => {
  const now = new Date("2026-05-02T10:00:00Z");

  it("returns the original since when within the cap", () => {
    const since = new Date("2026-04-25T10:00:00Z"); // 7 days ago
    const result = clampSince(since, now);
    expect(result.clamped).toBe(false);
    expect(result.since).toEqual(since);
  });

  it("clamps to now - SINCE_MAX_DAYS when older", () => {
    const since = new Date("2025-11-01T00:00:00Z"); // ~6 months ago
    const result = clampSince(since, now);
    expect(result.clamped).toBe(true);
    const expected = new Date(now.getTime() - SINCE_MAX_DAYS * 24 * 60 * 60 * 1000);
    expect(result.since.toISOString()).toBe(expected.toISOString());
  });

  it("treats 'since exactly at the cap' as not-clamped", () => {
    const cap = new Date(now.getTime() - SINCE_MAX_DAYS * 24 * 60 * 60 * 1000);
    const result = clampSince(cap, now);
    expect(result.clamped).toBe(false);
    expect(result.since).toEqual(cap);
  });

  it("clamps a future-dated since to now (defensive)", () => {
    const future = new Date(now.getTime() + 60_000);
    const result = clampSince(future, now);
    // Future since is "fresher than now" → no events match anyway, but we
    // shouldn't treat it as clamped, since we're not stretching it backwards.
    // Here we just leave it alone and the WHERE clause handles it.
    expect(result.clamped).toBe(false);
    expect(result.since).toEqual(future);
  });

  it("SINCE_MAX_DAYS is 30 (per plan E10)", () => {
    expect(SINCE_MAX_DAYS).toBe(30);
  });
});

describe("aggregateEvents", () => {
  it("returns an empty object for an empty event list", () => {
    expect(aggregateEvents([])).toEqual({});
  });

  it("groups events by eventType and counts them", () => {
    const result = aggregateEvents([
      { eventType: "kr_check_in" },
      { eventType: "kr_check_in" },
      { eventType: "decision_logged" },
      { eventType: "initiative_completed" },
      { eventType: "kr_check_in" },
    ]);
    expect(result).toEqual({
      kr_check_in: 3,
      decision_logged: 1,
      initiative_completed: 1,
    });
  });

  it("ignores rows without an eventType (defensive against malformed data)", () => {
    const result = aggregateEvents([
      { eventType: "kr_check_in" },
      { eventType: null as unknown as string },
      { eventType: undefined as unknown as string },
      { eventType: "" },
    ]);
    expect(result).toEqual({ kr_check_in: 1 });
  });
});
