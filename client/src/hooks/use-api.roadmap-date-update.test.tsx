/**
 * H17 (docs/code-review-2026-07-07.md): scheduling an undated initiative made
 * it vanish. onMutate removed it from the undated tray, but no swim lane held
 * it yet, so the surgical onSuccess reconciliation found nothing to update and
 * the hook deliberately never refetched. The bar only appeared after some
 * unrelated refetch.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactNode } from "react";
import { renderHook, act, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { useRoadmapInitiativeMove, type RoadmapData } from "./use-api";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

const CACHE_KEY = ["/api/workspaces/ws-1/initiatives/roadmap-data", "all"] as const;
const UNDATED = { id: "i-1", title: "Ship it", startDate: null, endDate: null } as unknown as RoadmapData["undatedInitiatives"][number];
const DATED = { ...UNDATED, id: "i-2", startDate: "2026-01-01", endDate: "2026-01-31" };
const ACTIVE = { ...DATED, id: "i-3", status: "in_progress", progressPercentage: "40" };
const ACTIVE_B = { ...ACTIVE, id: "i-4" };
const laneOf = (qc: QueryClient) => qc.getQueryData<RoadmapData>(CACHE_KEY)!.swimLanes[0].initiatives as unknown as Array<Record<string, unknown>>;
const find = (qc: QueryClient, id: string) => laneOf(qc).find((i) => i.id === id)!;
const ok = (data: unknown = {}) => ({ ok: true, status: 200, json: async () => ({ success: true, data }) });
const fail = () => ({ ok: false, status: 500, json: async () => ({ error: "boom" }) });
const held = () => { let release!: () => void; const p = new Promise<void>((r) => { release = r; }); return { p, release }; };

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
  const hook = renderHook(() => useRoadmapInitiativeMove("ws-1", null), { wrapper });
  return { ...hook, invalidate, queryClient };
}

beforeEach(() => {
  fetchMock.mockReset();
});

describe("useRoadmapInitiativeMove after an undated initiative is scheduled", () => {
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

    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: CACHE_KEY });
    const lane = queryClient.getQueryData<RoadmapData>(CACHE_KEY)!.swimLanes[0];
    expect(lane.initiatives[0].startDate).toBe("2026-01-05");
  });
});

describe("status moves", () => {
  const lane = [DATED, ACTIVE, ACTIVE_B] as unknown as RoadmapData["swimLanes"][number]["initiatives"];
  const seed = () => setup({ swimLanes: [{ initiatives: lane } as unknown as RoadmapData["swimLanes"][number]] });

  it("optimistically sets status, and progress 100 when it becomes completed", async () => {
    const gate = held();
    fetchMock.mockImplementation(async () => { await gate.p; return ok(); });
    const { result, queryClient } = seed();
    let done!: Promise<unknown>;
    act(() => { done = result.current.mutateAsync({ initiativeId: "i-3", payload: { status: "completed" } }); });
    await waitFor(() => expect(find(queryClient, "i-3").status).toBe("completed"));
    expect(find(queryClient, "i-3").progressPercentage).toBe("100");
    gate.release();
    await act(async () => { await done; });
  });

  it("rolls a status change back when the PATCH fails", async () => {
    fetchMock.mockResolvedValue(fail());
    const { result, queryClient } = seed();
    await act(async () => {
      await result.current.mutateAsync({ initiativeId: "i-3", payload: { status: "completed" } }).catch(() => {});
    });
    expect(find(queryClient, "i-3").status).toBe("in_progress");
    expect(find(queryClient, "i-3").progressPercentage).toBe("40");
  });

  it("a failed save rolls back only its own initiative", async () => {
    const gate = held();
    fetchMock.mockImplementation(async (req: Request | string) => {
      const url = typeof req === "string" ? req : req.url;
      if (url.endsWith("/i-3")) { await gate.p; return fail(); }
      return ok();
    });
    const { result, queryClient } = seed();
    let a!: Promise<unknown>;
    let b!: Promise<unknown>;
    act(() => { a = result.current.mutateAsync({ initiativeId: "i-3", payload: { status: "blocked" } }).catch(() => {}); });
    await waitFor(() => expect(find(queryClient, "i-3").status).toBe("blocked"));
    act(() => { b = result.current.mutateAsync({ initiativeId: "i-4", payload: { status: "blocked" } }); });
    await waitFor(() => expect(find(queryClient, "i-4").status).toBe("blocked"));
    await act(async () => { await b; });
    gate.release();
    await act(async () => { await a; });
    expect(find(queryClient, "i-3").status).toBe("in_progress");
    expect(find(queryClient, "i-4").status).toBe("blocked");
  });

  it("a successful move invalidates the initiatives list and detail", async () => {
    fetchMock.mockResolvedValue(ok());
    const { result, invalidate } = seed();
    await act(async () => { await result.current.mutateAsync({ initiativeId: "i-3", payload: { status: "blocked" } }); });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["/api/workspaces/ws-1/initiatives"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["/api/workspaces/ws-1/initiatives/i-3"] });
  });
});

describe("row moves", () => {
  const laneA = { keyResult: { id: "kr-a" }, initiatives: [DATED, ACTIVE] };
  const laneB = { keyResult: { id: "kr-b" }, initiatives: [ACTIVE_B] };
  const seed = () => setup({ swimLanes: [laneA, laneB] as unknown as RoadmapData["swimLanes"] });
  const idsOf = (qc: QueryClient, n: number) => qc.getQueryData<RoadmapData>(CACHE_KEY)!.swimLanes[n].initiatives.map((i) => i.id);

  it("a keyResultId move puts the initiative in the target lane at once", async () => {
    const gate = held();
    fetchMock.mockImplementation(async () => { await gate.p; return ok(); });
    const { result, queryClient } = seed();
    let done!: Promise<unknown>;
    act(() => { done = result.current.mutateAsync({ initiativeId: "i-3", payload: { keyResultId: "kr-b" } }); });
    await waitFor(() => expect(idsOf(queryClient, 1)).toContain("i-3"));
    expect(idsOf(queryClient, 0)).not.toContain("i-3");
    gate.release();
    await act(async () => { await done; });
  });

  it("rolls a keyResultId move back to the old lane when the PATCH fails", async () => {
    fetchMock.mockResolvedValue(fail());
    const { result, queryClient } = seed();
    await act(async () => {
      await result.current.mutateAsync({ initiativeId: "i-3", payload: { keyResultId: "kr-b" } }).catch(() => {});
    });
    expect(idsOf(queryClient, 0)).toContain("i-3");
    expect(idsOf(queryClient, 1)).not.toContain("i-3");
  });

  it("an ownerId move patches in place and refetches roadmap-data", async () => {
    fetchMock.mockResolvedValue(ok());
    const { result, invalidate, queryClient } = seed();
    await act(async () => { await result.current.mutateAsync({ initiativeId: "i-3", payload: { ownerId: "u-2" } }); });
    expect(idsOf(queryClient, 0)).toContain("i-3");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: CACHE_KEY });
  });

  // fails_when=an owner move leaves the old ownerName in the cache until the refetch (final review M1)
  it("an owner move puts the new owner's name in the cache at once, and never in the PATCH", async () => {
    const gate = held();
    fetchMock.mockImplementation(async () => { await gate.p; return ok(); });
    const { result, queryClient } = seed();
    let done!: Promise<unknown>;
    act(() => { done = result.current.mutateAsync({ initiativeId: "i-3", payload: { ownerId: "u-2" }, ownerName: "Bob Jones" }); });
    await waitFor(() => expect(find(queryClient, "i-3")).toMatchObject({ ownerId: "u-2", ownerName: "Bob Jones" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    // The test setup's fetch interceptor hands the stub a Request.
    expect(await (fetchMock.mock.calls[0][0] as Request).json()).toEqual({ ownerId: "u-2" });
    gate.release();
    await act(async () => { await done; });
  });

  // fails_when=a second move cancels a row move's R11 refetch and nothing runs it again (final review M2)
  it("a date move that cancels a row move's refetch runs it again once it settles", async () => {
    fetchMock.mockResolvedValue(ok());
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    queryClient.setQueryData<RoadmapData>(CACHE_KEY, {
      swimLanes: [laneA, laneB] as unknown as RoadmapData["swimLanes"],
      undatedInitiatives: [],
      dependencies: [],
      topLevelPlans: [],
    });
    const snapshot = queryClient.getQueryData<RoadmapData>(CACHE_KEY)!;
    // The first refetch never answers (the date move cancels it); later ones do.
    const queryFn = vi.fn((): Promise<RoadmapData> => (queryFn.mock.calls.length === 1 ? new Promise(() => {}) : Promise.resolve(snapshot)));
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
    const { result } = renderHook(
      () => {
        useQuery({ queryKey: CACHE_KEY, queryFn, staleTime: Infinity });
        return useRoadmapInitiativeMove("ws-1", null);
      },
      { wrapper },
    );
    await act(async () => { await result.current.mutateAsync({ initiativeId: "i-3", payload: { keyResultId: "kr-b" } }); });
    await waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1));
    await act(async () => { await result.current.mutateAsync({ initiativeId: "i-2", payload: { startDate: "2026-01-02" } }); });
    await waitFor(() => expect(queryFn).toHaveBeenCalledTimes(2));
  });

  it("a dates-only move does not refetch roadmap-data", async () => {
    fetchMock.mockResolvedValue(ok());
    const { result, invalidate } = seed();
    await act(async () => { await result.current.mutateAsync({ initiativeId: "i-3", payload: { startDate: "2026-01-02" } }); });
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: CACHE_KEY });
  });
});
