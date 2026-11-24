import { describe, it, expect } from "vitest";
import { screen } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { getQueryFn } from "@/lib/queryClient";
import { InitiativeRailPeople } from "./InitiativeRailPeople";

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0, queryFn: getQueryFn({ on401: "returnNull" }) },
      mutations: { retry: false },
    },
  });
}

describe("InitiativeRailPeople", () => {
  it("renders owner row + assignees + Manage button when callback wired", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/initiatives/:id", () =>
        HttpResponse.json({ success: true, data: {
          initiative: { id: "i1" },
          owner: { id: "u1", fullName: "Dana Lee", avatarUrl: null },
          assignees: [
            { userId: "u2", fullName: "Zaid Khalil", avatarUrl: null },
            { userId: "u3", fullName: "Alaa Mansour", avatarUrl: null },
          ],
        } }),
      ),
    );
    renderWithProviders(
      <InitiativeRailPeople
        workspaceId="ws1"
        initiativeId="i1"
        onOpenAssigneePicker={() => {}}
      />,
      { queryClient: makeQueryClient() },
    );
    expect(await screen.findByText("Dana Lee")).toBeInTheDocument();
    expect(screen.getByText("Zaid Khalil")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /manage assignees/i })).toBeInTheDocument();
  });

  it("hides Manage button when no callback wired (graceful)", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/initiatives/:id", () =>
        HttpResponse.json({ success: true, data: {
          initiative: { id: "i1" },
          owner: { id: "u1", fullName: "Dana Lee", avatarUrl: null },
          assignees: [],
        } }),
      ),
    );
    renderWithProviders(
      <InitiativeRailPeople workspaceId="ws1" initiativeId="i1" />,
      { queryClient: makeQueryClient() },
    );
    expect(await screen.findByText("Dana Lee")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /manage assignees/i })).not.toBeInTheDocument();
  });

  it("Manage button calls onOpenAssigneePicker when clicked", async () => {
    let opened = false;
    server.use(
      http.get("/api/workspaces/:wsId/initiatives/:id", () =>
        HttpResponse.json({ success: true, data: {
          initiative: { id: "i1" },
          owner: { id: "u1", fullName: "Dana Lee", avatarUrl: null },
          assignees: [],
        } }),
      ),
    );
    renderWithProviders(
      <InitiativeRailPeople
        workspaceId="ws1"
        initiativeId="i1"
        onOpenAssigneePicker={() => {
          opened = true;
        }}
      />,
      { queryClient: makeQueryClient() },
    );
    const btn = await screen.findByRole("button", { name: /manage assignees/i });
    btn.click();
    expect(opened).toBe(true);
  });

  it("renders assignee empty state when no assignees", async () => {
    server.use(
      http.get("/api/workspaces/:wsId/initiatives/:id", () =>
        HttpResponse.json({ success: true, data: {
          initiative: { id: "i1" },
          owner: { id: "u1", fullName: "Dana Lee", avatarUrl: null },
          assignees: [],
        } }),
      ),
    );
    renderWithProviders(
      <InitiativeRailPeople workspaceId="ws1" initiativeId="i1" />,
      { queryClient: makeQueryClient() },
    );
    expect(await screen.findByText(/owner is the only/i)).toBeInTheDocument();
  });
});
