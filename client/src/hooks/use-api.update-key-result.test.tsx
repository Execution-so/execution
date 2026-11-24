/**
 * H25 (docs/code-review-2026-07-07.md): useUpdateKeyResult invalidated only
 * the plans LIST key, but Plan Detail reads its KRs through usePlan, keyed
 * `/api/workspaces/:ws/plans/:planId`. React Query matches key elements one
 * by one and ".../plans" != ".../plans/p1", so an edited KR's title, baseline
 * and target stayed stale on the page until some unrelated refetch.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactNode } from "react";
import { renderHook, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useUpdateKeyResult } from "./use-api";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useUpdateKeyResult("ws-1", "plan-1", "kr-1"), { wrapper });
  return { ...hook, invalidate };
}

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data: { id: "kr-1" } }),
  });
});

describe("useUpdateKeyResult cache invalidation", () => {
  it("refreshes the plan detail the edited KR is shown on", async () => {
    const { result, invalidate } = setup();

    await act(async () => {
      await result.current.mutateAsync({ title: "Renamed KR" });
    });

    const keys = invalidate.mock.calls.map((c) => c[0]?.queryKey);
    expect(keys).toContainEqual(["/api/workspaces/ws-1/plans/plan-1"]);
  });

  it("still refreshes the plans list", async () => {
    const { result, invalidate } = setup();

    await act(async () => {
      await result.current.mutateAsync({ title: "Renamed KR" });
    });

    const keys = invalidate.mock.calls.map((c) => c[0]?.queryKey);
    expect(keys).toContainEqual(["/api/workspaces/ws-1/plans"]);
  });
});
