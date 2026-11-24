import { describe, it, expect, vi } from "vitest";
import express from "express";
import request from "supertest";
import { workspaceApiKeys } from "@shared/schema";

const createWorkspaceApiKey = vi.hoisted(() =>
  vi.fn(async (data: { name: string; keyPrefix: string }) => ({ id: "k1", ...data })),
);

vi.mock("../middleware/auth", () => {
  const pass = (req: any, _res: any, next: any) => {
    req.workspaceId = "ws1";
    req.user = { id: "u1" };
    next();
  };
  return { requireAuth: pass, requireWorkspace: pass, requireAdmin: pass };
});
vi.mock("../lib/billing/tier-guard", () => ({ requireFeature: () => (_q: any, _s: any, n: any) => n() }));
vi.mock("../storage", () => ({
  createWorkspaceApiKey,
  getWorkspaceApiKeys: vi.fn(),
  revokeApiKey: vi.fn(),
  createAuditLog: vi.fn(async () => {}),
}));

import apiKeys from "./api-keys";

describe("POST /api-keys", () => {
  // protects=key creation: an over-long prefix makes Postgres reject the insert, a 500 on every attempt;
  // fails_when=the stored prefix is longer than the column;
  // no_claim=nothing about the raw key being accepted by requireApiKey beyond its format.
  it("stores a prefix that fits the column and returns a key in the accepted format", async () => {
    const app = express().use(express.json()).use("/keys", apiKeys);
    const res = await request(app).post("/keys").send({ name: "ci" });
    expect(res.status).toBe(201);
    expect(res.body.data.rawKey).toMatch(/^gv_[0-9a-f]{64}$/);
    const { keyPrefix } = createWorkspaceApiKey.mock.calls[0][0];
    expect(keyPrefix.length).toBeLessThanOrEqual(workspaceApiKeys.keyPrefix.length!);
  });
});
