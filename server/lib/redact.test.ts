import { describe, it, expect } from "vitest";
import { buildApiLogLine, redactAndCap } from "./redact";

describe("buildApiLogLine", () => {
  it("redacts access and refresh tokens from a logged auth response", () => {
    const line = buildApiLogLine("POST", "/api/auth/login", 200, 12, {
      accessToken: "eyJhbGciOiJIUzI1NiJ9.REAL_JWT.sig",
      refreshToken: "rt_live_abcdef123456",
      user: { id: "u1", email: "a@b.com" },
    });

    expect(line).not.toContain("REAL_JWT");
    expect(line).not.toContain("rt_live_abcdef123456");
    expect(line).toContain("[redacted]");
    // non-sensitive fields still logged, so the line stays useful
    expect(line).toContain("a@b.com");
  });

  it("redacts credentials nested inside the response envelope", () => {
    const line = buildApiLogLine("POST", "/api/api-keys", 201, 8, {
      success: true,
      data: { id: "k1", rawKey: "gv_sk_SUPERSECRET" },
    });

    expect(line).not.toContain("gv_sk_SUPERSECRET");
    expect(line).toContain("[redacted]");
  });

  // fails_when=an invite link or OAuth authorize link lands in the log, where
  // anyone who reads it can join the workspace or finish the connect
  it("redacts invitation and OAuth links", () => {
    const line = buildApiLogLine("POST", "/api/workspaces/w1/invite", 201, 8, {
      success: true,
      data: { invitation: { id: "i1" }, acceptUrl: "https://x.test/invitations/LIVE_INVITE", authUrl: "https://linear.app/oauth?state=LIVE_STATE" },
    });

    expect(line).not.toContain("LIVE_INVITE");
    expect(line).not.toContain("LIVE_STATE");
  });

  it("keeps the request prefix format", () => {
    const line = buildApiLogLine("GET", "/api/plans", 200, 34, undefined);
    expect(line).toBe("GET /api/plans 200 in 34ms");
  });
});

describe("redactAndCap", () => {
  it("redacts secret-ish keys at every depth", () => {
    const out = redactAndCap({ a: { b: { c: { authorization: "Bearer xyz" } } } }) as any;
    expect(out.a.b.c.authorization).toBe("[redacted]");
  });
});
