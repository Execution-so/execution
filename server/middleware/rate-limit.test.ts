/**
 * The limiter's 429 is the envelope, and its error is the specific line: the
 * client shows `error`, and the sign in panel keys its copy off "Too many".
 */
import { describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { loginLimiter } from "./rate-limit";

describe("rate limiter 429 body", () => {
  it("is { success: false, error } with the limiter's own message", async () => {
    const app = express();
    app.post("/login", loginLimiter, (_req, res) => res.json({ success: true }));
    for (let i = 0; i < 5; i++) expect((await request(app).post("/login")).status).toBe(200);

    const res = await request(app).post("/login");

    expect(res.status).toBe(429);
    expect(res.body).toEqual({ success: false, error: "Too many login attempts. Try again in 15 minutes." });
  });
});
