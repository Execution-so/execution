import { describe, it, expect } from "vitest";
import { isProposedSentinel, collectProposedActionIds } from "./types";

describe("isProposedSentinel", () => {
  it("true for a well-formed proposed sentinel", () => {
    expect(isProposedSentinel({ status: "proposed", agentActionId: "aa-1", summary: "s" })).toBe(true);
  });
  it("false for read/unavailable/error sentinels and non-objects", () => {
    expect(isProposedSentinel({ status: "ok", data: {} })).toBe(false);
    expect(isProposedSentinel({ status: "unavailable", summary: "s" })).toBe(false);
    expect(isProposedSentinel({ status: "proposed" })).toBe(false); // missing agentActionId
    expect(isProposedSentinel(null)).toBe(false);
    expect(isProposedSentinel("nope")).toBe(false);
  });
});

describe("collectProposedActionIds", () => {
  it("returns the agentActionId of each proposed sentinel, skipping the rest", () => {
    const calls = [
      { output: { status: "ok", data: {} } },
      { output: { status: "proposed", agentActionId: "aa-1", summary: "x" } },
      { output: { status: "proposed", agentActionId: "aa-2", summary: "y" } },
      { output: { status: "unavailable", summary: "z" } },
      { output: undefined },
    ];
    expect(collectProposedActionIds(calls)).toEqual(["aa-1", "aa-2"]);
  });
  it("returns [] for an empty list", () => {
    expect(collectProposedActionIds([])).toEqual([]);
  });
});
