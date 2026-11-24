import { isCloud } from "@/test/test-utils";
// AuthPanel.test.tsx mocks @/context/AuthContext entirely, so it never
// exercises the real login()/signup() network path. This file renders
// AuthPanel behind the real AuthProvider with MSW handlers on the actual
// server routes, to cover: token storage + navigation on success, and the
// server error message surfacing on the real failure responses.
import { describe, expect, it, vi, afterEach } from "vitest";
import { ReactNode } from "react";
import { screen, fireEvent, waitFor, render } from "@testing-library/react";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { Router, useLocation } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { AuthProvider } from "@/context/AuthContext";
import { AuthPanel } from "./AuthPanel";

// Real posthog-js still works without an init() call, but stub it anyway to
// avoid a network beacon flying out of the test process.
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));

const emailField = () => screen.getByPlaceholderText("you@company.com");
const passwordField = (mode: "signin" | "signup") =>
  screen.getByPlaceholderText(mode === "signin" ? "Enter your password" : "Create a password");

afterEach(() => {
  localStorage.clear();
});

// renderWithProviders' internal memoryLocation hook isn't externally
// readable (see InitiativeDetail.test.tsx's LocationSpy comment for the same
// gotcha) - build a one-off wrapper here so the post-login setLocation call
// can be observed.
function renderWithRealAuthAndLocationSpy(ui: ReactNode, initialPath: string) {
  const { hook } = memoryLocation({ path: initialPath });
  let observedLocation = initialPath;
  function LocationSpy() {
    const [loc] = useLocation();
    observedLocation = loc;
    return null;
  }
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={qc}>
      <Router hook={hook}>
        <AuthProvider>
          <LocationSpy />
          {ui}
        </AuthProvider>
      </Router>
    </QueryClientProvider>,
  );
  return { getLocation: () => observedLocation };
}

