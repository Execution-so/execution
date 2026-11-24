import { describe, it, expect, vi, beforeEach } from "vitest";

const onConflictSpy = vi.fn();
const limitSpy = vi.fn(() => []);
// NOTE: server/storage.ts imports `db` from "./db", but vitest.config.ts aliases
// the literal "./db" specifier to server/lib/dashboard/__mocks__/db-stub.ts (the
// shared no-live-DB stub). So we must mock that resolved stub module, not "../../db".
vi.mock("../dashboard/__mocks__/db-stub", () => ({
  db: {
    insert: () => ({ values: () => ({ onConflictDoUpdate: (c: any) => { onConflictSpy(c); } }) }),
    select: () => ({ from: () => ({ where: () => ({ orderBy: () => ({ limit: limitSpy }) }) }) }),
  },
}));
import { upsertWorkspaceSignal, getRecentWorkspaceSignals } from "../../storage";
import { workspaceSignals } from "@shared/schema";

beforeEach(() => { onConflictSpy.mockReset(); limitSpy.mockClear(); });

describe("workspace_signals storage", () => {
  it("upsert dedupes on (workspace, source, signalKey, observedAt, dimensionsHash)", async () => {
    await upsertWorkspaceSignal({ workspaceId: "ws1", source: "notion", signalKey: "k", dimensionsHash: "h", value: 1, observedAt: new Date() } as any);
    const cfg = onConflictSpy.mock.calls[0][0];
    expect(cfg.target).toEqual([
      workspaceSignals.workspaceId, workspaceSignals.source, workspaceSignals.signalKey,
      workspaceSignals.observedAt, workspaceSignals.dimensionsHash,
    ]);
  });
  it("read clamps a wild limit to 500 and bad sinceDays to default", async () => {
    await getRecentWorkspaceSignals("ws1", { limit: 9999, sinceDays: NaN as any });
    expect(limitSpy).toHaveBeenCalledWith(500);
  });
});
