/**
 * Unit tests for shared/dependency-cycle.ts — wouldCreateCycle pure function.
 *
 * Placed under server/__tests__/ so Vitest's `include: ["server/**\/*.test.ts"]`
 * picks them up without config changes. The shared/ file is an alias-resolved
 * import via "@shared" so no module mapping is needed.
 */
import { describe, it, expect } from "vitest";
import { wouldCreateCycle, type Edge } from "@shared/dependency-cycle";

describe("wouldCreateCycle", () => {
  it("returns true for self-link (fromId === toId)", () => {
    expect(wouldCreateCycle([], "A", "A")).toBe(true);
  });

  it("returns false for two distinct IDs with no existing deps", () => {
    expect(wouldCreateCycle([], "A", "B")).toBe(false);
  });

  it("detects a direct cycle: A→B exists, B→A would create a cycle", () => {
    const deps: Edge[] = [{ fromInitiativeId: "A", toInitiativeId: "B" }];
    expect(wouldCreateCycle(deps, "B", "A")).toBe(true);
  });

  it("detects a transitive cycle: A→B, B→C exist; C→A would create a cycle", () => {
    const deps: Edge[] = [
      { fromInitiativeId: "A", toInitiativeId: "B" },
      { fromInitiativeId: "B", toInitiativeId: "C" },
    ];
    expect(wouldCreateCycle(deps, "C", "A")).toBe(true);
  });

  it("allows fan-out: A→B, A→C, adding A→D does not cycle", () => {
    const deps: Edge[] = [
      { fromInitiativeId: "A", toInitiativeId: "B" },
      { fromInitiativeId: "A", toInitiativeId: "C" },
    ];
    expect(wouldCreateCycle(deps, "A", "D")).toBe(false);
  });

  it("disjoint subgraphs do not introduce a cycle across them", () => {
    // X→Y is a separate subgraph; adding A→B should not cycle
    const deps: Edge[] = [{ fromInitiativeId: "X", toInitiativeId: "Y" }];
    expect(wouldCreateCycle(deps, "A", "B")).toBe(false);
  });
});
