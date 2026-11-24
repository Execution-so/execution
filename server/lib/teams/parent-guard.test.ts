import { describe, it, expect } from "vitest";
import { teamParentError } from "./parent-guard";

// company <- product <- growth
const teams = [
  { id: "company", parentTeamId: null },
  { id: "product", parentTeamId: "company" },
  { id: "growth", parentTeamId: "product" },
  { id: "sales", parentTeamId: "company" },
];

describe("teamParentError", () => {
  it("accepts a parent from the same workspace", () => {
    expect(teamParentError(teams, "sales", "product")).toBeNull();
    expect(teamParentError(teams, null, "company")).toBeNull();
  });

  it("rejects a parent the workspace does not own", () => {
    expect(teamParentError(teams, null, "other-workspace-team")).toBe("Parent team not found");
    expect(teamParentError(teams, "sales", "other-workspace-team")).toBe("Parent team not found");
  });

  it("rejects the team itself", () => {
    expect(teamParentError(teams, "sales", "sales")).toMatch(/own parent/);
  });

  it("rejects a descendant, which would close a cycle", () => {
    expect(teamParentError(teams, "company", "growth")).toMatch(/own parent/);
    expect(teamParentError(teams, "product", "growth")).toMatch(/own parent/);
  });

  it("terminates on data that already holds a cycle", () => {
    const looped = [
      { id: "a", parentTeamId: "b" },
      { id: "b", parentTeamId: "a" },
      { id: "c", parentTeamId: null },
    ];
    expect(teamParentError(looped, "c", "a")).toBeNull();
  });
});
