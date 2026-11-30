/**
 * The limiter's 429 is the envelope, and its error is the specific line: the
 * client shows `error`, and the sign in panel keys its copy off "Too many".
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import rateLimit from "express-rate-limit";
import { clientIp, clientKey, loginEmailLimiter, loginLimiter, passwordResetEmailLimiter } from "./rate-limit";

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

describe("rate limiter client key", () => {
  const app = () => {
    const a = express();
    a.set("trust proxy", 1);
    a.post("/login", rateLimit({ windowMs: 60_000, limit: 5, keyGenerator: clientKey }), (_req, res) => res.json({ success: true }));
    return a;
  };
  afterEach(() => vi.unstubAllEnvs());

  it("on Railway, counts by X-Real-IP, not by the rotating proxy address", async () => {
    vi.stubEnv("RAILWAY_DEPLOYMENT_ID", "dep-1");
    const a = app();
    // Each try comes through a different proxy, as on Railway's edge.
    for (let i = 0; i < 5; i++) {
      const res = await request(a).post("/login").set("X-Real-IP", "198.51.100.1").set("X-Forwarded-For", `10.0.0.${i}`);
      expect(res.status).toBe(200);
    }
    const blocked = await request(a).post("/login").set("X-Real-IP", "198.51.100.1").set("X-Forwarded-For", "10.0.0.9");
    expect(blocked.status).toBe(429);
    const other = await request(a).post("/login").set("X-Real-IP", "198.51.100.2").set("X-Forwarded-For", "10.0.0.9");
    expect(other.status).toBe(200);
  });

  it("off Railway, ignores X-Real-IP, which a client could send itself", async () => {
    vi.stubEnv("RAILWAY_DEPLOYMENT_ID", "");
    const a = app();
    for (let i = 0; i < 5; i++) {
      expect((await request(a).post("/login").set("X-Real-IP", `198.51.100.${i}`)).status).toBe(200);
    }
    expect((await request(a).post("/login").set("X-Real-IP", "198.51.100.99")).status).toBe(429);
  });
});

// A second layer behind the per-address limit (#538 security review): guessing
// one account's password from many addresses.
describe("per-email limits", () => {
  const app = (limiter: any, status = 401) => {
    const a = express();
    a.use(express.json());
    a.post("/x", limiter, (_req, res) => res.status(status).json({ success: status < 400 }));
    return a;
  };

  it("login: 10 failed tries for one email from any address, then 429; another email still answers", async () => {
    const a = app(loginEmailLimiter);
    for (let i = 0; i < 10; i++) {
      expect((await request(a).post("/x").set("X-Forwarded-For", `10.0.0.${i}`).send({ email: "Dana@Acme.test", password: "x" })).status).toBe(401);
    }
    const blocked = await request(a).post("/x").send({ email: " dana@acme.test ", password: "x" });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatch(/^Too many/);
    expect(blocked.body.error).toContain("magic link");
    expect((await request(a).post("/x").send({ email: "lee@acme.test", password: "x" })).status).toBe(401);
  });

  it("login: a successful sign in is not counted", async () => {
    const a = app(loginEmailLimiter, 200);
    for (let i = 0; i < 12; i++) {
      expect((await request(a).post("/x").send({ email: "ok@acme.test", password: "x" })).status).toBe(200);
    }
  });

  it("password reset: 3 requests per email per hour, whatever the address", async () => {
    const a = app(passwordResetEmailLimiter, 200);
    for (let i = 0; i < 3; i++) {
      expect((await request(a).post("/x").set("X-Forwarded-For", `10.0.1.${i}`).send({ email: "dana@acme.test" })).status).toBe(200);
    }
    expect((await request(a).post("/x").send({ email: "DANA@acme.test" })).status).toBe(429);
    expect((await request(a).post("/x").send({ email: "lee@acme.test" })).status).toBe(200);
  });
});

describe("clientIp, the address audit rows and the contact form record", () => {
  const seen = async (headers: Record<string, string>) => {
    const a = express();
    a.set("trust proxy", 1);
    a.get("/ip", (req, res) => res.json({ ip: clientIp(req) }));
    let r = request(a).get("/ip");
    for (const [k, v] of Object.entries(headers)) r = r.set(k, v);
    return (await r).body.ip;
  };
  afterEach(() => vi.unstubAllEnvs());

  it("on Railway is X-Real-IP, the full address, never the proxy or a spoofed X-Forwarded-For entry", async () => {
    vi.stubEnv("RAILWAY_DEPLOYMENT_ID", "dep-1");
    expect(await seen({ "X-Real-IP": "2001:db8::1234", "X-Forwarded-For": "6.6.6.6, 10.0.0.3" })).toBe("2001:db8::1234");
  });

  it("off Railway is req.ip, and ignores X-Real-IP", async () => {
    vi.stubEnv("RAILWAY_DEPLOYMENT_ID", "");
    expect(await seen({ "X-Real-IP": "198.51.100.7", "X-Forwarded-For": "203.0.113.9" })).toBe("203.0.113.9");
  });
});
