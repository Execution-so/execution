import { describe, expect, it } from "vitest";
import { matchSurfaceFromLocation, shouldShowCoachmark } from "./visibility";

describe("matchSurfaceFromLocation", () => {
  it("matches /plans (list)", () => {
    expect(matchSurfaceFromLocation("/plans")).toBe("plans");
  });
  it("matches /plans/abc (detail)", () => {
    expect(matchSurfaceFromLocation("/plans/abc-123-uuid")).toBe("plans");
  });
  it("matches /initiatives + /initiatives/:id", () => {
    expect(matchSurfaceFromLocation("/initiatives")).toBe("initiatives");
    expect(matchSurfaceFromLocation("/initiatives/abc")).toBe("initiatives");
  });
  it("matches a saved roadmap /roadmap/:id, not the /roadmap list", () => {
    expect(matchSurfaceFromLocation("/roadmap/abc-123")).toBe("roadmap");
    expect(matchSurfaceFromLocation("/roadmap/default")).toBe("roadmap");
    expect(matchSurfaceFromLocation("/roadmap")).toBeNull();
    expect(matchSurfaceFromLocation("/roadmap/abc/edit")).toBeNull();
  });
  it("matches /drift-radar but NOT /drift-radar/guide", () => {
    expect(matchSurfaceFromLocation("/drift-radar")).toBe("drift");
    expect(matchSurfaceFromLocation("/drift-radar/guide")).toBeNull();
  });
  it("returns null for /integrations (out of scope)", () => {
    expect(matchSurfaceFromLocation("/integrations")).toBeNull();
  });
  it("returns null for unknown routes", () => {
    expect(matchSurfaceFromLocation("/dashboard")).toBeNull();
    expect(matchSurfaceFromLocation("/")).toBeNull();
  });
  it("returns null for prefix-id with too many path segments", () => {
    // /plans/foo/bar should NOT match plans (would over-match nested routes).
    expect(matchSurfaceFromLocation("/plans/foo/bar")).toBeNull();
    expect(matchSurfaceFromLocation("/initiatives/abc/edit")).toBeNull();
  });
});

describe("shouldShowCoachmark", () => {
  const base = {
    workspaceOnboardingCompleted: true as boolean | undefined,
    userTourCompletedAt: "2026-05-10T00:00:00Z" as string | null | undefined,
    userCoachmarksSeen: {} as Record<string, string | null> | undefined,
    location: "/plans",
    firstTimeTourVisible: false,
  };

  it("shows when all gates are open and surface is unseen", () => {
    expect(shouldShowCoachmark(base)).toEqual({ show: true, surface: "plans" });
  });
  it("hides when workspace onboarding is incomplete", () => {
    expect(shouldShowCoachmark({ ...base, workspaceOnboardingCompleted: false })).toEqual({ show: false });
  });
  it("hides when global tour has not been completed", () => {
    expect(shouldShowCoachmark({ ...base, userTourCompletedAt: null })).toEqual({ show: false });
  });
  it("hides when tour is currently visible", () => {
    expect(shouldShowCoachmark({ ...base, firstTimeTourVisible: true })).toEqual({ show: false });
  });
  it("hides when location is not a configured surface", () => {
    expect(shouldShowCoachmark({ ...base, location: "/dashboard" })).toEqual({ show: false });
  });
  it("hides when coachmarksSeen is undefined (auth-me not resolved yet)", () => {
    expect(shouldShowCoachmark({ ...base, userCoachmarksSeen: undefined })).toEqual({ show: false });
  });
  it("hides when surface is already seen", () => {
    expect(shouldShowCoachmark({
      ...base,
      userCoachmarksSeen: { plans: "2026-05-09T00:00:00Z" },
    })).toEqual({ show: false });
  });
  it("treats null entry as unseen", () => {
    expect(shouldShowCoachmark({
      ...base,
      userCoachmarksSeen: { plans: null },
    })).toEqual({ show: true, surface: "plans" });
  });
  it("matches drift surface from /drift-radar", () => {
    expect(shouldShowCoachmark({ ...base, location: "/drift-radar" })).toEqual({ show: true, surface: "drift" });
  });
  it("does not match drift from /drift-radar/guide", () => {
    expect(shouldShowCoachmark({ ...base, location: "/drift-radar/guide" })).toEqual({ show: false });
  });
});
