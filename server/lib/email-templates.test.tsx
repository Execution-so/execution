import { describe, it, expect } from "vitest";
import { BRAND } from "@shared/brand";
import { renderInvitationEmail, renderBetaApprovalEmail, renderAlertDigestEmail } from "./email-templates";

describe("renderInvitationEmail", () => {
  it("renders the footer as one contiguous string, with no hydration comments", async () => {
    const html = await renderInvitationEmail({
      inviterName: "Alex",
      workspaceName: "Acme",
      role: "editor",
      acceptUrl: "https://example.com/accept",
    });
    expect(html).toContain(`${BRAND.name} · Strategy to Execution`);
    expect(html).toContain(`${BRAND.name} helps teams turn strategy into execution`);
  });

  it("carries the hosted mark and the paper palette", async () => {
    const prevAppUrl = process.env.APP_URL;
    process.env.APP_URL = "https://example.test";
    try {
      const html = await renderInvitationEmail({
        inviterName: "Alex",
        workspaceName: "Acme",
        role: "editor",
        acceptUrl: "https://example.com/accept",
      });
      expect(html).toContain('src="https://example.test/logo-email.png"');
      expect(html).toMatch(/background:\s*#FBFAF8|background-color:\s*#FBFAF8/);
      expect(html).not.toContain("#0A0A0F");
      // footer muted text = --ink-3 (#6D665F), the kit's darkened value; not the pre-review #736C64
      expect(html).toContain("#6D665F");
      expect(html).not.toContain("#736C64");
    } finally {
      if (prevAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevAppUrl;
    }
  });
});

describe("renderAlertDigestEmail", () => {
  it("maps severity to the paper palette's status colours, not the old accent purple", async () => {
    const html = await renderAlertDigestEmail({
      userName: "Alex",
      workspaceName: "Acme",
      alerts: [{ title: "KR behind pace", description: "No check-in in 14 days", severity: "high" }],
      dashboardUrl: "https://example.com/dashboard",
    });
    expect(html).toContain("#A93F26");
    expect(html).not.toContain("#8B5CF6");
  });
});

describe("renderBetaApprovalEmail", () => {
  it("renders the approval sentence as one contiguous string, with no hydration comments", async () => {
    const html = await renderBetaApprovalEmail({
      email: "sohaib@example.com",
      companyName: "Acme",
      signupUrl: "https://example.com/signup",
    });
    expect(html).toContain(`has been approved! You now have access to ${BRAND.name}&#x27;s`);
  });
});
