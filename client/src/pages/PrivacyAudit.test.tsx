import { describe, it, expect, beforeEach, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import PrivacyAudit from "./PrivacyAudit";

vi.mock("@/layouts/AppLayout", () => ({
  AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  usePace: () => ({ openChat: vi.fn() }),
}));

describe("PrivacyAudit", () => {
  beforeEach(() => {
    server.use(
      http.get("*/api/privacy/pace-tags*", () => HttpResponse.json({ data: [] })),
    );
  });

  it("renders the H1", async () => {
    renderWithProviders(<PrivacyAudit />);
    expect(await screen.findByText(/Privacy/i)).toBeInTheDocument();
  });

  it("shows the empty-state message when no tags", async () => {
    renderWithProviders(<PrivacyAudit />);
    expect(await screen.findByText(/No tagged messages yet/i)).toBeInTheDocument();
  });
});

describe("PrivacyAudit — export mutation", () => {
  let exportRequested = false;
  beforeEach(() => {
    exportRequested = false;
    // Stub createObjectURL / revokeObjectURL — jsdom doesn't ship them.
    if (!("createObjectURL" in URL)) {
      // @ts-expect-error jsdom
      URL.createObjectURL = vi.fn(() => "blob:stub");
      // @ts-expect-error jsdom
      URL.revokeObjectURL = vi.fn();
    } else {
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:stub");
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    }
    server.use(
      http.get("*/api/privacy/pace-tags*", () => HttpResponse.json({ data: [] })),
      http.post("*/api/privacy/pace-tags/export", () => {
        exportRequested = true;
        return new HttpResponse('{"x": 1}', { headers: { "Content-Type": "application/json" } });
      }),
    );
  });

  it("triggers the export mutation when the export button is clicked", async () => {
    renderWithProviders(<PrivacyAudit />);
    const exportBtn = await screen.findByRole("button", { name: /export tagged messages/i });
    await userEvent.click(exportBtn);
    await waitFor(() => expect(exportRequested).toBe(true));
  });
});
