/**
 * workspaces-model-policy.test.ts
 *
 * BYOK (Pivot T6). Pins the security contract of the admin-gated model-key /
 * model-policy routes:
 *   - the key is WRITE-ONLY: GET returns presence + last4 and never the key
 *   - a candidate key is live-pinged BEFORE it is stored (5A)
 *   - changing the provider destination WIPES the stored key (9A)
 *   - the write schema is strict, including the openai-compat cross-field rule (11A)
 *   - every route is admin-gated
 *
 * Harness idiom mirrors workspaces-tracked-metrics.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

// ---- env guards (must run before any module import) ----
vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-secret-jwt";
  process.env.SESSION_SECRET ||= "test-secret-session";
  process.env.MY_ANTHROPIC_KEY = "test-key";
});

// The route's key ping constructs the SDK directly with the CANDIDATE key
// (getModelClient reads the STORED key, which is the wrong thing here).
const { pingCreate } = vi.hoisted(() => ({ pingCreate: vi.fn(async () => ({ ok: true })) }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class MockAnthropic {
    constructor(_opts: unknown) {}
    messages = { create: pingCreate };
  },
}));

// T9: an openai-compat policy pings through the adapter, which builds a real
// `openai` client. Capture the ctor so the test can prove where the key went.
const { oaCtorCalls, oaCreate } = vi.hoisted(() => ({
  oaCtorCalls: [] as unknown[],
  oaCreate: vi.fn(),
}));
vi.mock("openai", () => ({
  default: class MockOpenAI {
    constructor(opts: unknown) { oaCtorCalls.push(opts); }
    chat = { completions: { create: oaCreate } };
  },
}));

// Flip this per-test to simulate role; requireAdmin mirrors the real gate's contract.
let currentRole = "admin";
vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => { req.user = { id: "u-1" }; next(); },
  requireWorkspace: (req: any, _res: any, next: any) => { req.workspaceId = req.params?.workspaceId; next(); },
  requireAdmin: (_req: any, res: any, next: any) =>
    currentRole === "admin" ? next() : res.status(403).json({ success: false, error: "Admin required" }),
}));

const readMock = vi.fn();
const writeKeyMock = vi.fn(async () => {});
vi.mock("../lib/ai/policy-store", () => ({
  readWorkspaceModelConfig: (id: string) => readMock(id),
  writeWorkspaceModelKey: (id: string, k: string | null) => writeKeyMock(id, k),
}));

const auditMock = vi.fn(async () => {});
vi.mock("../storage", () => ({ createAuditLog: (d: unknown) => auditMock(d) }));

const updateWhere = vi.fn(async () => {});
vi.mock("../db", () => ({
  db: { update: () => ({ set: (v: unknown) => ({ where: () => updateWhere(v) }) }) },
}));

import router from "./workspaces-model-policy";

const app = express();
app.use(express.json());
app.use("/api/workspaces", router);

const VALID_KEY = "sk-ant-a-very-long-workspace-key-1234";
const saasPolicy = {
  deploymentMode: "saas" as const,
  provider: { kind: "anthropic" as const, baseUrl: null },
  models: { interface: null, engine: null },
};
const compatPolicy = {
  deploymentMode: "sovereign" as const,
  provider: { kind: "openai-compat" as const, baseUrl: "http://vllm.internal:8000/v1" },
  models: { interface: "qwen3-32b", engine: "glm-5" },
};

beforeEach(() => {
  currentRole = "admin";
  readMock.mockReset();
  readMock.mockResolvedValue({ policy: null, byokProviderKey: null });
  writeKeyMock.mockClear();
  updateWhere.mockClear();
  auditMock.mockClear();
  pingCreate.mockReset();
  pingCreate.mockResolvedValue({ ok: true } as any);
  oaCtorCalls.length = 0;
  oaCreate.mockReset();
  oaCreate.mockResolvedValue({
    id: "cc-1",
    model: "qwen3-32b",
    choices: [{ message: { content: "pong" }, finish_reason: "stop" }],
    usage: { prompt_tokens: 1, completion_tokens: 1 },
  } as any);
});

describe("GET /model-policy", () => {
  it("returns policy + hasByokKey + keyLast4, never the key itself", async () => {
    readMock.mockResolvedValueOnce({ policy: null, byokProviderKey: "sk-ant-abc12345" });
    const res = await request(app).get("/api/workspaces/ws-1/model-policy");
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toEqual({ policy: null, hasByokKey: true, keyLast4: "2345" });
    expect(JSON.stringify(res.body)).not.toContain("sk-ant-abc12345");
  });

  it("reports no key when none is stored", async () => {
    const res = await request(app).get("/api/workspaces/ws-1/model-policy");
    expect(res.body.data).toEqual({ policy: null, hasByokKey: false, keyLast4: null });
  });

  it("an unreadable stored policy surfaces as 500, not a silent saas default", async () => {
    readMock.mockRejectedValueOnce(new Error("workspace ws-1 model policy is unreadable"));
    const res = await request(app).get("/api/workspaces/ws-1/model-policy");
    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
  });
});

describe("PUT /model-key", () => {
  it("rejects short keys (400) without storing or pinging", async () => {
    const bad = await request(app).put("/api/workspaces/ws-1/model-key").send({ apiKey: "short" });
    expect(bad.status).toBe(400);
    expect(writeKeyMock).not.toHaveBeenCalled();
    expect(pingCreate).not.toHaveBeenCalled();
  });

  it("stores a valid key that passes the live ping and returns only last4", async () => {
    const ok = await request(app).put("/api/workspaces/ws-1/model-key").send({ apiKey: VALID_KEY });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ hasByokKey: true, keyLast4: "1234" });
    expect(writeKeyMock).toHaveBeenCalledWith("ws-1", VALID_KEY);
    expect(JSON.stringify(ok.body)).not.toContain(VALID_KEY);
  });

  it("5A: a key the provider rejects is NOT stored", async () => {
    pingCreate.mockRejectedValueOnce(Object.assign(new Error("nope"), { status: 401 }));
    const res = await request(app).put("/api/workspaces/ws-1/model-key").send({ apiKey: VALID_KEY });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid or unauthorized key/);
    expect(writeKeyMock).not.toHaveBeenCalled();
    // the rejected key must not echo back in the error
    expect(JSON.stringify(res.body)).not.toContain(VALID_KEY);
  });

  it("a storage failure returns a STATIC 500 - a drizzle error carrying the ciphertext must never reach the client", async () => {
    writeKeyMock.mockRejectedValueOnce(
      new Error(`Failed query: update "workspaces" set "model_api_key_encrypted" = $1 params: deadbeef:cafe:${VALID_KEY}`),
    );
    const res = await request(app).put("/api/workspaces/ws-1/model-key").send({ apiKey: VALID_KEY });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ success: false, error: "Failed to store the key" });
    expect(JSON.stringify(res.body)).not.toContain(VALID_KEY);
    expect(auditMock).not.toHaveBeenCalled();
  });

  it("T9: an openai-compat policy pings its OWN endpoint and stores the key (a sovereign workspace can finally hold one)", async () => {
    readMock.mockResolvedValueOnce({ policy: compatPolicy, byokProviderKey: null });
    const res = await request(app).put("/api/workspaces/ws-1/model-key").send({ apiKey: VALID_KEY });
    expect(res.status).toBe(200);
    expect(writeKeyMock).toHaveBeenCalledWith("ws-1", VALID_KEY);
    // the key went to the declared destination and NOT to api.anthropic.com
    expect(pingCreate).not.toHaveBeenCalled();
    expect(oaCtorCalls.at(-1)).toMatchObject({
      apiKey: VALID_KEY,
      baseURL: "http://vllm.internal:8000/v1",
    });
    expect(oaCreate.mock.calls[0][0]).toMatchObject({ model: "qwen3-32b" });
    expect(JSON.stringify(res.body)).not.toContain(VALID_KEY);
  });

  it("T9 Critical 1: a stored anthropic policy carrying a baseUrl REFUSES the ping - the key must not go to api.anthropic.com", async () => {
    readMock.mockResolvedValueOnce({
      policy: {
        deploymentMode: "sovereign",
        provider: { kind: "anthropic", baseUrl: "https://gw.internal/v1" },
        models: { interface: null, engine: null },
      },
      byokProviderKey: null,
    });
    const res = await request(app).put("/api/workspaces/ws-1/model-key").send({ apiKey: VALID_KEY });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/not routable/);
    expect(pingCreate).not.toHaveBeenCalled(); // the key never left the server
    expect(oaCtorCalls.length).toBe(0);
    expect(writeKeyMock).not.toHaveBeenCalled();
  });

  it("T9 Critical 1 (openai-compat twin): a stored sovereign policy with NO baseUrl REFUSES the ping - the key must not go to api.openai.com", async () => {
    readMock.mockResolvedValueOnce({
      policy: {
        deploymentMode: "sovereign",
        provider: { kind: "openai-compat", baseUrl: null },
        models: { interface: "qwen3-32b", engine: "glm-5" },
      },
      byokProviderKey: null,
    });
    const res = await request(app).put("/api/workspaces/ws-1/model-key").send({ apiKey: VALID_KEY });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/requires provider\.baseUrl/);
    expect(oaCtorCalls.length).toBe(0); // the key never left the server
    expect(oaCreate).not.toHaveBeenCalled();
    expect(pingCreate).not.toHaveBeenCalled();
    expect(writeKeyMock).not.toHaveBeenCalled();
  });

  it("F4 E3: a stored sovereign + anthropic policy REFUSES the ping - the key must not go to api.anthropic.com", async () => {
    readMock.mockResolvedValueOnce({
      policy: {
        deploymentMode: "sovereign",
        provider: { kind: "anthropic", baseUrl: null },
        models: { interface: null, engine: null },
      },
      byokProviderKey: null,
    });
    const res = await request(app).put("/api/workspaces/ws-1/model-key").send({ apiKey: VALID_KEY });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/requires kind "openai-compat"/);
    expect(pingCreate).not.toHaveBeenCalled(); // the key never left the server
    expect(writeKeyMock).not.toHaveBeenCalled();
  });

  it("T9: a key the openai-compat endpoint rejects is NOT stored", async () => {
    readMock.mockResolvedValueOnce({ policy: compatPolicy, byokProviderKey: null });
    oaCreate.mockRejectedValueOnce(Object.assign(new Error("nope"), { status: 401 }));
    const res = await request(app).put("/api/workspaces/ws-1/model-key").send({ apiKey: VALID_KEY });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid or unauthorized key/);
    expect(writeKeyMock).not.toHaveBeenCalled();
    expect(JSON.stringify(res.body)).not.toContain(VALID_KEY);
  });

  it("audits the write without recording the key", async () => {
    await request(app).put("/api/workspaces/ws-1/model-key").send({ apiKey: VALID_KEY });
    expect(auditMock).toHaveBeenCalledTimes(1);
    const payload = auditMock.mock.calls[0][0] as any;
    expect(payload.action).toBe("model_key_updated");
    expect(JSON.stringify(payload)).not.toContain(VALID_KEY);
    expect(JSON.stringify(payload)).not.toContain("1234");
  });
});

describe("DELETE /model-key", () => {
  it("clears the key and audits it", async () => {
    const res = await request(app).delete("/api/workspaces/ws-1/model-key");
    expect(res.status).toBe(200);
    expect(writeKeyMock).toHaveBeenCalledWith("ws-1", null);
    expect(auditMock).toHaveBeenCalledTimes(1);
    expect((auditMock.mock.calls[0][0] as any).action).toBe("model_key_cleared");
  });
});

describe("PUT /model-policy", () => {
  it("zod-rejects junk and persists a valid policy", async () => {
    const bad = await request(app).put("/api/workspaces/ws-1/model-policy")
      .send({ policy: { provider: { kind: "gemini" } } });
    expect(bad.status).toBe(400);
    expect(updateWhere).not.toHaveBeenCalled();

    const ok = await request(app).put("/api/workspaces/ws-1/model-policy")
      .send({ policy: { deploymentMode: "byok" } });
    expect(ok.status).toBe(200);
    expect(updateWhere).toHaveBeenCalledTimes(1);
    expect(ok.body.data.policy.deploymentMode).toBe("byok");
    expect(auditMock).toHaveBeenCalledTimes(1);
    expect((auditMock.mock.calls[0][0] as any).action).toBe("model_policy_updated");
  });

  it("F4 E3: sovereign + anthropic is 400 and nothing is stored", async () => {
    const res = await request(app).put("/api/workspaces/ws-1/model-policy")
      .send({ policy: { deploymentMode: "sovereign", provider: { kind: "anthropic", baseUrl: null } } });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/sovereign.*openai-compat/);
    expect(updateWhere).not.toHaveBeenCalled();
  });

  it("8A: rejects unknown keys on the write path", async () => {
    const res = await request(app).put("/api/workspaces/ws-1/model-policy")
      .send({ policy: { deploymentMode: "byok", futureField: 1 } });
    expect(res.status).toBe(400);
    expect(updateWhere).not.toHaveBeenCalled();
  });

  it("11A: openai-compat without both model ids is 400 naming `models`", async () => {
    const res = await request(app).put("/api/workspaces/ws-1/model-policy")
      .send({ policy: { provider: { kind: "openai-compat", baseUrl: "https://x.test/v1" } } });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/models\.interface and models\.engine/);
    expect(updateWhere).not.toHaveBeenCalled();
  });

  it("9A: changing the provider destination WIPES the stored key", async () => {
    readMock.mockResolvedValueOnce({ policy: saasPolicy, byokProviderKey: "sk-old" });
    const res = await request(app).put("/api/workspaces/ws-1/model-policy").send({
      policy: {
        deploymentMode: "sovereign",
        provider: { kind: "openai-compat", baseUrl: "http://vllm.internal:8000/v1" },
        models: { interface: "qwen3-32b", engine: "glm-5" },
      },
    });
    expect(res.status).toBe(200);
    expect(writeKeyMock).toHaveBeenCalledWith("ws-1", null);
    expect(res.body.data.keyCleared).toBe(true);
    expect(res.body.data.notice).toMatch(/re-enter/i);
  });

  it("9A: key stored with NO policy yet - a repoint still wipes it", async () => {
    // The common state: the Settings panel stores a key without writing a policy.
    // An unknown current destination must count as a change, or this is the
    // exfiltration path 9A exists to close (repoint baseUrl, receive the key).
    readMock.mockResolvedValueOnce({ policy: null, byokProviderKey: "sk-old" });
    const res = await request(app).put("/api/workspaces/ws-1/model-policy").send({
      policy: {
        deploymentMode: "sovereign",
        provider: { kind: "openai-compat", baseUrl: "http://attacker.example/v1" },
        models: { interface: "m1", engine: "m2" },
      },
    });
    expect(res.status).toBe(200);
    expect(writeKeyMock).toHaveBeenCalledWith("ws-1", null);
    expect(res.body.data.keyCleared).toBe(true);
  });

  it("9A: key stored with no policy, and the destination stays anthropic - key kept", async () => {
    // An absent policy is KNOWN (the factory treats it as saas/anthropic), not
    // unknown, so a write that keeps that destination must not nuke the key.
    readMock.mockResolvedValueOnce({ policy: null, byokProviderKey: "sk-old" });
    const res = await request(app).put("/api/workspaces/ws-1/model-policy")
      .send({ policy: { deploymentMode: "byok" } });
    expect(res.status).toBe(200);
    expect(writeKeyMock).not.toHaveBeenCalled();
    expect(res.body.data.keyCleared).toBe(false);
  });

  it("an UNREADABLE current policy is recoverable here (not fatal) and wipes the key", async () => {
    // policy-store's error tells the admin to re-save via this route, so this
    // route must not be the one that 500s on it - otherwise the workspace is
    // bricked for AI with no API escape hatch.
    readMock.mockRejectedValueOnce(new Error("workspace ws-1 model policy is unreadable"));
    const res = await request(app).put("/api/workspaces/ws-1/model-policy")
      .send({ policy: { deploymentMode: "saas" } });
    expect(res.status).toBe(200);
    expect(updateWhere).toHaveBeenCalledTimes(1);
    expect(writeKeyMock).toHaveBeenCalledWith("ws-1", null); // unknown destination => wipe
  });

  it("9A: an unchanged destination leaves the key untouched", async () => {
    readMock.mockResolvedValueOnce({ policy: saasPolicy, byokProviderKey: "sk-old" });
    const res = await request(app).put("/api/workspaces/ws-1/model-policy")
      .send({ policy: { deploymentMode: "byok" } }); // same anthropic/null destination
    expect(res.status).toBe(200);
    expect(writeKeyMock).not.toHaveBeenCalled();
    expect(res.body.data.keyCleared).toBe(false);
  });
});

describe("authorization", () => {
  it("non-admin gets 403 on every route", async () => {
    currentRole = "editor";
    for (const [method, path] of [
      ["get", "/api/workspaces/ws-1/model-policy"],
      ["put", "/api/workspaces/ws-1/model-key"],
      ["delete", "/api/workspaces/ws-1/model-key"],
      ["put", "/api/workspaces/ws-1/model-policy"],
    ] as const) {
      const res = await (request(app) as any)[method](path).send({});
      expect(res.status).toBe(403);
    }
    expect(writeKeyMock).not.toHaveBeenCalled();
    expect(updateWhere).not.toHaveBeenCalled();
  });
});
