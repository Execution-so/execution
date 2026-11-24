import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? [["html", { open: "never" }]] : "list",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    trace: "on-first-retry",
  },
  // CI boots the built server for the run (build-and-test in ci.yml sets its
  // env). Locally, start one yourself and point E2E_BASE_URL at it.
  webServer:
    process.env.CI && !process.env.E2E_BASE_URL
      ? { command: "npm start", url: "http://localhost:3000/api/health", timeout: 120_000 }
      : undefined,
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
