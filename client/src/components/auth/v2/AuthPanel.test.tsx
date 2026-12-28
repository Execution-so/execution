import { isCloud } from "@/test/test-utils";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { screen, fireEvent, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "@/test/test-utils";
import { AuthPanel } from "./AuthPanel";

const login = vi.fn();
const signup = vi.fn();
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ login, signup }) }));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

beforeEach(() => {
  login.mockReset();
  signup.mockReset();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({ success: true, data: { workspaces: [{ onboardingCompleted: true }] } }),
  });
  Object.defineProperty(window, "location", {
    value: { ...window.location, href: "http://localhost/login", pathname: "/login", search: "" },
    writable: true,
  });
});

// The fields are queried by placeholder, not by label: today's FieldLabel
// renders a <label> with no htmlFor next to (not around) the input, so
// getByLabelText cannot resolve it. The restyle adds the htmlFor/id pair and
// the label association gets its own test below.
const emailField = () => screen.getByPlaceholderText("you@company.com");
const passwordField = (mode: "signin" | "signup") =>
  screen.getByPlaceholderText(mode === "signin" ? "Enter your password" : "Create a password");

describe("AuthPanel sign-in", () => {
  it("submits email + password, then routes to the dashboard", async () => {
    login.mockResolvedValue(undefined);
    renderWithProviders(<AuthPanel mode="signin" />, { initialPath: "/login" });
    fireEvent.change(emailField(), { target: { value: "a@b.co" } });
    fireEvent.change(passwordField("signin"), { target: { value: "hunter22" } });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
    await waitFor(() => expect(login).toHaveBeenCalledWith("a@b.co", "hunter22"));
  });

  it("shows the server message on failure and re-enables the form", async () => {
    login.mockRejectedValue(new Error("Email or password is wrong."));
    renderWithProviders(<AuthPanel mode="signin" />, { initialPath: "/login" });
    fireEvent.change(emailField(), { target: { value: "a@b.co" } });
    fireEvent.change(passwordField("signin"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
    expect(await screen.findByText("Email or password is wrong.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign in/i })).not.toBeDisabled();
  });

  it("rewrites the 401 body into the design's voice", async () => {
    login.mockRejectedValue(new Error("Invalid email or password"));
    renderWithProviders(<AuthPanel mode="signin" />, { initialPath: "/login" });
    fireEvent.change(emailField(), { target: { value: "a@b.co" } });
    fireEvent.change(passwordField("signin"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Email or password is wrong.");
  });

  it("rewrites a rate-limit body without promising a window", async () => {
    login.mockRejectedValue(new Error("Too many login attempts. Try again in 15 minutes."));
    renderWithProviders(<AuthPanel mode="signin" />, { initialPath: "/login" });
    fireEvent.change(emailField(), { target: { value: "a@b.co" } });
    fireEvent.change(passwordField("signin"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many tries. Try again later.");
  });

  it("Google and GitHub buttons go to the OAuth start URLs", () => {
    renderWithProviders(<AuthPanel mode="signin" />, { initialPath: "/login" });
    fireEvent.click(screen.getByRole("button", { name: /continue with google/i }));
    expect(window.location.href).toBe("/api/auth/google");
    fireEvent.click(screen.getByRole("button", { name: /continue with github/i }));
    expect(window.location.href).toBe("/api/auth/github");
  });

  it.runIf(isCloud)("links Request access to /waitlist", () => {
    renderWithProviders(<AuthPanel mode="signin" />, { initialPath: "/login" });
    const main = within(screen.getByRole("main"));
    expect(main.getByRole("link", { name: /request access/i })).toHaveAttribute("href", "/waitlist");
  });

  it.runIf(isCloud)("Cloud labels the sample goal and Slack conversation", () => {
    renderWithProviders(<AuthPanel mode="signup" />, { initialPath: "/signup" });
    expect(screen.getByText("SLACK · #PRODUCT")).toBeInTheDocument();
    expect(screen.getByText("Example · Signup goal")).toBeInTheDocument();
  });

  it("the visible right-column title is the page h1, and it is the only one", () => {
    renderWithProviders(<AuthPanel mode="signin" />, { initialPath: "/login" });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/sign in to/i);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("labels are wired to their fields", () => {
    renderWithProviders(<AuthPanel mode="signin" />, { initialPath: "/login" });
    expect(screen.getByLabelText(/work email/i)).toBe(emailField());
    expect(screen.getByLabelText(/^password/i)).toBe(passwordField("signin"));
  });

  it("holds the page behind a covering surface after sign-in", async () => {
    login.mockResolvedValue(undefined);
    renderWithProviders(<AuthPanel mode="signin" />, { initialPath: "/login" });
    fireEvent.change(emailField(), { target: { value: "a@b.co" } });
    fireEvent.change(passwordField("signin"), { target: { value: "hunter22" } });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
    await waitFor(() => {
      expect(document.querySelector('div[aria-busy="true"]')).not.toBeNull();
    });
  });

  it("pressing Enter in the password field submits the sign-in form", async () => {
    login.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderWithProviders(<AuthPanel mode="signin" />, { initialPath: "/login" });
    await user.type(emailField(), "a@b.co");
    await user.type(passwordField("signin"), "hunter22{Enter}");
    await waitFor(() => expect(login).toHaveBeenCalledWith("a@b.co", "hunter22"));
  });
});

describe("AuthPanel sign-up", () => {
  it.runIf(isCloud)("refuses without the terms checkbox", async () => {
    renderWithProviders(<AuthPanel mode="signup" />, { initialPath: "/signup" });
    // jsdom runs constraint validation on a submit click, so the required
    // fields have to be filled or no submit event reaches handleSubmit.
    fireEvent.change(screen.getByPlaceholderText("Use the code we gave you"), {
      target: { value: "ABC123" },
    });
    fireEvent.change(screen.getByPlaceholderText("Jordan Smith"), {
      target: { value: "Jordan Smith" },
    });
    fireEvent.change(emailField(), { target: { value: "a@b.co" } });
    fireEvent.change(passwordField("signup"), { target: { value: "hunter22" } });
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    expect(await screen.findByText(/accept the terms/i)).toBeInTheDocument();
    expect(signup).not.toHaveBeenCalled();
  });

  it("the visible right-column title is the page h1", () => {
    renderWithProviders(<AuthPanel mode="signup" />, { initialPath: "/signup" });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/create your account/i);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it.runIf(isCloud)("clicking the Terms link does not toggle the checkbox", () => {
    renderWithProviders(<AuthPanel mode="signup" />, { initialPath: "/signup" });
    const checkbox = screen.getByRole("checkbox");
    const form = checkbox.closest("form")!;
    expect(checkbox).not.toBeChecked();
    fireEvent.click(within(form).getByRole("link", { name: "Terms" }));
    expect(checkbox).not.toBeChecked();
  });

  it.runIf(isCloud)("the Terms and Privacy links sit outside the checkbox's label, so a mis-aimed click can't lose the form", () => {
    renderWithProviders(<AuthPanel mode="signup" />, { initialPath: "/signup" });
    const checkbox = screen.getByRole("checkbox");
    const form = checkbox.closest("form")!;
    const label = form.querySelector(`label[for="${checkbox.id}"]`)!;
    const termsLink = within(form).getByRole("link", { name: "Terms" });
    const privacyLink = within(form).getByRole("link", { name: "Privacy Policy" });
    expect(label.contains(termsLink)).toBe(false);
    expect(label.contains(privacyLink)).toBe(false);
  });

  it("carries the invitation code into the Google URL", () => {
    renderWithProviders(<AuthPanel mode="signup" />, { initialPath: "/signup" });
    fireEvent.change(screen.getByPlaceholderText("Use the code we gave you"), {
      target: { value: "ABC 123" },
    });
    fireEvent.click(screen.getByRole("button", { name: /continue with google/i }));
    expect(window.location.href).toBe("/api/auth/google?invitation_code=ABC%20123");
  });

  // fails_when=a self-hosted install or Cloud with OPEN_SIGNUP=true still shows or demands the invitation code
  it("drops the invitation code when the server does not require one", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, data: { invitationRequired: false } }),
    });
    renderWithProviders(<AuthPanel mode="signup" />, { initialPath: "/signup" });
    await waitFor(() =>
      expect(screen.queryByPlaceholderText("Use the code we gave you")).not.toBeInTheDocument(),
    );
    expect(within(screen.getByRole("main")).queryByText(/no code yet/i)).not.toBeInTheDocument();
    expect(within(screen.getByRole("main")).queryByRole("link", { name: /request access/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /continue with github/i }));
    expect(window.location.href).toBe("/api/auth/github");
    fireEvent.click(screen.getByRole("button", { name: /continue with google/i }));
    expect(window.location.href).toBe("/api/auth/google");
  });

  // fails_when=Cloud with OPEN_SIGNUP=true cannot submit email signup without an invitation code or skips Terms
  it.runIf(isCloud)("submits email signup without an invitation code on Cloud when open, still requiring Terms", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, data: { invitationRequired: false, signupOpen: true } }),
    });
    renderWithProviders(<AuthPanel mode="signup" />, { initialPath: "/signup" });
    await waitFor(() =>
      expect(screen.queryByPlaceholderText("Use the code we gave you")).not.toBeInTheDocument(),
    );
    fireEvent.change(screen.getByPlaceholderText("Jordan Smith"), { target: { value: "Jordan Smith" } });
    fireEvent.change(emailField(), { target: { value: "a@b.co" } });
    fireEvent.change(passwordField("signup"), { target: { value: "hunter22" } });
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    expect(await screen.findByText(/accept the terms/i)).toBeInTheDocument();
    expect(signup).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    await waitFor(() =>
      expect(signup).toHaveBeenCalledWith({
        email: "a@b.co",
        password: "hunter22",
        fullName: "Jordan Smith",
        invitationCode: "",
      }),
    );
  });

  it("asks for the invitation code before OAuth when it is empty", async () => {
    renderWithProviders(<AuthPanel mode="signup" />, { initialPath: "/signup" });
    fireEvent.click(screen.getByRole("button", { name: /continue with github/i }));
    expect(await screen.findByText(/invitation code before continuing/i)).toBeInTheDocument();
  });

  // The field carries HTML's required attribute, mirroring the server's own
  // "Invitation code is required" validation (signupSchema in server/routes/auth.ts):
  // an empty code never reaches handleSubmit at all.
  it.runIf(isCloud)("will not submit without an invitation code", async () => {
    renderWithProviders(<AuthPanel mode="signup" />, { initialPath: "/signup" });
    fireEvent.change(screen.getByPlaceholderText("Jordan Smith"), {
      target: { value: "Jordan Smith" },
    });
    fireEvent.change(emailField(), { target: { value: "a@b.co" } });
    fireEvent.change(passwordField("signup"), { target: { value: "hunter22" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    expect(signup).not.toHaveBeenCalled();
  });

  it("signup labels are wired to their fields", () => {
    renderWithProviders(<AuthPanel mode="signup" />, { initialPath: "/signup" });
    expect(screen.getByLabelText(/invitation code/i)).toBe(
      screen.getByPlaceholderText("Use the code we gave you"),
    );
    expect(screen.getByLabelText(/full name/i)).toBe(screen.getByPlaceholderText("Jordan Smith"));
    expect(screen.getByLabelText(/work email/i)).toBe(emailField());
    expect(screen.getByLabelText(/^password/i)).toBe(passwordField("signup"));
  });
});
