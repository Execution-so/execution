import { expect, type Page } from "@playwright/test";

// On a disposable self-hosted test server, use OPEN_SIGNUP=true for multiple test accounts.
export async function signUp(page: Page) {
  const account = {
    fullName: "Dana Lee",
    email: `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`,
    password: "e2e-password-1",
  };
  await page.goto("/signup");
  await page.getByLabel("Full name").fill(account.fullName);
  await page.getByLabel("Work email").fill(account.email);
  await page.getByLabel("Password", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/onboarding(\/goals)?$/);
  return account;
}
