import { describe, it, expect, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import type { ReactNode } from "react";

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ currentWorkspace: { id: "ws-1" } }),
}));

import { usePaceConversations, useCreateConversation, useRenameConversation } from "./use-pace-conversations";

function wrap({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

const CONV = { id: "c1", title: "Q3 review", updatedAt: "2026-01-01T00:00:00Z", createdAt: "2026-01-01T00:00:00Z", messageCount: 2 };

// fails_when=a conversation hook reads the bare body instead of the { success, data } envelope.
describe("pace conversation hooks read the envelope", () => {
  it("lists, creates and renames from data", async () => {
    server.use(
      http.get("/api/pulse/conversations", () => HttpResponse.json({ success: true, data: { conversations: [CONV] } })),
      http.post("/api/pulse/conversations", () => HttpResponse.json({ success: true, data: { conversation: CONV } })),
      http.patch("/api/pulse/conversations/c1", () =>
        HttpResponse.json({ success: true, data: { conversation: { id: "c1", title: "Renamed" } } }),
      ),
    );
    const list = renderHook(() => usePaceConversations(), { wrapper: wrap });
    await waitFor(() => expect(list.result.current.data).toEqual([CONV]));

    const create = renderHook(() => useCreateConversation(), { wrapper: wrap });
    let created: unknown;
    await act(async () => {
      created = await create.result.current.mutateAsync(undefined);
    });
    expect(created).toEqual(CONV);

    const rename = renderHook(() => useRenameConversation(), { wrapper: wrap });
    let renamed: unknown;
    await act(async () => {
      renamed = await rename.result.current.mutateAsync({ id: "c1", title: "Renamed" });
    });
    expect(renamed).toEqual({ id: "c1", title: "Renamed" });
  });
});
