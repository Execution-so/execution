import { it, expect } from "vitest";
import { routeMetric, candidateActionsFor } from "./metric-routing";

it("routes an engagement metric to analytics before warehouse", () => {
  const out = routeMetric("mau", [
    { catalogKey: "snowflake", category: "warehouse", hasRecipe: false },
    { catalogKey: "amplitude", category: "analytics", hasRecipe: false },
    { catalogKey: "zendesk", category: "support", hasRecipe: false },
  ]);
  expect(out[0]).toBe("amplitude");
  expect(out).not.toContain("zendesk");
});

it("skips tools that already have a deterministic recipe", () => {
  expect(routeMetric("wau", [{ catalogKey: "posthog", category: "analytics", hasRecipe: true }])).toEqual([]);
});

it("candidateActionsFor keeps only allowlisted read actions", () => {
  const out = candidateActionsFor("amplitude", [
    { name: "AMPLITUDE_GET_ACTIVE_USERS" }, { name: "AMPLITUDE_DELETE_USER", requiresApproval: true },
  ]);
  expect(out.map((a) => a.name)).toEqual(["AMPLITUDE_GET_ACTIVE_USERS"]);
});
