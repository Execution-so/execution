import { describe, it, expect } from "vitest";
import { renderWaitlistWelcomeEmail } from "./waitlist-welcome";
import { BRAND } from "@shared/brand";

describe("renderWaitlistWelcomeEmail", () => {
  it("renders the recipient-visible content", async () => {
    const html = await renderWaitlistWelcomeEmail({ email: "sohaib@example.com" });
    // React Email HTML-encodes apostrophes as &#x27;
    expect(html).toContain(`${BRAND.name} waitlist`);
    expect(html).toContain("two business days");
    expect(html).toContain("Sohaib");
  });

  it("carries the hosted mark and the paper palette", async () => {
    const prevAppUrl = process.env.APP_URL;
    process.env.APP_URL = "https://example.test";
    try {
      const html = await renderWaitlistWelcomeEmail({ email: "a@b.co" });
      expect(html).toContain('src="https://example.test/logo-email.png"');
      expect(html).toMatch(/background:\s*#FBFAF8|background-color:\s*#FBFAF8/);
      expect(html).toContain("two business days");
      expect(html).not.toContain("#0A0A0F");
      // muted text = --ink-3 (#6D665F), the kit's darkened value; not the pre-review #736C64
      expect(html).toContain("#6D665F");
      expect(html).not.toContain("#736C64");
    } finally {
      if (prevAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevAppUrl;
    }
  });
});
