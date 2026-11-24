import { describe, expect, it } from "vitest";
import { brandBootWarning } from "./brand-boot-check";

describe("brandBootWarning", () => {
  it("is silent when APP_URL is unset", () => {
    expect(brandBootWarning(undefined, "getvelocity.ai")).toBeNull();
    expect(brandBootWarning("", "getvelocity.ai")).toBeNull();
  });

  it("is silent when the hosts match, whatever the path or port", () => {
    expect(brandBootWarning("https://getvelocity.ai", "getvelocity.ai")).toBeNull();
    expect(brandBootWarning("https://getvelocity.ai/", "getvelocity.ai")).toBeNull();
  });

  it("is silent for local dev origins", () => {
    expect(brandBootWarning("http://localhost:3000", "getvelocity.ai")).toBeNull();
    expect(brandBootWarning("http://127.0.0.1:5173", "getvelocity.ai")).toBeNull();
  });

  it("warns when the hosts differ (a half-done flip)", () => {
    expect(brandBootWarning("https://execution.so", "getvelocity.ai")).toBe(
      "[brand] APP_URL host execution.so differs from brand.ts getvelocity.ai - finish the flip (spec section 10)",
    );
  });

  it("warns, never throws, on a malformed APP_URL", () => {
    expect(brandBootWarning("not a url", "getvelocity.ai")).toBe(
      "[brand] APP_URL is not a valid URL: not a url",
    );
  });
});
