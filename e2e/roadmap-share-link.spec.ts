import { test, expect } from "@playwright/test";
import { signUp } from "./signup";

// The suite already uses all five sign ups an hour that one address gets; a
// forwarded address of its own (the server trusts one proxy hop) gives this
// spec its own count.
test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.77" } });

test("a public link shows the roadmap with no sign in, and turning it off closes it", async ({ page, browser }) => {
  await signUp(page);

  // Seed one initiative through the same API the app uses.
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
  const { plan } = await post("/plans", { name: "Share plan", timePeriodStart: ymd(-30), timePeriodEnd: ymd(300) });
  const { objective } = await post(`/plans/${plan.id}/objectives`, { title: "Share objective" });
  const { keyResult } = await post(`/plans/${plan.id}/objectives/${objective.id}/key-results`, {
    title: "Share key result",
    ownerId: userId,
  });
  await post("/initiatives", {
    title: "Ship the shared roadmap",
    startDate: ymd(7),
    endDate: ymd(37),
    keyResultIds: [keyResult.id],
    status: "in_progress",
  });

  // The built-in roadmap: turn the link on and read it.
  await page.goto("/roadmap/default");
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await page.getByLabel("Include draft plans").check();
  await expect(page.getByRole("dialog")).toContainText("Ship the shared roadmap");
  await page.getByRole("button", { name: "Turn on public link" }).click();
  const link = await page.getByLabel("Public link").inputValue();
  expect(link).toMatch(/\/shared-roadmap#[\w-]+$/);

  // A visitor with no session sees the work and cannot edit.
  const visitor = await browser.newContext();
  const pub = await visitor.newPage();
  await pub.goto(link);
  await expect(pub.getByText("Ship the shared roadmap").first()).toBeVisible();
  await expect(pub.getByText("Add initiative")).toHaveCount(0);

  // Turn it off in the app, with the second step.
  await page.getByRole("button", { name: "Turn off", exact: true }).click();
  await page.getByRole("button", { name: "Turn off link" }).click();
  await expect(page.getByRole("button", { name: "Turn on public link" })).toBeVisible();

  await pub.reload();
  await expect(pub.getByRole("heading", { name: "This link does not open a roadmap" })).toBeVisible();
  await visitor.close();
});
