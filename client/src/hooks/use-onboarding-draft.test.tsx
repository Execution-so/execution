import { describe, it, expect, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { useOnboardingDraft } from "./use-onboarding-draft";
import type { ReactNode, ReactElement } from "react";

describe("useOnboardingDraft", () => {
  let client: QueryClient;
  let Wrapper: ({ children }: { children: ReactNode }) => ReactElement;

  beforeEach(() => {
    client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    // Define wrapper INSIDE beforeEach so it closes over the fresh client.
    Wrapper = ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  });

  it("loads the draft from GET /api/onboarding/draft", async () => {
    server.use(
      http.get("/api/onboarding/draft", () =>
        HttpResponse.json({
          success: true,
          data: {
            draft: {
              planId: "p1",
              planName: "12-Month Strategy",
              timePeriodStart: "2026-05-10",
              timePeriodEnd: "2027-05-10",
              createdAt: "2026-05-10T12:00:00Z",
              focusArea: "Growth",
              insight: "",
              objectives: [],
              initiatives: [],
            },
          },
        }),
      ),
    );

    const { result } = renderHook(() => useOnboardingDraft("ws-1"), {
      wrapper: Wrapper,
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.draft?.planId).toBe("p1");
  });

  it("commit() invalidates the currentUser query", async () => {
    server.use(
      http.get("/api/onboarding/draft", () =>
        HttpResponse.json({
          success: true,
          data: {
            draft: {
              planId: "p1",
              planName: "12-Month Strategy",
              timePeriodStart: "2026-05-10",
              timePeriodEnd: "2027-05-10",
              createdAt: "2026-05-10T12:00:00Z",
              focusArea: "Growth",
              insight: "",
              objectives: [],
              initiatives: [],
            },
          },
        }),
      ),
      http.post("/api/onboarding/draft/commit", () =>
        HttpResponse.json({ success: true, planId: "p1" }),
      ),
    );

    // Seed a stale currentUser entry so we can observe invalidation.
    client.setQueryData(["currentUser"], { id: "u1", workspaces: [{ onboardingCompleted: false }] });

    const { result } = renderHook(() => useOnboardingDraft("ws-1"), {
      wrapper: Wrapper,
    });

    await waitFor(() => expect(result.current.draft).not.toBeNull());

    await result.current.commit();

    // After commit, currentUser should be marked stale (invalidated).
    const state = client.getQueryState(["currentUser"]);
    expect(state?.isInvalidated).toBe(true);
  });
});
