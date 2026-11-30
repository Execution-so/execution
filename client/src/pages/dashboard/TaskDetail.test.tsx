/**
 * /tasks/:key: in-place edits (DD6), failure states (DD2), comments, pull
 * requests and the narrow layout order (DD1). no_claim: the server is MSW, so
 * role refusals are server/routes/tasks.test.ts's to prove.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { renderWithProviders, screen, waitFor, within } from "@/test/test-utils";
import { setViewportWidth } from "@/test/viewport";
import type { TaskView } from "@shared/tasks";
import TaskDetail from "./TaskDetail";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

const auth = vi.hoisted(() => ({ role: "editor" }));
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ currentWorkspace: { id: "w1", role: auth.role }, user: { id: "u1" } }),
}));

const API = "/api/workspaces/w1";
const base = {
  id: "task-1", workspaceId: "w1", teamId: "t1", number: 41, key: "ENG-41", title: "Fix invite", description: "Old text",
  status: "todo", priority: "none", assigneeId: null, creatorId: "u1", initiativeId: null, initiativeTitle: null,
  cycleId: null, dueDate: null, completedAt: null, createdAt: "2026-11-25T00:00:00Z", updatedAt: "2026-11-25T00:00:00Z",
} as unknown as TaskView;

let db: TaskView;
let patches: Record<string, unknown>[];
let comments: { id: string; authorId: string | null; body: string; createdAt: string }[];
let posted: string[];
let deleted: string[];
let failPatch: boolean;
let failPost: boolean;
let getStatus: number;
let prs: unknown[];
let myTeams: string[];

beforeEach(() => {
  auth.role = "editor";
  db = { ...base };
  patches = [];
  posted = [];
  deleted = [];
  failPatch = false;
  failPost = false;
  getStatus = 200;
  prs = [];
  myTeams = ["t1"];
  comments = [
    { id: "c1", authorId: "u1", body: "Mine", createdAt: "2026-11-26T00:00:00Z" },
    { id: "c2", authorId: "u2", body: "Theirs", createdAt: "2026-11-27T00:00:00Z" },
  ];
  setViewportWidth(1280);
  server.use(
    http.get(`${API}/teams`, () => HttpResponse.json({ success: true, data: { teams: [{ id: "t1", name: "Engineering", taskKey: "ENG", cycleWeeks: null }] } })),
    http.get(`${API}/me/teams`, () =>
      HttpResponse.json({ success: true, data: { teams: myTeams.map((id) => ({ id, name: id, color: null, isDefault: false, role: "editor", isPrimaryTeam: true })) } }),
    ),
    http.get(`${API}/members`, () =>
      HttpResponse.json({ success: true, data: { members: [{ userId: "u1", fullName: "Sam Adams", email: "s@x.io" }, { userId: "u2", fullName: "Rita Ko", email: "r@x.io" }] } }),
    ),
    http.get(`${API}/initiatives`, () => HttpResponse.json({ success: true, data: { initiatives: [] } })),
    http.get(`${API}/tasks/:key`, () =>
      getStatus === 200 ? HttpResponse.json({ success: true, data: db }) : HttpResponse.json({ success: false, error: "x" }, { status: getStatus }),
    ),
    http.patch(`${API}/tasks/:key`, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      patches.push(body);
      if (failPatch) return HttpResponse.json({ success: false, error: "boom" }, { status: 500 });
      db = { ...db, ...body } as TaskView;
      return HttpResponse.json({ success: true, data: db });
    }),
    http.get(`${API}/tasks/:key/comments`, () => HttpResponse.json({ success: true, data: { items: comments, total: comments.length } })),
    http.post(`${API}/tasks/:key/comments`, async ({ request }) => {
      const { body } = (await request.json()) as { body: string };
      if (failPost) return HttpResponse.json({ success: false, error: "boom" }, { status: 500 });
      posted.push(body);
      const c = { id: "c3", authorId: "u1", body, createdAt: "2026-11-28T00:00:00Z" };
      comments = [...comments, c];
      return HttpResponse.json({ success: true, data: c }, { status: 201 });
    }),
    http.delete(`${API}/tasks/:key/comments/:id`, ({ params }) => {
      deleted.push(String(params.id));
      comments = comments.filter((c) => c.id !== params.id);
      return HttpResponse.json({ success: true, data: { id: params.id } });
    }),
    http.get(`${API}/tasks/:key/pull-requests`, () => HttpResponse.json({ success: true, data: { items: prs, total: prs.length } })),
  );
});

const open = () => renderWithProviders(<TaskDetail />, { initialPath: "/tasks/ENG-41" });
const titleBox = async () => (await screen.findByLabelText("Title")) as HTMLInputElement;

describe("title and description (DD6)", () => {
  it("Enter saves the title and shows Saved in a polite live region for 2 seconds", async () => {
    const user = userEvent.setup();
    open();
    const t = await titleBox();
    await user.clear(t);
    await user.type(t, "Fix the invite{Enter}");
    await waitFor(() => expect(patches).toEqual([{ title: "Fix the invite" }]));
    const live = await screen.findByText("Saved");
    expect(live).toHaveAttribute("aria-live", "polite");
    await waitFor(() => expect(screen.queryByText("Saved")).toBeNull(), { timeout: 3500 });
  });

  it("blur saves the title", async () => {
    const user = userEvent.setup();
    open();
    const t = await titleBox();
    await user.clear(t);
    await user.type(t, "Renamed");
    await user.tab();
    await waitFor(() => expect(patches).toEqual([{ title: "Renamed" }]));
  });

  it("Escape restores the old title with no PATCH", async () => {
    const user = userEvent.setup();
    open();
    const t = await titleBox();
    await user.type(t, " more{Escape}");
    expect(t).toHaveValue("Fix invite");
    await user.tab();
    expect(patches).toEqual([]);
  });

  it("an empty title is refused with no PATCH", async () => {
    const user = userEvent.setup();
    open();
    const t = await titleBox();
    await user.clear(t);
    await user.tab();
    expect(await screen.findByText("A task needs a title.")).toBeInTheDocument();
    expect(t).toHaveValue("Fix invite");
    expect(patches).toEqual([]);
  });

  it("a failed title save restores the old title and says so inline", async () => {
    failPatch = true;
    const user = userEvent.setup();
    open();
    const t = await titleBox();
    await user.clear(t);
    await user.type(t, "Nope{Enter}");
    expect(await screen.findByText(/title did not save/i)).toBeInTheDocument();
    await waitFor(() => expect(t).toHaveValue("Fix invite"));
  });

  it("the description PATCHes on blur", async () => {
    const user = userEvent.setup();
    open();
    const d = await screen.findByLabelText("Description");
    await user.clear(d);
    await user.type(d, "New text");
    await user.tab();
    await waitFor(() => expect(patches).toEqual([{ description: "New text" }]));
  });
});

describe("a failed description save", () => {
  it("keeps the typed text and shows an inline error", async () => {
    failPatch = true;
    const user = userEvent.setup();
    open();
    const d = await screen.findByLabelText("Description");
    await user.clear(d);
    await user.type(d, "Typed text");
    await user.tab();
    expect(await screen.findByText(/description did not save/i)).toBeInTheDocument();
    expect(d).toHaveValue("Typed text");
  });
});

describe("properties", () => {
  it("changing the assignee PATCHes", async () => {
    const user = userEvent.setup();
    open();
    await user.selectOptions(await screen.findByLabelText("Assignee"), "u2");
    await waitFor(() => expect(patches).toEqual([{ assigneeId: "u2" }]));
  });

  it("the initiative picker shows a linked initiative of another team", async () => {
    db = { ...base, initiativeId: "i9", initiativeTitle: "Platform rewrite" } as TaskView;
    // Like the server: a team filter would leave out team t2's initiative.
    server.use(
      http.get(`${API}/initiatives`, ({ request }) =>
        HttpResponse.json({
          success: true,
          data: { initiatives: new URL(request.url).searchParams.get("teamId") ? [] : [{ id: "i9", title: "Platform rewrite", teamId: "t2" }] },
        }),
      ),
    );
    open();
    const picker = (await screen.findByLabelText("Initiative")) as HTMLSelectElement;
    await waitFor(() => expect(picker).toHaveValue("i9"));
    expect(within(picker).getByRole("option", { name: "Platform rewrite" })).toBeInTheDocument();
  });

  it("at 640px the properties come under the title and before the description", async () => {
    setViewportWidth(640);
    open();
    const props = await screen.findByRole("complementary", { name: "Properties" });
    const desc = await screen.findByLabelText("Description");
    const title = await titleBox();
    expect(title.compareDocumentPosition(props) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(props.compareDocumentPosition(desc) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("comments", () => {
  it("posts a comment and shows it", async () => {
    const user = userEvent.setup();
    open();
    await user.type(await screen.findByLabelText("Add a comment"), "Looks right");
    await user.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(posted).toEqual(["Looks right"]));
    expect(await screen.findByText("Looks right")).toBeInTheDocument();
  });

  it("a failed post keeps the draft and shows an inline error", async () => {
    failPost = true;
    const user = userEvent.setup();
    open();
    const box = await screen.findByLabelText("Add a comment");
    await user.type(box, "Keep me");
    await user.click(screen.getByRole("button", { name: "Comment" }));
    expect(await screen.findByText(/comment did not post/i)).toBeInTheDocument();
    expect(box).toHaveValue("Keep me");
  });

  it("an editor can delete only their own comment", async () => {
    const user = userEvent.setup();
    open();
    const theirs = (await screen.findByText("Theirs")).closest("li")!;
    const mine = screen.getByText("Mine").closest("li")!;
    expect(within(theirs).queryByRole("button", { name: "Delete comment" })).toBeNull();
    await user.click(within(mine).getByRole("button", { name: "Delete comment" }));
    await waitFor(() => expect(deleted).toEqual(["c1"]));
  });

  it("an admin can delete someone else's comment; a viewer deletes none and cannot comment", async () => {
    auth.role = "admin";
    const { unmount } = open();
    const theirs = (await screen.findByText("Theirs")).closest("li")!;
    expect(within(theirs).getByRole("button", { name: "Delete comment" })).toBeInTheDocument();
    unmount();
    auth.role = "viewer";
    open();
    await screen.findByText("Theirs");
    expect(screen.queryByRole("button", { name: "Delete comment" })).toBeNull();
    expect(screen.queryByLabelText("Add a comment")).toBeNull();
  });
});

describe("another team's task", () => {
  // fails_when=an editor outside the task's team gets edit controls the server refuses
  it("an editor outside the team reads it and can comment, an admin can edit", async () => {
    myTeams = ["t2"];
    const { unmount } = open();
    expect(await screen.findByLabelText("Title")).toBeDisabled();
    expect(screen.getByLabelText("Add a comment")).toBeInTheDocument();
    unmount();
    auth.role = "admin";
    open();
    await waitFor(() => expect(screen.getByLabelText("Title")).toBeEnabled());
  });
});

describe("delete task", () => {
  it("shows to the creator, not to a non-creator editor or a viewer", async () => {
    const { unmount } = open();
    expect(await screen.findByRole("button", { name: "Delete task" })).toBeInTheDocument();
    unmount();
    db = { ...base, creatorId: "u2" } as TaskView;
    const second = open();
    await screen.findByLabelText("Title");
    expect(screen.queryByRole("button", { name: "Delete task" })).toBeNull();
    second.unmount();
    auth.role = "viewer";
    db = { ...base } as TaskView;
    open();
    await screen.findByLabelText("Title");
    expect(screen.queryByRole("button", { name: "Delete task" })).toBeNull();
  });
});

describe("pull requests and load states", () => {
  it("lists linked pull requests as #number state", async () => {
    prs = [{ id: "p1", repoFullName: "acme/app", number: 123, title: "Fix invite", state: "merged" }];
    open();
    expect(await screen.findByRole("link", { name: "#123 merged" })).toHaveAttribute("href", "https://github.com/acme/app/pull/123");
  });

  it("an unknown key shows the not-found state", async () => {
    getStatus = 404;
    open();
    expect(await screen.findByText("This task is not here.")).toBeInTheDocument();
  });

  it("a 500 shows .alert-drift with Retry, not the not-found state", async () => {
    getStatus = 500;
    const user = userEvent.setup();
    const { container } = open();
    await screen.findByText("This task did not load.");
    expect(container.querySelector(".alert-drift")).not.toBeNull();
    expect(screen.queryByText("This task is not here.")).toBeNull();
    getStatus = 200;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await titleBox()).toHaveValue("Fix invite");
  });
});
