import { describe, it, expect, vi } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { CheckinCadenceControl } from "./CheckinCadenceControl";

describe("CheckinCadenceControl", () => {
  it("renders the current cadence and is disabled for non-admins", () => {
    renderWithProviders(
      <CheckinCadenceControl workspaceId="ws-1" cadence="biweekly" canEdit={false} />,
    );
    expect(screen.getByRole("combobox", { name: /reminder frequency/i })).toBeDisabled();
    expect(screen.getByText(/only admins/i)).toBeInTheDocument();
  });

  it("PATCHes the workspace and calls onSaved when an admin changes it", async () => {
    let body: any = null;
    server.use(
      http.patch("*/api/workspaces/ws-1", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ success: true, data: { workspace: { id: "ws-1", defaultCheckinCadence: body.defaultCheckinCadence } } });
      }),
    );
    const onSaved = vi.fn();
    renderWithProviders(
      <CheckinCadenceControl workspaceId="ws-1" cadence="weekly" canEdit onSaved={onSaved} />,
    );
    // Radix Select: open then pick. Fall back to firing the native change in jsdom.
    fireEvent.click(screen.getByRole("combobox", { name: /reminder frequency/i }));
    fireEvent.click(await screen.findByRole("option", { name: /monthly/i }));
    await waitFor(() => expect(body).toEqual({ defaultCheckinCadence: "monthly" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });
});
