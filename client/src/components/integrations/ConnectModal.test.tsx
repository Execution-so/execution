import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { ConnectModal } from "./ConnectModal";

const entry = {
  catalogKey: "hubspot",
  displayName: "HubSpot",
  category: "crm" as const,
  status: "supported_now" as const,
  logoUrl: null,
  capabilityBlurb: "Read where deals stand.",
  connected: false,
};

const surfaceEntry = { ...entry, status: "surface_integration" as const, displayName: "Metabase" };

describe("ConnectModal", () => {
  it("shows the app capability and a Connect CTA, and fires onConfirm", () => {
    const onConfirm = vi.fn();
    render(
      <ConnectModal
        entry={entry}
        open
        onConfirm={onConfirm}
        onClose={() => {}}
        isConnecting={false}
      />
    );
    expect(screen.getByText("HubSpot")).toBeInTheDocument();
    expect(screen.getByText(/Read where deals stand/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /connect via oauth/i }));
    expect(onConfirm).toHaveBeenCalled();
  });

  it("renders nothing when closed", () => {
    render(
      <ConnectModal
        entry={entry}
        open={false}
        onConfirm={() => {}}
        onClose={() => {}}
        isConnecting={false}
      />
    );
    expect(screen.queryByText("HubSpot")).not.toBeInTheDocument();
  });

  it("disables the CTA while connecting", () => {
    render(
      <ConnectModal
        entry={entry}
        open
        isConnecting
        onConfirm={() => {}}
        onClose={() => {}}
      />
    );
    expect(screen.getByRole("button", { name: /connecting/i })).toBeDisabled();
  });

  it("keeps Cancel ENABLED while connecting (the user's escape hatch)", () => {
    // The Confirm CTA is disabled mid-connect, but Cancel must stay live so a user
    // who closed the OAuth popup can bail immediately instead of waiting out the poll.
    render(
      <ConnectModal
        entry={entry}
        open
        isConnecting
        onConfirm={() => {}}
        onClose={() => {}}
        onCancel={() => {}}
      />
    );
    expect(screen.getByRole("button", { name: /cancel/i })).toBeEnabled();
  });

  it("clicking Cancel while connecting fires onCancel (abort), not onClose", () => {
    const onCancel = vi.fn();
    const onClose = vi.fn();
    render(
      <ConnectModal
        entry={entry}
        open
        isConnecting
        onConfirm={() => {}}
        onClose={onClose}
        onCancel={onCancel}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  // ── Status-branched modal copy + a11y (design review D3-D13) ──────────────

  it("(16a) supported_now → verified modal sentence (hand-tested, approval)", () => {
    render(<ConnectModal entry={entry} open isConnecting={false} onConfirm={() => {}} onClose={() => {}} />);
    expect(
      screen.getByText(/Pace's HubSpot toolkit is hand-tested/),
    ).toBeInTheDocument();
    expect(screen.getByText(/anything it writes asks for your approval first/)).toBeInTheDocument();
  });

  // fails_when=the dialog promises approval for writes to a workspace whose Pace writes to no tool
  it("(16a, read only) supported_now → the sentence promises reads and says nothing of writes", () => {
    render(<ConnectModal entry={entry} readOnly open isConnecting={false} onConfirm={() => {}} onClose={() => {}} />);
    expect(screen.getByText(/Pace's HubSpot toolkit is hand-tested, and it can read your data right away\.$/)).toBeInTheDocument();
    expect(screen.queryByText(/writes/)).toBeNull();
  });

  it("(16b) surface_integration → core-actions modal sentence", () => {
    render(<ConnectModal entry={surfaceEntry} open isConnecting={false} onConfirm={() => {}} onClose={() => {}} />);
    expect(
      screen.getByText(/Pace maps Metabase's core actions automatically/),
    ).toBeInTheDocument();
    // Must NOT show the verified hand-tested copy.
    expect(screen.queryByText(/hand-tested/)).not.toBeInTheDocument();
  });

  it("(17) Escape closes the modal, but not while connecting", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <ConnectModal entry={entry} open isConnecting onConfirm={() => {}} onClose={onClose} />,
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    rerender(<ConnectModal entry={entry} open isConnecting={false} onConfirm={() => {}} onClose={onClose} />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("(18) dialog carries aria-modal", () => {
    render(<ConnectModal entry={entry} open isConnecting={false} onConfirm={() => {}} onClose={() => {}} />);
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-modal", "true");
  });

  it("(19) focus returns to the trigger button when the modal closes", () => {
    // Append a trigger button directly to body and focus it before the modal opens.
    const trigger = document.createElement("button");
    trigger.textContent = "Open modal";
    document.body.appendChild(trigger);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    const { rerender, unmount } = render(
      <ConnectModal entry={entry} open isConnecting={false} onConfirm={() => {}} onClose={() => {}} />,
    );

    // Modal is open — focus is now on Cancel.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /cancel/i }));

    // Close the modal (open → false).
    rerender(
      <ConnectModal entry={entry} open={false} isConnecting={false} onConfirm={() => {}} onClose={() => {}} />,
    );

    // Focus must return to the trigger.
    expect(document.activeElement).toBe(trigger);

    unmount();
    document.body.removeChild(trigger);
  });

  it("(20) focus trap skips disabled Confirm button while connecting", () => {
    render(
      <ConnectModal entry={entry} open isConnecting onConfirm={() => {}} onClose={() => {}} />,
    );
    // While connecting, Tab should be a no-op (trap is skipped).
    const cancel = screen.getByRole("button", { name: /cancel/i });
    act(() => { cancel.focus(); });
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Tab" });
    // Focus must NOT have moved to the disabled Confirm button.
    expect(document.activeElement).not.toBe(screen.getByRole("button", { name: /connecting/i }));
  });

  it("(21) Tab is trapped on Cancel while connecting — focus can't escape the modal", () => {
    // Cancel is now the ONLY enabled control mid-connect. The trap must pin Tab to
    // it (preventDefault) so keyboard focus can't fall through to the page behind
    // the still-blocking backdrop.
    render(
      <ConnectModal entry={entry} open isConnecting onConfirm={() => {}} onClose={() => {}} onCancel={() => {}} />,
    );
    const cancel = screen.getByRole("button", { name: /cancel/i });
    act(() => { cancel.focus(); });
    // fireEvent.keyDown returns false when the handler called preventDefault.
    const notPrevented = fireEvent.keyDown(screen.getByRole("dialog"), { key: "Tab" });
    expect(notPrevented).toBe(false); // default prevented → focus trapped
    expect(document.activeElement).toBe(cancel);
  });
});
