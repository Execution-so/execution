import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the db client BEFORE importing storage. The Drizzle query builder is a
// fluent chain — each step returns `this` until the chain resolves on `await`.
// `getWorkspaceInitiatives` performs THREE sequential awaited queries:
//   1. initiatives + owner join
//   2. initiative_assignees + users join
//   3. initiative_kr_links + key_results join (added by Task 9)
// We model that with a FIFO queue: each `then` consumes the next row set.
let __resultQueue: unknown[][] = [];

function makeChainProxy() {
  const proxy: any = new Proxy(function () {}, {
    get(_target, prop) {
      // `then` is what `await` checks for. When awaited, resolve with the next
      // queued row set so a single test can stage multiple sequential queries.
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

// Avoid the strategy-graph event logger pulling real DB during import.
vi.mock("./lib/strategy-graph/event-logger", () => ({
  logStrategyEvent: vi.fn(),
}));

import { getWorkspaceInitiatives } from "./storage";

describe("getWorkspaceInitiatives — KR title attachment", () => {
  beforeEach(() => {
    __resultQueue = [];
  });

  it("returns empty keyResultIds and null primaryKrTitle when initiative has no KR links", async () => {
    __resultQueue = [
      // Query 1: initiatives + owner
      [
        {
          id: "init1",
          workspaceId: "ws1",
          teamId: "team1",
          title: "Initiative without KR",
          description: null,
          ownerId: "user1",
          status: "in_progress",
          startDate: null,
          endDate: null,
          progressPercentage: "0",
          externalLink: null,
          externalIntegrationType: null,
          externalIntegrationId: null,
          externalLastSyncedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ownerName: "Alice",
          ownerAvatarUrl: null,
        },
      ],
      // Query 2: assignees (none)
      [],
      // Query 3: KR links (none)
      [],
    ];

    const result = await getWorkspaceInitiatives("ws1");

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("init1");
    expect(result[0].keyResultIds).toEqual([]);
    expect(result[0].primaryKrTitle).toBeNull();
  });

  it("attaches a single KR id and title when initiative has one link", async () => {
    __resultQueue = [
      // Query 1: initiatives
      [
        {
          id: "init1",
          workspaceId: "ws1",
          teamId: "team1",
          title: "Initiative with one KR",
          description: null,
          ownerId: "user1",
          status: "in_progress",
          startDate: null,
          endDate: null,
          progressPercentage: "0",
          externalLink: null,
          externalIntegrationType: null,
          externalIntegrationId: null,
          externalLastSyncedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ownerName: "Alice",
          ownerAvatarUrl: null,
        },
      ],
      // Query 2: assignees (none)
      [],
      // Query 3: KR links — one row
      [
        {
          initiativeId: "init1",
          krId: "kr-A",
          krTitle: "Increase weekly active users",
        },
      ],
    ];

    const result = await getWorkspaceInitiatives("ws1");

    expect(result).toHaveLength(1);
    expect(result[0].keyResultIds).toEqual(["kr-A"]);
    expect(result[0].primaryKrTitle).toBe("Increase weekly active users");
  });

  it("collects all KR ids and uses the first row's title when initiative has multiple links", async () => {
    __resultQueue = [
      // Query 1: initiatives
      [
        {
          id: "init1",
          workspaceId: "ws1",
          teamId: "team1",
          title: "Initiative with three KRs",
          description: null,
          ownerId: "user1",
          status: "in_progress",
          startDate: null,
          endDate: null,
          progressPercentage: "0",
          externalLink: null,
          externalIntegrationType: null,
          externalIntegrationId: null,
          externalLastSyncedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ownerName: "Alice",
          ownerAvatarUrl: null,
        },
      ],
      // Query 2: assignees (none)
      [],
      // Query 3: KR links — three rows for the same initiative
      [
        {
          initiativeId: "init1",
          krId: "kr-A",
          krTitle: "Increase MAU by 20%",
        },
        {
          initiativeId: "init1",
          krId: "kr-B",
          krTitle: "Reduce churn to under 3%",
        },
        {
          initiativeId: "init1",
          krId: "kr-C",
          krTitle: "Ship 5 paid integrations",
        },
      ],
    ];

    const result = await getWorkspaceInitiatives("ws1");

    expect(result).toHaveLength(1);
    expect(result[0].keyResultIds).toEqual(["kr-A", "kr-B", "kr-C"]);
    // Primary title is the first row in returned order.
    expect(result[0].primaryKrTitle).toBe("Increase MAU by 20%");
  });
});
