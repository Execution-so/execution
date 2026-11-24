import { describe, it, expect, vi } from "vitest";
import {
  assertCanReadTeam,
  canAssignToTeamPure,
  resolveDefaultTeamIdPure,
  TeamAccessError,
} from "./team-access";

describe("canAssignToTeamPure", () => {
  it("allows owners to assign to any team", () => {
    expect(canAssignToTeamPure("owner", [], "any-team-id")).toBe(true);
  });

  it("allows admins to assign to any team", () => {
    expect(canAssignToTeamPure("admin", [], "any-team-id")).toBe(true);
  });

  it("allows editors to assign to their own team", () => {
    expect(canAssignToTeamPure("editor", ["team-a", "team-b"], "team-a")).toBe(true);
  });

  it("rejects editors trying to assign to a team they don't belong to", () => {
    expect(canAssignToTeamPure("editor", ["team-a"], "team-b")).toBe(false);
  });

  it("rejects viewers regardless of membership", () => {
    expect(canAssignToTeamPure("viewer", ["team-a"], "team-a")).toBe(false);
  });
});

describe("resolveDefaultTeamIdPure", () => {
  const companyTeamId = "company-team-id";

  it("returns Company team for owners", () => {
    expect(resolveDefaultTeamIdPure("owner", [], companyTeamId)).toBe(companyTeamId);
  });

  it("returns Company team for admins", () => {
    expect(resolveDefaultTeamIdPure("admin", ["team-a"], companyTeamId)).toBe(companyTeamId);
  });

  it("returns the single team for editors in one team", () => {
    expect(resolveDefaultTeamIdPure("editor", ["team-a"], companyTeamId)).toBe("team-a");
  });

  it("returns Company team for editors with no teams (safety valve)", () => {
    expect(resolveDefaultTeamIdPure("editor", [], companyTeamId)).toBe(companyTeamId);
  });

  it("throws TeamAccessError TEAM_REQUIRED for editors in multiple teams", () => {
    try {
      resolveDefaultTeamIdPure("editor", ["team-a", "team-b"], companyTeamId);
      expect.fail("Expected resolveDefaultTeamIdPure to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(TeamAccessError);
      expect((err as TeamAccessError).code).toBe("TEAM_REQUIRED");
    }
  });

  it("returns Company team for admins even when they're in multiple teams", () => {
    expect(
      resolveDefaultTeamIdPure("admin", ["team-a", "team-b"], companyTeamId)
    ).toBe(companyTeamId);
  });
});

describe("assertCanReadTeam", () => {
  it("throws NOT_FOUND_IN_WORKSPACE when admin passes teamId from a different workspace", async () => {
    const { db } = await import("../../db");
    vi.spyOn(db, "select").mockReturnValueOnce({
      from: () => ({
        where: () => ({
          limit: async () => [], // team exists nowhere or in another ws
        }),
      }),
    } as any);

    await expect(
      assertCanReadTeam("ws_A", "team_belongs_to_ws_B", "u_owner", "owner"),
    ).rejects.toThrow(/NOT_FOUND_IN_WORKSPACE/);
  });

  it("allows admin when teamId DOES belong to the workspace", async () => {
    const { db } = await import("../../db");
    vi.spyOn(db, "select").mockReturnValueOnce({
      from: () => ({
        where: () => ({
          limit: async () => [{ id: "team_1", workspaceId: "ws_1" }],
        }),
      }),
    } as any);

    await expect(
      assertCanReadTeam("ws_1", "team_1", "u_owner", "owner"),
    ).resolves.toBeUndefined();
  });

  it("allows a team member with role=viewer to read the team", async () => {
    // Mock db.select() chain to return [{ teamId, workspaceId }]
    const { db } = await import("../../db");
    vi.spyOn(db, "select").mockReturnValueOnce({
      from: () => ({
        innerJoin: () => ({
          where: () => ({
            limit: async () => [{ teamId: "team_1", workspaceId: "ws_1" }],
          }),
        }),
      }),
    } as any);

    await expect(
      assertCanReadTeam("ws_1", "team_1", "u_1", "viewer"),
    ).resolves.toBeUndefined();
  });

  it("throws FORBIDDEN when caller is not a team member and not admin", async () => {
    const { db } = await import("../../db");
    vi.spyOn(db, "select").mockReturnValueOnce({
      from: () => ({
        innerJoin: () => ({
          where: () => ({
            limit: async () => [], // not a member
          }),
        }),
      }),
    } as any);

    await expect(
      assertCanReadTeam("ws_1", "team_1", "u_1", "editor"),
    ).rejects.toThrow(/FORBIDDEN/);
  });
});

describe("TeamAccessError code union", () => {
  it("accepts FORBIDDEN as a code", () => {
    const err = new TeamAccessError("FORBIDDEN");
    expect(err.code).toBe("FORBIDDEN");
    expect(err.name).toBe("TeamAccessError");
    expect(err).toBeInstanceOf(Error);
  });

  it("accepts NOT_FOUND_IN_WORKSPACE as a code", () => {
    const err = new TeamAccessError("NOT_FOUND_IN_WORKSPACE");
    expect(err.code).toBe("NOT_FOUND_IN_WORKSPACE");
  });
});
