import { describe, expect, it, vi, beforeEach } from "vitest";
import { screen, fireEvent, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/test-utils";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { AuthPanel } from "./AuthPanel";

// The public copy ships the .public seam files under the paid names: no marketing site.
vi.mock("@/edition", () => import("@/edition.public"));
vi.mock("@/edition-shell", () => import("@/edition-shell.public"));
const signup = vi.fn();
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ login: vi.fn(), signup }) }));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
// What GET /api/auth/providers answers; each test can replace it. Undefined is
// a server that does not say (an older one answers 404 there).
const providers = vi.fn();
// What GET /api/auth/signup-options answers. A self-hosted server asks for no
// invitation code; `signupOpen` is left out unless a test sets it.
const options = vi.fn();
vi.stubGlobal(
  "fetch",
  // MSW (started in the test setup) hands its own Request through to this stub.
  vi.fn(async (input: string | Request) => ({
    ok: true,
    json: async () => ({
      success: true,
      data: (typeof input === "string" ? input : input.url).endsWith("/providers") ? providers() : options(),
    }),
  })),
);

beforeEach(() => {
  signup.mockReset().mockResolvedValue(undefined);
  providers.mockReset();
  options.mockReset().mockReturnValue({ invitationRequired: false });
});

const google = () => screen.queryByRole("button", { name: /continue with google/i });
const github = () => screen.queryByRole("button", { name: /continue with github/i });

// fails_when=the free edition links to the waitlist or demands Terms that do not exist
describe("AuthPanel, free edition", () => {
  it("sign-in points new users at signup, not the waitlist", () => {
    renderWithProviders(<AuthPanel mode="signin" />, { initialPath: "/login" });
    const main = within(screen.getByRole("main"));
    expect(main.queryByRole("link", { name: /request access/i })).toBeNull();
    expect(main.getByRole("link", { name: /create an account/i })).toHaveAttribute("href", "/signup");
  });

  it("sign in goes on to sign up on a server with no account yet", async () => {
    options.mockReturnValue({ invitationRequired: false, signupOpen: true, noAccountYet: true });
    const { hook, history } = memoryLocation({ path: "/login", record: true });
    renderWithProviders(<Router hook={hook}><AuthPanel mode="signin" /></Router>);
    await waitFor(() => expect(history.at(-1)).toBe("/signup"));
  });

  it("sign in stays put once the server has an account", async () => {
    options.mockReturnValue({ invitationRequired: false, signupOpen: false, noAccountYet: false });
    const { hook, history } = memoryLocation({ path: "/login", record: true });
    renderWithProviders(<Router hook={hook}><AuthPanel mode="signin" /></Router>);
    await waitFor(() => expect(options).toHaveBeenCalled());
    expect(history).toEqual(["/login"]);
  });

  it("signup has no Terms checkbox and submits without one", async () => {
    renderWithProviders(<AuthPanel mode="signup" />, { initialPath: "/signup" });
    expect(screen.queryByRole("checkbox")).toBeNull();
    await waitFor(() => expect(screen.queryByPlaceholderText("Use the code we gave you")).toBeNull());
    fireEvent.change(screen.getByPlaceholderText("Jordan Smith"), { target: { value: "Jordan Smith" } });
    fireEvent.change(screen.getByPlaceholderText("you@company.com"), { target: { value: "a@b.co" } });
    fireEvent.change(screen.getByPlaceholderText("Create a password"), { target: { value: "hunter22" } });
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    await waitFor(() => expect(signup).toHaveBeenCalled());
  });
});

// fails_when=a self-hosted server's sign up page shows a Slack sample line or
// promises a drift report, neither of which its edition has
describe("AuthPanel side, free edition", () => {
  it("names no Slack and no drift report", () => {
    renderWithProviders(<AuthPanel mode="signup" />, { initialPath: "/signup" });
    expect(screen.queryByText(/SLACK/)).toBeNull();
    expect(screen.queryByText(/drift report/i)).toBeNull();
    expect(screen.getByText("Follow a goal from task to result.")).toBeInTheDocument();
    expect(screen.getByText("LAST CHECK-IN")).toBeInTheDocument();
  });
});

