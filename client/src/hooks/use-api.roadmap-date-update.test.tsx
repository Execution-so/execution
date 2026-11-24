/**
 * H17 (docs/code-review-2026-07-07.md): scheduling an undated initiative made
 * it vanish. onMutate removed it from the undated tray, but no swim lane held
 * it yet, so the surgical onSuccess reconciliation found nothing to update and
 * the hook deliberately never refetched. The bar only appeared after some
 * unrelated refetch.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactNode } from "react";
import { renderHook, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useRoadmapInitiativeDateUpdate, type RoadmapData } from "./use-api";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

const CACHE_KEY = ["/api/workspaces/ws-1/initiatives/roadmap-data", "all"] as const;
const UNDATED = { id: "i-1", title: "Ship it", startDate: null, endDate: null } as unknown as RoadmapData["undatedInitiatives"][number];
const DATED = { ...UNDATED, id: "i-2", startDate: "2026-01-01", endDate: "2026-01-31" };

function setup(initial: Partial<RoadmapData>) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  queryClient.setQueryData<RoadmapData>(CACHE_KEY, {
    swimLanes: [{ initiatives: [DATED] } as unknown as RoadmapData["swimLanes"][number]],
    undatedInitiatives: [UNDATED],
    dependencies: [],
    topLevelPlans: [],
    ...initial,
  });
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useRoadmapInitiativeDateUpdate("ws-1", null), { wrapper });
  return { ...hook, invalidate, queryClient };
}

beforeEach(() => {
  fetchMock.mockReset();
});

describe("useRoadmapInitiativeDateUpdate after an undated initiative is scheduled", () => {
  it("refetches the roadmap so the new bar appears in its lane", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { initiative: { ...UNDATED, startDate: "2026-02-01", endDate: "2026-02-15" } } }),
    });
    const { result, invalidate } = setup({});

    await act(async () => {
      await result.current.mutateAsync({
        initiativeId: "i-1",
        payload: { startDate: "2026-02-01", endDate: "2026-02-15" },
      });
    });

    expect(invalidate).toHaveBeenCalledWith({ queryKey: CACHE_KEY });
  });

  it("control: moving a bar that already sits in a lane does not refetch", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { initiative: { ...DATED, startDate: "2026-01-05", endDate: "2026-02-04" } } }),
    });
    const { result, invalidate, queryClient } = setup({});

    await act(async () => {
      await result.current.mutateAsync({
        initiativeId: "i-2",
        payload: { startDate: "2026-01-05", endDate: "2026-02-04" },
      });
    });

    expect(invalidate).not.toHaveBeenCalled();
    const lane = queryClient.getQueryData<RoadmapData>(CACHE_KEY)!.swimLanes[0];
    expect(lane.initiatives[0].startDate).toBe("2026-01-05");
  });
});
