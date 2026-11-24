import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import posthog from "posthog-js";

vi.mock("posthog-js", () => ({
  default: { capture: vi.fn() },
}));

import { ActionChip } from "./ActionChip";

beforeEach(() => {
  (posthog.capture as ReturnType<typeof vi.fn>).mockClear();
});

describe("ActionChip", () => {
  it("renders the verb in a button", () => {
    render(<ActionChip variant="primary" verb="Open" onAction={() => {}} />);
    expect(screen.getByRole("button", { name: "Open" })).toBeInTheDocument();
  });

  it("uses the gradient variant when variant=primary", () => {
    render(<ActionChip variant="primary" verb="Open" onAction={() => {}} />);
    const btn = screen.getByTestId("action-chip");
    expect(btn.style.background).toMatch(/linear-gradient/);
  });

  it("uses the ghost variant when variant=secondary", () => {
    render(<ActionChip variant="secondary" verb="Snooze" onAction={() => {}} />);
    const btn = screen.getByTestId("action-chip");
    // ghost has background: transparent
    expect(btn.style.background).toMatch(/transparent|^$/);
  });

  it("calls onAction when clicked", () => {
    const onAction = vi.fn();
    render(<ActionChip variant="primary" verb="Open" onAction={onAction} />);
    fireEvent.click(screen.getByTestId("action-chip"));
    expect(onAction).toHaveBeenCalledOnce();
  });

  it("renders the ✦ glyph when agentActionId is present", () => {
    render(
      <ActionChip
        variant="primary"
        verb="Send"
        onAction={() => {}}
        agentActionId="agent_123"
      />,
    );
    expect(screen.getByTestId("action-chip-agent-glyph")).toBeInTheDocument();
    expect(screen.getByTestId("action-chip")).toHaveAttribute(
      "data-agent-action-id",
      "agent_123",
    );
  });

  it("does NOT render the ✦ glyph when agentActionId is absent", () => {
    render(<ActionChip variant="primary" verb="Open" onAction={() => {}} />);
    expect(screen.queryByTestId("action-chip-agent-glyph")).toBeNull();
  });

  it("appends ellipsis to the verb when loading=true (externally controlled)", () => {
    render(
      <ActionChip variant="primary" verb="Send" onAction={() => {}} loading />,
    );
    expect(screen.getByRole("button")).toHaveTextContent("Send…");
    expect(screen.getByTestId("action-chip")).toBeDisabled();
  });

  it("is disabled when disabled=true", () => {
    const onAction = vi.fn();
    render(
      <ActionChip
        variant="primary"
        verb="Send"
        onAction={onAction}
        disabled
      />,
    );
    const btn = screen.getByTestId("action-chip");
    expect(btn).toBeDisabled();
    fireEvent.click(btn);
    expect(onAction).not.toHaveBeenCalled();
  });

  it("does NOT call onAction when loading", () => {
    const onAction = vi.fn();
    render(
      <ActionChip
        variant="primary"
        verb="Send"
        onAction={onAction}
        loading
      />,
    );
    fireEvent.click(screen.getByTestId("action-chip"));
    expect(onAction).not.toHaveBeenCalled();
  });

  it("emits dashboard_action_chip_executed with verb/agentActionId/surface/workspaceId on click", () => {
    render(
      <ActionChip
        variant="primary"
        verb="Send"
        onAction={() => {}}
        agentActionId="agent_99"
        surface="momentum"
        workspaceId="ws_1"
      />,
    );
    fireEvent.click(screen.getByTestId("action-chip"));
    expect(posthog.capture).toHaveBeenCalledWith(
      "dashboard_action_chip_executed",
      {
        verb: "Send",
        agentActionId: "agent_99",
        surface: "momentum",
        workspaceId: "ws_1",
      },
    );
  });

  it("does NOT emit telemetry when disabled or loading prevents action", () => {
    const onAction = vi.fn();
    render(
      <ActionChip
        variant="primary"
        verb="Send"
        onAction={onAction}
        disabled
        surface="momentum"
      />,
    );
    fireEvent.click(screen.getByTestId("action-chip"));
    expect(onAction).not.toHaveBeenCalled();
    expect(posthog.capture).not.toHaveBeenCalled();
  });

  it("drives its own loading state when onAction returns a Promise", async () => {
    let resolve!: () => void;
    const onAction = vi.fn(
      () => new Promise<void>((r) => { resolve = r; }),
    );
    render(<ActionChip variant="primary" verb="Send" onAction={onAction} />);

    fireEvent.click(screen.getByTestId("action-chip"));

    // While the promise is pending, internal `pending` flips the loading
    // suffix on.
    await waitFor(() => {
      expect(screen.getByTestId("action-chip")).toHaveAttribute(
        "data-loading",
        "1",
      );
    });

    resolve();
    await waitFor(() => {
      expect(screen.getByTestId("action-chip")).toHaveAttribute(
        "data-loading",
        "0",
      );
    });
  });
});
