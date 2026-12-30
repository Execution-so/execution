import { describe, expect, it } from "vitest";
import { applyDraftEdits } from "./refine";

const draft = {
  insight: "Test the import hypothesis",
  initiatives: [],
  focusArea: "Retention",
  objectives: [
    {
      title: "Convert trials",
      description: "First use",
      keyResults: [
        { title: "Conversion", target: "12", baseline: "9", unit: "%" },
        { title: "Imports", target: "80", unit: "%" },
      ],
    },
    {
      title: "Retain customers",
      description: "Repeat use",
      keyResults: [
        { title: "Churn", target: "4", baseline: "5", unit: "%" },
        { title: "Time to dispatch", target: "1", unit: "days" },
      ],
    },
  ],
};
describe("draft edits", () => {
  it("changes one target without touching the other fields, order or original", () => {
    const { data, changes } = applyDraftEdits(draft, "Set imports to 85%", {
      edits: [{ objective: 1, result: 2, field: "target", value: "85" }],
    });
    const expected = structuredClone(draft);
    Object.assign(expected.objectives[0].keyResults[1], { target: "85", targetQuote: "Set imports to 85%" });
    expect(data).toEqual(expected);
    expect(draft.objectives[0].keyResults[1].target).toBe("80");
    expect(changes).toEqual(["Imports (target) 80 → 85"]);
  });
  it("keeps the original indices when removing and editing in the same request", () => {
    const { data } = applyDraftEdits(draft, "Drop conversion, suggest a new import target", {
      edits: [
        { objective: 1, result: 1, field: "remove" },
        { objective: 1, result: 2, field: "target", value: "81" },
      ],
    });
    expect(data.objectives[0].keyResults).toEqual([{ title: "Imports", target: "81", unit: "%" }]);
    expect(data.objectives[1]).toEqual(draft.objectives[1]);
  });
  it("rejects unsolicited rewrites in a single target edit", () => {
    expect(() =>
      applyDraftEdits(draft, "Change only the import target to 85%", {
        edits: [
          { objective: 1, result: 2, field: "target", value: "85" },
          { objective: 1, field: "title", value: "Unrequested change" },
        ],
      }),
    ).toThrow("single target");
  });
  it("rejects targets that cannot be stored accurately", () => {
    for (const value of ["10000000000000000", "0.001"]) {
      expect(() =>
        applyDraftEdits(draft, "", { edits: [{ objective: 1, result: 1, field: "target", value }] }),
      ).toThrow();
    }
  });
  it("rejects an invalid selection before persistence", () => {
    expect(() =>
      applyDraftEdits(draft, "", { edits: [{ objective: 1, result: 99, field: "remove" }] }),
    ).toThrow();
  });
});
