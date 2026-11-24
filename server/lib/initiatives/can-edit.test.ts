import { describe, it, expect } from "vitest";
import { canEditInitiativePure } from "./can-edit";

describe("canEditInitiativePure", () => {
  it("allows workspace owner on any team", () => {
    expect(
      canEditInitiativePure({
        workspaceRole: "owner",
        userTeamIds: [],
        initiativeTeamId: "team-x",
      })
    ).toBe(true);
  });

  it("allows workspace admin on any team", () => {
    expect(
      canEditInitiativePure({
        workspaceRole: "admin",
        userTeamIds: [],
        initiativeTeamId: "team-x",
      })
    ).toBe(true);
  });

  it("allows editor when they are a member of the initiative's team", () => {
    expect(
      canEditInitiativePure({
        workspaceRole: "editor",
        userTeamIds: ["team-x", "team-y"],
        initiativeTeamId: "team-x",
      })
    ).toBe(true);
  });

  it("denies editor when they are NOT a member of the initiative's team", () => {
    expect(
      canEditInitiativePure({
        workspaceRole: "editor",
        userTeamIds: ["team-y"],
        initiativeTeamId: "team-x",
      })
    ).toBe(false);
  });

  it("denies viewer even if team member", () => {
    expect(
      canEditInitiativePure({
        workspaceRole: "viewer",
        userTeamIds: ["team-x"],
        initiativeTeamId: "team-x",
      })
    ).toBe(false);
  });

  it("denies when initiativeTeamId is null", () => {
    // Legacy initiatives without teamId should only be editable by admin/owner.
    expect(
      canEditInitiativePure({
        workspaceRole: "editor",
        userTeamIds: ["team-x"],
        initiativeTeamId: null,
      })
    ).toBe(false);
  });
});
