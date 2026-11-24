import { describe, expect, it } from "vitest";
import { hrefForEntity, hrefForNotification } from "./entity-href";

describe("hrefForEntity", () => {
  it("links a plan to its detail page", () => {
    expect(hrefForEntity("plan", "p1")).toBe("/plans/p1");
  });

  it("links an initiative to its detail page", () => {
    expect(hrefForEntity("initiative", "i1")).toBe("/initiatives/i1");
  });

  it("links a strategy room to its page", () => {
    expect(hrefForEntity("strategy_room", "r1")).toBe("/strategy-rooms/r1");
  });

  it("links a key result to its plan detail page when a plan id is given", () => {
    expect(hrefForEntity("key_result", "kr1", "p1")).toBe("/plans/p1");
  });

  it("returns null for a key result with no plan id", () => {
    expect(hrefForEntity("key_result", "kr1")).toBeNull();
  });

  it("links a decision to the decision log on its plan page when a plan id is given", () => {
    expect(hrefForEntity("decision", "d1", "p1")).toBe("/plans/p1#plan-decisions");
  });

  it("returns null for a decision with no plan id", () => {
    expect(hrefForEntity("decision", "d1")).toBeNull();
  });

  it("links a join request to Settings, Members, where it is approved or declined", () => {
    expect(hrefForEntity("join_request", "jr1")).toBe("/settings?section=team-members");
    // fails_when=a proposed action notice leads nowhere
    expect(hrefForEntity("agent_action", "aa1")).toBe("/pace/activity");
  });

  it("returns null for an unknown kind", () => {
    expect(hrefForEntity("workspace", "w1")).toBeNull();
    expect(hrefForEntity(null, "x1")).toBeNull();
    expect(hrefForEntity(undefined, "x1")).toBeNull();
  });

  it("returns null when the id is missing", () => {
    expect(hrefForEntity("plan", null)).toBeNull();
    expect(hrefForEntity("plan", undefined)).toBeNull();
  });
});

describe("hrefForNotification", () => {
  it("reads relatedEntityType/relatedEntityId off a notification", () => {
    expect(
      hrefForNotification({ relatedEntityType: "initiative", relatedEntityId: "i9" }),
    ).toBe("/initiatives/i9");
  });

  it("returns null for a notification with no related entity", () => {
    expect(hrefForNotification({ relatedEntityType: null, relatedEntityId: null })).toBeNull();
  });
});
