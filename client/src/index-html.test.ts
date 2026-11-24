import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const html = readFileSync(resolve(__dirname, "../index.html"), "utf8");

describe("client/index.html is the one static theme (T1, E13.1)", () => {
  it("stamps the editorial theme on <html> and carries no dark class", () => {
    expect(html).toMatch(/<html lang="en" data-theme="editorial">/);
    expect(html).not.toMatch(/class="dark"/);
  });
  it("has no inline theme script before the app script", () => {
    const body = html.slice(html.indexOf("<body>"));
    expect(body).not.toMatch(/<script>\s*\/\/ First paint/);
    expect(body).not.toMatch(/dataset\.theme/);
  });
  it("keeps the paper theme-color", () => {
    expect(html).toMatch(/<meta name="theme-color" content="#FBFAF8" \/>/);
  });
  it("no longer loads Space Grotesk", () => {
    expect(html).not.toMatch(/Space\+Grotesk/);
  });
});
