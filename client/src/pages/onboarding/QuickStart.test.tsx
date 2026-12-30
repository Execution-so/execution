import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { http, HttpResponse } from "msw";
import type { GithubAppStatus } from "@shared/github-app";
import type { PullRequestList } from "@shared/github-pull-requests";

import { server } from "@/test/msw-server";
import { onboardingCopy } from "@/lib/copy/onboarding";
import { integrationsCopy } from "@/lib/copy/integrations";
import QuickStart, { toKeyResults } from "./QuickStart";

const wsId = "ws-test-1";
const copy = onboardingCopy.quickStart;
const appCopy = integrationsCopy.githubApp;

const auth = vi.hoisted(() => ({
  user: { id: "u-1" } as { id: string } | null,
  role: "owner",
  refreshUser: vi.fn(async () => {}),
}));
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    user: auth.user,
    isLoading: false,
    currentWorkspace: { id: "ws-test-1", name: "Northwind", role: auth.role },
    refreshUser: auth.refreshUser,
  }),
}));

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const listOf = (over: Partial<PullRequestList> = {}): PullRequestList => ({
  connected: false,
  appConfigured: true,
  aiConfigured: false,
  canSort: true,
  windowDays: 30,
  pullRequests: [],
  total: 0,
  keyResults: [],
  ...over,
});

const SAVED = [
  { id: "kr-1", title: "Weekly active teams", planId: "plan-1", planName: "Next 90 days" },
  { id: "kr-2", title: "Ship the importer", planId: "plan-1", planName: "Next 90 days" },
];

/** What the server is holding. Saving puts the Key Results in it, as the real one does. */
let stored: PullRequestList;
let posts: { body: unknown; workspace: string | null; authorization: string | null }[];
let returnTos: (string | null)[];
/** Whether this person may create the server's GitHub App, and how often the page asked. */
let app: GithubAppStatus;
let appAsked: number;
let appStarts: unknown[];
/** Goal owner invitations asked for, and what the server says to the next one. */
let invites: unknown[];
let inviteAnswer: () => Response;

function serve(list: PullRequestList, saveStatus = 200) {
  stored = list;
  server.use(
    http.post(`*/api/workspaces/${wsId}/members/invite`, async ({ request }) => {
      invites.push(await request.json());
      return inviteAnswer();
    }),
    http.get(`*/api/workspaces/${wsId}/github/app`, () => {
      appAsked++;
      return HttpResponse.json({ success: true, data: app });
    }),
    http.post(`*/api/workspaces/${wsId}/github/app/manifest`, async ({ request }) => {
      appStarts.push(await request.json());
      return HttpResponse.json({
        success: true,
        data: { action: "https://github.com/settings/apps/new?state=s", manifest: "{}" },
      });
    }),
    http.get(`*/api/workspaces/${wsId}/github/pull-requests`, () =>
      HttpResponse.json({ success: true, data: stored }),
    ),
    http.post(`*/api/workspaces/${wsId}/github/pull-requests/sync`, () =>
      HttpResponse.json({ success: true, data: { status: "fresh" } }),
    ),
    http.post("*/api/onboarding/quick-start", async ({ request }) => {
      posts.push({
        body: await request.json(),
        workspace: request.headers.get("x-workspace-id"),
        authorization: request.headers.get("authorization"),
      });
      if (saveStatus !== 200) return HttpResponse.json({ error: "no" }, { status: saveStatus });
      stored = { ...stored, keyResults: SAVED };
      return HttpResponse.json({ success: true, data: { planId: "plan-1" } });
    }),
    http.get(`*/api/workspaces/${wsId}/github/install-url`, ({ request }) => {
      returnTos.push(new URL(request.url).searchParams.get("returnTo"));
      // A hash, because jsdom can follow nothing else.
      return HttpResponse.json({ success: true, data: { url: "#to-github" } });
    }),
  );
}

