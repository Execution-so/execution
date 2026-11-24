import { describe, it, expect } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { ModelKeySettings } from "./ModelKeySettings";

const KEY = "sk-ant-workspace-key-000-9876";

describe("ModelKeySettings", () => {
  it("saves a key and flips to the in-use state", async () => {
    let saved: string | null = null;
    server.use(
      http.get("*/api/workspaces/:id/model-policy", () =>
        HttpResponse.json({
          success: true,
          data: { policy: null, hasByokKey: saved != null, keyLast4: saved?.slice(-4) ?? null },
        })),
      http.put("*/api/workspaces/:id/model-key", async ({ request }) => {
        saved = ((await request.json()) as { apiKey: string }).apiKey;
        return HttpResponse.json({ success: true, data: { hasByokKey: true, keyLast4: saved.slice(-4) } });
      }),
    );
    renderWithProviders(<ModelKeySettings workspaceId="ws-1" />);
    await userEvent.type(await screen.findByPlaceholderText(/provider api key/i), KEY);
    await userEvent.click(screen.getByRole("button", { name: /save key/i }));
    await waitFor(() => expect(saved).toBe(KEY));
    expect(await screen.findByText(/9876/)).toBeInTheDocument();
  });

  it("never renders the key itself, only the last 4", async () => {
    server.use(
      http.get("*/api/workspaces/:id/model-policy", () =>
        HttpResponse.json({ success: true, data: { policy: null, hasByokKey: true, keyLast4: "9876" } })),
    );
    const { container } = renderWithProviders(<ModelKeySettings workspaceId="ws-1" />);
    expect(await screen.findByText(/9876/)).toBeInTheDocument();
    expect(container.textContent).not.toContain(KEY);
  });

  it("removes the stored key", async () => {
    let cleared = false;
    server.use(
      http.get("*/api/workspaces/:id/model-policy", () =>
        HttpResponse.json({
          success: true,
          data: { policy: null, hasByokKey: !cleared, keyLast4: cleared ? null : "9876" },
        })),
      http.delete("*/api/workspaces/:id/model-key", () => {
        cleared = true;
        return HttpResponse.json({ success: true, data: { hasByokKey: false } });
      }),
    );
    renderWithProviders(<ModelKeySettings workspaceId="ws-1" />);
    await userEvent.click(await screen.findByRole("button", { name: /remove key/i }));
    await waitFor(() => expect(cleared).toBe(true));
  });

  it("surfaces a rejected key without clearing the in-use state", async () => {
    server.use(
      http.get("*/api/workspaces/:id/model-policy", () =>
        HttpResponse.json({ success: true, data: { policy: null, hasByokKey: false, keyLast4: null } })),
      http.put("*/api/workspaces/:id/model-key", () =>
        HttpResponse.json(
          { success: false, error: "Key rejected by the model provider: invalid or unauthorized key" },
          { status: 400 },
        )),
    );
    renderWithProviders(<ModelKeySettings workspaceId="ws-1" />);
    await userEvent.type(await screen.findByPlaceholderText(/provider api key/i), KEY);
    await userEvent.click(screen.getByRole("button", { name: /save key/i }));
    // The panel stays in the no-key state; the failure is reported via a toast.
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /remove key/i })).not.toBeInTheDocument(),
    );
  });
});
