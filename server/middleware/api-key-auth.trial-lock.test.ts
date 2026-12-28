import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response } from "express";

// protects=a locked workspace's keys grant nothing, MCP and control plane alike (D8);
// fails_when=requireApiKey skips the lock, or MCP gets the REST envelope instead of a JSON-RPC error;
// no_claim=storage is stubbed: the key and the workspace row come from it.
const ws = vi.fn();
const key = vi.fn(async () => ({ id: "k1", workspaceId: "ws1", revokedAt: null, expiresAt: null, agentUserId: null as string | null }));
vi.mock("../storage", () => ({
  getApiKeyByHash: () => key(),
  updateApiKeyLastUsed: vi.fn(async () => {}),
  getWorkspace: (...a: unknown[]) => ws(...a),
}));
vi.mock("../lib/agent-members/storage", () => ({ activeAgentRole: vi.fn(async () => undefined) }));

import { requireApiKey } from "./api-key-auth";

const PAST = new Date(Date.now() - 86_400_000);
const OPEN = { id: "ws1", subscriptionTier: "pro_plus", trialEndsAt: null, trialConverted: true };
const LOCKED = { id: "ws1", subscriptionTier: "pro_plus", trialEndsAt: PAST, trialConverted: false };

async function call(baseUrl: string) {
  const req = { headers: { authorization: `Bearer gv_${"a".repeat(64)}` }, baseUrl } as unknown as Request;
  let status = 200;
  let body: any;
  const res = {
    status(s: number) { status = s; return this; },
    json(b: unknown) { body = b; return this; },
  } as unknown as Response;
  const next = vi.fn();
  await requireApiKey(req, res, next);
  return { status: next.mock.calls.length ? "next" : status, body };
}

beforeEach(() => ws.mockReset());

describe("requireApiKey and the trial end lock", () => {
  it.each(["/mcp", "/api/v1"])("an open workspace's key passes on %s (control)", async (base) => {
    ws.mockResolvedValue(OPEN);
    expect((await call(base)).status).toBe("next");
  });

  it("MCP on a locked workspace gets 402 as a JSON-RPC error", async () => {
    ws.mockResolvedValue(LOCKED);
    const r = await call("/mcp");
    expect(r.status).toBe(402);
    expect(r.body).toMatchObject({ jsonrpc: "2.0", error: { code: -32001 }, id: null });
  });

  it("the control plane on a locked workspace gets 402 TRIAL_ENDED in the envelope", async () => {
    ws.mockResolvedValue(LOCKED);
    const r = await call("/api/v1");
    expect(r.status).toBe(402);
    expect(r.body).toMatchObject({ success: false, code: "TRIAL_ENDED" });
  });

  it("a removed agent's key on a locked workspace gets 401, never the lock", async () => {
    ws.mockResolvedValue(LOCKED);
    key.mockResolvedValueOnce({ id: "k1", workspaceId: "ws1", revokedAt: null, expiresAt: null, agentUserId: "agent-1" });
    expect((await call("/api/v1")).status).toBe(401);
  });
});
