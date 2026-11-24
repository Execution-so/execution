import { describe, expect, it } from "vitest";
import { BRAND, BRAND_DOMAIN, BRAND_SLUG } from "./brand";

describe("shared/brand", () => {
  it("holds the Execution.so brand values (the flip, spec section 9); legalName stays (E6)", () => {
    expect(BRAND.name).toBe("Execution.so");
    expect(BRAND.legalName).toBe("GetVelocity, Inc.");
    expect(BRAND.url).toBe("https://execution.so");
    expect(BRAND.supportEmail).toBe("support@execution.so");
    expect(BRAND.privacyEmail).toBe("privacy@execution.so");
    expect(BRAND.contactEmail).toBe("sohaib@execution.so");
  });

  it("derives the domain and the slug from the url and the name", () => {
    expect(BRAND_DOMAIN).toBe("execution.so");
    expect(BRAND_SLUG).toBe("execution-so");
  });

  it("every mailbox lives on the brand domain", () => {
    for (const addr of [BRAND.supportEmail, BRAND.privacyEmail, BRAND.contactEmail]) {
      expect(addr.endsWith(`@${BRAND_DOMAIN}`)).toBe(true);
    }
  });
});
