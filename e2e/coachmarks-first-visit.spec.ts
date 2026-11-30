import { test, expect } from "@playwright/test";

test.describe("Phase 0.5 — surface coachmarks first-visit flow", () => {
  // Gated until a programmatic signup helper lands. Mirrors Phase 2's
  // e2e/onboarding-draft-commit-discard.spec.ts pattern.
  test.fixme("walks 5 surfaces; each fires once and reload doesn't re-fire", async ({ page: _page }) => {
    // Steps once helper exists:
    //   1. signupFresh(page); finishOnboarding(page); finishGlobalTour(page);
    //   2. await page.goto("/plans");
    //      await expect(page.getByTestId("surface-coachmark-plans-card")).toBeVisible();
    //      await page.getByTestId("surface-coachmark-plans-primary").click();
    //   3. await page.reload();
    //      await expect(page.getByTestId("surface-coachmark-plans-card")).not.toBeVisible();
    //   4. Repeat for /initiatives, /roadmap/default, /drift-radar.
    //   4a. Visit /integrations — assert coachmark does NOT fire (out of scope).
    //   5. Open Settings → Replay surface coachmarks.
    //   6. Visit /plans again — card re-fires.
  });

  test.fixme("anchor missing fallback — coachmark renders centered", async ({ page: _page }) => {
    // Steps:
    //   1. Mount /plans where PlansHeader is suppressed (simulate via DOM evaluate).
    //   2. Assert centered card still renders.
  });
});
