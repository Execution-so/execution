import { describe, it, expect } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useIntegrationCatalog } from "./use-integration-catalog";

function wrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

describe("useIntegrationCatalog", () => {
  it("fetches a catalog page + total for a workspace", async () => {
    server.use(
      http.get("*/api/workspaces/ws-1/integrations/catalog", () =>
        HttpResponse.json({
          success: true,
          data: {
            entries: [
              {
                catalogKey: "hubspot",
                displayName: "HubSpot",
                category: "crm",
                status: "supported_now",
                logoUrl: null,
                capabilityBlurb: "x",
                connected: false,
              },
            ],
            total: 1043,
          },
        }),
      ),
    );
    const { result } = renderHook(
      () => useIntegrationCatalog("ws-1", { search: "hub" }),
      { wrapper: wrapper() },
    );
    await waitFor(() => expect(result.current.data?.total).toBe(1043));
    expect(result.current.data?.entries[0].catalogKey).toBe("hubspot");
  });

  it("is disabled when workspaceId is null", async () => {
    const { result } = renderHook(() => useIntegrationCatalog(null), {
      wrapper: wrapper(),
    });
    expect(result.current.isFetching).toBe(false);
    expect(result.current.data).toBeUndefined();
  });

  it("builds query string from CatalogQuery filters", async () => {
    let capturedUrl = "";
    server.use(
      http.get("*/api/workspaces/ws-2/integrations/catalog", ({ request }) => {
        capturedUrl = request.url;
        return HttpResponse.json({
          success: true,
          data: { entries: [], total: 0 },
        });
      }),
    );
    const { result } = renderHook(
      () =>
        useIntegrationCatalog("ws-2", {
          category: "crm",
          status: "supported_now",
          limit: 20,
          offset: 40,
        }),
      { wrapper: wrapper() },
    );
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(capturedUrl).toContain("category=crm");
    expect(capturedUrl).toContain("status=supported_now");
    expect(capturedUrl).toContain("limit=20");
    expect(capturedUrl).toContain("offset=40");
  });

  it("serializes connectable into the catalog query string", async () => {
    let capturedUrl = "";
    server.use(
      http.get("*/api/workspaces/ws-3/integrations/catalog", ({ request }) => {
        capturedUrl = request.url;
        return HttpResponse.json({
          success: true,
          data: { entries: [], total: 0 },
        });
      }),
    );
    const { result } = renderHook(
      () => useIntegrationCatalog("ws-3", { connectable: true }),
      { wrapper: wrapper() },
    );
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(capturedUrl).toContain("connectable=true");
  });
});
