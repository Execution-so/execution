import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { InitiativeComments } from "./InitiativeComments";

const baseProps = {
  workspaceId: "ws1",
  initiativeId: "i1",
  comments: [],
  currentUserId: "u1",
  currentUser: { id: "u1", fullName: "Test User", avatarUrl: null },
  canReply: true,
  onPost: vi.fn().mockResolvedValue(undefined),
  onPostReply: vi.fn().mockResolvedValue(undefined),
  onDelete: vi.fn().mockResolvedValue(undefined),
};

describe("InitiativeComments", () => {
  it("auto-focuses the composer when comment count is 0", () => {
    render(<InitiativeComments {...baseProps} />);
    const textarea = screen.getByRole("textbox", { name: /add a comment/i });
    expect(textarea).toHaveFocus();
    expect(textarea.getAttribute("placeholder") ?? "").toMatch(/weigh in/i);
  });

  it("does NOT auto-focus when there are existing comments", () => {
    render(
      <InitiativeComments
        {...baseProps}
        comments={[
          {
            id: "c1",
            content: "First comment",
            userId: "u2",
            user: { id: "u2", fullName: "Alice", avatarUrl: null },
            parentCommentId: null,
            createdAt: new Date().toISOString(),
          } as any,
        ]}
      />,
    );
    const textarea = screen.queryByRole("textbox", { name: /add a comment/i });
    if (textarea) expect(textarea).not.toHaveFocus();
  });

  it("renders threaded replies indented", () => {
    render(
      <InitiativeComments
        {...baseProps}
        comments={[
          {
            id: "c1",
            content: "parent",
            userId: "u2",
            user: { id: "u2", fullName: "Alice", avatarUrl: null },
            parentCommentId: null,
            createdAt: new Date().toISOString(),
          } as any,
          {
            id: "c2",
            content: "reply",
            userId: "u3",
            user: { id: "u3", fullName: "Bob", avatarUrl: null },
            parentCommentId: "c1",
            createdAt: new Date().toISOString(),
          } as any,
        ]}
      />,
    );
    expect(screen.getByText("parent")).toBeInTheDocument();
    const reply = screen.getByText("reply");
    expect(reply.closest("[data-testid='comment-reply']")).toBeInTheDocument();
  });
});
