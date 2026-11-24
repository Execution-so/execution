import { test, expect } from "@playwright/test";

test.fixme(
  "onboarding Phase 2 — draft → refine → discard happy path",
  async ({ page }) => {
    // BLOCKER: needs the same fresh-signup helper as e2e/onboarding-day-zero.spec.ts.
    // Activate this test the moment that helper lands.

    // 1. Signup
    // await signupFreshUser(page, `e2e-draft-test-${Date.now()}@getvelocity.test`);

    // 2. Run the 7-question flow (helper)
    // await completeOnboardingConversation(page, ANSWER_FIXTURE);

    // 3. Wait for success screen
    await expect(page.getByText(/Review your first strategy/i)).toBeVisible();
    await expect(page.getByTestId("draft-chip")).toBeVisible();
    await expect(page.getByTestId("footer-commit")).toBeVisible();

    // 4. Click Refine — should return to conversation
    await page.getByTestId("footer-refine").click();
    await expect(
      page.getByText(/What would you like me to refine/i),
    ).toBeVisible();
    await expect(page.getByTestId("draft-chip")).not.toBeVisible();

    // 5. Send a refinement message and wait for re-generation
    // await page.getByPlaceholder(/Type a message/i).fill("make objective 1 more aggressive");
    // await page.keyboard.press("Enter");
    // await expect(page.getByText(/Review your first strategy/i)).toBeVisible({ timeout: 90_000 });

    // 6. Click Discard → confirm modal → confirm
    await page.getByTestId("footer-discard").click();
    await expect(page.getByText(/Discard this draft\?/i)).toBeVisible();
    await page.getByRole("button", { name: /^Discard$/i }).click();

    // 7. Returned to conversation, no draft
    await expect(page.getByText(/Cleared\. What feels off/i)).toBeVisible();
    await expect(page.getByTestId("draft-chip")).not.toBeVisible();
  },
);
