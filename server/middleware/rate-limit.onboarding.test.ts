import { describe, it, expect } from "vitest";
import express from "express";
import request from "supertest";
import { onboardingLimiter, preWorkspaceOnboardingLimiter } from "./rate-limit";

// protects=unmetered pre-workspace onboarding first turns cannot be abused in a loop (review #599);
// fails_when=a signed-in user can make unlimited Sonnet calls with no workspaceId or conversationId.
describe("onboarding rate limiters", () => {
  const app = express();
  app.use(express.json());
  app.post(
    "/onboarding",
    (req: any, _res, next) => {
      req.user = { id: req.get("x-user") };
      next();
    },
    onboardingLimiter,
    preWorkspaceOnboardingLimiter,
    (_req, res) => {
      res.json({ ok: true });
    },
  );

  it("caps pre-workspace turns at 5 per user per hour and isolates users", async () => {
    for (let i = 0; i < 5; i++) {
      expect((await request(app).post("/onboarding").set("x-user", "u-pre-1").send({ message: "hi" })).status).toBe(200);
    }
    const blocked = await request(app).post("/onboarding").set("x-user", "u-pre-1").send({ message: "hi" });
    expect(blocked.status).toBe(429);
    expect(blocked.body.success).toBe(false);

    // Another user is unaffected
    expect((await request(app).post("/onboarding").set("x-user", "u-pre-2").send({ message: "hi" })).status).toBe(200);
  });

  it("skips preWorkspaceOnboardingLimiter once workspaceId or conversationId is present, but still enforces onboardingLimiter at 20", async () => {
    for (let i = 0; i < 20; i++) {
      const body = i % 2 === 0 ? { message: "hi", workspaceId: "ws1" } : { message: "hi", conversationId: "c1" };
      expect((await request(app).post("/onboarding").set("x-user", "u-ws-1").send(body)).status).toBe(200);
    }
    expect(
      (await request(app).post("/onboarding").set("x-user", "u-ws-1").send({ message: "hi", workspaceId: "ws1" })).status,
    ).toBe(429);
  });
});
