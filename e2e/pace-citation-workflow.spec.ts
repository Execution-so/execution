import { test, expect } from "@playwright/test";

test.fixme("pace-citation-workflow e2e", async ({ page }) => {
  await page.goto("http://localhost:3000/pace-chat");
  await page.fill('[name="prompt"]', "Compare Jira velocity to KR progress on the Q2 plan");
  await page.click('button[type="submit"]');
  await page.waitForSelector("[data-pace-message-role='assistant']");
  const chipCount = await page.locator(".citation-chip").count();
  expect(chipCount).toBeGreaterThanOrEqual(2);
  await expect(page.locator(".verifier-verdict-chip")).toBeVisible({ timeout: 3500 });
});
