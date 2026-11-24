import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../../storage", () => ({
  getWorkspaceRecentCheckins: vi.fn(),
}));

import { getRecentCheckins } from "./get-recent-checkins-handler";
import * as storage from "../../../storage";

const baseCtx = {
  workspaceId: "ws_1",
  userId: "u_1",
  userRole: "editor",
  conversationId: "c_1",
  auditActor: { userId: "u_1" },
} as const;

describe("getRecentCheckins", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns workspace-wide check-ins with default 20-limit / 30-day window", async () => {
    (storage.getWorkspaceRecentCheckins as any).mockResolvedValue([
      {
        id: "c1",
        keyResultId: "k1",
        krTitle: "KR1",
        teamName: "Eng",
        ownerName: "Alice",
        newValue: "50",
        target: "100",
        status: "on_track",
        createdAt: new Date("2026-05-14T00:00:00Z"),
        previousValue: "40",
        comment: null,
        userId: "u_1",
      },
    ]);
    const result = await getRecentCheckins({}, baseCtx as any);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data).toHaveLength(1);
    expect(result.data[0]).toMatchObject({
      keyResultId: "k1",
      keyResultTitle: "KR1",
      value: 50,
      previousValue: 40,
      delta: 10,
      authorId: "u_1",
      authorName: "Alice",
    });
    expect(storage.getWorkspaceRecentCheckins).toHaveBeenCalledWith("ws_1", 20, 30, {});
  });

  it("honors keyResultId filter", async () => {
    (storage.getWorkspaceRecentCheckins as any).mockResolvedValue([]);
    await getRecentCheckins({ keyResultId: "k_2" }, baseCtx as any);
    expect(storage.getWorkspaceRecentCheckins).toHaveBeenCalledWith("ws_1", 20, 30, { keyResultId: "k_2" });
  });

  it("clamps limit to max 100", async () => {
    (storage.getWorkspaceRecentCheckins as any).mockResolvedValue([]);
    await getRecentCheckins({ limit: 500 }, baseCtx as any);
    expect(storage.getWorkspaceRecentCheckins).toHaveBeenCalledWith("ws_1", 100, 30, {});
  });

  it("calculates since-days from ISO date input", async () => {
    (storage.getWorkspaceRecentCheckins as any).mockResolvedValue([]);
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    await getRecentCheckins({ since }, baseCtx as any);
    const callArgs = (storage.getWorkspaceRecentCheckins as any).mock.calls[0];
    expect(Math.abs(callArgs[2] - 7)).toBeLessThanOrEqual(1);
  });

  it("adds truncation hint when result count hits the requested limit", async () => {
    const checkins = Array.from({ length: 20 }, (_, i) => ({
      id: `c${i}`,
      keyResultId: "k1",
      krTitle: "KR1",
      teamName: null,
      ownerName: "Author",
      newValue: String(i),
      target: "100",
      status: "on_track",
      createdAt: new Date("2026-05-14T00:00:00Z"),
      previousValue: i > 0 ? String(i - 1) : null,
      comment: null,
      userId: "u_1",
    }));
    (storage.getWorkspaceRecentCheckins as any).mockResolvedValue(checkins);
    const result = await getRecentCheckins({}, baseCtx as any);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.truncation?.hint).toMatch(/narrow.*keyResultId|since/i);
  });
});
