import { describe, it, expect, beforeEach } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { renderWithProviders } from "@/test/test-utils";
import { makeTestClient } from "@/test/make-test-client";
import { server } from "@/test/msw-server";
import { NotificationsPopover } from "./NotificationsPopover";

function render() {
  return renderWithProviders(<NotificationsPopover />, {
    withAuth: true,
    queryClient: makeTestClient(),
  });
}

function open() {
  fireEvent.click(screen.getByRole("button", { name: /notifications/i }));
}

beforeEach(() => {
  localStorage.setItem("accessToken", "test-token");
  server.use(
    http.get("/api/auth/me", () =>
      HttpResponse.json({ success: true, data: {
        user: { id: "u1", email: "u@x.com", fullName: "U" },
        workspaces: [],
      } }),
    ),
  );
});

describe("NotificationsPopover deep links", () => {
  it("renders a notification with a plan entity as a link to /plans/:id", async () => {
    server.use(
      http.get("/api/notifications", () =>
        HttpResponse.json({ success: true, data: {
          notifications: [
            {
              id: "n1",
              type: "pulse_insight",
              title: "Plan drifting",
              message: null,
              isRead: false,
              createdAt: new Date().toISOString(),
              relatedEntityType: "plan",
              relatedEntityId: "p1",
            },
          ],
          unreadCount: 1,
          hasMore: false,
        } }),
      ),
    );
    render();
    open();
    await waitFor(() => screen.getByText("Plan drifting"));
    expect(screen.getByRole("link")).toHaveAttribute("href", "/plans/p1");
  });

  it("renders a notification with no related entity as plain text, no link", async () => {
    server.use(
      http.get("/api/notifications", () =>
        HttpResponse.json({ success: true, data: {
          notifications: [
            {
              id: "n2",
              type: "billing",
              title: "Your plan renewed",
              message: null,
              isRead: false,
              createdAt: new Date().toISOString(),
              relatedEntityType: null,
              relatedEntityId: null,
            },
          ],
          unreadCount: 1,
          hasMore: false,
        } }),
      ),
    );
    render();
    open();
    await waitFor(() => screen.getByText("Your plan renewed"));
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("still marks a linked notification read when clicked", async () => {
    let markedRead = false;
    server.use(
      http.get("/api/notifications", () =>
        HttpResponse.json({ success: true, data: {
          notifications: [
            {
              id: "n3",
              type: "assignment",
              title: "Initiative assigned",
              message: null,
              isRead: false,
              createdAt: new Date().toISOString(),
              relatedEntityType: "initiative",
              relatedEntityId: "i1",
            },
          ],
          unreadCount: 1,
          hasMore: false,
        } }),
      ),
      http.patch("/api/notifications/n3/read", () => {
        markedRead = true;
        return HttpResponse.json({ success: true });
      }),
    );
    render();
    open();
    await waitFor(() => screen.getByText("Initiative assigned"));
    fireEvent.click(screen.getByRole("link"));
    await waitFor(() => expect(markedRead).toBe(true));
  });
});
