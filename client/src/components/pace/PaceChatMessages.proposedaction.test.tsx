import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { PaceChatMessages } from "./PaceChatMessages";
import type { PaceChatMessage } from "@/hooks/use-pace-chat";

// CitationChip / children capture posthog events
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));

// PaceChatMessages calls useAuth() for currentWorkspace and useTeams() for team names
const auth = vi.hoisted(() => ({ role: "owner" }));
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    currentWorkspace: { id: "ws-1", name: "Test Workspace", role: auth.role },
    user: { id: "u-1", email: "test@example.com", fullName: "Tester" },
  }),
}));

// useTeams is called with the workspace ID — return an empty teams list
vi.mock("@/hooks/use-api", () => ({
  useTeams: () => ({ data: { teams: [] }, isLoading: false }),
}));

function renderMessages(messages: PaceChatMessage[]) {
  const { hook } = memoryLocation({ path: "/pace", record: true });
  return render(
    <Router hook={hook}>
      <PaceChatMessages
        messages={messages}
        isTyping={false}
        isLoadingHistory={false}
        isLoadingMore={false}
        hasMore={false}
        onLoadMore={vi.fn()}
        onApprove={vi.fn()}
        onReject={vi.fn()}
        messagesEndRef={createRef<HTMLDivElement>()}
        messagesContainerRef={createRef<HTMLDivElement>()}
        onScroll={vi.fn()}
      />
    </Router>,
  );
}

describe("PaceChatMessages — composio_execute proposed action card", () => {
  it("renders an Approve/Reject ActionCard for a composio_execute proposed action", () => {
    const messages: PaceChatMessage[] = [{
      id: "m1", role: "assistant", content: "Proposed.", timestamp: "18:41",
      proposedActions: [{
        id: "aa_1", actionType: "composio_execute",
        actionPayload: { catalogKey: "notion", composioActionName: "NOTION_CREATE_NOTION_PAGE", template: "createRecord", params: { title: "X" } },
        expiresAt: new Date(Date.now() + 60_000).toISOString(), status: "pending",
      }],
    }];
    renderMessages(messages);
    expect(screen.getByTestId("pace-action-card")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /approve/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /reject/i })).toBeInTheDocument();
  });

  // PR 485: an action linked to nothing takes an editor or above to approve.
  const cardWith = (linked: boolean | undefined): PaceChatMessage[] => [{
    id: "m3", role: "assistant", content: "Proposed.", timestamp: "18:43",
    proposedActions: [{
      id: "aa_3", actionType: "jira_create_issues", actionPayload: {},
      expiresAt: new Date(Date.now() + 60_000).toISOString(), status: "pending", linked,
    }],
  }];

  it.each([
    ["viewer", false, false],
    ["viewer", true, true],
    ["viewer", undefined, true],
    ["editor", false, true],
  ] as const)("a %s on an action with linked=%s sees Approve: %s", (role, linked, shown) => {
    auth.role = role;
    try {
      renderMessages(cardWith(linked));
      expect(!!screen.queryByRole("button", { name: /approve/i })).toBe(shown);
      expect(!!screen.queryByRole("button", { name: /reject/i })).toBe(shown);
      expect(!!screen.queryByTestId("action-card-view-only")).toBe(!shown);
    } finally {
      auth.role = "owner";
    }
  });

  it("renders no ActionCard for a read-only message (no proposedActions)", () => {
    const messages: PaceChatMessage[] = [{
      id: "m2", role: "assistant", content: "Here is your data.", timestamp: "18:42",
    }];
    renderMessages(messages);
    expect(screen.queryByTestId("pace-action-card")).not.toBeInTheDocument();
  });
});

describe("PaceChatMessages, editorial kit restyle (Task 15, spec 6.7)", () => {
  it("assistant bubble carries the bub-pace class and a PACE eyebrow; user bubble carries bub-me", () => {
    const messages: PaceChatMessage[] = [
      { id: "u1", role: "user", content: "Hi Pace.", timestamp: "18:40" },
      { id: "a1", role: "assistant", content: "On it.", timestamp: "18:41" },
    ];
    renderMessages(messages);
    expect(screen.getByTestId("pace-msg-user")).toHaveClass("bub", "bub-me");
    const assistantBubble = screen.getByTestId("pace-msg-assistant");
    expect(assistantBubble).toHaveClass("bub", "bub-pace");
    expect(assistantBubble).toHaveTextContent("Pace");
  });

  it("proposed-action ActionCard renders Approve as .btn-ink and Reject as .btn-line", () => {
    const messages: PaceChatMessage[] = [{
      id: "m1", role: "assistant", content: "Proposed.", timestamp: "18:41",
      proposedActions: [{
        id: "aa_1", actionType: "composio_execute",
        actionPayload: { catalogKey: "notion", composioActionName: "NOTION_CREATE_NOTION_PAGE", template: "createRecord", params: { title: "X" } },
        expiresAt: new Date(Date.now() + 60_000).toISOString(), status: "pending",
      }],
    }];
    renderMessages(messages);
    expect(screen.getByRole("button", { name: /approve/i })).toHaveClass("btn-ink");
    expect(screen.getByRole("button", { name: /reject/i })).toHaveClass("btn-line");
  });
});
