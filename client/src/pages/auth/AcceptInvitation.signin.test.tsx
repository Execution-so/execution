/**
 * An invitation for an address that already has an account. The link never
 * signs that account in (the server answers /join with 409), so the page asks
 * for a sign in and then accepts as the signed-in account.
 *
 * The real AuthProvider is used on purpose: the accept call is fired by the
 * provider's state changing after login, which a mocked useAuth cannot show.
 * AuthPages.test.tsx covers the page with nobody signed in and no account.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Route } from "wouter";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import AcceptInvitation from "./AcceptInvitation";

const INVITE = { email: "jo@acme.co", role: "editor", workspaceName: "Acme", hasAccount: true };

let joinCalls: number;
let acceptAuth: string[];
let loginBodies: unknown[];

function mount() {
  renderWithProviders(<Route path="/invitations/:token" component={AcceptInvitation} />, {
    initialPath: "/invitations/tok123",
    withAuth: true,
  });
}

beforeEach(() => {
  localStorage.clear();
  joinCalls = 0;
  acceptAuth = [];
  loginBodies = [];
  // The page leaves for /dashboard two seconds after it accepts.
  Object.defineProperty(window, "location", {
    value: { ...window.location, href: "http://localhost/invitations/tok123" },
    writable: true,
  });
  server.use(
    http.get("/api/workspaces/invitations/:token", () => HttpResponse.json({ success: true, data: INVITE })),
    http.post("/api/workspaces/invitations/:token/join", () => {
      joinCalls += 1;
      return HttpResponse.json({ success: false, error: "This email already has an account." }, { status: 409 });
    }),
    http.post("/api/workspaces/invitations/:token/accept", ({ request }) => {
      acceptAuth.push(request.headers.get("authorization") ?? "");
      return HttpResponse.json({ success: true, data: { workspaceId: "w-invited" } });
    }),
  );
});

describe("accept invitation, for an address that already has an account", () => {
  it("asks for a sign in and offers no way to create an account", async () => {
    mount();

    expect(await screen.findByRole("button", { name: "Sign in and join" })).toHaveClass("btn-ink");
    expect(screen.getByLabelText("Password")).toHaveAttribute("autocomplete", "current-password");
    expect(screen.getByText(/already has an account/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/full name/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /create account/i })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to sign in" })).toHaveAttribute("href", "/login");
    expect(screen.queryByTestId("invited-goals")).not.toBeInTheDocument();
  });

  // fails_when=someone with an account, named the owner of a Key Result, signs in without being told which one
  it("shows the Key Results a goal owner invite names, above the sign in step", async () => {
    server.use(
      http.get("/api/workspaces/invitations/:token", () =>
        HttpResponse.json({ success: true, data: { ...INVITE, goals: ["Reach 100 paying customers"] } }),
      ),
    );
    mount();

    await screen.findByRole("button", { name: "Sign in and join" });
    expect(screen.getByTestId("invited-goals")).toHaveTextContent("Reach 100 paying customers");
  });

  it("signs in with the invited address, then accepts as that account, and never calls join", async () => {
    server.use(
      http.post("/api/auth/login", async ({ request }) => {
        loginBodies.push(await request.json());
        return HttpResponse.json({ success: true, data: {
          accessToken: "tok-jo",
          refreshToken: "ref-jo",
          user: { id: "u-jo", email: "jo@acme.co", fullName: "Jo" },
          workspaces: [],
        } });
      }),
    );
    mount();

    fireEvent.change(await screen.findByLabelText("Password"), { target: { value: "jo's password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in and join" }));

    expect(await screen.findByRole("heading", { level: 1, name: "You are in" })).toBeInTheDocument();
    expect(loginBodies).toEqual([{ email: "jo@acme.co", password: "jo's password" }]);
    expect(acceptAuth).toEqual(["Bearer tok-jo"]);
    expect(joinCalls).toBe(0);
    expect(localStorage.getItem("currentWorkspaceId")).toBe("w-invited");
  });

  it("a wrong password stays on the form with the sign in page's wording, and accepts nothing", async () => {
    server.use(
      http.post("/api/auth/login", () =>
        HttpResponse.json({ error: "Invalid email or password" }, { status: 401 }),
      ),
    );
    mount();

    fireEvent.change(await screen.findByLabelText("Password"), { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in and join" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Email or password is wrong.");
    await waitFor(() => expect(screen.getByRole("button", { name: "Sign in and join" })).toBeEnabled());
    expect(acceptAuth).toEqual([]);
    expect(joinCalls).toBe(0);
  });
});
