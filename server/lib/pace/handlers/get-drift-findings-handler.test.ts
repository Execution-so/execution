import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../../storage", () => ({
  listDriftFindings: vi.fn(),
}));

import { getDriftFindings } from "./get-drift-findings-handler";
import * as storage from "../../../storage";

const baseCtx = {
  workspaceId: "ws_1",
  userId: "u_1",
  userRole: "editor",
  conversationId: "c_1",
  auditActor: { userId: "u_1" },
} as const;

describe("getDriftFindings", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns findings with default limit 20 + no filters", async () => {
    (storage.listDriftFindings as any).mockResolvedValue([
      {
        id: "d_1", initiativeId: "i_1", objectiveId: null,
        signalType: "missed_checkin", driftScore: 65, severity: "medium",
        claim: "This initiative has had no check-ins in 14 days",
        signalBreakdown: { claim: "legacy nested claim — should be ignored" },
        createdAt: "2026-05-15T00:00:00Z", status: "new",
      },
    ]);
    const result = await getDriftFindings({}, baseCtx as any);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data).toHaveLength(1);
    // Top-level `claim` column wins over nested signalBreakdown.claim
    expect(result.data[0].claim).toBe("This initiative has had no check-ins in 14 days");
    expect(result.data[0].status).toBe("new");
    expect(storage.listDriftFindings).toHaveBeenCalledWith("ws_1", { limit: 20 });
  });

  it("falls back to signalBreakdown.claim when top-level claim is missing (legacy rows)", async () => {
    (storage.listDriftFindings as any).mockResolvedValue([
      {
        id: "d_legacy", initiativeId: "i_1", objectiveId: null,
        signalType: "missed_checkin", driftScore: 40, severity: "low",
        signalBreakdown: { claim: "legacy claim text" },
        createdAt: "2026-05-15T00:00:00Z", status: "acknowledged",
      },
    ]);
    const result = await getDriftFindings({}, baseCtx as any);
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.data[0].claim).toBe("legacy claim text");
    expect(result.data[0].status).toBe("acknowledged");
  });

  it("forwards severity / entityType / entityId filters", async () => {
    (storage.listDriftFindings as any).mockResolvedValue([]);
    await getDriftFindings(
      { severity: "high", entityType: "initiative", entityId: "i_1", limit: 30 },
      baseCtx as any,
    );
    expect(storage.listDriftFindings).toHaveBeenCalledWith("ws_1", {
      severity: "high", entityType: "initiative", entityId: "i_1", limit: 30,
    });
  });

  it("clamps limit to max 50", async () => {
    (storage.listDriftFindings as any).mockResolvedValue([]);
    await getDriftFindings({ limit: 500 }, baseCtx as any);
    expect(storage.listDriftFindings).toHaveBeenCalledWith("ws_1", { limit: 50 });
  });

  it("adds truncation hint when at cap", async () => {
    const findings = Array.from({ length: 20 }, (_, i) => ({
      id: `d_${i}`, severity: "low",
      claim: `claim ${i}`,
      signalBreakdown: {},
      driftScore: 30, createdAt: "2026-05-15T00:00:00Z",
      initiativeId: "i_1", objectiveId: null,
      signalType: "x", status: "new",
    }));
    (storage.listDriftFindings as any).mockResolvedValue(findings);
    const result = await getDriftFindings({}, baseCtx as any);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.truncation?.hint).toMatch(/narrow.*severity|entityType/i);
  });

  // Task 8 — handler tests
  it("forwards entityType='key_result' filter to listDriftFindings", async () => {
    (storage.listDriftFindings as any).mockResolvedValue([]);
    await getDriftFindings(
      { entityType: "key_result", entityId: "kr_1" },
      baseCtx as any,
    );
    expect(storage.listDriftFindings).toHaveBeenCalledWith("ws_1", {
      entityType: "key_result", entityId: "kr_1", limit: 20,
    });
  });

  it("output rows carry keyResultId field (null for composite/initiative rows)", async () => {
    (storage.listDriftFindings as any).mockResolvedValue([
      {
        id: "d_cs", initiativeId: null, objectiveId: null, keyResultId: "kr_1",
        signalType: "cs_contradiction", driftScore: 70, severity: "high",
        claim: "Customer signal contradicts KR progress",
        signalBreakdown: {},
        createdAt: "2026-06-01T00:00:00Z", status: "new",
      },
      {
        id: "d_init", initiativeId: "i_1", objectiveId: "o_1", keyResultId: null,
        signalType: "missed_checkin", driftScore: 50, severity: "medium",
        claim: "Initiative has had no check-ins in 14 days",
        signalBreakdown: {},
        createdAt: "2026-06-01T00:00:00Z", status: "new",
      },
    ]);
    const result = await getDriftFindings({}, baseCtx as any);
    if (result.status !== "ok") throw new Error("expected ok");

    const csRow = result.data.find((r) => r.id === "d_cs");
    const initRow = result.data.find((r) => r.id === "d_init");

    // CS row: keyResultId present, entityType should be "key_result"
    expect(csRow?.keyResultId).toBe("kr_1");
    expect(csRow?.entityType).toBe("key_result");
    expect(csRow?.entityId).toBe("kr_1");

    // Initiative row: keyResultId null, entityType should be "initiative"
    expect(initRow?.keyResultId).toBeNull();
    expect(initRow?.entityType).toBe("initiative");
    expect(initRow?.entityId).toBe("i_1");
  });

  it("entityType precedence: keyResultId > initiativeId > objectiveId", async () => {
    (storage.listDriftFindings as any).mockResolvedValue([
      // Row with all three set: keyResultId should win
      {
        id: "d_all", initiativeId: "i_1", objectiveId: "o_1", keyResultId: "kr_1",
        signalType: "x", driftScore: 60, severity: "high",
        claim: "claim", signalBreakdown: {},
        createdAt: "2026-06-01T00:00:00Z", status: "new",
      },
      // Row with only objectiveId
      {
        id: "d_obj", initiativeId: null, objectiveId: "o_2", keyResultId: null,
        signalType: "y", driftScore: 40, severity: "low",
        claim: "obj claim", signalBreakdown: {},
        createdAt: "2026-06-01T00:00:00Z", status: "new",
      },
    ]);
    const result = await getDriftFindings({}, baseCtx as any);
    if (result.status !== "ok") throw new Error("expected ok");

    const allRow = result.data.find((r) => r.id === "d_all");
    expect(allRow?.entityType).toBe("key_result");
    expect(allRow?.entityId).toBe("kr_1");

    const objRow = result.data.find((r) => r.id === "d_obj");
    expect(objRow?.entityType).toBe("objective");
    expect(objRow?.entityId).toBe("o_2");
  });

  it("REGRESSION: entityType='initiative' filter still forwarded correctly", async () => {
    (storage.listDriftFindings as any).mockResolvedValue([]);
    await getDriftFindings(
      { entityType: "initiative", entityId: "i_1" },
      baseCtx as any,
    );
    expect(storage.listDriftFindings).toHaveBeenCalledWith("ws_1", {
      entityType: "initiative", entityId: "i_1", limit: 20,
    });
  });

  it("REGRESSION: entityType='objective' filter still forwarded correctly", async () => {
    (storage.listDriftFindings as any).mockResolvedValue([]);
    await getDriftFindings(
      { entityType: "objective", entityId: "o_1" },
      baseCtx as any,
    );
    expect(storage.listDriftFindings).toHaveBeenCalledWith("ws_1", {
      entityType: "objective", entityId: "o_1", limit: 20,
    });
  });
});
