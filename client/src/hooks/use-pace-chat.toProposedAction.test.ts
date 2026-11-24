import { describe, it, expect } from "vitest";
import { toProposedAction } from "./use-pace-chat";

const future = new Date(Date.now() + 60_000).toISOString();
const past = new Date(Date.now() - 60_000).toISOString();

describe("toProposedAction", () => {
  it("maps a streaming raw action (agentActionId → id), future expiry → pending", () => {
    const out = toProposedAction({ agentActionId: "aa_1", actionType: "composio_execute", actionPayload: { catalogKey: "notion" }, expiresAt: future });
    expect(out).toEqual({ id: "aa_1", actionType: "composio_execute", actionPayload: { catalogKey: "notion" }, expiresAt: future, status: "pending" });
  });
  it("maps a non-streaming raw action (id present), past expiry → expired", () => {
    const out = toProposedAction({ id: "aa_2", actionType: "composio_execute", actionPayload: {}, expiresAt: past });
    expect(out?.id).toBe("aa_2");
    expect(out?.status).toBe("expired");
  });
  it("returns null when actionType/actionPayload/expiresAt is missing (thin/fallback event)", () => {
    expect(toProposedAction({ agentActionId: "aa_3", summary: "s" } as any)).toBeNull();
    expect(toProposedAction({ id: "aa_4", actionType: "x", expiresAt: future } as any)).toBeNull(); // no payload
  });
  it("returns null when neither id nor agentActionId is present", () => {
    expect(toProposedAction({ actionType: "x", actionPayload: {}, expiresAt: future } as any)).toBeNull();
  });
});
