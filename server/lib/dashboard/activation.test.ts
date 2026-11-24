import { describe, it, expect } from "vitest";
import { computeActivationSteps } from "./activation";

describe("computeActivationSteps", () => {
  it("returns all false for a brand-new workspace", () => {
    expect(computeActivationSteps({ checkinCount: 0, hasIntegration: false, memberCount: 1 })).toEqual({
      checkinDone: false,
      integrationDone: false,
      inviteDone: false,
      allDone: false,
    });
  });

  it("marks checkinDone when at least one check-in exists", () => {
    const r = computeActivationSteps({ checkinCount: 1, hasIntegration: false, memberCount: 1 });
    expect(r.checkinDone).toBe(true);
    expect(r.allDone).toBe(false);
  });

  it("marks integrationDone when any integration is connected", () => {
    const r = computeActivationSteps({ checkinCount: 0, hasIntegration: true, memberCount: 1 });
    expect(r.integrationDone).toBe(true);
    expect(r.allDone).toBe(false);
  });

  it("marks inviteDone when member count is 2 or more", () => {
    const r = computeActivationSteps({ checkinCount: 0, hasIntegration: false, memberCount: 2 });
    expect(r.inviteDone).toBe(true);
    expect(r.allDone).toBe(false);
  });

  it("sets allDone=true when all three are true", () => {
    expect(computeActivationSteps({ checkinCount: 3, hasIntegration: true, memberCount: 4 })).toEqual({
      checkinDone: true,
      integrationDone: true,
      inviteDone: true,
      allDone: true,
    });
  });
});