/** Renders the page and hands back every address the app moved to. */
function show() {
  const { hook, history } = memoryLocation({ path: "/onboarding/goals", record: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Router hook={hook}>
        <QuickStart />
      </Router>
    </QueryClientProvider>,
  );
  return history;
}

const row = (n: number) => screen.getByRole("group", { name: copy.keyResults.title(n) });
const field = (n: number, label: string) => within(row(n)).getByLabelText(label);
const fill = (n: number, label: string, text: string) => userEvent.type(field(n, label), text);
const save = () => userEvent.click(screen.getByRole("button", { name: copy.keyResults.save }));

beforeEach(() => {
  posts = [];
  returnTos = [];
  app = { configured: false, canRegister: false, appUrl: window.location.origin };
  appAsked = 0;
  appStarts = [];
  invites = [];
  inviteAnswer = () => HttpResponse.json({ success: true, data: { invitation: { id: "inv-1" } } }, { status: 201 });
  toast.success.mockClear();
  auth.user = { id: "u-1" };
  auth.role = "owner";
  auth.refreshUser.mockClear();
  localStorage.setItem("accessToken", "token-1");
  window.history.replaceState(null, "", "/onboarding/goals");
});

describe("QuickStart", () => {
  it("opens on the form, with GitHub waiting for it and the way back to the interview", async () => {
    serve(listOf());
    show();
    expect(await screen.findByRole("heading", { level: 1, name: copy.title })).toBeInTheDocument();
    for (const n of [1, 2, 3]) expect(await screen.findByRole("group", { name: copy.keyResults.title(n) })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: copy.github.connect })).toBeDisabled();
    expect(screen.getByText(copy.github.afterKeyResults)).toBeInTheDocument();
    expect(screen.getByText(copy.pullRequests.waiting)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: copy.back })).toHaveAttribute("href", "/onboarding?interview=1");
  });

  it.each([
    [true, copy.interview],
    [false, copy.sampleData],
  ])("on a self-hosted server, where it opens first, the other way in fits the AI key (key: %s)", async (aiConfigured, label) => {
    serve(listOf());
    server.use(
      http.get("*/api/onboarding/config", () =>
        HttpResponse.json({
          success: true,
          data: { connectReadingEnabled: false, composioConnectEnabled: false, signalEngineEnabled: false, sampleDataAvailable: true, aiConfigured },
        }),
      ),
    );
    show();
    expect(await screen.findByRole("link", { name: label })).toHaveAttribute("href", "/onboarding?interview=1");
    expect(screen.queryByRole("link", { name: copy.back })).toBeNull();
  });

  it("saves the rows that were written, as numbers, then shows the plan and opens GitHub", async () => {
    serve(listOf());
    show();
    await screen.findByRole("group", { name: copy.keyResults.title(1) });
    await fill(1, copy.keyResults.title(1), "  Weekly active teams ");
    await fill(1, copy.keyResults.from, "40");
    await fill(1, copy.keyResults.to, "120.5");
    await fill(1, copy.keyResults.unit, "teams");
    await fill(2, copy.keyResults.title(2), "Ship the importer");
    await save();

    expect(await screen.findByText(copy.keyResults.saved(2, "Next 90 days"))).toBeInTheDocument();
    expect(posts).toEqual([
      {
        body: {
          keyResults: [
            { title: "Weekly active teams", from: 40, to: 120.5, unit: "teams" },
            { title: "Ship the importer" },
          ],
        },
        workspace: wsId,
        authorization: "Bearer token-1",
      },
    ]);
    // Saving ends onboarding on the server: the session has to hear about it.
    expect(auth.refreshUser).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: copy.keyResults.openPlan })).toHaveAttribute("href", "/plans/plan-1");
    expect(screen.queryByRole("button", { name: copy.keyResults.save })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: copy.github.connect })).toBeEnabled();
    expect(screen.getByRole("link", { name: copy.finish })).toHaveAttribute("href", "/dashboard");
  });

  it("points at each row that is wrong, moves to the first one, and sends nothing", async () => {
    serve(listOf());
    show();
    await screen.findByRole("group", { name: copy.keyResults.title(1) });
    await fill(1, copy.keyResults.title(1), "Churn");
    await fill(1, copy.keyResults.from, "5");
    await fill(2, copy.keyResults.to, "12");
    await fill(3, copy.keyResults.title(3), "Revenue");
    await fill(3, copy.keyResults.to, "1,5");
    await save();

    const errors = copy.keyResults.errors;
    expect(await within(row(1)).findByRole("alert")).toHaveTextContent(errors.needTo);
    expect(within(row(2)).getByRole("alert")).toHaveTextContent(errors.needTitle);
    expect(within(row(3)).getByRole("alert")).toHaveTextContent(errors.needNumber);
    expect(field(1, copy.keyResults.to)).toHaveFocus();
    expect(field(1, copy.keyResults.to)).toHaveAttribute("aria-invalid", "true");
    expect(field(1, copy.keyResults.from)).toHaveAttribute("aria-invalid", "false");
    expect(posts).toEqual([]);
  });

  it("asks for at least one Key Result, and for more than one character", async () => {
    serve(listOf());
    show();
    await screen.findByRole("group", { name: copy.keyResults.title(1) });
    await save();
    expect(await within(row(1)).findByRole("alert")).toHaveTextContent(copy.keyResults.errors.needOne);

    await fill(1, copy.keyResults.title(1), "a");
    await save();
    await waitFor(() => expect(within(row(1)).getByRole("alert")).toHaveTextContent(copy.keyResults.errors.tooShort));
    expect(posts).toEqual([]);
  });

  it.each([
    [409, copy.keyResults.errors.alreadySetUp],
    [500, copy.keyResults.errors.failed],
  ])("keeps what was typed and says why when the save answers %i", async (status, message) => {
    serve(listOf(), status);
    show();
    await screen.findByRole("group", { name: copy.keyResults.title(1) });
    await fill(1, copy.keyResults.title(1), "Ship the importer");
    await save();
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(field(1, copy.keyResults.title(1))).toHaveValue("Ship the importer");
    expect(auth.refreshUser).not.toHaveBeenCalled();
  });

  it("with no GitHub App on the server, says so where the button would be", async () => {
    serve(listOf({ appConfigured: false, keyResults: SAVED }));
    show();
    expect(await screen.findByText(/GitHub is unavailable right now/)).toBeInTheDocument();
    expect(screen.queryByText(copy.github.notConfigured)).toBeNull();
    expect(screen.queryByRole("button", { name: copy.github.connect })).not.toBeInTheDocument();
    // Nothing left to connect, so the way out is the main button.
    expect(screen.getByRole("link", { name: copy.finish })).toHaveClass("btn-ink");
    expect(screen.queryByRole("button", { name: appCopy.create })).not.toBeInTheDocument();
  });

  // fails_when=a self-hosted admin whose server has no GitHub App is sent to the docs when GitHub could make one
  it("with no GitHub App on a server that can take one, offers to create it and comes back here", async () => {
    app.canRegister = true;
    serve(listOf({ appConfigured: false, keyResults: SAVED }));
    show();
    const create = await screen.findByRole("button", { name: appCopy.create });
    expect(create).toBeEnabled();
    expect(screen.queryByText(copy.github.notConfigured)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: copy.github.connect })).not.toBeInTheDocument();
    // Creating the app is the next step, so the way out stays quiet.
    expect(screen.getByRole("link", { name: copy.finish })).toHaveClass("btn-line");

    // jsdom follows no form: the post to GitHub is the setup's own test.
    const submit = vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => {});
    await userEvent.click(create);
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(appStarts).toEqual([{ returnTo: "/onboarding/goals" }]);
    submit.mockRestore();
    document.querySelectorAll("body > form").forEach((form) => form.remove());
  });

  it("holds the GitHub App until the Key Results are saved, so nothing typed is lost", async () => {
    app.canRegister = true;
    serve(listOf({ appConfigured: false }));
    show();
    expect(await screen.findByRole("button", { name: appCopy.create })).toBeDisabled();
    expect(screen.getByText(copy.github.afterKeyResults)).toBeInTheDocument();
  });

  it("back from GitHub with the app not set up, says so beside the button and clears the address", async () => {
    app.canRegister = true;
    window.history.replaceState(null, "", "/onboarding/goals?github=error&reason=app_registration_failed");
    serve(listOf({ appConfigured: false, keyResults: SAVED }));
    show();
    expect(await screen.findByText(integrationsCopy.githubReturn.appFailed)).toBeInTheDocument();
    expect(window.location.search).toBe("");
    expect(screen.getByRole("button", { name: appCopy.create })).toBeEnabled();
  });

  it("sends the browser to GitHub and asks to come back to this page", async () => {
    serve(listOf({ keyResults: SAVED }));
    show();
    expect(screen.queryByRole("link", { name: copy.finish })).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: copy.github.connect }));
    await waitFor(() => expect(window.location.hash).toBe("#to-github"));
    expect(returnTos).toEqual(["/onboarding/goals"]);
    expect(screen.getByRole("button", { name: copy.github.connecting })).toBeDisabled();
    // Connecting is the next step, so the way out stays quiet.
    expect(screen.getByRole("link", { name: copy.finish })).toHaveClass("btn-line");
    // The server has an app: whether one could be made is not asked.
    expect(appAsked).toBe(0);
  });

  it.each([
    ["installation_already_linked", integrationsCopy.githubReturn.alreadyLinked],
    ["callback_failed", integrationsCopy.githubReturn.failed],
  ])("back from GitHub with %s, says so and clears the address", async (reason, message) => {
    window.history.replaceState(null, "", `/onboarding/goals?github=error&reason=${reason}&detail=boom`);
    serve(listOf({ keyResults: SAVED }));
    show();
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(window.location.search).toBe("");
    expect(screen.getByRole("button", { name: copy.github.connect })).toBeEnabled();
  });

  it("lists the pull requests once Key Results are saved and GitHub is connected", async () => {
    serve(listOf({ connected: true, keyResults: SAVED }));
    show();
    expect(await screen.findByText(copy.github.connected)).toBeInTheDocument();
    expect(await screen.findByTestId("pull-requests-by-key-result")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: copy.pullRequests.heading })).toBeInTheDocument();
    expect(screen.queryByText(copy.pullRequests.waiting)).not.toBeInTheDocument();
  });

  it("counts Key Results across plans when they sit in more than one", async () => {
    serve(listOf({ keyResults: [SAVED[0], { ...SAVED[1], planId: "plan-2", planName: "Q4" }] }));
    show();
    expect(await screen.findByText(copy.keyResults.savedAcrossPlans(2))).toBeInTheDocument();
    expect(screen.getByRole("link", { name: copy.keyResults.openPlans })).toHaveAttribute("href", "/plans");
  });

  it("says so when what is already set up cannot be read", async () => {
    server.use(http.get(`*/api/workspaces/${wsId}/github/pull-requests`, () => new HttpResponse(null, { status: 500 })));
    show();
    expect(await screen.findByText(copy.loadFailed)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: copy.keyResults.save })).not.toBeInTheDocument();
  });

  it("sends a signed out visitor to sign in", async () => {
    auth.user = null;
    serve(listOf());
    const history = show();
    await waitFor(() => expect(history.at(-1)).toBe("/login"));
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
  });
});

