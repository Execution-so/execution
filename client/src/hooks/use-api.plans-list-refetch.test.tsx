/**
 * The Plans list carries each plan's computed progress. Check-ins (from two
 * places) and objective and key result create and delete all move it, and
 * they refresh only the plan detail query. A list served from a cache that is
 * still fresh would show the number from before the check-in, so usePlans
 * fetches again every time the list is shown.
 */
import { describe, it, expect, vi } from "vitest";
import type { ReactNode } from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { usePlans } from "./use-api";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

describe("usePlans", () => {
  it("fetches again when the list is shown again, even from a fresh cache", async () => {
    let progress = "0";
    fetchMock.mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { plans: [{ id: "p1", progressPercentage: progress }] } }),
    }));
    // The app's own default (client/src/lib/queryClient.ts): five minutes
    // fresh, which is what would hide the change.
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 5 * 60 * 1000 } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const first = renderHook(() => usePlans("ws-1"), { wrapper });
    await waitFor(() => expect(first.result.current.data?.plans[0].progressPercentage).toBe("0"));
    first.unmount();

    // A check-in on plan detail: the server's number moves, this query is not invalidated.
    progress = "40";
    const second = renderHook(() => usePlans("ws-1"), { wrapper });
    await waitFor(() => expect(second.result.current.data?.plans[0].progressPercentage).toBe("40"));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
