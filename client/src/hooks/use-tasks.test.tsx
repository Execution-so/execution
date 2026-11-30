/**
 * Task status drives initiative progress. The initiative queries sit on the
 * app's five minute staleTime, so a task write has to refresh them or the
 * initiative page shows the old progress.
 */
import { describe, it, expect, vi } from "vitest";
import type { ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { useInitiative } from "./use-api";
import { useUpdateTask } from "./use-tasks";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ currentWorkspace: { id: "w1", role: "editor" } }) }));

describe("useUpdateTask", () => {
  it("a task status change refetches the initiative", async () => {
    let progress = "0";
    let reads = 0;
    server.use(
      http.get("/api/workspaces/w1/initiatives/i1", () => {
        reads++;
        return HttpResponse.json({ success: true, data: { initiative: { id: "i1", progressPercentage: progress } } });
      }),
      http.patch("/api/workspaces/w1/tasks/ENG-1", () => {
        progress = "100";
        return HttpResponse.json({ success: true, data: { id: "t1", key: "ENG-1", status: "done" } });
      }),
    );
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5 * 60 * 1000, refetchOnWindowFocus: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => ({ initiative: useInitiative("w1", "i1"), update: useUpdateTask("ENG-1") }), { wrapper });
    await waitFor(() => expect(result.current.initiative.data?.initiative.progressPercentage).toBe("0"));

    await act(() => result.current.update.mutateAsync({ patch: { status: "done" } }));

    await waitFor(() => expect(result.current.initiative.data?.initiative.progressPercentage).toBe("100"));
    expect(reads).toBe(2);
  });
});
