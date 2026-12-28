import { describe, it, expect } from "vitest";
import { buildApiLogLine, redactAndCap } from "./redact";

describe("buildApiLogLine", () => {
  it("omits private filters, planning notes and share previews", () => {
    for (const path of ["/api/workspaces/w/roadmaps/me/views", "/api/workspaces/w/roadmaps/workspace/planning", "/api/workspaces/w/roadmaps/id/share/preview", "/api/shared-roadmaps/read"]) {
      expect(buildApiLogLine("GET",path,200,4,{data:{search:"Acquisition"}})).toBe("GET "+path+" 200 in 4ms");
    }
  });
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

  // fails_when=a Stripe checkout or billing portal link lands in the log, where
  // anyone who reads it can change the card or cancel the plan (D11)
  it("redacts Stripe checkout and portal links", () => {
    const checkout = buildApiLogLine("POST", "/api/workspaces/w1/billing/subscribe", 200, 8, {
      success: true,
      data: { checkoutUrl: "https://checkout.stripe.com/c/pay/LIVE_CHECKOUT" },
    });
    const portal = buildApiLogLine("POST", "/api/workspaces/w1/billing/portal", 200, 8, {
      success: true,
      data: { portalUrl: "https://billing.stripe.com/p/session/LIVE_PORTAL" },
    });

    expect(checkout).not.toContain("LIVE_CHECKOUT");
    expect(portal).not.toContain("LIVE_PORTAL");
    expect(checkout).toContain("[redacted]");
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
