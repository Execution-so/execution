import { describe, it, expect, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { GapCta } from "./GapCta";

describe("GapCta", () => {
  beforeEach(() => {
    localStorage.setItem("accessToken", "test-token");
  });

  it("renders a Tell us button", () => {
    renderWithProviders(
      <GapCta gapId="g1" workspaceId="ws1" tool="amplitude" metric="MAU" />,
    );
    expect(screen.getByRole("button", { name: /tell us/i })).toBeInTheDocument();
  });

  it("clicking [Tell us] fires the demand PATCH with x-workspace-id and Authorization headers, then shows confirmation", async () => {
    let capturedWsHeader: string | null = null;
    let capturedAuthHeader: string | null = null;
    server.use(
      http.patch("*/read-gaps/:id/demand", ({ request }) => {
        capturedWsHeader = request.headers.get("x-workspace-id");
        capturedAuthHeader = request.headers.get("authorization");
        return HttpResponse.json({ success: true });
      }),
    );

    renderWithProviders(
      <GapCta gapId="g1" workspaceId="ws" tool="amplitude" metric="MAU" />,
    );

    await userEvent.click(screen.getByRole("button", { name: /tell us/i }));

    await waitFor(() => {
      expect(capturedWsHeader).toBe("ws");
      expect(capturedAuthHeader).toBe("Bearer test-token");
      expect(
        screen.getByText(/thanks|noted|we'll/i),
      ).toBeInTheDocument();
    });
  });

  it("button is disabled after acknowledgement", async () => {
    server.use(
      http.patch("*/read-gaps/:id/demand", () =>
        HttpResponse.json({ success: true }),
      ),
    );

    renderWithProviders(
      <GapCta gapId="g1" workspaceId="ws1" tool="amplitude" metric="MAU" />,
    );

    await userEvent.click(screen.getByRole("button", { name: /tell us/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/thanks|noted|we'll/i),
      ).toBeInTheDocument();
    });

    // The original button should no longer be enabled
    expect(
      screen.queryByRole("button", { name: /tell us/i }),
    ).not.toBeInTheDocument();
  });
});
