import { describe, it, expect, vi, beforeEach } from "vitest";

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

vi.mock("./db", () => {
  return {
    db: makeChainProxy(),
    pool: {} as any,
    checkDatabaseConnection: async () => false,
  };
});

vi.mock("./lib/strategy-graph/event-logger", () => ({
  logStrategyEvent: vi.fn(),
}));

import { hasAnyIntegrationConnected } from "./storage";

describe("hasAnyIntegrationConnected", () => {
  beforeEach(() => {
    __resultQueue = [];
  });

  it("returns true when at least one integration row has status 'active'", async () => {
    __resultQueue = [[{ id: "integ-1" }]];
    expect(await hasAnyIntegrationConnected("ws-1")).toBe(true);
  });

  it("returns false when no active integration rows exist", async () => {
    __resultQueue = [[]];
    expect(await hasAnyIntegrationConnected("ws-1")).toBe(false);
  });

  it("returns false on multiple consecutive calls when each returns empty", async () => {
    __resultQueue = [[], []];
    expect(await hasAnyIntegrationConnected("ws-1")).toBe(false);
    expect(await hasAnyIntegrationConnected("ws-2")).toBe(false);
  });
});