// The goal owner invite. fails_when=an invitation leaves without its button being pressed,
// or the question is asked of someone the server would refuse.
describe("QuickStart, who owns these Key Results", () => {
  const ownerField = (count = 2) => screen.findByLabelText(copy.owner.label(count));
  const send = () => userEvent.click(screen.getByRole("button", { name: copy.owner.send }));

  it("asks once the Key Results are saved, and sends nothing by itself", async () => {
    serve(listOf({ keyResults: SAVED }));
    show();
    expect(await ownerField()).toHaveValue("");
    expect(screen.getByText(copy.owner.hint("Northwind"))).toBeInTheDocument();
    expect(invites).toEqual([]);
  });

  it("does not ask before there is a Key Result to own", async () => {
    serve(listOf());
    show();
    await screen.findByRole("group", { name: copy.keyResults.title(1) });
    expect(screen.queryByRole("button", { name: copy.owner.send })).not.toBeInTheDocument();
  });

  it("words the question for one Key Result", async () => {
    serve(listOf({ keyResults: [SAVED[0]] }));
    show();
    expect(await ownerField(1)).toBeInTheDocument();
  });

  // The quick start writes the creator's plan, which the server lets only the owner do.
  it.each(["admin", "editor", "viewer"])("sends a workspace %s to the dashboard and shows them nothing", async (role) => {
    auth.role = role;
    serve(listOf({ keyResults: SAVED }));
    const history = show();
    await waitFor(() => expect(history.at(-1)).toBe("/dashboard"));
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: copy.owner.send })).not.toBeInTheDocument();
  });

  // The page lists every Key Result of the workspace's live plans. Past what
  // the quick start writes, "these" would name Key Results nobody wrote here.
  it("does not ask in a workspace that already holds more Key Results than this page writes", async () => {
    const many = [1, 2, 3, 4].map((n) => ({ ...SAVED[0], id: `kr-${n}`, title: `Key Result ${n}` }));
    serve(listOf({ keyResults: many }));
    show();
    await screen.findByText(copy.keyResults.saved(4, "Next 90 days"));
    expect(screen.queryByRole("button", { name: copy.owner.send })).not.toBeInTheDocument();
  });

  it("only assigns the selected goals to the invited editor", async () => {
    serve(listOf({ keyResults: SAVED }));
    show();
    await userEvent.click(await screen.findByRole("checkbox", { name: "Weekly active teams" }));
    await userEvent.type(await ownerField(1), "lead@example.com");
    await send();
    await screen.findByRole("status");
    expect(invites).toEqual([{ email: "lead@example.com", keyResultIds: ["kr-2"] }]);
  });

  it("sends the address with the Key Results, then says when that person becomes the owner", async () => {
    serve(listOf({ keyResults: SAVED }));
    show();
    await userEvent.type(await ownerField(), "lead@example.com");
    await send();

    expect(await screen.findByRole("status")).toHaveTextContent(copy.owner.sent("lead@example.com"));
    expect(invites).toEqual([{ email: "lead@example.com", keyResultIds: ["kr-1", "kr-2"] }]);
    expect(await ownerField()).toHaveValue("");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("hands over the link, and says made and not sent, when the server has no email set up", async () => {
    inviteAnswer = () =>
      HttpResponse.json({ success: true, data: { invitation: { id: "inv-1", acceptUrl: "http://localhost/invitations/abc" } } }, { status: 201 });
    serve(listOf({ keyResults: SAVED }));
    show();
    await userEvent.type(await ownerField(), "lead@example.com");
    await send();

    expect(await screen.findByRole("status")).toHaveTextContent(copy.owner.made("lead@example.com"));
    expect(toast.success).toHaveBeenCalledWith(
      "Invitation created for lead@example.com",
      expect.objectContaining({ duration: Infinity }),
    );
  });

  it.each([
    [409, copy.owner.errors.member],
    [500, copy.owner.errors.failed],
  ])("says why when the invitation answers %i, and keeps the address", async (status, message) => {
    inviteAnswer = () => HttpResponse.json({ success: false, error: "no" }, { status });
    serve(listOf({ keyResults: SAVED }));
    show();
    await userEvent.type(await ownerField(), "lead@example.com");
    await send();

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(await ownerField()).toHaveValue("lead@example.com");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  // fails_when=an earlier "sent" line stays on screen beside a send that failed
  it("drops the sent line when the next invitation fails", async () => {
    serve(listOf({ keyResults: SAVED }));
    show();
    await userEvent.type(await ownerField(), "lead@example.com");
    await send();
    expect(await screen.findByRole("status")).toHaveTextContent(copy.owner.sent("lead@example.com"));

    inviteAnswer = () => HttpResponse.json({ success: false, error: "no" }, { status: 500 });
    await userEvent.type(await ownerField(), "second@example.com");
    await send();
    expect(await screen.findByRole("alert")).toHaveTextContent(copy.owner.errors.failed);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("asks for an email address and sends nothing", async () => {
    serve(listOf({ keyResults: SAVED }));
    show();
    await userEvent.type(await ownerField(), "lead-at-example");
    await send();

    expect(await screen.findByRole("alert")).toHaveTextContent(copy.owner.errors.invalid);
    expect(await ownerField()).toHaveAttribute("aria-invalid", "true");
    expect(invites).toEqual([]);
  });
});

describe("toKeyResults", () => {
  const blankRow = { title: "", from: "", to: "", unit: "" };

  it("leaves out empty rows, a start nobody gave, and a unit with no end to measure", () => {
    expect(
      toKeyResults([
        { title: " Paying customers ", from: "", to: " 25 ", unit: "" },
        blankRow,
        { title: "Ship the importer", from: "", to: "", unit: "tickets" },
      ]),
    ).toEqual([{ title: "Paying customers", to: 25 }, { title: "Ship the importer" }]);
  });
});
