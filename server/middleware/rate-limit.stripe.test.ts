import { describe, it, expect } from "vitest";
import express from "express";
import request from "supertest";
import { stripeCallLimiter } from "./rate-limit";

// protects=one member cannot use up another's Stripe calls (review 2026-12-04, Codex);
// fails_when=a viewer looping the return page sync locks the owner out of subscribe and the portal.
describe("stripeCallLimiter", () => {
  const app = express();
  app.get("/ws/:workspaceId", (req: any, _res, next) => {
    req.user = { id: req.get("x-user") };
    next();
  }, stripeCallLimiter, (_req, res) => { res.json({ ok: true }); });

  it("counts each member of a workspace on their own", async () => {
    for (let i = 0; i < 30; i++) expect((await request(app).get("/ws/w1").set("x-user", "viewer")).status).toBe(200);
    expect((await request(app).get("/ws/w1").set("x-user", "viewer")).status).toBe(429);
    expect((await request(app).get("/ws/w1").set("x-user", "owner")).status).toBe(200);
    expect((await request(app).get("/ws/w2").set("x-user", "viewer")).status).toBe(200);
  });
});
