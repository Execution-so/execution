import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useDriftFindings, useFocusDrift } from "./use-drift-radar";

let features: Record<string, boolean> | undefined;
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ currentWorkspace: { id: "w1", features } }) }));
const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: { items: [] } }) }));
vi.stubGlobal("fetch", fetchMock);

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

// fails_when=a workspace without drift still calls /drift-radar/findings and eats a 403
describe("useDriftFindings feature gate", () => {
  it("skips the call and reports gated when the workspace lacks the feature", () => {
    features = { driftRadarBasic: false };
    fetchMock.mockClear();
    const { result } = renderHook(() => useDriftFindings(), { wrapper });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.isFeatureGated).toBe(true);
  });

  it("calls when the feature is on", async () => {
    features = { driftRadarBasic: true };
    fetchMock.mockClear();
    renderHook(() => useDriftFindings(), { wrapper });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });
});

// fails_when=the server's 200 gated answer reaches the panel as focus drift data, or as a query error
describe("useFocusDrift tier gate", () => {
  it("reads the server's 200 gated body as gated, with no data and no error", async () => {
    features = { driftRadarBasic: true };
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { gated: true, feature: "driftRadarFull" } }),
    } as never);
    const { result } = renderHook(() => useFocusDrift(), { wrapper });
    await vi.waitFor(() => expect(result.current.isFeatureGated).toBe(true));
    expect(result.current.data).toBeUndefined();
    expect(result.current.isError).toBe(false);
  });
});
