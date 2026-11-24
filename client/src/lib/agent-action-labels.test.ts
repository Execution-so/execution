import { describe, it, expect } from "vitest";
import { agentActionTypeEnum } from "@shared/schema";
import { AGENT_ACTION_LABELS, agentActionLabel, agentActionSummary } from "./agent-action-labels";

describe("agent action labels (F3 3A)", () => {
  // protects=every action type reads as words on /pace/activity and the team rail;
  // fails_when=an enum value is added to agent_action_type without a label;
  // no_claim=composio rows, which take an app-aware label from their payload
  it.each(agentActionTypeEnum.enumValues)("%s has a human label", (type) => {
    expect(AGENT_ACTION_LABELS[type]).toMatch(/^[A-Z][A-Za-z -]+$/);
    expect(agentActionLabel(type, {})).not.toContain("_");
  });

  // protects=a nightly card reads "Pace noticed overnight" with the observation as its summary, whatever its type;
  // fails_when=a nightly auto_checkin falls back to "Auto Check-in", or pace_call shows the raw type;
  // no_claim=how the row is laid out
  it("nightly rows read Pace noticed overnight with the observation", () => {
    const payload = { source: "nightly_cycle", observation: "WAU sits at 412 against 600.", currentValue: 412 };
    for (const type of ["pace_call", "auto_checkin"]) {
      expect(agentActionLabel(type, payload)).toBe("Pace noticed overnight");
      expect(agentActionSummary(type, payload)).toBe("WAU sits at 412 against 600.");
    }
    expect(agentActionLabel("pace_call", { observation: "x" })).toBe("Pace noticed overnight");
  });

  // protects=other rows keep today's wording;
  // fails_when=the shared map changes a non-nightly label or summary;
  // no_claim=n/a
  it("non-nightly rows keep their labels", () => {
    expect(agentActionLabel("auto_checkin", { currentValue: 27 })).toBe("Auto Check-in");
    expect(agentActionSummary("auto_checkin", { currentValue: 27 })).toBe("Update KR value to 27");
  });
});
