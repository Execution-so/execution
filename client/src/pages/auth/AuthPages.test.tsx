import { describe, expect, it, vi, beforeEach } from "vitest";
import type { ReactElement } from "react";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { Route } from "wouter";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import ForgotPassword from "./ForgotPassword";
import ResetPassword from "./ResetPassword";
import VerifyEmail from "./VerifyEmail";
import AcceptInvitation from "./AcceptInvitation";
import Login from "./Login";
import { BRAND } from "@shared/brand";

// AcceptInvitation reads the signed-in user; the others do not touch auth.
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ user: null, accessToken: null }),
}));

// These pages read their token from window.location.search / the route params,
// not from the memory router, so the real history is what has to carry it.
beforeEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("auth utility pages render inside the editorial shell", () => {
  it("forgot password", () => {
    renderWithProviders(<ForgotPassword />, { initialPath: "/forgot-password" });
    expect(document.querySelector(".editorial")).not.toBeNull();
    expect(screen.getByRole("button", { name: /send/i })).toHaveClass("btn-ink");
  });

  it("forgot password submits to the reset route and shows the confirmation copy", async () => {
    let requestBody: unknown;
    server.use(
      http.post("/api/auth/forgot-password", async ({ request }) => {
        requestBody = await request.json();
        return HttpResponse.json({ success: true });
      }),
    );
    renderWithProviders(<ForgotPassword />, { initialPath: "/forgot-password" });
    fireEvent.change(screen.getByLabelText(/^email$/i), { target: { value: "a@b.co" } });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));
    expect(await screen.findByText(/check your email/i)).toBeInTheDocument();
    expect(requestBody).toEqual({ email: "a@b.co" });
  });

  it("forgot password on a server with no email points at the server log, not an inbox", async () => {
    server.use(
      http.get("/api/auth/signup-options", () =>
        HttpResponse.json({ success: true, data: { invitationRequired: false, emailConfigured: false } }),
      ),
      http.post("/api/auth/forgot-password", () => HttpResponse.json({ success: true })),
    );
    renderWithProviders(<ForgotPassword />, { initialPath: "/forgot-password" });
    fireEvent.change(screen.getByLabelText(/^email$/i), { target: { value: "a@b.co" } });
    fireEvent.click(await screen.findByRole("button", { name: /create reset link/i }));

    expect(await screen.findByText(/reset link is in the server log/i)).toBeInTheDocument();
    expect(screen.queryByText(/check your email/i)).toBeNull();
  });

  // The aside that used to own the only h1 is hidden below 900px, so each page's
  // own visible title carries it instead: exactly one h1 at every width.
  const expectSingleH1 = (ui: ReactElement, path: string, title: RegExp) => {
    const { unmount } = renderWithProviders(ui, { initialPath: path });
    const h1s = screen.getAllByRole("heading", { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0]).toHaveTextContent(title);
    unmount();
  };

  it("forgot password titles itself with an h1", () => {
    expectSingleH1(<ForgotPassword />, "/forgot-password", /forgot password/i);
  });

  it("verify email titles itself with an h1", () => {
    expectSingleH1(
      <VerifyEmail />,
      "/verify-email",
      /verifying your email|email verified|verification failed/i,
    );
  });

  it("accept invitation titles itself with an h1", () => {
    expectSingleH1(
      <AcceptInvitation />,
      "/invitations/t",
      /loading invitation|join |couldn’t open this invitation/i,
    );
  });

  it("sets the document title and canonical on /login", () => {
    renderWithProviders(<Login />, { initialPath: "/login" });
    expect(document.title).toBe(`Log in | ${BRAND.name}`);
    expect(document.head.querySelector('link[rel="canonical"]')).toHaveAttribute(
      "href",
      `${BRAND.url}/login`,
    );
  });

  it("reset password with an expired token shows the error vocabulary", async () => {
    server.use(
      http.post("/api/auth/reset-password", () =>
        HttpResponse.json({ error: "Token expired" }, { status: 400 }),
      ),
    );
    window.history.replaceState(null, "", "/reset-password?token=old");
    renderWithProviders(<ResetPassword />, { initialPath: "/reset-password" });
    fireEvent.change(screen.getByLabelText(/new password/i), { target: { value: "hunter22" } });
    fireEvent.change(screen.getByLabelText(/confirm password/i), { target: { value: "hunter22" } });
    fireEvent.click(screen.getByRole("button", { name: /reset password/i }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Token expired");
    expect(alert).toHaveClass("alert-drift");
  });

  it("reset password submits to the reset route and shows the confirmation copy", async () => {
    let requestBody: unknown;
    server.use(
      http.post("/api/auth/reset-password", async ({ request }) => {
        requestBody = await request.json();
        return HttpResponse.json({ success: true });
      }),
    );
    window.history.replaceState(null, "", "/reset-password?token=good");
    renderWithProviders(<ResetPassword />, { initialPath: "/reset-password" });
    fireEvent.change(screen.getByLabelText(/new password/i), { target: { value: "hunter22" } });
    fireEvent.change(screen.getByLabelText(/confirm password/i), { target: { value: "hunter22" } });
    fireEvent.click(screen.getByRole("button", { name: /reset password/i }));
    expect(await screen.findByText(/password has been updated/i)).toBeInTheDocument();
    expect(requestBody).toEqual({ token: "good", newPassword: "hunter22" });
  });

  it("verify email", async () => {
    server.use(http.post("/api/auth/verify-email", () => HttpResponse.json({ success: true })));
    window.history.replaceState(null, "", "/verify-email?token=t");
    renderWithProviders(<VerifyEmail />, { initialPath: "/verify-email" });
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(await screen.findByText(/email verified/i)).toBeInTheDocument();
  });

  it("accept invitation", async () => {
    server.use(
      http.get("/api/workspaces/invitations/:token", () =>
        HttpResponse.json({ success: true, data: { email: "jo@acme.co", role: "editor", workspaceName: "Acme" } }),
      ),
    );
    renderWithProviders(<AcceptInvitation />, { initialPath: "/invitations/t" });
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /join/i })).toHaveClass("btn-ink");
  });

  it("accept invitation sends the exact token from the URL", async () => {
    // AcceptInvitation reads its token via wouter's useParams(), which only
    // resolves inside a matched Route (App.tsx mounts it at
    // "/invitations/:token"). Rendering the bare component like the other
    // cases in this file leaves the param undefined, so this one wraps it
    // in the same Route to actually exercise the param wiring.
    let seenToken: string | undefined;
    server.use(
      http.get("/api/workspaces/invitations/:token", ({ params }) => {
        seenToken = params.token as string;
        return HttpResponse.json({ success: true, data: { email: "jo@acme.co", role: "editor", workspaceName: "Acme" } });
      }),
    );
    renderWithProviders(<Route path="/invitations/:token" component={AcceptInvitation} />, {
      initialPath: "/invitations/xyz789",
    });
    await screen.findByRole("button", { name: /join/i });
    expect(seenToken).toBe("xyz789");
  });

  it("accept invitation shows the server's error message when the invite is invalid", async () => {
    server.use(
      http.get("/api/workspaces/invitations/:token", () =>
        HttpResponse.json({ success: false, error: "This invitation has expired" }, { status: 410 }),
      ),
    );
    renderWithProviders(<AcceptInvitation />, { initialPath: "/invitations/bad" });
    expect(await screen.findByRole("alert")).toHaveTextContent(/invitation has expired/i);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/couldn’t open this invitation/i);
  });

  // fails_when=a person named a goal's owner joins without being told which goal becomes theirs
  it("accept invitation names the Key Results a goal owner invite hands over", async () => {
    server.use(
      http.get("/api/workspaces/invitations/:token", () =>
        HttpResponse.json({ success: true, data: {
          email: "jo@acme.co",
          role: "editor",
          workspaceName: "Acme",
          goals: ["Cut checkout errors to 1%", "Ship the mobile beta"],
        } }),
      ),
    );
    renderWithProviders(<AcceptInvitation />, { initialPath: "/invitations/t" });
    const goals = await screen.findByTestId("invited-goals");
    expect(goals).toHaveTextContent("When you join, you will own these Key Results. Your workspace role stays separate.");
    expect(Array.from(goals.querySelectorAll("li")).map((li) => li.textContent)).toEqual([
      "Cut checkout errors to 1%",
      "Ship the mobile beta",
    ]);
  });

  it("accept invitation words one handed over Key Result as one", async () => {
    server.use(
      http.get("/api/workspaces/invitations/:token", () =>
        HttpResponse.json({ success: true, data: { email: "jo@acme.co", role: "editor", workspaceName: "Acme", goals: ["Ship the mobile beta"] } }),
      ),
    );
    renderWithProviders(<AcceptInvitation />, { initialPath: "/invitations/t" });
    expect(await screen.findByTestId("invited-goals")).toHaveTextContent(
      "When you join, you will own this Key Result. Your workspace role stays separate.",
    );
  });

  it.each([[undefined], [[]]])("accept invitation says nothing of Key Results on a plain invitation (goals: %j)", async (goals) => {
    server.use(
      http.get("/api/workspaces/invitations/:token", () =>
        HttpResponse.json({ success: true, data: { email: "jo@acme.co", role: "editor", workspaceName: "Acme", goals } }),
      ),
    );
    renderWithProviders(<AcceptInvitation />, { initialPath: "/invitations/t" });
    await screen.findByRole("button", { name: /join/i });
    expect(screen.queryByTestId("invited-goals")).toBeNull();
  });

  it("accept invitation redirects to the dashboard after joining", async ({ onTestFinished }) => {
    server.use(
      http.get("/api/workspaces/invitations/:token", () =>
        HttpResponse.json({ success: true, data: { email: "jo@acme.co", role: "editor", workspaceName: "Acme" } }),
      ),
      http.post("/api/workspaces/invitations/:token/join", () =>
        HttpResponse.json({ success: true, data: { accessToken: "tok", refreshToken: "ref", invitedWorkspaceId: "w1" } }),
      ),
    );
    const location = Object.getOwnPropertyDescriptor(window, "location")!;
    onTestFinished(() => {
      Object.defineProperty(window, "location", location);
      localStorage.clear();
    });
    Object.defineProperty(window, "location", {
      value: { ...window.location, href: "http://localhost/invitations/t" },
      writable: true,
    });
    renderWithProviders(<AcceptInvitation />, { initialPath: "/invitations/t" });
    fireEvent.change(await screen.findByLabelText(/full name/i), {
      target: { value: "Jo Doe" },
    });
    fireEvent.change(screen.getByLabelText(/create password/i), {
      target: { value: "hunter22" },
    });
    fireEvent.click(screen.getByRole("button", { name: /create account and join/i }));
    expect(await screen.findByText(/you are in/i)).toBeInTheDocument();
    // fails_when=the join answer is read off the bare body instead of the { success, data } envelope
    expect(localStorage.getItem("accessToken")).toBe("tok");
    expect(localStorage.getItem("currentWorkspaceId")).toBe("w1");
    await waitFor(() => expect(window.location.href).toBe("/dashboard"), { timeout: 2500 });
  }, 8000);
});

it.each([429, 503, 0])("keeps the email and offers a retry when reset fails (%s)", async status => {
  const handler = vi.fn(() => status ? HttpResponse.json({ success: false }, { status }) : HttpResponse.error());
  server.use(http.post("/api/auth/forgot-password", handler));
  renderWithProviders(<ForgotPassword />, { initialPath: "/forgot-password" });
  fireEvent.change(screen.getByLabelText(/^email$/i), { target: { value: "a@b.co" } });
  fireEvent.click(screen.getByRole("button", { name: /send/i }));
  expect(await screen.findByRole("alert")).toHaveTextContent(status === 429 ? /wait/i : /try again/i);
  expect(handler).toHaveBeenCalledOnce();
  expect(screen.getByLabelText(/^email$/i)).toHaveValue("a@b.co");
  expect(screen.getByRole("button", { name: /send/i })).toBeEnabled();
  expect(screen.queryByText(/check your email/i)).toBeNull();
});
