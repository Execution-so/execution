import { test, expect } from "@playwright/test";

test.fixme("Phase 3 streaming onboarding e2e", async ({ page }) => {
  // BLOCKED: needs the generic signup+onboarding helper that's in the backlog
  // (see backlog.md "Onboarding e2e regression test"). Once that helper lands,
  // unfreeze this and assert:
  // - SSE stream connects within 3s of submitting the 7th onboarding answer
  // - "PACE'S REASONING" panel populates with at least 3 thinking lines
  // - "Drafting your strategy…" line appears OR success screen renders within 60s
  // - Final commit flow completes (existing Phase 2 path)
  await page.goto("/onboarding");
  await expect(page).toHaveTitle(/Execution\.so/);
});
