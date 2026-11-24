import { describe, it, expect } from "vitest";
import { computeTextareaHeight } from "./textarea-autosize";

describe("computeTextareaHeight", () => {
  it("returns the content height and hides overflow when below the cap", () => {
    expect(computeTextareaHeight(40)).toEqual({ height: 40, overflowY: "hidden" });
  });

  it("returns exactly the content height at the cap boundary", () => {
    expect(computeTextareaHeight(160)).toEqual({ height: 160, overflowY: "hidden" });
  });

  it("clamps to the cap and switches to scroll above the cap", () => {
    expect(computeTextareaHeight(300)).toEqual({ height: 160, overflowY: "auto" });
  });

  it("honors a custom cap", () => {
    expect(computeTextareaHeight(120, 80)).toEqual({ height: 80, overflowY: "auto" });
  });

  it("never returns below zero for an empty textarea", () => {
    expect(computeTextareaHeight(0)).toEqual({ height: 0, overflowY: "hidden" });
  });
});