// fails_when=the login page offers a sign in the server cannot complete (it answers a raw 500)
describe("AuthPanel, sign in providers", () => {
  it("offers neither Google nor GitHub, and no divider, on a server set up for neither", async () => {
    providers.mockReturnValue({ google: false, github: false });
    renderWithProviders(<AuthPanel mode="signin" />, { initialPath: "/login" });
    await waitFor(() => expect(google()).toBeNull());
    expect(github()).toBeNull();
    expect(screen.queryByText("or")).toBeNull();
    expect(screen.getByPlaceholderText("you@company.com")).toBeInTheDocument();
  });

  it("offers only the provider the server is set up for", async () => {
    providers.mockReturnValue({ google: false, github: true });
    renderWithProviders(<AuthPanel mode="signup" />, { initialPath: "/signup" });
    await waitFor(() => expect(google()).toBeNull());
    expect(github()).toBeInTheDocument();
    expect(screen.getByText("or")).toBeInTheDocument();
  });

  it("keeps both when the server does not say, as an older server would not", async () => {
    renderWithProviders(<AuthPanel mode="signin" />, { initialPath: "/login" });
    // Asked, and the answer has had time to render.
    await waitFor(() => expect(providers).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(google()).toBeInTheDocument();
    expect(github()).toBeInTheDocument();
  });
});

// A self-hosted server closes sign up after its first account (spec R9).
// fails_when=that server still shows a sign up form, which it then refuses
describe("AuthPanel, sign up closed", () => {
  const closed = { invitationRequired: false, signupOpen: false };

  it("the sign up page has no form: it says why and points at sign in", async () => {
    options.mockReturnValue(closed);
    providers.mockReturnValue({ google: true, github: true });
    renderWithProviders(<AuthPanel mode="signup" />, { initialPath: "/signup" });

    expect(await screen.findByRole("heading", { level: 1, name: "Sign up is closed" })).toBeInTheDocument();
    const main = within(screen.getByRole("main"));
    expect(main.getByText(/ask someone on the team for an invite link/i)).toBeInTheDocument();
    expect(main.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
    expect(screen.queryByPlaceholderText("you@company.com")).toBeNull();
    expect(screen.queryByRole("button", { name: /create account/i })).toBeNull();
    expect(google()).toBeNull();
    expect(github()).toBeNull();
  });

  it("the sign in page stops offering an account, and signing in is untouched", async () => {
    options.mockReturnValue(closed);
    renderWithProviders(<AuthPanel mode="signin" />, { initialPath: "/login" });
    const main = within(screen.getByRole("main"));

    expect(await main.findByText(/ask someone on the team for an invite link/i)).toBeInTheDocument();
    expect(main.queryByRole("link", { name: /create an account/i })).toBeNull();
    expect(screen.getByPlaceholderText("you@company.com")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Enter your password")).toBeInTheDocument();
  });

  it.each([
    ["says it is open", { invitationRequired: false, signupOpen: true }],
    ["does not say, as an older server would not", { invitationRequired: false }],
  ])("keeps the form when the server %s", async (_case, answer) => {
    options.mockReturnValue(answer);
    renderWithProviders(<AuthPanel mode="signup" />, { initialPath: "/signup" });
    await waitFor(() => expect(options).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByRole("heading", { level: 1, name: "Create your account" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /create account/i })).toBeInTheDocument();
  });

  // Google and GitHub send a refused new person back to /signup with the reason.
  it("clears ?error=signup_closed from the address", async () => {
    options.mockReturnValue(closed);
    window.history.replaceState(null, "", "/signup?error=signup_closed");
    renderWithProviders(<AuthPanel mode="signup" />, { initialPath: "/signup" });
    expect(await screen.findByRole("heading", { level: 1, name: "Sign up is closed" })).toBeInTheDocument();
    expect(window.location.search).toBe("");
    window.history.replaceState(null, "", "/");
  });
});
