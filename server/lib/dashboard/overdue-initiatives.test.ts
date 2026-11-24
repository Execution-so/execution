import { describe, it, expect } from "vitest";
import { daysOverdue } from "./overdue-initiatives";

describe("daysOverdue", () => {
  const now = new Date("2026-05-05T10:00:00Z");

  it("returns 0 when endDate is today", () => {
    expect(daysOverdue("2026-05-05", now)).toBe(0);
  });

  it("returns 0 when endDate is in the future", () => {
    expect(daysOverdue("2026-06-30", now)).toBe(0);
  });

  it("returns 1 when endDate was yesterday", () => {
    expect(daysOverdue("2026-05-04", now)).toBe(1);
  });

  it("returns 6 when endDate was 6 days ago", () => {
    expect(daysOverdue("2026-04-29", now)).toBe(6);
  });

  it("returns large counts correctly for legacy initiatives", () => {
    expect(daysOverdue("2024-01-01", now)).toBeGreaterThan(400);
  });
});
