import { test, expect } from "@playwright/test";

/**
 * Regression test for the "10 overdue KRs on Day 0" bug surfaced 2026-05-09.
 *
 * Original bug: fresh signup with `/generate-okrs` produced a plan dated
 * Jan 1 → Dec 31 of current year. Because today was already months into the
 * year, every newly-created KR was past the time-elapsed threshold, and the
 * dashboard "For You" rail greeted the user with 10 overdue KRs at signup.
 *
 * Phase 0 fix: rolling 12-month plan dates (server/routes/pulse.ts) + 7-day
 * calibration window in `server/lib/dashboard/for-you.ts:isOverdue`.
 *
 * This test asserts that a fresh signup followed by onboarding does NOT
 * surface ANY overdue KRs on the dashboard during the calibration window.
 *
 * STATUS: still `test.fixme`. The signup helper exists (e2e/signup.ts), but
 * finishing the interview and /generate-okrs both need a model, and CI has
 * none (with no model the interview stops at question 1, see
 * e2e/onboarding-no-model.spec.ts). The `for-you-overdue-count` test id below
 * is also rendered by no component today.
 */

const E2E_BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3000";

test.describe("Onboarding Day-0 — no overdue KRs (regression for 2026-05-09 bug)", () => {
  // `test.fixme` until a model can run in e2e (see the STATUS note above).
  test.fixme("fresh signup → onboarding completion → dashboard shows 0 overdue KRs", async ({ page }) => {
    const uniqueEmail = `e2e-day-zero-${Date.now()}@test.local`;
    await page.goto(`${E2E_BASE_URL}/signup`);

    // Signup helper goes here once defined. Each onboarding question (Q1-Q9)
    // is answered by clicking the appropriate quick-reply chip.

    // After /generate-okrs completes and dashboard loads:
    await page.waitForURL(/dashboard/, { timeout: 60_000 });

    // Assertion: the For-You rail shows ZERO overdue KRs on Day 0.
    const overdueCount = await page.getByTestId("for-you-overdue-count").textContent();
    expect(overdueCount).toMatch(/^0$|^\s*$/);

  });
});
