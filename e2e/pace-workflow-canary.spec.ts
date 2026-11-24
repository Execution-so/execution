import { test, expect } from "@playwright/test";

test.fixme("Pace Bucket 2 canary: investigate drift in Acme 2026 Annual Strategy", async ({ page }) => {
  // Set up: log in as Acme workspace owner (use existing auth fixture or env credentials)
  await page.goto("/login");
  await page.fill('input[name="email"]', process.env.E2E_USER_EMAIL ?? "test@acme.test");
  await page.fill('input[name="password"]', process.env.E2E_USER_PASSWORD ?? "test-password");
  await page.click('button[type="submit"]');
  await page.waitForURL("**/dashboard**");

  // Navigate to the Acme 2026 Annual Strategy plan
  await page.goto("/plans/" + (process.env.E2E_ACME_PLAN_ID ?? "acme-2026-annual-strategy"));

  // Open Pace
  await page.click('[data-testid="open-pace-chat"]');

  // Type the canary prompt
  await page.fill(
    '[data-testid="pace-chat-input"]',
    "Investigate this plan — what's going wrong and what should we do about it?",
  );
  await page.click('[data-testid="pace-chat-send"]');

  // Wait for the checklist to render within 2 seconds (canary perf criterion)
  await expect(page.locator('[role="list"][aria-label="Workflow steps"]')).toBeVisible({ timeout: 2000 });

  // Assert at least 3 step rows
  const stepRows = page.locator('[role="list"][aria-label="Workflow steps"] li');
  expect(await stepRows.count()).toBeGreaterThanOrEqual(3);

  // Wait for at least one step to transition to completed (max 90s per canary)
  await expect(page.locator('[aria-label*="completed"]').first()).toBeVisible({ timeout: 90_000 });

  // Assert a proposed-action card rendered
  await expect(page.locator('[data-testid="agent-action-card"]')).toBeVisible({ timeout: 90_000 });

  // Wait for assistant text bubble (signaling assistant_done)
  await expect(page.locator('[data-testid="assistant-message"]').last()).toContainText(/.+/, { timeout: 90_000 });

  // Chat input is re-enabled
  await expect(page.locator('[data-testid="pace-chat-input"]')).not.toBeDisabled();
});