describe("AuthPanel sign-in through the real AuthContext", () => {
  it("stores the token and navigates to the dashboard on success", async () => {
    server.use(
      http.post("/api/auth/login", async ({ request }) => {
        const body = (await request.json()) as { email: string; password: string };
        expect(body).toEqual({ email: "a@b.co", password: "hunter22" });
        return HttpResponse.json({ success: true, data: {
          accessToken: "tok-123",
          refreshToken: "refresh-123",
          user: { id: "u1", email: "a@b.co" },
          workspaces: [{ id: "w1", name: "Acme", onboardingCompleted: true }],
        } });
      }),
      http.get("/api/auth/me", () =>
        HttpResponse.json({ success: true, data: { workspaces: [{ onboardingCompleted: true }] } }),
      ),
    );

    const { getLocation } = renderWithRealAuthAndLocationSpy(
      <AuthPanel mode="signin" />,
      "/login",
    );
    fireEvent.change(emailField(), { target: { value: "a@b.co" } });
    fireEvent.change(passwordField("signin"), { target: { value: "hunter22" } });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));

    await waitFor(() => expect(localStorage.getItem("accessToken")).toBe("tok-123"));
    await waitFor(() => expect(getLocation()).toBe("/dashboard"));
  });

  // fails_when=the panel reads /api/auth/me without unwrapping its envelope
  it("sends the owner of a workspace that has not finished onboarding to onboarding", async () => {
    const workspaces = [{ id: "w1", name: "Acme", role: "owner", onboardingCompleted: false }];
    server.use(
      http.post("/api/auth/login", () =>
        HttpResponse.json({ success: true, data: {
          accessToken: "tok-456",
          refreshToken: "refresh-456",
          user: { id: "u1", email: "a@b.co" },
          workspaces,
        } }),
      ),
      http.get("/api/auth/me", () => HttpResponse.json({ success: true, data: { workspaces } })),
    );

    const { getLocation } = renderWithRealAuthAndLocationSpy(<AuthPanel mode="signin" />, "/login");
    fireEvent.change(emailField(), { target: { value: "a@b.co" } });
    fireEvent.change(passwordField("signin"), { target: { value: "hunter22" } });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));

    await waitFor(() => expect(getLocation()).toBe("/onboarding"));
  });

  // A joiner was sent into the creator interview of the workspace they joined.
  it("sends a member of someone else's unfinished workspace to the dashboard", async () => {
    const workspaces = [{ id: "w1", name: "Acme", role: "editor", onboardingCompleted: false }];
    server.use(
      http.post("/api/auth/login", () =>
        HttpResponse.json({ success: true, data: {
          accessToken: "tok-789",
          refreshToken: "refresh-789",
          user: { id: "u2", email: "a@b.co" },
          workspaces,
        } }),
      ),
      http.get("/api/auth/me", () => HttpResponse.json({ success: true, data: { workspaces } })),
    );

    const { getLocation } = renderWithRealAuthAndLocationSpy(<AuthPanel mode="signin" />, "/login");
    fireEvent.change(emailField(), { target: { value: "a@b.co" } });
    fireEvent.change(passwordField("signin"), { target: { value: "hunter22" } });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));

    await waitFor(() => expect(localStorage.getItem("accessToken")).toBe("tok-789"));
    await waitFor(() => expect(getLocation()).toBe("/dashboard"));
  });

  // apiRequest() throws `Error(`${res.status}: ${message}`)`, so the panel used
  // to show the raw "401: Invalid email or password"; friendlyError strips the
  // status prefix before matching, so the design copy shows.
  it("shows the friendly wrong-password copy and keeps the form usable", async () => {
    server.use(
      http.post("/api/auth/login", () =>
        HttpResponse.json({ error: "Invalid email or password" }, { status: 401 }),
      ),
    );

    renderWithProviders(<AuthPanel mode="signin" />, { withAuth: true, initialPath: "/login" });
    fireEvent.change(emailField(), { target: { value: "a@b.co" } });
    fireEvent.change(passwordField("signin"), { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Email or password is wrong.");
    expect(alert).not.toHaveTextContent("401");
    expect(alert).toHaveClass("alert-drift");
    expect(screen.getByRole("button", { name: /sign in/i })).not.toBeDisabled();
    expect(emailField()).toHaveValue("a@b.co");
  });
});

describe("AuthPanel sign-up through the real AuthContext", () => {
  it.runIf(isCloud)("shows the server message when the invitation code is rejected", async () => {
    server.use(
      http.post("/api/auth/signup", () =>
        HttpResponse.json({ error: "Invalid invitation code" }, { status: 403 }),
      ),
    );

    renderWithProviders(<AuthPanel mode="signup" />, { withAuth: true, initialPath: "/signup" });
    fireEvent.change(screen.getByPlaceholderText("Use the code we gave you"), {
      target: { value: "BADCODE" },
    });
    fireEvent.change(screen.getByPlaceholderText("Jordan Smith"), {
      target: { value: "Jordan Smith" },
    });
    fireEvent.change(emailField(), { target: { value: "a@b.co" } });
    fireEvent.change(passwordField("signup"), { target: { value: "hunter22" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/invalid invitation code/i);
  });

  it.runIf(isCloud)("shows the server message when the email is already registered", async () => {
    server.use(
      http.post("/api/auth/signup", () =>
        HttpResponse.json({ error: "Email already registered" }, { status: 409 }),
      ),
    );

    renderWithProviders(<AuthPanel mode="signup" />, { withAuth: true, initialPath: "/signup" });
    fireEvent.change(screen.getByPlaceholderText("Use the code we gave you"), {
      target: { value: "GOOD123" },
    });
    fireEvent.change(screen.getByPlaceholderText("Jordan Smith"), {
      target: { value: "Jordan Smith" },
    });
    fireEvent.change(emailField(), { target: { value: "taken@b.co" } });
    fireEvent.change(passwordField("signup"), { target: { value: "hunter22" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/already registered/i);
  });
});
