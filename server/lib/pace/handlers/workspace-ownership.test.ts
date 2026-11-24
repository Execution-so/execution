import { describe, it, expect } from "vitest";
import { assertWorkspaceOwned } from "./workspace-ownership";

const ctx = {
  workspaceId: "ws_1",
  userId: "u_1",
  userRole: "editor",
  conversationId: "c_1",
  auditActor: { userId: "u_1" },
} as const;

describe("assertWorkspaceOwned", () => {
  it("returns null when entity exists and workspaceId matches", () => {
    expect(assertWorkspaceOwned({ workspaceId: "ws_1" }, "p_1", ctx as any, "Plan")).toBeNull();
  });

  it("returns not_found when entity is undefined", () => {
    expect(assertWorkspaceOwned(undefined, "p_missing", ctx as any, "Plan")).toEqual({
      status: "not_found",
      reason: "Plan p_missing not found",
    });
  });

  it("returns not_found when entity belongs to a different workspace (zero-leakage)", () => {
    expect(assertWorkspaceOwned({ workspaceId: "ws_OTHER" }, "p_1", ctx as any, "Plan")).toEqual({
      status: "not_found",
      reason: "Plan p_1 not found",
    });
  });
});
