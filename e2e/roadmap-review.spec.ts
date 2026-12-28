import { test, expect } from "@playwright/test";
import { signUp } from "./signup";

// Each signup scenario uses a separate address on the local test server.
test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.79" } });

test("review scoped delivery, simulate a delay, measure an outcome and ask Pace explicitly", async ({ page }) => {
  test.setTimeout(90000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signUp(page);
  const { token, ws, userId } = await page.evaluate(() => {
    const token = localStorage.getItem("accessToken")!;
    return {
      token,
      ws: localStorage.getItem("currentWorkspaceId")!,
      userId: JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).userId,
    };
  });
  const headers = { Authorization: "Bearer " + token, "x-workspace-id": ws };
  const base = "/api/workspaces/" + ws;
  const post = async (path: string, data: object) => {
    const res = await page.request.post(base + path, { headers, data });
    expect(res.ok(), path + " " + (await res.text())).toBe(true);
    return (await res.json()).data;
  };
  const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const { plan } = await post("/plans", { name: "Support plan", timePeriodStart: day(-10), timePeriodEnd: day(180) });
  const { objective } = await post("/plans/" + plan.id + "/objectives", { title: "Faster service" });
  const { keyResult } = await post("/plans/" + plan.id + "/objectives/" + objective.id + "/key-results", {
    title: "Refund wait",
    baseline: 10,
    target: 2,
    unit: "days",
    ownerId: userId,
  });
  const create = async (title: string, start: number, end: number) =>
    (await post("/initiatives", { title, startDate: day(start), endDate: day(end), keyResultIds: [keyResult.id] }))
      .initiative;
  const first = await create("Approve refunds", 1, 5);
  const second = await create("Notify customers", 7, 9);
  await post("/initiatives/" + second.id + "/dependencies", { fromInitiativeId: first.id });
  await post("/tasks", {
    teamId: first.teamId,
    title: "Publish refund policy",
    status: "done",
    initiativeId: first.id,
  });
  const patch = await page.request.patch(base + "/initiatives/" + first.id, { headers, data: { status: "blocked" } });
  expect(patch.ok()).toBe(true);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const dlg = page.getByRole("dialog", { name: "Roadmap review" });
  const tab = async (name: string) => {
    await dlg.getByRole("tab", { name, exact: true }).click();
    await expect(dlg.getByRole("tabpanel")).toBeVisible();
  };
  const snapshot = async (name: string) => {
    if (process.env.ROADMAP_SCREENSHOTS)
      await page.screenshot({ animations: "disabled", path: process.env.ROADMAP_SCREENSHOTS + "/" + name + ".png" });
    expect(
      await dlg.evaluate(
        (e) => e.scrollWidth <= e.clientWidth + 1 && e.getBoundingClientRect().right <= innerWidth + 1,
      ),
    ).toBe(true);
  };
  let sent = "";
  await page.route("**/api/pulse/chat", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    sent = route.request().postDataJSON().message;
    await route.fulfill({ status: 429, json: { error: "Test budget" } });
  });
  await post("/roadmaps/workspace/planning", {
    revision: 0,
    change: { action: "rank", initiativeId: first.id, horizon: "Now", reason: "Exclude this rationale" },
  });
  await page.goto("/roadmap/planning");
  await expect(page.getByRole("link", { name: "Approve refunds" })).toBeVisible();
  await button("Review roadmap").click();
  await expect(dlg).toContainText("Now #1 · Approve refunds");
  await dlg.getByText("Ask Pace for a briefing").click();
  await expect(dlg).toContainText("P1 · Now #1 · ranked initiative · Approve refunds");
  await expect(dlg).toContainText("P1 · Ranked initiative");
  await expect(dlg).not.toContainText("Exclude this rationale");
  await tab("History");
  await expect(dlg).toContainText("Ranked initiative");
  await expect(dlg).not.toContainText("Exclude this rationale");
  await dlg.getByRole("button", { name: "Close" }).click();
  await page.goto("/roadmap/default");
  await expect(page.getByRole("button", { name: /^Approve refunds/ }).first()).toBeVisible();
  await page
    .getByRole("button", { name: /^Approve refunds/ })
    .first()
    .click();
  await button("Review initiative").click();
  await expect(dlg).toContainText("Selected initiative");
  await tab("Impact");
  await expect(dlg).toContainText("Outside this view");
  await dlg.getByRole("button", { name: "Close" }).click();
  await expect(button("Review initiative")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button("Review initiative")).toBeHidden();
  await button("Review roadmap").click();
  await expect(dlg).toContainText("Notify customers waits on Approve refunds");
  await snapshot("review-desktop");
  await tab("Delivery");
  await expect(dlg.getByRole("link", { name: /Publish refund policy/ })).toHaveAttribute("href", /\/tasks\//);
  await tab("History");
  await expect(dlg).toContainText("Added blocker");
  await expect(dlg).toContainText("Status not started → blocked");
  await dlg.getByLabel("Show changes").selectOption("7");
  await expect(dlg).toContainText("Added blocker");
  await tab("Impact");
  await dlg.getByLabel("Proposed finish").fill(day(10));
  await expect(dlg).toContainText(day(12) + " (+3 days)");
  const check = await page.request.get(base + "/initiatives/" + second.id, { headers });
  expect((await check.json()).data.initiative.endDate).toBe(day(9));
  await page.setViewportSize({ width: 375, height: 740 });
  await snapshot("impact-phone");
  await tab("Key Results");
  await button("Record check-in").click();
  await dlg.getByLabel(/New measurement/).fill("6");
  await button("Save check-in").click();
  await expect(dlg).toContainText("Toward target");
  await snapshot("outcomes-phone");
  await dlg.getByRole("button", { name: "Close" }).click();
  await page.reload();
  await page.getByRole("searchbox", { name: "Search work or goals" }).fill("Approve refunds");
  await button("Review roadmap").click();
  await tab("Impact");
  await expect(dlg).toContainText("Outside this view");
  await tab("Key Results");
  await expect(dlg).toContainText("Toward target");
  await tab("Briefing");
  await dlg.getByText("Ask Pace for a briefing").click();
  expect(sent).toBe("");
  await button("Send to Pace").click();
  await expect.poll(() => sent).toContain("Refund wait");
  expect(sent).toContain("built-in Execution.so Roadmap");
  expect(sent).toContain("Approve refunds");
  expect(sent).toContain("Toward target");
  expect(sent).toMatch(/Latest shared check-in \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/);
  expect(sent).not.toContain(token);
});
