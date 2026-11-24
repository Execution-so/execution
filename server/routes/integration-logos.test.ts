/**
 * The logo route, through express and against the real DB, with the upstream
 * fetch stubbed. The route takes no sign in, so what it must prove is what it
 * refuses to fetch. Catalog rows are this file's own (unique keys).
 */
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import request from "supertest";
import { randomUUID } from "crypto";
import { pool } from "../../server/db";
import integrationLogoRoutes from "./integration-logos";
import { MAX_LOGO_BYTES } from "../lib/integrations/catalog/logo";
import { getIntegrationCatalogForWorkspace } from "../lib/integrations/catalog/catalog-store";

const suffix = randomUUID().slice(-8);
const keys = {
  ok: `zz-logo-ok-${suffix}`,
  otherHost: `zz-logo-host-${suffix}`,
  plainHttp: `zz-logo-http-${suffix}`,
  none: `zz-logo-none-${suffix}`,
};
const STORED = "https://logos.composio.dev/api/zz";
const SVG = `<svg xmlns="http://www.w3.org/2000/svg"/>`;

const app = express().use("/api/integration-logos", integrationLogoRoutes);
const fetchMock = vi.fn();

beforeAll(async () => {
  const rows: [string, string | null][] = [
    [keys.ok, STORED],
    [keys.otherHost, "https://logos.example.test/api/zz"],
    [keys.plainHttp, "http://logos.composio.dev/api/zz"],
    [keys.none, null],
  ];
  for (const [key, logoUrl] of rows) {
    await pool.query(
      `INSERT INTO integration_catalog (catalog_key, substrate, display_name, category, status, logo_url)
       VALUES ($1, 'composio', 'ZZ Logo', 'other', 'surface_integration', $2)`,
      [key, logoUrl],
    );
  }
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.query(`DELETE FROM integration_catalog WHERE catalog_key = ANY($1::text[])`, [Object.values(keys)]);
});

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

const get = (key: string) => request(app).get(`/api/integration-logos/${key}`);

describe("GET /api/integration-logos/:catalogKey", () => {
  it("serves the stored logo with a long cache, and fetches only the stored address", async () => {
    fetchMock.mockResolvedValue(new Response(SVG, { headers: { "content-type": "image/svg+xml" } }));
    const res = await get(keys.ok);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^image\/svg\+xml/);
    expect(res.headers["cache-control"]).toBe("public, max-age=604800");
    expect(res.headers["content-security-policy"]).toContain("sandbox");
    expect(Buffer.from(res.body).toString()).toBe(SVG);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe(STORED);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: "error" });
  });

  it("404 for an unknown key and for a row with no logo, with no fetch", async () => {
    for (const key of [`zz-logo-unknown-${suffix}`, keys.none, "x".repeat(51)]) {
      const res = await get(key);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ success: false, error: "No logo" });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never fetches a stored address on another host or over plain http", async () => {
    expect((await get(keys.otherHost)).status).toBe(404);
    expect((await get(keys.plainHttp)).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("404 when the upstream answer is not an image, is an error, or the fetch fails", async () => {
    fetchMock.mockResolvedValueOnce(new Response("<html></html>", { headers: { "content-type": "text/html" } }));
    expect((await get(keys.ok)).status).toBe(404);
    fetchMock.mockResolvedValueOnce(new Response(SVG, { status: 500, headers: { "content-type": "image/svg+xml" } }));
    expect((await get(keys.ok)).status).toBe(404);
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed")); // a redirect, a timeout, a dead host
    expect((await get(keys.ok)).status).toBe(404);
  });

  it("404 when the image is over the size cap, 200 at the cap", async () => {
    const png = (bytes: number) => new Response(Buffer.alloc(bytes), { headers: { "content-type": "image/png" } });
    fetchMock.mockResolvedValueOnce(png(MAX_LOGO_BYTES));
    expect((await get(keys.ok)).status).toBe(200);
    fetchMock.mockResolvedValueOnce(png(MAX_LOGO_BYTES + 1));
    const res = await get(keys.ok);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBeUndefined();
  });
});

describe("the catalog wire", () => {
  it("names this route for a row with a logo, never the stored address, and null for a row with none", async () => {
    const rows = await getIntegrationCatalogForWorkspace(randomUUID(), { keys: [keys.ok, keys.none] });
    expect(rows.find((r) => r.catalogKey === keys.ok)!.logoUrl).toBe(`/api/integration-logos/${keys.ok}`);
    expect(rows.find((r) => r.catalogKey === keys.none)!.logoUrl).toBeNull();
  });
});
