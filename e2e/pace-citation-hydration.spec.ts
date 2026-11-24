import { test, expect } from "@playwright/test";

test.fixme("pace-citation-hydration e2e", async ({ page }) => {
  await page.goto("http://localhost:3000/pace-chat?conversation=<known-conv-id>");
  await page.waitForSelector(".citation-chip");
  await page.waitForSelector(".verifier-verdict-chip");
  expect(await page.locator(".citation-chip").count()).toBeGreaterThan(0);
});
