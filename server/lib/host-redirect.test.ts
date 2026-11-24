import { describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { hostRedirect } from "./host-redirect";

function app() {
  const a = express();
  a.set("trust proxy", 1);
  a.use(hostRedirect({ canonical: "https://execution.so", legacyHosts: ["getvelocity.ai", "www.getvelocity.ai", "www.execution.so"] }));
  a.all("/{*path}", (req, res) => res.status(200).send(`ok ${req.method} ${req.originalUrl}`));
  return a;
}

describe("hostRedirect", () => {
  it.each(["getvelocity.ai", "www.getvelocity.ai", "www.execution.so"])("301s a page GET on %s to the canonical host, path and query kept", async (host) => {
    const res = await request(app()).get("/pricing?x=1").set("Host", host);
    expect(res.status).toBe(301);
    expect(res.headers.location).toBe("https://execution.so/pricing?x=1");
  });

  it("leaves the canonical host alone", async () => {
    expect((await request(app()).get("/pricing").set("Host", "execution.so")).status).toBe(200);
  });

  it("never redirects /api paths (OAuth callbacks finish on the old host) nor /api/health", async () => {
    expect((await request(app()).get("/api/auth/google/callback?code=1&state=2").set("Host", "getvelocity.ai")).status).toBe(200);
    expect((await request(app()).get("/api/health").set("Host", "getvelocity.ai")).status).toBe(200);
  });

  it("passes non-GET methods through", async () => {
    expect((await request(app()).post("/waitlist").set("Host", "getvelocity.ai")).status).toBe(200);
  });

  it("HEAD redirects like GET", async () => {
    expect((await request(app()).head("/").set("Host", "getvelocity.ai")).status).toBe(301);
  });

  it("matches the host case-insensitively", async () => {
    expect((await request(app()).get("/").set("Host", "GetVelocity.AI")).status).toBe(301);
  });
});
