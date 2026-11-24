/**
 * Locks the app-wide security headers — specifically the Cross-Origin-Opener-Policy.
 *
 * COOP must be `same-origin-allow-popups`, NOT helmet's `same-origin` default.
 * `same-origin` severs `window.opener` after a native integration OAuth popup
 * (jira/linear/clickup/slack) navigates cross-origin and back, so the popup's
 * `postMessage('integration-connected')` never reaches the app and the connect
 * UI never refreshes. Regression guard: if someone drops the explicit COOP and
 * helmet reverts to the default, this test goes red before it ships.
 */
import { describe, it, expect } from "vitest";
import express from "express";
import request from "supertest";
import { securityHeaders } from "./security-headers";

function makeApp() {
  const app = express();
  app.use(securityHeaders);
  app.get("/probe", (_req, res) => res.json({ ok: true }));
  return app;
}

describe("securityHeaders", () => {
  it("sets COOP to same-origin-allow-popups so native OAuth popups keep window.opener", async () => {
    const res = await request(makeApp()).get("/probe");
    expect(res.headers["cross-origin-opener-policy"]).toBe("same-origin-allow-popups");
  });

  it("keeps CORP cross-origin and leaves CSP/COEP off (unchanged posture)", async () => {
    const res = await request(makeApp()).get("/probe");
    expect(res.headers["cross-origin-resource-policy"]).toBe("cross-origin");
    expect(res.headers["content-security-policy"]).toBeUndefined();
    expect(res.headers["cross-origin-embedder-policy"]).toBeUndefined();
  });
});
