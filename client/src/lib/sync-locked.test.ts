import { describe, it, expect } from "vitest";
import { isInitiativeSyncLocked, syncLockedSource } from "./sync-locked";

// ---------------------------------------------------------------------------
// isInitiativeSyncLocked
// ---------------------------------------------------------------------------

describe("isInitiativeSyncLocked", () => {
  it("returns true when both externalIntegrationType and externalIntegrationId are set (linear)", () => {
    expect(
      isInitiativeSyncLocked({
        externalIntegrationType: "linear",
        externalIntegrationId: "lin-proj-123",
      }),
    ).toBe(true);
  });

  it("returns true when both externalIntegrationType and externalIntegrationId are set (jira)", () => {
    expect(
      isInitiativeSyncLocked({
        externalIntegrationType: "jira",
        externalIntegrationId: "jira-proj-456",
      }),
    ).toBe(true);
  });

  it("returns false when both fields are null", () => {
    expect(
      isInitiativeSyncLocked({
        externalIntegrationType: null,
        externalIntegrationId: null,
      }),
    ).toBe(false);
  });

  it("returns false when only externalIntegrationType is set (id missing)", () => {
    expect(
      isInitiativeSyncLocked({
        externalIntegrationType: "linear",
        externalIntegrationId: null,
      }),
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// syncLockedSource
// ---------------------------------------------------------------------------

describe("syncLockedSource", () => {
  it("returns 'Linear' when externalIntegrationType is linear", () => {
    expect(
      syncLockedSource({
        externalIntegrationType: "linear",
        externalIntegrationId: "lin-proj-123",
      }),
    ).toBe("Linear");
  });

  it("returns 'Jira' when externalIntegrationType is jira", () => {
    expect(
      syncLockedSource({
        externalIntegrationType: "jira",
        externalIntegrationId: "jira-proj-1",
      }),
    ).toBe("Jira");
  });

  it("returns null when both fields are null", () => {
    expect(
      syncLockedSource({
        externalIntegrationType: null,
        externalIntegrationId: null,
      }),
    ).toBeNull();
  });

  it("returns 'ClickUp' for clickup integration", () => {
    expect(
      syncLockedSource({
        externalIntegrationType: "clickup",
        externalIntegrationId: "task-123",
      }),
    ).toBe("ClickUp");
  });
});
