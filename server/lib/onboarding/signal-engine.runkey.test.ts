import { describe, it, expect, vi, afterEach } from "vitest";

// NOTE: signal-engine imports resolveMetric/RESOLVER_VERSION from metric-resolver.
// Mock the module so (a) the heavy Anthropic/Composio import graph never loads in
// this pure unit suite, and (b) we can vary RESOLVER_VERSION to prove the runKey
// folds it in. We only need RESOLVER_VERSION + a no-op resolveMetric here.
vi.mock("./metric-resolver", () => ({
  RESOLVER_VERSION: "v1",
  resolveMetric: vi.fn(),
  defaultPhase1: vi.fn(),
  defaultPhase2: vi.fn(),
}));

import { computeRunKey } from "./signal-engine";
import * as resolverModule from "./metric-resolver";

describe("computeRunKey – posthog projectId fold (F-G)", () => {
  const profile = { annualGoals: ["x"], challenges: [] };

  it("run key changes when the connected posthog projectId changes", () => {
    const base = [{ integrationType: "posthog", configuration: { posthogProjectId: "a" } }];
    const changed = [{ integrationType: "posthog", configuration: { posthogProjectId: "b" } }];
    expect(computeRunKey("c1", profile, base, null)).not.toBe(
      computeRunKey("c1", profile, changed, null),
    );
  });

  it("run key is stable when an unrelated config key changes (only projectId enters the key)", () => {
    const a = [{ integrationType: "posthog", configuration: { posthogProjectId: "a", other: "1" } }];
    const b = [{ integrationType: "posthog", configuration: { posthogProjectId: "a", other: "2" } }];
    expect(computeRunKey("c1", profile, a, null)).toBe(computeRunKey("c1", profile, b, null));
  });
});

describe("computeRunKey – agentic flag + resolver-version fold (Task 6)", () => {
  const profile = { annualGoals: ["grow ARR to $1M"], challenges: [] };
  const integrations = [{ integrationType: "posthog", configuration: { posthogProjectId: "a" } }];

  afterEach(() => {
    delete process.env.PACE_AGENTIC_METRIC_READ_ENABLED;
    vi.restoreAllMocks();
  });

  it("runKey changes when the agentic flag flips", () => {
    delete process.env.PACE_AGENTIC_METRIC_READ_ENABLED;
    const off = computeRunKey("c1", profile, integrations, null);
    process.env.PACE_AGENTIC_METRIC_READ_ENABLED = "true";
    const on = computeRunKey("c1", profile, integrations, null);
    expect(on).not.toBe(off);
  });

  it("runKey is byte-identical to the legacy hash when the flag is OFF (flag-off invariance)", () => {
    // The flag-OFF hash must NOT fold in flag-state / resolverVersion / catalog —
    // it must match the pre-Task-6 hashed string exactly. We reconstruct that
    // legacy string here and assert equality.
    delete process.env.PACE_AGENTIC_METRIC_READ_ENABLED;
    const { createHash } = require("node:crypto") as typeof import("node:crypto");
    const sha = (s: string) => createHash("sha256").update(s).digest("hex");
    const profileHash = sha(
      JSON.stringify({ annualGoals: profile.annualGoals, challenges: profile.challenges }),
    );
    const legacy = sha(
      ["c1", profileHash, "posthog", "posthog-project:a", "v2"].join("|"),
    );
    expect(computeRunKey("c1", profile, integrations, null)).toBe(legacy);
  });

  it("runKey changes when resolverVersion changes (flag ON)", () => {
    process.env.PACE_AGENTIC_METRIC_READ_ENABLED = "true";
    // First key with RESOLVER_VERSION = "v1" (mocked default).
    (resolverModule as { RESOLVER_VERSION: string }).RESOLVER_VERSION = "v1";
    const v1 = computeRunKey("c1", profile, integrations, null);
    // Mutate the mocked module's RESOLVER_VERSION and recompute.
    (resolverModule as { RESOLVER_VERSION: string }).RESOLVER_VERSION = "v2";
    const v2 = computeRunKey("c1", profile, integrations, null);
    (resolverModule as { RESOLVER_VERSION: string }).RESOLVER_VERSION = "v1"; // restore
    expect(v2).not.toBe(v1);
  });

  it("runKey changes when the catalog fingerprint changes (flag ON)", () => {
    process.env.PACE_AGENTIC_METRIC_READ_ENABLED = "true";
    const base = computeRunKey("c1", profile, integrations, null, [
      { catalogKey: "amplitude", actionsDerivedAt: new Date("2026-06-01T00:00:00Z") },
    ]);
    const changed = computeRunKey("c1", profile, integrations, null, [
      { catalogKey: "amplitude", actionsDerivedAt: new Date("2026-06-02T00:00:00Z") },
    ]);
    expect(base).not.toBe(changed);
  });
});
