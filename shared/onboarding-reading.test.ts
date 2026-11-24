import { describe, it, expect } from "vitest";
import { ONBOARDING_ROSTER, ONBOARDING_ROSTER_KEYS, type ReadingStatusWire } from "./onboarding-reading";

describe("ONBOARDING_ROSTER", () => {
  it("has at least the native verified core (linear, jira, github, slack, notion, posthog)", () => {
    const keys = new Set(ONBOARDING_ROSTER.map((e) => e.catalogKey));
    for (const k of ["linear", "jira", "github", "slack", "notion", "posthog"]) {
      expect(keys.has(k)).toBe(true);
    }
  });

  it("never lists clickup (intentionally search-only)", () => {
    expect(ONBOARDING_ROSTER.some((e) => e.catalogKey === "clickup")).toBe(false);
  });

  // Regression: Composio's canonical Google Drive toolkit slug is "googledrive"
  // (no underscore). The curated seed originally hardcoded "google_drive", which
  // 404s at composio.toolkits.get() → connect 502 ("Failed to start the
  // connection"). The catalogKey IS the Composio slug, so it must match exactly.
  it("uses Composio's Google Drive slug 'googledrive', never the dead 'google_drive'", () => {
    const keys = new Set(ONBOARDING_ROSTER.map((e) => e.catalogKey));
    expect(keys.has("googledrive")).toBe(true);
    expect(keys.has("google_drive")).toBe(false);
  });

  it("has no duplicate catalogKeys", () => {
    const keys = ONBOARDING_ROSTER.map((e) => e.catalogKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("every entry carries a group, catalogKey, and a non-empty blurb", () => {
    for (const e of ONBOARDING_ROSTER) {
      expect(["EXECUTION & DELIVERY", "REVENUE & GROWTH", "COMMS & DOCS"]).toContain(e.group);
      expect(e.catalogKey.length).toBeGreaterThan(0);
      expect(e.blurb.length).toBeGreaterThan(0);
    }
  });

  it("ONBOARDING_ROSTER_KEYS is the CSV of every catalogKey (for the catalog keys= param)", () => {
    expect(ONBOARDING_ROSTER_KEYS).toBe(ONBOARDING_ROSTER.map((e) => e.catalogKey).join(","));
  });

  it("ReadingStatusWire shape is server-composed (countLine is a string field)", () => {
    const sample: ReadingStatusWire = {
      state: "done",
      sources: [{ source: "linear", displayName: "Linear", countLine: "1,204 issues · 28 projects", status: "done" }],
      totalDataPoints: 1232,
      sourceCount: 1,
    };
    expect(typeof sample.sources[0].countLine).toBe("string");
  });
});
