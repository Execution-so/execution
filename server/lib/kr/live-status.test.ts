import { describe, it, expect } from "vitest";
import { liveKrStatus, liveKrStatusWithBasis } from "./live-status";

const NOW = new Date("2026-11-19T12:00:00Z"); // ~88% through 2026
const kr = (currentValue: string, status: string | null) => ({ baseline: "0", target: "100", currentValue, status });

describe("liveKrStatus", () => {
  it("derives from the plan period, ignoring a stale stored status", () => {
    expect(liveKrStatus(kr("90", "behind"), "2026-01-01", "2026-12-31", NOW)).toBe("on_track");
    expect(liveKrStatus(kr("67", "on_track"), "2026-01-01", "2026-12-31", NOW)).toBe("at_risk");
    expect(liveKrStatus(kr("30", "on_track"), "2026-01-01", "2026-12-31", NOW)).toBe("behind");
    expect(liveKrStatus(kr("100", "behind"), "2026-01-01", "2026-12-31", NOW)).toBe("achieved");
  });

  it("keeps not_started at zero progress, and the stored status with no usable period", () => {
    expect(liveKrStatus(kr("0", "not_started"), "2026-01-01", "2026-12-31", NOW)).toBe("not_started");
    expect(liveKrStatus(kr("0", null), "2026-01-01", "2026-12-31", NOW)).toBe("not_started");
    expect(liveKrStatus(kr("30", "at_risk"), null, null, NOW)).toBe("at_risk");
    expect(liveKrStatus(kr("30", "at_risk"), "2026-12-31", "2026-01-01", NOW)).toBe("at_risk");
  });

  it("gives a basis for each branch", () => {
    expect(liveKrStatusWithBasis(kr("100", "behind"), "2026-01-01", "2026-12-31", NOW).basis).toMatch(/reached the target/);
    expect(liveKrStatusWithBasis(kr("0", "not_started"), "2026-01-01", "2026-12-31", NOW).basis).toMatch(/No progress/);
    expect(liveKrStatusWithBasis(kr("30", "at_risk"), null, null, NOW).basis).toMatch(/no usable period/);
  });
});
