import { describe, expect, it } from "vitest";
import { shouldShowTour } from "./tour-visibility";

describe("shouldShowTour", () => {
  const base = {
    workspaceOnboardingCompleted: true,
    userTourCompletedAt: null,
    location: "/dashboard/strategy",
  };

  it("shows on /dashboard/strategy (legacy redirect target)", () => {
    expect(shouldShowTour(base)).toBe(true);
  });

  it("shows on /dashboard/momentum (Dashboard v3 resolved route)", () => {
    expect(shouldShowTour({ ...base, location: "/dashboard/momentum" })).toBe(true);
  });

  it("also shows on bare /dashboard (the redirect's pre-resolved URL)", () => {
    expect(shouldShowTour({ ...base, location: "/dashboard" })).toBe(true);
  });

  it("hides while workspace onboarding still in progress", () => {
    expect(shouldShowTour({ ...base, workspaceOnboardingCompleted: false })).toBe(false);
  });

  it("hides when workspace onboarding flag is undefined", () => {
    expect(shouldShowTour({ ...base, workspaceOnboardingCompleted: undefined })).toBe(false);
  });

  it("hides once tour is completed (ISO timestamp set)", () => {
    expect(
      shouldShowTour({ ...base, userTourCompletedAt: "2026-05-02T22:00:00.000Z" }),
    ).toBe(false);
  });

  it("hides on routes outside the dashboard root", () => {
    expect(shouldShowTour({ ...base, location: "/drift-radar" })).toBe(false);
    expect(shouldShowTour({ ...base, location: "/plans" })).toBe(false);
    expect(shouldShowTour({ ...base, location: "/" })).toBe(false);
    expect(shouldShowTour({ ...base, location: "/dashboard/team" })).toBe(false);
  });

  it("re-arms when tourCompletedAt is reset to null (Settings replay path)", () => {
    expect(shouldShowTour({ ...base, userTourCompletedAt: null })).toBe(true);
  });
});
