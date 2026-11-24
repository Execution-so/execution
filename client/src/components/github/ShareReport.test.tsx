import { describe, it, expect, beforeEach, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { SHARE_MAX_LIVE, type SharedReportLink } from "@shared/shared-report";

import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { commitMappingsCopy } from "@/lib/copy/commitMappings";
import { ShareReport } from "./ShareReport";

/**
 * Contract: the dialog asks the server for nothing until it is opened; a link
 * is made only by its button, shown whole once, and forgotten when the dialog
 * closes; the token sits after the "#"; revoking takes a link off the screen.
 */

const wsId = "ws-test-1";
const base = `*/api/workspaces/${wsId}/github/pull-requests/shares`;
const copy = commitMappingsCopy.pullRequests.share;
const TOKEN = "tok_Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFiY2RlZg";

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ currentWorkspace: { id: wsId } }),
}));

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

// Midday, so the day reads the same on any clock a test machine keeps.
const link = (id: string, sharedBy: string): SharedReportLink => ({
  id,
  sharedBy,
  createdAt: "2026-11-11T12:00:00.000Z",
  expiresAt: "2026-12-11T12:00:00.000Z",
});

let live: SharedReportLink[];
let gets: number;
let posts: number;
let deletes: string[];

function serve(create?: () => Response) {
  server.use(
    http.get(base, () => {
      gets++;
      return HttpResponse.json({ success: true, data: live });
    }),
    http.post(base, () => {
      posts++;
      if (create) return create();
      const made = link("link-new", "Dana Engineer");
      live = [made, ...live];
      return HttpResponse.json({ success: true, data: { ...made, token: TOKEN } }, { status: 201 });
    }),
    http.delete(`${base}/:id`, ({ params }) => {
      deletes.push(String(params.id));
      live = live.filter((l) => l.id !== params.id);
      return HttpResponse.json({ success: true });
    }),
  );
}

const openDialog = async () => {
  await userEvent.click(screen.getByRole("button", { name: copy.open }));
  return screen.findByRole("dialog");
};
const linkField = () => screen.queryByLabelText(copy.linkLabel) as HTMLInputElement | null;

beforeEach(() => {
  live = [];
  gets = 0;
  posts = 0;
  deletes = [];
  toast.success.mockClear();
  toast.error.mockClear();
});

