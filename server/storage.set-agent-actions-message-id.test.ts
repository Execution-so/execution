import { describe, it, expect, vi, beforeEach } from "vitest";

const { updateSpy, setSpy, whereSpy } = vi.hoisted(() => {
  const whereSpy = vi.fn(() => Promise.resolve());
  const setSpy = vi.fn(() => ({ where: whereSpy }));
  const updateSpy = vi.fn(() => ({ set: setSpy }));
  return { updateSpy, setSpy, whereSpy };
});

vi.mock("./db", () => ({
  db: { update: updateSpy },
  pool: {} as any,
  checkDatabaseConnection: async () => false,
}));
// storage.ts has two side-effectful top-level imports; stub them (same as has-any-integration.test.ts):
vi.mock("./lib/strategy-graph/event-logger", () => ({ logStrategyEvent: vi.fn() }));

import { setAgentActionsMessageId } from "./storage";

beforeEach(() => { updateSpy.mockClear(); setSpy.mockClear(); whereSpy.mockClear(); });

describe("setAgentActionsMessageId", () => {
  it("is a no-op on empty ids (does not touch the db)", async () => {
    await setAgentActionsMessageId([], "msg-1");
    expect(updateSpy).not.toHaveBeenCalled();
  });
  it("updates message_id for the given ids in one UPDATE", async () => {
    await setAgentActionsMessageId(["aa-1", "aa-2"], "msg-9");
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(setSpy).toHaveBeenCalledWith({ messageId: "msg-9" });
    expect(whereSpy).toHaveBeenCalledTimes(1);
  });
});
