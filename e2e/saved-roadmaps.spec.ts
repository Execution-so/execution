import { test, expect } from "@playwright/test";
import { signUp } from "./signup";

// Keep this group of fresh accounts separate from the other local signup fixtures.
test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.80" } });

test("create a roadmap from a template, configure it, and find it again", async ({ page }) => {
  await signUp(page);
  await page.goto("/roadmap");
  await expect(page.getByText("All initiatives")).toBeVisible();

  await page.getByRole("button", { name: "New roadmap" }).click();
  await page.getByRole("radio", { name: "Timeline by plan" }).click();
  await page.getByLabel("Roadmap name").fill("Team view");
  await page.getByRole("button", { name: "Create roadmap" }).click();
  await expect(page).toHaveURL(/\/roadmap\/(?!default)[\w-]+$/);

  await page.getByRole("button", { name: "Configure" }).click();
  await page.getByLabel("GROUP ROWS BY").selectOption({ label: "Owner" });
  await page.getByRole("button", { name: "Save for everyone" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: "Configure" }).click();
  await expect(page.getByLabel("GROUP ROWS BY")).toHaveValue("owner");

  await page.goto("/roadmap");
  await expect(page.getByRole("row").nth(2)).toContainText("Team view");
});

test("creates a Kanban roadmap and moves a card", async ({ page }) => {
  await signUp(page);

  // Seed one Planned initiative through the same API the app uses.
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
  await post("/initiatives", {
    title: "Ship the board",
    startDate: ymd(7),
    endDate: ymd(37),
    keyResultIds: [keyResult.id],
    status: "not_started",
  });

  await page.goto("/roadmap");
  await page.getByRole("button", { name: "New roadmap" }).click();
  await page.getByRole("radio", { name: "Kanban by status" }).click();
  await page.getByLabel("Roadmap name").fill("Status board");
  await page.getByRole("button", { name: "Create roadmap" }).click();
  await expect(page).toHaveURL(/\/roadmap\/(?!default)[\w-]+$/);

  const planned = page.getByRole("list", { name: /^Planned/ });
  const active = page.getByRole("list", { name: /^Active/ });
  await expect(planned).toContainText("Ship the board");

  await page.getByRole("button", { name: "Move Ship the board to" }).click();
  await page.getByRole("menuitem", { name: "Active" }).click();
  await expect(active).toContainText("Ship the board");
  await expect(page.getByText("Moved to Active.")).toBeVisible();

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(planned).toContainText("Ship the board");
});

