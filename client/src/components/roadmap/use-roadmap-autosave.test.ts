import { describe, it, expect, vi, beforeEach } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderHook, act, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { parseRoadmapConfig, type RoadmapConfig, type SavedRoadmap } from "@shared/roadmaps";
import { roadmapKey } from "@/hooks/use-roadmaps";
import { withoutRemovedId } from "./roadmap-rows";

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ currentWorkspace: { id: "w1", role: "owner" } }),
}));

import { useRoadmapAutosave } from "./use-roadmap-autosave";

const BASE = parseRoadmapConfig({});
const view = (config: RoadmapConfig): SavedRoadmap => ({
  id: "rm-1",
  name: "All initiatives",
  viewType: "timeline",
  config,
  isBuiltIn: true,
  createdBy: null,
  createdAt: "2026-11-01T00:00:00Z",
  updatedAt: "2026-11-01T00:00:00Z",
  removed: { teamIds: [], ownerIds: [], planIds: [] },
  shared: false,
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Sent = RoadmapConfig;
function capture(opts: { hold?: Promise<void>; holdSecond?: Promise<void>; status?: number } = {}) {
  const sent: Sent[] = [];
  server.use(
    http.patch("/api/workspaces/w1/roadmaps/rm-1", async ({ request }) => {
      const { config } = (await request.json()) as { config: RoadmapConfig };
      sent.push(config);
      const n = sent.length;
      if (opts.hold && n === 1) await opts.hold;
      if (opts.holdSecond && n === 2) await opts.holdSecond;
      if (opts.status) return HttpResponse.json({ success: false, error: "nope" }, { status: opts.status });
      return HttpResponse.json({ success: true, data: view(config) });
    }),
  );
  return sent;
}

// The page passes the cached roadmap's config, so the hook sees its own cache writes.
function setup(start: RoadmapConfig = BASE) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  qc.setQueryData(roadmapKey("w1", "rm-1"), view(start));
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: qc }, children);
  const hook = renderHook(
    () => {
      const saved = useQuery<SavedRoadmap>({ queryKey: roadmapKey("w1", "rm-1"), queryFn: () => view(start), staleTime: Infinity });
      return useRoadmapAutosave("rm-1", saved.data!.config);
    },
    { wrapper },
  );
  return { ...hook, qc };
}

const zoom = (z: RoadmapConfig["zoom"]): RoadmapConfig => ({ ...BASE, zoom: z });

beforeEach(() => {
  server.resetHandlers();
});

describe("useRoadmapAutosave", () => {
  it("two changes within 600 ms send one PATCH with the second config", async () => {
    const sent = capture();
    const { result } = setup();

    act(() => result.current.setConfig(zoom("week")));
    await sleep(200);
    act(() => result.current.setConfig(zoom("year")));
    expect(result.current.config.zoom).toBe("year");
    expect(result.current.status).toBe("saving");

    await waitFor(() => expect(result.current.status).toBe("saved"), { timeout: 2000 });
    await sleep(700);
    expect(sent).toEqual([zoom("year")]);
  });

  it("holds changes made while a save is in flight and sends only the last one when it returns", async () => {
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    const sent = capture({ hold });
    const { result, qc } = setup();

    act(() => result.current.setConfig(zoom("week")));
    await waitFor(() => expect(sent).toHaveLength(1), { timeout: 2000 });

    act(() => result.current.setConfig(zoom("quarter")));
    await sleep(100);
    act(() => result.current.setConfig(zoom("year")));
    await sleep(800);
    expect(sent).toHaveLength(1);

    release();
    await waitFor(() => expect(sent).toHaveLength(2), { timeout: 2000 });
    expect(sent[1]).toEqual(zoom("year"));
    // The slow first answer never puts week back on screen or in the cache.
    expect(result.current.config.zoom).toBe("year");
    await waitFor(() => expect(result.current.status).toBe("saved"));
    expect(qc.getQueryData<SavedRoadmap>(roadmapKey("w1", "rm-1"))?.config.zoom).toBe("year");
    await sleep(700);
    expect(sent).toHaveLength(2);
  });

  it("an older answer writes neither the cache nor the screen while a newer change waits", async () => {
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    let releaseSecond!: () => void;
    const holdSecond = new Promise<void>((r) => (releaseSecond = r));
    const sent = capture({ hold, holdSecond });
    const { result, qc } = setup();
    const cached = () => qc.getQueryData<SavedRoadmap>(roadmapKey("w1", "rm-1"))?.config.zoom;

    act(() => result.current.setConfig(zoom("week")));
    await waitFor(() => expect(sent).toHaveLength(1), { timeout: 2000 });
    act(() => result.current.setConfig(zoom("year")));
    release();
    // The first answer (week) is back and the second request is open.
    await waitFor(() => expect(sent).toHaveLength(2), { timeout: 2000 });
    await sleep(50);
    expect(cached()).toBe("month");
    expect(result.current.config.zoom).toBe("year");
    expect(result.current.status).toBe("saving");

    releaseSecond();
    await waitFor(() => expect(result.current.status).toBe("saved"));
    expect(cached()).toBe("year");
  });

  it("a 500 sets error and keeps the local config; retry sends it again", async () => {
    const sent = capture({ status: 500 });
    const { result } = setup();

    act(() => result.current.setConfig(zoom("week")));
    await waitFor(() => expect(result.current.status).toBe("error"), { timeout: 2000 });
    expect(result.current.config.zoom).toBe("week");
    expect(sent).toHaveLength(1);

    const ok = capture();
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.status).toBe("saved"), { timeout: 2000 });
    expect(ok).toEqual([zoom("week")]);
    expect(result.current.config.zoom).toBe("week");
  });

  // fails_when=the unmount flush is gone (the debounce timer alone sends at 600 ms)
  it("unmounting with a pending change sends it at once, not at the debounce", async () => {
    const sent = capture();
    const { result, unmount } = setup();

    act(() => result.current.setConfig(zoom("quarter")));
    unmount();

    await sleep(150);
    expect(sent).toEqual([zoom("quarter")]);
  });

  it("a panel change and a chip X within 600 ms send one PATCH holding both", async () => {
    const sent = capture();
    const start: RoadmapConfig = { ...BASE, filters: { teamIds: ["t-live", "t-gone"] } };
    const { result } = setup(start);

    // The panel (Task 7) and the chip X both call setConfig with a whole config.
    act(() => result.current.setConfig({ ...result.current.config, groupBy: "owner" }));
    await sleep(100);
    act(() => result.current.setConfig(withoutRemovedId(result.current.config, "teamIds", "t-gone")));

    await waitFor(() => expect(sent).toHaveLength(1), { timeout: 2000 });
    await sleep(700);
    expect(sent).toEqual([{ ...BASE, groupBy: "owner", filters: { teamIds: ["t-live"] } }]);
  });
});
