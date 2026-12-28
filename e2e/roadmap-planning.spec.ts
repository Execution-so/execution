import { test, expect } from "@playwright/test";
import { signUp } from "./signup";

// Isolate the fixture account from the five other signup tests on the local runner.
test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.78" } });

test("prioritize, schedule, filter privately and open the mobile agenda", async ({ page }) => {
  test.setTimeout(90000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signUp(page);
  const { token, workspaceId, userId } = await page.evaluate(() => {
    const token = localStorage.getItem("accessToken")!;
    return {
      token,
      workspaceId: localStorage.getItem("currentWorkspaceId")!,
      userId: JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).userId as string,
    };
  });
  const headers = { Authorization: `Bearer ${token}`, "x-workspace-id": workspaceId };
  const base = `/api/workspaces/${workspaceId}`;
  const post = async (path: string, data: object) => {
    const res = await page.request.post(`${base}${path}`, { headers, data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
    return (await res.json()).data;
  };
  // Relative to today so the seed never ages out of its plan period.
  const ymd = (days: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const { plan } = await post("/plans", { name: "Board plan", timePeriodStart: ymd(-30), timePeriodEnd: ymd(300) });
  const { objective } = await post(`/plans/${plan.id}/objectives`, { title: "Board objective" });
  const { keyResult } = await post(`/plans/${plan.id}/objectives/${objective.id}/key-results`, {
    title: "Board key result",
    ownerId: userId,
  });

  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  const save = async () => {
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
  };
  const snap = async (label: string) => {
    if (process.env.ROADMAP_SCREENSHOTS)
      await page.screenshot({ path: process.env.ROADMAP_SCREENSHOTS + "/" + label + ".png", fullPage: true });
  };
  await page.goto("/roadmap");
  await page.getByRole("link", { name: "Priorities and milestones" }).click();
  for (const title of ["Improve checkout", "Faster refunds"]) {
    await button("New idea").click();
    await dialog.getByLabel("Title").fill(title);
    await dialog.getByLabel("Why this matters").fill("Reduce support tickets");
    await save();
  }
  await button("Move up Faster refunds").click();
  const next = page.getByRole("region", { name: "Next", exact: true });
  await expect(next.getByRole("listitem").first()).toContainText("Faster refunds");
  await page.reload();
  await expect(next.getByRole("listitem").first()).toContainText("Faster refunds");
  await page.getByLabel("Horizon for Improve checkout").selectOption("Now");
  const now = page.getByRole("region", { name: "Now", exact: true });
  await now.getByRole("button", { name: "Schedule" }).click();
  await dialog.getByLabel("Key Result").selectOption(keyResult.id);
  await dialog.getByLabel("Start date").fill(ymd(1));
  await dialog.getByLabel("End date").fill(ymd(14));
  await button("Create initiative").click();
  await expect(now.getByRole("link", { name: "Improve checkout" })).toBeVisible();
  await page.getByLabel("Horizon for Improve checkout").selectOption("Later");
  await expect(page.getByRole("region", { name: "Later", exact: true })).toContainText(ymd(14));
  await button("New milestone").click();
  await dialog.getByLabel("Title").fill("Beta launch");
  await dialog.getByLabel("Milestone date").fill(ymd(21));
  await save();
  await expect(page.getByText("Beta launch")).toBeVisible();
  await snap("planning");
  await page.getByText("Beta launch", { exact: true }).locator("../..").getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("dialog", { name: "Remove milestone?" })).toBeVisible();
  await expect(button("Remove milestone")).toBeVisible();
  await expect(dialog).toContainText("all workspace timelines");
  await page.keyboard.press("Escape");
  await page.getByRole("region", { name: "Later", exact: true }).getByRole("button", { name: "Remove" }).click();
  await expect(button("Remove priority")).toBeVisible();
  await expect(dialog).toContainText("initiative stays on the timeline");
  await page.keyboard.press("Escape");
  await page.goto("/roadmap/default");
  await button("My work").click();
  await page.getByRole("searchbox", { name: "Search work or goals" }).fill("CHECKOUT");
  await button("Personal filters").click();
  await page.getByLabel("Personal view name").fill("My checkout work");
  await button("Save personal view").click();
  await expect(button("My checkout work")).toBeVisible();
  await page.reload();
  await button("My checkout work").click();
  await expect(button("My work")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("searchbox", { name: "Search work or goals" })).toHaveValue("CHECKOUT");
  await button("Reset personal filters").click();
  await page.getByText(/Workspace milestones/).click();
  await expect(page.getByText(/Beta launch/)).toBeVisible();
  for (const width of [1440, 1024, 768, 430, 390, 375]) {
    await page.setViewportSize({ width, height: 844 });
    const work = page.getByRole("button", { name: /^Improve checkout/ }).first();
    await expect(work).toBeVisible();
    if (width <= 768) await expect(work).toContainText(ymd(14));
    await expect(button("Configure")).toBeVisible();
    await expect(page.getByTestId("roadmap-share")).toBeVisible();
    await expect(button("Add initiative")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (width < 500) {
      await expect(page.getByTestId("app-sidebar")).not.toBeInViewport();
      await expect(work).toBeInViewport();
    } else if (width > 768) {
      const line = page.getByTestId("roadmap-today");
      await expect(line).toBeVisible();
      await expect
        .poll(async () =>
          line.evaluate((el) => {
            const x = el.getBoundingClientRect().left;
            const labels = document.querySelector(".lane-label")!.getBoundingClientRect();
            return x >= labels.right && x < window.innerWidth;
          }),
        )
        .toBe(true);
    }
    await snap("timeline-" + width);
  }
  await page
    .getByRole("button", { name: /^Improve checkout/ })
    .first()
    .click();
  await expect(page).toHaveURL(/initiative=/);
  await expect(page.getByText("Status", { exact: true }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await button("Add initiative").click();
  await expect(page.getByLabel("Title", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/roadmap/);
  await snap("create-mobile");
  await page.getByLabel("Title", { exact: true }).fill("Improve reporting");
  await page.getByLabel("Key Result", { exact: true }).first().click();
  await page.getByRole("option", { name: /Board key result/ }).click();
  await page.getByLabel("End", { exact: true }).fill(ymd(28));
  await button("Create").click();
  await expect(page).toHaveURL(/initiative=/);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Improve reporting" })).toBeVisible();
});
