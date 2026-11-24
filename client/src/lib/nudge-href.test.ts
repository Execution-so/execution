import { describe, expect, it } from "vitest";
import { nudgeHref, nudgeState } from "./nudge-href";

describe("nudgeHref (E13.6, G15.8)", () => {
  it("deep-links a drift finding", () => {
    expect(nudgeHref({ entityType: "driftFinding", entityId: "f1", text: "x" })).toBe("/drift-radar#finding-f1");
  });
  it("opens an initiative", () => {
    expect(nudgeHref({ entityType: "initiative", entityId: "i9", text: "x" })).toBe("/initiatives/i9");
  });

  // fails_when=a nudge's text, which names Key Results and numbers, sits in an address analytics records
  it("opens Pace for a key result, with none of the nudge's text in the address", () => {
    const nudge = { entityType: "kr" as const, entityId: "k2", text: "ARR is behind" };
    expect(nudgeHref(nudge)).toBe("/pace");
    expect(nudgeState(nudge)).toEqual({ prefill: "ARR is behind" });
  });

  it("hands no text along with a link that does not open Pace", () => {
    expect(nudgeState({ entityType: "driftFinding", entityId: "f1", text: "x" })).toBeUndefined();
    expect(nudgeState({ entityType: "initiative", entityId: "i9", text: "x" })).toBeUndefined();
  });
});
