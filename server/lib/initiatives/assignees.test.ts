import { describe, it, expect } from "vitest";
import { diffAssignees } from "./assignees";

describe("diffAssignees", () => {
  it("returns empty arrays when current and target are identical", () => {
    expect(diffAssignees(["a", "b"], ["a", "b"])).toEqual({
      toAdd: [],
      toRemove: [],
    });
  });

  it("returns additions when target has new users", () => {
    expect(diffAssignees(["a"], ["a", "b", "c"])).toEqual({
      toAdd: ["b", "c"],
      toRemove: [],
    });
  });

  it("returns removals when target drops users", () => {
    expect(diffAssignees(["a", "b", "c"], ["a"])).toEqual({
      toAdd: [],
      toRemove: ["b", "c"],
    });
  });

  it("handles mixed add/remove", () => {
    expect(diffAssignees(["a", "b"], ["b", "c"])).toEqual({
      toAdd: ["c"],
      toRemove: ["a"],
    });
  });

  it("is order-independent", () => {
    expect(diffAssignees(["b", "a"], ["a", "b"])).toEqual({
      toAdd: [],
      toRemove: [],
    });
  });

  it("deduplicates input arrays", () => {
    expect(diffAssignees(["a", "a", "b"], ["b", "b", "c"])).toEqual({
      toAdd: ["c"],
      toRemove: ["a"],
    });
  });
});
