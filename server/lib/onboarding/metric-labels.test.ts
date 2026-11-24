import { describe, it, expect } from "vitest";
import { agenticMetricLabel } from "./metric-labels";

describe("agenticMetricLabel", () => {
  it("maps known short codes to human labels", () => {
    expect(agenticMetricLabel("wau")).toBe("Weekly active users");
    expect(agenticMetricLabel("mrr")).toBe("Monthly recurring revenue");
  });
  it("humanizes unknown keys (snake/kebab → Title Case)", () => {
    expect(agenticMetricLabel("weekly_active_users")).toBe("Weekly Active Users");
    expect(agenticMetricLabel("trial-conversion")).toBe("Trial Conversion");
  });
});
