import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { OnboardingReadingAuto } from "./OnboardingReadingAuto";

const RUNNING = {
  state: "running",
  sources: [{ source: "notion", displayName: "Notion", countLine: "Reading…", status: "reading" }],
  totalDataPoints: 0,
  sourceCount: 1,
};
const DONE = {
  state: "done",
  sources: [{ source: "notion", displayName: "Notion", countLine: "1 page", status: "done" }],
  totalDataPoints: 1,
  sourceCount: 1,
};

beforeEach(() => {
  server.use(http.post("/api/onboarding/reading/start", () => HttpResponse.json({ success: true, data: RUNNING })));
});
afterEach(() => vi.useRealTimers());

describe("OnboardingReadingAuto", () => {
  it("auto-advances exactly once when the sampler reports done (grounding ready)", async () => {
    server.use(http.get("/api/onboarding/reading/status", () => HttpResponse.json({ success: true, data: DONE })));
    const onAdvance = vi.fn();
    renderWithProviders(<OnboardingReadingAuto workspaceId="ws-1" onAdvance={onAdvance} />, { withAuth: true });
    await waitFor(() => expect(onAdvance).toHaveBeenCalledTimes(1));
    // Stays at one call — never double-fires on re-render.
    await new Promise((r) => setTimeout(r, 60));
    expect(onAdvance).toHaveBeenCalledTimes(1);
  });

  it("does NOT advance while the sampler is still running (waits for done = keeps grounding)", async () => {
    server.use(http.get("/api/onboarding/reading/status", () => HttpResponse.json({ success: true, data: RUNNING })));
    const onAdvance = vi.fn();
    renderWithProviders(<OnboardingReadingAuto workspaceId="ws-1" onAdvance={onAdvance} />, { withAuth: true });
    await new Promise((r) => setTimeout(r, 80)); // let mount POST + first status poll settle
    expect(onAdvance).not.toHaveBeenCalled();
  });
});