test("opens an initiative in the side panel and changes its status", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 }); // 1200px and wider docks the panel as an aside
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
  const ymd = (days: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const { plan } = await post("/plans", { name: "Panel plan", timePeriodStart: ymd(-30), timePeriodEnd: ymd(300) });
  const { objective } = await post(`/plans/${plan.id}/objectives`, { title: "Panel objective" });
  const { keyResult } = await post(`/plans/${plan.id}/objectives/${objective.id}/key-results`, {
    title: "Panel key result",
    ownerId: userId,
  });
  await post("/initiatives", {
    title: "Ship the panel",
    startDate: ymd(7),
    endDate: ymd(37),
    keyResultIds: [keyResult.id],
    status: "not_started",
  });

  await page.goto("/roadmap");
  await page.getByRole("button", { name: "New roadmap" }).click();
  await page.getByRole("radio", { name: "Timeline by plan" }).click();
  await page.getByLabel("Roadmap name").fill("Panel view");
  await page.getByRole("button", { name: "Create roadmap" }).click();
  await expect(page).toHaveURL(/\/roadmap\/(?!default)[\w-]+$/);

  const bar = page.getByRole("button", { name: /^Ship the panel, .*Planned$/ });
  await bar.click();
  await expect(page).toHaveURL(/[?&]initiative=[\w-]+/);

  await page.getByRole("combobox", { name: "Status" }).click();
  await page.getByRole("option", { name: "Blocked" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Close" }).click();
  await expect(page).not.toHaveURL(/initiative=/);
  await expect(page.getByRole("button", { name: /^Ship the panel, .*Blocked$/ })).toBeVisible();

  // Move between rows, on this account too (sign up limit): group by Key Result, move the bar to
  // the other Key Result's row through the context menu and confirm, Undo it from the toast, then
  // check after a reload that the Undo was saved.
  const { keyResult: otherKr } = await post(`/plans/${plan.id}/objectives/${objective.id}/key-results`, {
    title: "Other key result",
    ownerId: userId,
  });
  await post("/initiatives", { title: "Anchor work", startDate: ymd(7), endDate: ymd(37), keyResultIds: [otherKr.id], status: "not_started" });
  await page.reload();
  await page.getByRole("button", { name: "Configure" }).click();
  await page.getByLabel("GROUP ROWS BY").selectOption({ label: "Key Result" });
  await page.getByRole("button", { name: "Save for everyone" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Configure" }).click();

  await page.getByRole("button", { name: /^Ship the panel, / }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to row…" }).click();
  await page.getByRole("button", { name: "Other key result" }).click();
  await expect(page.getByRole("listitem", { name: "Key Result: Panel key result to Other key result" })).toBeVisible();
  await page.getByRole("button", { name: "Move", exact: true }).click();
  await expect(page.getByText("Moved.", { exact: true })).toBeVisible();
  const barIn = (krId: string) => page.locator(`[data-row-key="${krId}"]`).getByRole("button", { name: /^Ship the panel, / });
  await expect(barIn(otherKr.id)).toBeVisible();

  await page.locator("[data-sonner-toast]").getByRole("button", { name: "Undo" }).click();
  await expect(barIn(keyResult.id)).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: /^Ship the panel, / }).click();
  await expect(page.getByRole("combobox", { name: "Key Result" })).toHaveText("Panel key result");
  await page.getByRole("button", { name: "Close" }).click();

  // F2, on this account (the server allows five sign ups an hour from one address): a docked
  // panel on a roadmap taller than the screen opens in view and leaves the clicked bar where it was.
  const { plan: tall } = await post("/plans", { name: "Tall plan", timePeriodStart: ymd(-30), timePeriodEnd: ymd(300) });
  const { objective: tallObjective } = await post(`/plans/${tall.id}/objectives`, { title: "Tall objective" });
  // One Key Result row each: with the one above, 23 rows of 60px, far taller than the 900px window.
  for (let n = 1; n <= 22; n++) {
    const two = String(n).padStart(2, "0");
    const { keyResult } = await post(`/plans/${tall.id}/objectives/${tallObjective.id}/key-results`, { title: `Tall key result ${two}`, ownerId: userId });
    await post("/initiatives", { title: `Tall work ${two}`, startDate: ymd(7), endDate: ymd(37), keyResultIds: [keyResult.id], status: "not_started" });
  }

  await page.goto("/roadmap/default");
  const lowBar = page.getByRole("button", { name: /^Tall work 22, .*Planned$/ });
  await lowBar.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
  await lowBar.click();

  const aside = page.getByRole("complementary", { name: "Tall work 22" });
  await expect(aside).toBeInViewport();
  // Not under the app's sticky topbar.
  const heading = aside.getByRole("heading", { level: 2, name: "Tall work 22" });
  expect((await heading.boundingBox())!.y).toBeGreaterThanOrEqual(56);
  await expect(heading).toBeInViewport();
  await expect(lowBar).toBeInViewport();

  // Mid page, the stuck panel follows a switch to another bar and the page does not jump.
  const middle = page.getByRole("button", { name: /^Tall work 12, .*Planned$/ });
  await middle.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  await middle.click();
  const next = page.getByRole("complementary", { name: "Tall work 12" });
  await expect(next.getByRole("heading", { level: 2, name: "Tall work 12" })).toBeInViewport();
  // Chromium can place the sticky edge one layout unit (1/64 CSS px)
  // above the pixel boundary after scrolling. A one-pixel overlap still fails.
  expect((await next.boundingBox())!.y).toBeGreaterThanOrEqual(56 - 1 / 64);
  await expect(middle).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
});