describe("ShareReport", () => {
  // fails_when=opening the page publishes something, or asks for the links of a dialog nobody opened
  it("asks for nothing and makes nothing until the dialog is opened and the button pressed", async () => {
    live = [link("link-1", "Ben Admin")];
    serve();
    renderWithProviders(<ShareReport />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(gets).toBe(0);

    const dialog = await openDialog();
    expect(within(dialog).getByText(copy.text(30))).toBeInTheDocument();
    expect(within(dialog).getByText(copy.shows)).toBeInTheDocument();
    const row = await within(dialog).findByTestId("share-report-live-link");
    expect(row).toHaveTextContent("Ben Admin");
    expect(row).toHaveTextContent(/November/);
    expect(row).toHaveTextContent(/December/);
    expect(posts).toBe(0);
    expect(linkField()).toBeNull();
  });

  // fails_when=the token rides in a part of the address that servers and analytics record
  it("makes one link, with the token after the # and nowhere else", async () => {
    serve();
    renderWithProviders(<ShareReport />);
    await openDialog();
    await userEvent.click(screen.getByRole("button", { name: copy.create }));

    const field = await screen.findByLabelText(copy.linkLabel);
    const address = new URL((field as HTMLInputElement).value);
    expect(address.origin).toBe(window.location.origin);
    expect(address.pathname).toBe("/shared-report");
    expect(address.search).toBe("");
    expect(address.hash).toBe(`#${TOKEN}`);
    expect(posts).toBe(1);
    // Analytics and session replay skip the field.
    expect(field).toHaveClass("ph-no-capture");
    expect(field).toHaveAttribute("readonly");
    expect(screen.getByText(copy.once)).toBeInTheDocument();
    // The new link joins the list.
    expect(await screen.findByTestId("share-report-live-link")).toHaveTextContent("Dana Engineer");
  });

  it("copies the whole link", async () => {
    const user = userEvent.setup(); // installs a clipboard
    serve();
    renderWithProviders(<ShareReport />);
    await user.click(screen.getByRole("button", { name: copy.open }));
    await user.click(await screen.findByRole("button", { name: copy.create }));
    await user.click(await screen.findByRole("button", { name: copy.copy }));
    expect(await navigator.clipboard.readText()).toBe(`${window.location.origin}/shared-report#${TOKEN}`);
    expect(toast.success).toHaveBeenCalledWith(copy.copied);
  });

  it("says so when the browser would not copy, since the link cannot be read back later", async () => {
    const user = userEvent.setup();
    serve();
    renderWithProviders(<ShareReport />);
    await user.click(screen.getByRole("button", { name: copy.open }));
    await user.click(await screen.findByRole("button", { name: copy.create }));
    const refused = vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
    await user.click(await screen.findByRole("button", { name: copy.copy }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(copy.copyFailed));
    expect(toast.success).not.toHaveBeenCalled();
    refused.mockRestore();
  });

  // fails_when=a link shown once can be read again from a dialog left on screen
  it("forgets the link when the dialog closes", async () => {
    serve();
    renderWithProviders(<ShareReport />);
    await openDialog();
    await userEvent.click(screen.getByRole("button", { name: copy.create }));
    await screen.findByLabelText(copy.linkLabel);

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await openDialog();
    expect(linkField()).toBeNull();
    expect(screen.getByRole("button", { name: copy.create })).toBeInTheDocument();
    expect(posts).toBe(1);
  });

  it("says when the workspace holds as many links as it can", async () => {
    serve(() => HttpResponse.json({ success: false, code: "share_limit" }, { status: 409 }));
    renderWithProviders(<ShareReport />);
    await openDialog();
    await userEvent.click(screen.getByRole("button", { name: copy.create }));
    expect(await screen.findByRole("alert")).toHaveTextContent(copy.limit(SHARE_MAX_LIVE));
    expect(linkField()).toBeNull();
  });

  it("says when the link could not be made, and offers the button again", async () => {
    serve(() => HttpResponse.json({ success: false }, { status: 500 }));
    renderWithProviders(<ShareReport />);
    await openDialog();
    await userEvent.click(screen.getByRole("button", { name: copy.create }));
    expect(await screen.findByRole("alert")).toHaveTextContent(copy.failed);
    expect(screen.getByRole("button", { name: copy.create })).toBeEnabled();
  });

  // fails_when=a revoked link stays on screen looking like it still works
  it("revokes the link it was asked to, and takes a revoked link off the screen", async () => {
    live = [link("link-old", "Ben Admin")];
    serve();
    renderWithProviders(<ShareReport />);
    await openDialog();
    await userEvent.click(screen.getByRole("button", { name: copy.create }));
    await screen.findByLabelText(copy.linkLabel);
    await waitFor(() => expect(screen.getAllByTestId("share-report-live-link")).toHaveLength(2));

    // The older one first: the link on screen is not it, so it stays.
    const older = screen.getAllByTestId("share-report-live-link").find((row) => row.textContent?.includes("Ben Admin"))!;
    await userEvent.click(within(older).getByRole("button"));
    await waitFor(() => expect(screen.getAllByTestId("share-report-live-link")).toHaveLength(1));
    expect(deletes).toEqual(["link-old"]);
    expect(linkField()).not.toBeNull();

    await userEvent.click(within(screen.getByTestId("share-report-live-link")).getByRole("button"));
    await waitFor(() => expect(linkField()).toBeNull());
    expect(deletes).toEqual(["link-old", "link-new"]);
    expect(await screen.findByText(copy.none)).toBeInTheDocument();
  });

  // fails_when=a link that is still live reads as revoked
  it("says so, and keeps the link listed, when a revoke fails", async () => {
    live = [link("link-1", "Ben Admin")];
    serve();
    server.use(http.delete(`${base}/:id`, () => HttpResponse.json({ success: false }, { status: 500 })));
    renderWithProviders(<ShareReport />);
    const dialog = await openDialog();
    await userEvent.click(within(await within(dialog).findByTestId("share-report-live-link")).getByRole("button"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(copy.revokeFailed));
    expect(screen.getByTestId("share-report-live-link")).toHaveTextContent("Ben Admin");
  });

  it("takes a link someone else already revoked as revoked", async () => {
    live = [link("link-1", "Ben Admin")];
    serve();
    server.use(
      http.delete(`${base}/:id`, () => {
        live = [];
        return HttpResponse.json({ success: false, error: "Share link not found" }, { status: 404 });
      }),
    );
    renderWithProviders(<ShareReport />);
    const dialog = await openDialog();
    await userEvent.click(within(await within(dialog).findByTestId("share-report-live-link")).getByRole("button"));
    expect(await within(dialog).findByText(copy.none)).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("names each revoke button for the link it ends", async () => {
    live = [link("link-1", "Ben Admin")];
    serve();
    renderWithProviders(<ShareReport />);
    const dialog = await openDialog();
    const button = await within(dialog).findByRole("button", { name: /Revoke the link Ben Admin made on/ });
    expect(button).toHaveTextContent(copy.revoke);
  });

  it("says when the live links could not be loaded", async () => {
    server.use(http.get(base, () => HttpResponse.json({ success: false }, { status: 500 })));
    renderWithProviders(<ShareReport />);
    const dialog = await openDialog();
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(copy.listFailed);
  });
});
