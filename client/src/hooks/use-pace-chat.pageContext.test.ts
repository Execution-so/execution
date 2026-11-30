import { describe, it, expect } from "vitest";
import { getPageContext } from "./use-pace-chat";

describe("getPageContext (frontend payload shape)", () => {
  it("returns pathname verbatim for plan detail routes", () => {
    const ctx = getPageContext("/plans/abc-123-def", "");
    expect(ctx.pathname).toBe("/plans/abc-123-def");
    expect(ctx.page).toBe("Plan Detail");
  });

  it("includes query string when present (KR deep-link case)", () => {
    const ctx = getPageContext("/plans/abc-123", "kr=k_xyz");
    expect(ctx.pathname).toBe("/plans/abc-123?kr=k_xyz");
    expect(ctx.page).toBe("Plan Detail");
  });

  it("returns pathname verbatim for initiative detail routes", () => {
    const ctx = getPageContext("/initiatives/xyz-456", "");
    expect(ctx.pathname).toBe("/initiatives/xyz-456");
    expect(ctx.page).toBe("Initiative Detail");
  });

  it("returns pathname for list pages", () => {
    const ctx = getPageContext("/plans", "");
    expect(ctx.pathname).toBe("/plans");
    expect(ctx.page).toBe("Plans");
  });

  it("names the roadmaps list and a saved roadmap apart", () => {
    expect(getPageContext("/roadmap", "")).toEqual({ page: "Roadmaps", section: "Roadmap list", pathname: "/roadmap" });
    expect(getPageContext("/roadmap/rm-1", "")).toEqual({ page: "Roadmap", section: "Saved roadmap", pathname: "/roadmap/rm-1" });
  });

  it("returns pathname for unknown paths", () => {
    const ctx = getPageContext("/some-unknown-route", "");
    expect(ctx.pathname).toBe("/some-unknown-route");
    expect(ctx.page).toBe("Application");
  });

  it("handles search string with leading '?' gracefully", () => {
    const ctx = getPageContext("/plans/abc", "?kr=k_1");
    expect(ctx.pathname).toMatch(/\/plans\/abc\?kr=k_1$/);
  });
});
