import { describe, expect, it } from "vitest";
import { availableSlotKeys, DEFAULT_SLOT_KEYS, parseSlotPref } from "./attention-slot-registry";

// Cloud Free and self-host: drift, agent actions and decisions are off.
const FREE = { driftRadarBasic: false, agentActions: false, strategyRooms: false };

describe("parseSlotPref", () => {
  it("keeps the defaults when every feature is on or unknown", () => {
    expect(parseSlotPref(null)).toEqual([...DEFAULT_SLOT_KEYS]);
    expect(parseSlotPref(null, { driftRadarBasic: true })).toEqual([...DEFAULT_SLOT_KEYS]);
  });

  it("swaps a default whose feature is off for a free slot", () => {
    expect(parseSlotPref(null, FREE)).toEqual(["velocity_blockers", "on_track_krs", "shipped_this_week", "at_risk_krs"]);
  });

  it("drops a saved slot whose feature is off and falls back to the free defaults", () => {
    expect(parseSlotPref("drift,agent_actions,decisions,pace_insights", FREE)).toEqual(parseSlotPref(null, FREE));
  });

  it("keeps a saved set that is all available", () => {
    expect(parseSlotPref("pace_insights,at_risk_krs,overdue_checkins,on_track_krs", FREE)).toEqual([
      "pace_insights", "at_risk_krs", "overdue_checkins", "on_track_krs",
    ]);
  });
});

describe("availableSlotKeys", () => {
  it("offers no paid-surface slot when its feature is off", () => {
    const keys = availableSlotKeys(FREE);
    for (const paid of ["drift", "drift_score", "agent_actions", "decisions"]) expect(keys).not.toContain(paid);
    expect(keys).toContain("velocity_blockers");
  });
});
