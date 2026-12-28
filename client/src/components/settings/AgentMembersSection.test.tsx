import { BillingSettings } from "@/edition";
import { describe, it, expect, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { renderWithProviders } from "@/test/test-utils";
import { makeTestClient } from "@/test/make-test-client";
import { server } from "@/test/msw-server";
import { settingsCopy } from "@/lib/copy/settings";
import { AGENT_NAME_TAKEN_ERROR, type AgentMemberDto } from "@shared/agent-members";
import { AgentMembersSection } from "./AgentMembersSection";

const ws = "ws-test-1";
const c = settingsCopy.cards.agents;
const team = (id: string, name: string, isDefault: boolean) => ({
  id, workspaceId: ws, parentTeamId: null, name, description: null, color: null, isDefault, orderIndex: 0,
  taskKey: null, cycleWeeks: null, cycleStartDay: 1, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
});
const claude: AgentMemberDto = {
  userId: "ag-1", name: "Claude Code", teamId: "t-1", teamName: "Engineering", sponsorName: "Sohaib",
  lastUsedAt: null, addedAt: "2026-12-01T00:00:00Z",
};
const line = 'claude mcp add --transport http execution https://app.test/mcp --header "Authorization: Bearer gv_secret"';

let agents: AgentMemberDto[] = [];
let posted: unknown[] = [];
let deleted: string[] = [];
let postStatus = 201;
beforeEach(() => {
  agents = [claude];
  posted = [];
  deleted = [];
  postStatus = 201;
  server.use(
    http.get(`/api/workspaces/${ws}/agents`, () => HttpResponse.json({ success: true, data: { items: agents, total: agents.length } })),
    http.get(`/api/workspaces/${ws}/teams`, () =>
      HttpResponse.json({ success: true, data: { teams: [team("t-0", "Company", true), team("t-1", "Engineering", false)] } }),
    ),
    http.post(`/api/workspaces/${ws}/agents`, async ({ request }) => {
      posted.push(await request.json());
      if (postStatus === 403) {
        return HttpResponse.json({ success: false, error: "Agent member limit reached", code: "agent_limit", limit: 1 }, { status: 403 });
      }
      if (postStatus === 409) return HttpResponse.json({ success: false, error: AGENT_NAME_TAKEN_ERROR }, { status: 409 });
      return HttpResponse.json({ success: true, data: { agentUserId: "ag-2", rawKey: "gv_secret", connectLine: line } }, { status: 201 });
    }),
    http.post(`/api/workspaces/${ws}/agents/:id/regenerate-key`, () =>
      HttpResponse.json({ success: true, data: { agentUserId: "ag-1", rawKey: "gv_secret", connectLine: line } }),
    ),
    http.delete(`/api/workspaces/${ws}/agents/:id`, ({ params }) => {
      deleted.push(params.id as string);
      agents = [];
      return HttpResponse.json({ success: true, data: null });
    }),
  );
});
let client = makeTestClient();
const ui = () => {
  client = makeTestClient();
  return renderWithProviders(<AgentMembersSection workspaceId={ws} />, { queryClient: client });
};
/** Every value React Query still holds, queries and mutations both. */
const cached = () => JSON.stringify([client.getQueryCache().getAll().map((q) => q.state.data), client.getMutationCache().getAll().map((m) => m.state.data)]);

describe("AgentMembersSection", () => {
  // fails_when=an agent row hides its tag, team or sponsor, or a never used key reads as a date
  it("lists agents with the Agent tag, team, sponsor and last use", async () => {
    ui();
    const row = (await screen.findByText("Claude Code")).closest("tr")!;
    expect(within(row).getByText(c.tag)).toBeInTheDocument();
    expect(within(row).getByText("Engineering")).toBeInTheDocument();
    expect(within(row).getByText("Sohaib")).toBeInTheDocument();
    expect(within(row).getByText(c.never)).toBeInTheDocument();
  });

  // fails_when=the key and connect line are lost after creation, or stay on screen once dismissed
  it("adds an agent on the default team and shows the connect line once", async () => {
    ui();
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: c.add }));
    await u.type(await screen.findByLabelText(c.create.name), "Cursor");
    await waitFor(() => expect(screen.getByLabelText(c.create.team)).toHaveValue("t-0"));
    await u.click(screen.getByRole("button", { name: c.create.submit }));
    expect(await screen.findByTestId("agent-connect-line")).toHaveTextContent(line);
    expect(posted).toEqual([{ name: "Cursor", teamId: "t-0" }]);
    await u.click(screen.getByRole("button", { name: c.key.done }));
    await waitFor(() => expect(screen.queryByTestId("agent-connect-line")).toBeNull());
  });

  // fails_when=a full plan looks like a broken button (plan PR 3 step 4)
  it("explains the limit and links to plans only on Cloud", async () => {
    postStatus = 403;
    ui();
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: c.add }));
    await u.type(await screen.findByLabelText(c.create.name), "Cursor");
    await u.click(screen.getByRole("button", { name: c.create.submit }));
    const alert = await screen.findByText(BillingSettings ? c.limit : c.limitFixed, { exact: false });
    if (!BillingSettings) {
      expect(within(alert).queryByRole("link")).toBeNull();
      return;
    }
    expect(within(alert).getByRole("link", { name: c.upgrade })).toHaveAttribute("href", "/settings?section=billing");
  });

  // fails_when=a name Pace or a member has reads as a broken button
  it("says the name is taken and keeps the dialog open", async () => {
    postStatus = 409;
    ui();
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: c.add }));
    await u.type(await screen.findByLabelText(c.create.name), "Pace");
    await u.click(screen.getByRole("button", { name: c.create.submit }));
    expect(await screen.findByRole("alert")).toHaveTextContent(c.create.nameTaken);
    expect(screen.getByLabelText(c.create.name)).toBeInTheDocument();
  });

  // fails_when=Remove fires without a confirm, or the row stays after it
  it("removes an agent only after the confirm", async () => {
    ui();
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: `${c.remove.action}, Claude Code` }));
    expect(deleted).toEqual([]);
    await u.click(await screen.findByRole("button", { name: c.remove.confirm }));
    await waitFor(() => expect(deleted).toEqual(["ag-1"]));
    expect(await screen.findByText(c.empty)).toBeInTheDocument();
  });

  // fails_when=a new key is not shown, stays on screen, or stays readable in React Query's cache once dismissed
  it("regenerates a key after the confirm, shows it once and keeps no copy", async () => {
    ui();
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: `${c.regenerate.action}, Claude Code` }));
    await u.click(await screen.findByRole("button", { name: c.regenerate.confirm }));
    expect(await screen.findByTestId("agent-connect-line")).toHaveTextContent(line);
    await u.click(screen.getByRole("button", { name: c.key.done }));
    await waitFor(() => expect(screen.queryByTestId("agent-connect-line")).toBeNull());
    await waitFor(() => expect(cached()).not.toContain("gv_secret"));
  });

  // fails_when=an added agent's key stays readable in React Query's cache after Done
  it("keeps no copy of a new agent's key once dismissed", async () => {
    ui();
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: c.add }));
    await u.type(await screen.findByLabelText(c.create.name), "Cursor");
    await waitFor(() => expect(screen.getByLabelText(c.create.team)).toHaveValue("t-0"));
    await u.click(screen.getByRole("button", { name: c.create.submit }));
    await screen.findByTestId("agent-connect-line");
    await u.click(screen.getByRole("button", { name: c.key.done }));
    await waitFor(() => expect(cached()).not.toContain("gv_secret"));
  });

  // fails_when=Cancel removes the agent anyway
  it("leaves the agent when Remove is cancelled", async () => {
    ui();
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: `${c.remove.action}, Claude Code` }));
    await u.click(await screen.findByRole("button", { name: c.cancel }));
    expect(deleted).toEqual([]);
    expect(screen.getByText("Claude Code")).toBeInTheDocument();
  });

  // fails_when=the plan-is-full alert outlives the remove that made room
  it("drops the full plan alert once an agent is removed", async () => {
    postStatus = 403;
    ui();
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: c.add }));
    await u.type(await screen.findByLabelText(c.create.name), "Cursor");
    await u.click(screen.getByRole("button", { name: c.create.submit }));
    await screen.findByText(BillingSettings ? c.limit : c.limitFixed, { exact: false });
    await u.click(screen.getByRole("button", { name: `${c.remove.action}, Claude Code` }));
    await u.click(await screen.findByRole("button", { name: c.remove.confirm }));
    await waitFor(() => expect(screen.queryByText(BillingSettings ? c.limit : c.limitFixed, { exact: false })).toBeNull());
  });

  // fails_when=agents past the server's page of 100 cannot be seen or managed (unlimited tiers)
  it("lists every agent, page after page", async () => {
    const many = Array.from({ length: 101 }, (_, i) => ({ ...claude, userId: `ag-${i}`, name: `Agent ${i}` }));
    server.use(
      http.get(`/api/workspaces/${ws}/agents`, ({ request }) => {
        const url = new URL(request.url);
        const offset = Number(url.searchParams.get("offset") ?? 0);
        const limit = Number(url.searchParams.get("limit"));
        return HttpResponse.json({ success: true, data: { items: many.slice(offset, offset + limit), total: many.length } });
      }),
    );
    ui();
    expect(await screen.findByText("Agent 100")).toBeInTheDocument();
    expect(screen.getByText("Agent 0")).toBeInTheDocument();
  });
});
