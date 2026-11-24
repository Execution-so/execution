import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { SecurityPanel } from "./SecurityPanel";

beforeEach(() => {
  // AuthProvider only fetches /api/auth/me when an accessToken is in localStorage.
  // Set one so withAuth: true populates user + provides accessToken to the panel.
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

afterEach(() => {
  localStorage.clear();
});

describe("SecurityPanel", () => {
  it("validates that new password matches confirm", async () => {
    const user = userEvent.setup();
    const { getByLabelText, getByRole, findByText } = renderWithProviders(
      <SecurityPanel />,
      { withAuth: true },
    );
    await user.type(getByLabelText(/current password/i), "old-pass-123");
    await user.type(getByLabelText(/^new password$/i), "newpass1234");
    await user.type(getByLabelText(/confirm new password/i), "different1234");
    await user.click(getByRole("button", { name: /change password/i }));
    expect(await findByText(/passwords do not match/i)).toBeInTheDocument();
  });

  it("requires at least 8 characters in new password", async () => {
    const user = userEvent.setup();
    const { getByLabelText, getByRole, findByText } = renderWithProviders(
      <SecurityPanel />,
      { withAuth: true },
    );
    await user.type(getByLabelText(/current password/i), "old-pass");
    await user.type(getByLabelText(/^new password$/i), "short");
    await user.type(getByLabelText(/confirm new password/i), "short");
    await user.click(getByRole("button", { name: /change password/i }));
    // The validation error references "must be at least 8 characters"; the
    // static helper text is just "At least 8 characters." — distinguish them.
    expect(
      await findByText(/must be at least 8 characters/i),
    ).toBeInTheDocument();
  });

  it("eye-toggle reveals each password input independently", async () => {
    const user = userEvent.setup();
    const { getByLabelText, getAllByLabelText } = renderWithProviders(
      <SecurityPanel />,
      { withAuth: true },
    );
    const currentInput = getByLabelText(/current password/i) as HTMLInputElement;
    const newInput = getByLabelText(/^new password$/i) as HTMLInputElement;
    const confirmInput = getByLabelText(
      /confirm new password/i,
    ) as HTMLInputElement;

    expect(currentInput.type).toBe("password");
    expect(newInput.type).toBe("password");
    expect(confirmInput.type).toBe("password");

    // Three eye-toggles: [0]=current, [1]=new, [2]=confirm. Match both states
    // so the query stays robust if any have already been toggled.
    const toggles = getAllByLabelText(/show password|hide password/i);
    expect(toggles).toHaveLength(3);
    await user.click(toggles[1]);

    expect(newInput.type).toBe("text");
    expect(currentInput.type).toBe("password");
    expect(confirmInput.type).toBe("password");
  });

  it("posts to /api/auth/change-password and shows success message", async () => {
    const fetchSpy = vi.fn();
    server.use(
      http.post("/api/auth/change-password", async ({ request }) => {
        fetchSpy(await request.json());
        return HttpResponse.json({ success: true, data: { accessToken: "new-access", refreshToken: "new-refresh" } });
      }),
    );
    const user = userEvent.setup();
    const { getByLabelText, getByRole, findByText } = renderWithProviders(
      <SecurityPanel />,
      { withAuth: true },
    );
    await user.type(getByLabelText(/current password/i), "old-pass");
    await user.type(getByLabelText(/^new password$/i), "newpass1234");
    await user.type(getByLabelText(/confirm new password/i), "newpass1234");
    await user.click(getByRole("button", { name: /change password/i }));
    expect(await findByText(/password changed/i)).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith({
      currentPassword: "old-pass",
      newPassword: "newpass1234",
    });
    // fails_when=the panel keeps the token the change just ended (the next
    // request would sign the person out)
    expect(localStorage.getItem("accessToken")).toBe("new-access");
    expect(localStorage.getItem("refreshToken")).toBe("new-refresh");
  });
});
