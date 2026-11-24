// Where a GitHub or Google sign in lands. A member of someone else's
// unfinished workspace was sent into that workspace's creator interview.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import GithubCallback from "./GithubCallback";
import GoogleCallback from "./GoogleCallback";

vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));

// jsdom does not reload the page (it only notes that it cannot): the address
// the app moved to is what is checked.
beforeEach(() => {
  localStorage.clear();
});

// The server hands the tokens over after the # (never sent to a server).
function land(Page: typeof GithubCallback, handoff: string, workspaces: object[]) {
  window.history.replaceState(null, "", `/auth/callback#${handoff}`);
  server.use(http.get("*/api/auth/me", () => HttpResponse.json({ success: true, data: { workspaces } })));
  const { hook, history } = memoryLocation({ path: "/auth/callback", record: true });
  render(
    <Router hook={hook}>
      <Page />
    </Router>,
  );
  return history;
}

describe.each([
  ["GitHub", GithubCallback],
  ["Google", GoogleCallback],
])("%s sign in", (_name, Page) => {
  it("sends a member of someone else's unfinished workspace to the dashboard", async () => {
    const history = land(Page, "token=t&refresh=r", [{ id: "w1", role: "editor", onboardingCompleted: false }]);
    await waitFor(() => expect(history.at(-1)).toBe("/dashboard"));
  });

  it("sends the owner of an unfinished workspace to onboarding", async () => {
    const history = land(Page, "token=t&refresh=r", [{ id: "w1", role: "owner", onboardingCompleted: false }]);
    await waitFor(() => expect(history.at(-1)).toBe("/onboarding"));
  });

  it("stores the tokens and drops them from the address", async () => {
    land(Page, "token=t&refresh=r", [{ id: "w1", role: "owner", onboardingCompleted: true }]);
    await waitFor(() => expect(localStorage.getItem("refreshToken")).toBe("r"));
    expect(window.location.hash).toBe("");
  });

  it("sends a brand new account to onboarding", async () => {
    const history = land(Page, "token=t&refresh=r&isNew=true", []);
    await waitFor(() => expect(history.at(-1)).toBe("/onboarding"));
  });
});
