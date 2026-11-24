import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { GithubAppStatus } from "@shared/github-app";

import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { integrationsCopy } from "@/lib/copy/integrations";
import { GithubAppSetup } from "./GithubAppSetup";

const copy = integrationsCopy.githubApp;

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ currentWorkspace: { id: "ws-1" } }),
}));

const statusOf = (over: Partial<GithubAppStatus> = {}): GithubAppStatus => ({
  configured: false,
  canRegister: true,
  appUrl: window.location.origin,
  ...over,
});

const FORM = { action: "https://github.com/settings/apps/new?state=signed.state", manifest: '{"name":"Execution.so Acme 1a2b"}' };

/** What the server was asked, and with whose token. */
let starts: { body: unknown; authorization: string | null }[];
/** What GitHub was sent: the form's address and its fields. */
let posted: { action: string; method: string; fields: Record<string, string> }[];

function answer(status = 200, data: unknown = FORM) {
  server.use(
    http.post("*/api/workspaces/ws-1/github/app/manifest", async ({ request }) => {
      starts.push({ body: await request.json(), authorization: request.headers.get("authorization") });
      return status === 200
        ? HttpResponse.json({ success: true, data })
        : HttpResponse.json({ success: false, error: "no" }, { status });
    }),
  );
}

const organization = () => screen.getByLabelText(copy.organization);
const create = () => userEvent.click(screen.getByRole("button", { name: copy.create }));

beforeEach(() => {
  starts = [];
  posted = [];
  localStorage.setItem("accessToken", "token-1");
  // jsdom follows no form. What counts is the form the browser would post.
  vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(function (this: HTMLFormElement) {
    posted.push({
      action: this.action,
      method: this.method,
      fields: Object.fromEntries(
        Array.from(this.elements).map((el) => [(el as HTMLInputElement).name, (el as HTMLInputElement).value]),
      ),
    });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  document.querySelectorAll("body > form").forEach((form) => form.remove());
});

describe("GithubAppSetup", () => {
  // fails_when=the button asks the server for the form and then posts it nowhere, or posts it with the wrong field
  it("posts the app's description to GitHub, and nothing else, then waits for the browser to leave", async () => {
    answer();
    renderWithProviders(<GithubAppSetup status={statusOf()} returnTo="/integrations" />);
    await create();

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toEqual({ action: FORM.action, method: "post", fields: { manifest: FORM.manifest } });
    // No organization typed: none is sent, and the app goes under the admin's own account.
    expect(starts).toEqual([{ body: { returnTo: "/integrations" }, authorization: "Bearer token-1" }]);
    expect(screen.getByRole("button", { name: copy.creating })).toBeDisabled();
  });

  it("sends the organization that was typed, without the spaces around it", async () => {
    answer();
    renderWithProviders(<GithubAppSetup status={statusOf()} returnTo="/onboarding/goals" />);
    await userEvent.type(organization(), "  my-org ");
    await create();
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(starts[0].body).toEqual({ organization: "my-org", returnTo: "/onboarding/goals" });
  });

  it.each(["my org", "acme/rockets", "-lead", "trail-", "two--hyphens", "a".repeat(40)])(
    "points at an organization name GitHub would not have, and asks the server nothing (%s)",
    async (name) => {
      answer();
      renderWithProviders(<GithubAppSetup status={statusOf()} returnTo="/integrations" />);
      await userEvent.type(organization(), name);
      await create();
      expect(await screen.findByRole("alert")).toHaveTextContent(copy.badOrganization);
      expect(organization()).toHaveAttribute("aria-invalid", "true");
      expect(starts).toEqual([]);
      expect(posted).toEqual([]);
    },
  );

  it.each([
    [400, copy.badOrganization],
    [409, copy.signInAgain],
    [403, copy.failed],
    [500, copy.failed],
  ])("says why when the server answers %i, and can be tried again", async (status, message) => {
    answer(status);
    renderWithProviders(<GithubAppSetup status={statusOf()} returnTo="/integrations" />);
    await create();
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(posted).toEqual([]);
    expect(screen.getByRole("button", { name: copy.create })).toBeEnabled();
  });

  // fails_when=a tampered or mistaken answer sends the app's description to another site
  it.each(["https://github.com.evil.example/settings/apps/new", "http://github.com/settings/apps/new", "/settings/apps/new"])(
    "posts to GitHub only: %s is refused",
    async (action) => {
      answer(200, { ...FORM, action });
      renderWithProviders(<GithubAppSetup status={statusOf()} returnTo="/integrations" />);
      await create();
      expect(await screen.findByRole("alert")).toHaveTextContent(copy.failed);
      expect(posted).toEqual([]);
    },
  );

  // GitHub sends the browser back to APP_URL. From another address it would
  // arrive signed out, with the app made and its key kept nowhere.
  it.each(["https://okrs.example.com", "not an address"])(
    "opened at another address than the server's own (%s), says so and offers no button",
    (appUrl) => {
      renderWithProviders(<GithubAppSetup status={statusOf({ appUrl })} returnTo="/integrations" />);
      expect(screen.getByRole("alert")).toHaveTextContent(copy.elsewhere(appUrl));
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
      expect(screen.queryByLabelText(copy.organization)).not.toBeInTheDocument();
    },
  );

  it("waits while something has to come first, and says what", () => {
    renderWithProviders(
      <GithubAppSetup status={statusOf()} returnTo="/onboarding/goals" waitFor="Save your Key Results first." />,
    );
    expect(screen.getByText("Save your Key Results first.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: copy.create })).toBeDisabled();
    // A field with nothing to do yet reads as the next thing to fill in.
    expect(screen.queryByLabelText(copy.organization)).not.toBeInTheDocument();
    expect(screen.queryByText(copy.organizationHint)).not.toBeInTheDocument();
  });

  it("shows the failure GitHub came back with, until the next try says otherwise", async () => {
    answer(500);
    renderWithProviders(
      <GithubAppSetup status={statusOf()} returnTo="/integrations" returnError="It did not work last time." />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("It did not work last time.");
    await create();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(copy.failed));
  });

  it("labels the one field, and explains it", () => {
    renderWithProviders(<GithubAppSetup status={statusOf()} returnTo="/integrations" />);
    expect(organization()).toHaveAccessibleDescription(copy.organizationHint);
    expect(screen.getByText(copy.text)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
