import { test, expect } from "@playwright/test";

test.fixme("v1 plan_workflow canary still green after ch.2", async ({ page }) => {
  await page.goto("http://localhost:3000/plans/<acme-2026-plan-id>");
  await page.click("[data-pace-ask-button]");
  await page.fill('[name="prompt"]', "Run a full diagnostic on this plan");
  await page.click('button[type="submit"]');
  await page.waitForSelector(".pace-workflow-checklist", { timeout: 2000 });
  await page.waitForFunction(
    () => Array.from(document.querySelectorAll(".pace-workflow-step"))
      .every((el) => el.getAttribute("data-status") === "completed"),
    { timeout: 90000 },
  );
});
