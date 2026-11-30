import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isPrivatePage } from "./private-pages";

describe("isPrivatePage", () => {
  it("/shared-roadmap is private", () => {
    expect(isPrivatePage("/shared-roadmap")).toBe(true);
    expect(isPrivatePage("/shared-roadmap/")).toBe(true);
  });

  it("names the shared report and anything under it", () => {
    expect(isPrivatePage("/shared-report")).toBe(true);
    expect(isPrivatePage("/shared-report/")).toBe(true);
    expect(isPrivatePage("/shared-report/anything")).toBe(true);
  });

  // fails_when=PostHog or Sentry starts on a page whose address carries an
  // invitation, password reset or email confirmation token
  it("names the pages whose address carries a live token", () => {
    for (const path of ["/invitations/abc123", "/reset-password", "/reset-password/", "/verify-email", "/verify-email/", "/auth/google/callback", "/auth/github/callback"]) {
      expect(isPrivatePage(path), path).toBe(true);
    }
  });

  it("names nothing else", () => {
    for (const path of [
      "/",
      "/dashboard",
      "/commit-mappings",
      "/shared-reports",
      "/shared-reporting",
      "/x/shared-report",
      "/forgot-password",
      "/reset-passwords",
      "/verify-emails",
      "/invitationsx",
      "/settings/invitations",
      "/authors",
      "/oauth/callback",
    ]) {
      expect(isPrivatePage(path), path).toBe(false);
    }
  });
});

// fails_when=analytics or error reporting starts on a page whose address carries a share link's secret
describe("App.tsx starts no recorder on a private page", () => {
  const source = readFileSync(resolve(__dirname, "../App.tsx"), "utf8");

  it("reads the page from the address the browser loaded", () => {
    expect(source).toMatch(/const privatePage = .*isPrivatePage\(window\.location\.pathname\)/);
  });

  it.each(["posthog.init(", "Sentry.init("])("%s sits behind the private page check, and is called once", (call) => {
    const at = source.indexOf(call);
    expect(at).toBeGreaterThan(-1);
    expect(source.indexOf(call, at + 1)).toBe(-1);
    // From the nearest top level "if" to the call: that one line and nothing
    // else, so the call is the first thing the check lets through.
    const guard = source.slice(source.lastIndexOf("\nif (", at), at);
    expect(guard).toContain("!privatePage");
    expect(guard.split("\n").filter((line) => line.trim() !== "")).toHaveLength(1);
  });
});
