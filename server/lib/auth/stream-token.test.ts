import { describe, it, expect, beforeEach, vi } from "vitest";

// The Postgres store has its own real-DB test (consumed-jti-store.test.ts);
// here it is an in-memory stand-in so the JWT logic stays a pure unit test.
const { consumeCalls } = vi.hoisted(() => ({ consumeCalls: [] as Array<{ jti: string; expiresAt: Date }> }));
vi.mock("./consumed-jti-store", () => {
  const seen = new Set<string>();
  return {
    consumeJtiOnce: async (jti: string, expiresAt: Date) => {
      consumeCalls.push({ jti, expiresAt });
      if (seen.has(jti)) return false;
      seen.add(jti);
      return true;
    },
  };
});

import { mintStreamToken, verifyStreamToken, streamSecretBootProblem } from "./stream-token";

const SECRET = "test-secret-at-least-32-chars-long-12345678";

describe("streamSecretBootProblem", () => {
  it("says nothing about a secret of 32 characters or more", () => {
    expect(streamSecretBootProblem(SECRET, "production")).toBeNull();
    expect(streamSecretBootProblem("x".repeat(32), "development")).toBeNull();
  });

  it("stops a production boot on a missing or short secret", () => {
    for (const secret of [undefined, "", "x".repeat(31)]) {
      const problem = streamSecretBootProblem(secret, "production");
      expect(problem?.fatal, String(secret)).toBe(true);
      expect(problem?.message).toContain("STREAM_TOKEN_SECRET");
    }
  });

  it("only warns outside production", () => {
    for (const nodeEnv of ["development", "test", undefined]) {
      expect(streamSecretBootProblem(undefined, nodeEnv)?.fatal, String(nodeEnv)).toBe(false);
    }
  });
});

describe("stream-token", () => {
  beforeEach(() => {
    process.env.STREAM_TOKEN_SECRET = SECRET;
    consumeCalls.length = 0;
  });

  it("mintStreamToken returns a JWT string with 60s expiry", () => {
    const { token, expiresIn } = mintStreamToken({
      userId: "u-1", workspaceId: "ws-1", conversationId: "conv-1",
    });
    expect(typeof token).toBe("string");
    expect(token.split(".").length).toBe(3);
    expect(expiresIn).toBe(60);
  });

  it("verifyStreamToken returns claims for a valid token", async () => {
    const { token } = mintStreamToken({
      userId: "u-1", workspaceId: "ws-1", conversationId: "conv-1",
    });
    const result = await verifyStreamToken(token);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.claims.userId).toBe("u-1");
      expect(result.claims.workspaceId).toBe("ws-1");
      expect(result.claims.conversationId).toBe("conv-1");
      expect(typeof result.claims.jti).toBe("string");
    }
  });

  it("verifyStreamToken rejects an expired token", async () => {
    process.env.STREAM_TOKEN_SECRET = SECRET;
    const jwt = await import("jsonwebtoken");
    const expired = jwt.default.sign(
      { userId: "u-1", workspaceId: "ws-1", conversationId: "conv-1", jti: "exp-test" },
      SECRET,
      { expiresIn: "-10s" },
    );
    const result = await verifyStreamToken(expired);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("expired");
  });

  it("verifyStreamToken rejects a token with bad signature", async () => {
    const { token } = mintStreamToken({
      userId: "u-1", workspaceId: "ws-1", conversationId: "conv-1",
    });
    const tampered = token.slice(0, -3) + "AAA";
    const result = await verifyStreamToken(tampered);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("invalid_signature");
  });

  it("verifyStreamToken rejects reuse of the same token (single-use)", async () => {
    const { token } = mintStreamToken({
      userId: "u-1", workspaceId: "ws-1", conversationId: "conv-1",
    });
    const first = await verifyStreamToken(token);
    const second = await verifyStreamToken(token);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.code).toBe("already_consumed");
  });

  it("E13: the jti is handed to the store with an expiry past the token's own", async () => {
    const { token } = mintStreamToken({ userId: "u-1", workspaceId: "ws-1", conversationId: "conv-1" });
    const before = Date.now();
    await verifyStreamToken(token);
    expect(consumeCalls).toHaveLength(1);
    // 60s token TTL plus slack, so a replica with a slow clock cannot outlive the row
    expect(consumeCalls[0].expiresAt.getTime()).toBeGreaterThanOrEqual(before + 60_000);
  });

  it("E13: a rejected token never reaches the store", async () => {
    await verifyStreamToken("not-a-jwt");
    expect(consumeCalls).toHaveLength(0);
  });

  it("throws at module load if STREAM_TOKEN_SECRET is missing", () => {
    delete process.env.STREAM_TOKEN_SECRET;
    expect(() => mintStreamToken({
      userId: "u-1", workspaceId: "ws-1", conversationId: "conv-1",
    })).toThrow(/STREAM_TOKEN_SECRET/);
  });

  // Pace Bucket 2 v1.1: pageContext propagation through stream-token claims
  // so the SSE route can populate the NAVIGATION line in the system prompt.
  // Without this, Haiku skips plan_workflow because it can't anchor "this
  // plan" to a specific entity — confirmed empirically by the 2026-05-17
  // canary on Acme.
  it("pageContext roundtrip: mint + verify preserves page/section/pathname", async () => {
    const { token } = mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      pageContext: {
        page: "Plan Detail",
        section: "OKR Management",
        pathname: "/plans/abc-123",
      },
    });
    const result = await verifyStreamToken(token);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.claims.pageContext).toEqual({
        page: "Plan Detail",
        section: "OKR Management",
        pathname: "/plans/abc-123",
      });
    }
  });

  it("pageContext is optional: tokens minted without it verify with pageContext undefined (back-compat)", async () => {
    const { token } = mintStreamToken({
      userId: "u-1",
      workspaceId: "ws-1",
      conversationId: "conv-1",
      // no pageContext — onboarding/dashboard SSE flows don't pass one
    });
    const result = await verifyStreamToken(token);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.claims.pageContext).toBeUndefined();
    }
  });
});
