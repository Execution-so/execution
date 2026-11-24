import { describe, it, expect } from "vitest";
import { composioActionLabel, composioActionSummary, appName } from "./composio-action-display";

const payload = { catalogKey: "hubspot", composioActionName: "HUBSPOT_CREATE_DEAL", template: "createRecord", params: { fields: { dealname: "Acme", amount: 50000 } }, displayLabel: "Create deal" };

describe("composio action display", () => {
  it("label is app-aware: '<App> · <Verb>'", () => {
    expect(composioActionLabel(payload)).toBe("HubSpot · Create");
  });
  it("summary renders params as readable rows, not raw JSON", () => {
    const s = composioActionSummary(payload);
    expect(s).toContain("dealname: Acme");
    expect(s).toContain("amount: 50000");
    expect(s).not.toContain("{");
  });
  it("falls back to displayLabel when params are empty", () => {
    expect(composioActionSummary({ ...payload, params: {} })).toBe("Create deal");
  });
  it("appName title-cases multi-word unmapped catalog keys", () => {
    expect(appName("google_sheets")).toBe("Google Sheets");
    expect(appName("notion")).toBe("Notion"); // mapped name still wins
  });
});
