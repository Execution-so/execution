/**
 * Tests that createIntegration and isIntegrationTypeConnected accept an
 * arbitrary string catalog key (composio-style) rather than just the 4 native
 * enum values ("jira" | "linear" | "clickup" | "slack").
 *
 * DB is mocked via the vitest db-stub alias (./db → db-stub). The compile-time
 * check is what matters here; runtime behavior is covered by the mock chain.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// ─── minimal DB chain proxy ──────────────────────────────────────────────────
let __resultQueue: unknown[][] = [];

function makeChainProxy() {
  const proxy: any = new Proxy(function () {}, {
    get(_target, prop) {
      if (prop === "then") {
        return (resolve: (v: unknown) => void) => {
          const rows = __resultQueue.shift() ?? [];
          resolve(rows);
        };
      }
      return () => proxy;
    },
    apply() {
      return proxy;
    },
  });
  return proxy;
}

vi.mock("./db", () => ({
  db: makeChainProxy(),
  pool: {} as any,
  checkDatabaseConnection: async () => false,
}));

// Storage depends on these; stub them so imports don't fail.
vi.mock("./lib/strategy-graph/event-logger", () => ({
  logStrategyEvent: vi.fn(),
}));

import { createIntegration, isIntegrationTypeConnected } from "./storage";

describe("createIntegration accepts a composio catalog key", () => {
  beforeEach(() => {
    __resultQueue = [];
  });

  it("accepts a composio-style catalog key string (not a native enum value)", async () => {
    // Simulate DB returning the inserted row with status='active'
    __resultQueue = [
      [{ id: "integ-1", integrationType: "hubspot", status: "active" }], // createIntegration returning()
      [{ id: "integ-1" }], // isIntegrationTypeConnected select
    ];

    const composioKey = "hubspot"; // not in "jira" | "linear" | "clickup" | "slack"

    await createIntegration({
      workspaceId: "ws-1",
      integrationType: composioKey, // ← This MUST compile without TS error after the fix
      credentials: {},
    } as any);

    expect(await isIntegrationTypeConnected("ws-1", composioKey)).toBe(true);
  });

  it("still accepts native integration types without error", async () => {
    __resultQueue = [
      [{ id: "integ-2", integrationType: "jira", status: "active" }],
      [{ id: "integ-2" }],
    ];

    await createIntegration({
      workspaceId: "ws-1",
      integrationType: "jira", // ← native value must still compile
      credentials: {},
    });

    expect(await isIntegrationTypeConnected("ws-1", "jira")).toBe(true);
  });
});
