import { describe, it, expect } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { getQueryFn } from "@/lib/queryClient";
import { AssigneePickerDialog } from "./AssigneePickerDialog";

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: 0,
        queryFn: getQueryFn({ on401: "returnNull" }),
      },
      mutations: { retry: false },
    },
  });
}

const baseProps = {
  open: true,
  onOpenChange: () => {},
  workspaceId: "ws1",
  value: [{ userId: "u2", fullName: "Zaid Khalil", avatarUrl: null }],
  onChange: () => {},
};

describe("AssigneePickerDialog", () => {
  it("opens directly into a member list (no two-step trigger)", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/members", () =>
        HttpResponse.json({ success: true, data: {
          members: [
            { userId: "u1", fullName: "Dana Lee", avatarUrl: null },
            { userId: "u2", fullName: "Zaid Khalil", avatarUrl: null },
          ],
        } }),
      ),
    );
    renderWithProviders(<AssigneePickerDialog {...baseProps} />, {
      queryClient: makeQueryClient(),
    });
    expect(await screen.findByText("Dana Lee")).toBeInTheDocument();
    expect(screen.getByText("Zaid Khalil")).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText(/search members/i),
    ).toBeInTheDocument();
  });

  it("calls onChange with toggled id when a member is selected", async () => {
    let received: string[] | null = null;
    server.use(
      http.get("/api/workspaces/:wsId/members", () =>
        HttpResponse.json({ success: true, data: {
          members: [
            { userId: "u1", fullName: "Dana Lee", avatarUrl: null },
            { userId: "u2", fullName: "Zaid Khalil", avatarUrl: null },
          ],
        } }),
      ),
    );
    renderWithProviders(
      <AssigneePickerDialog
        {...baseProps}
        onChange={(next) => {
          received = next;
        }}
      />,
      { queryClient: makeQueryClient() },
    );
    const dana = await screen.findByText("Dana Lee");
    fireEvent.click(dana);
    await waitFor(() => {
      expect(received).not.toBeNull();
      expect(received).toContain("u1"); // newly added
      expect(received).toContain("u2"); // pre-existing preserved
    });
  });

  it("toggling an already-selected member removes them", async () => {
    let received: string[] | null = null;
    server.use(
      http.get("/api/workspaces/:wsId/members", () =>
        HttpResponse.json({ success: true, data: {
          members: [{ userId: "u2", fullName: "Zaid Khalil", avatarUrl: null }],
        } }),
      ),
    );
    renderWithProviders(
      <AssigneePickerDialog
        {...baseProps}
        onChange={(next) => {
          received = next;
        }}
      />,
      { queryClient: makeQueryClient() },
    );
    const zaid = await screen.findByText("Zaid Khalil");
    fireEvent.click(zaid);
    await waitFor(() => {
      expect(received).toEqual([]);
    });
  });

  it("renders no dialog content when open=false", () => {
    renderWithProviders(
      <AssigneePickerDialog {...baseProps} open={false} />,
      { queryClient: makeQueryClient() },
    );
    expect(screen.queryByPlaceholderText(/search members/i)).not.toBeInTheDocument();
  });
});
