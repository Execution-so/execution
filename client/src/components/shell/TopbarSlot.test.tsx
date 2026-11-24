import { useRef, useState, useEffect } from "react";
import { describe, it, expect } from "vitest";
import { render, screen, act } from "@testing-library/react";
import {
  TopbarSlot,
  TopbarSlotProvider,
  useTopbarSlotFilled,
} from "./TopbarSlot";

/**
 * Mounts a real <div> as the portal target so the slot has somewhere to
 * portal into, exactly as AppLayout will. Exposes a "filled?" line in the
 * topbar mock so we can assert the fallback-suppression behavior.
 */
function Harness({ children }: { children: React.ReactNode }) {
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  return (
    <TopbarSlotProvider target={target}>
      <header>
        <div data-testid="topbar-target" ref={setTarget} />
        <FilledIndicator />
      </header>
      <main>{children}</main>
    </TopbarSlotProvider>
  );
}

function FilledIndicator() {
  const filled = useTopbarSlotFilled();
  return <span data-testid="filled-flag">{filled ? "yes" : "no"}</span>;
}

describe("TopbarSlot", () => {
  it("portals its children into the provider's target", () => {
    render(
      <Harness>
        <TopbarSlot>
          <span data-testid="slot-content">Plans › Q2 2026</span>
        </TopbarSlot>
      </Harness>,
    );

    const target = screen.getByTestId("topbar-target");
    const content = screen.getByTestId("slot-content");
    expect(target).toContainElement(content);
  });

  it("flips slotCount filled flag while mounted", () => {
    const { unmount } = render(
      <Harness>
        <TopbarSlot>
          <span>x</span>
        </TopbarSlot>
      </Harness>,
    );

    expect(screen.getByTestId("filled-flag").textContent).toBe("yes");
    unmount();
    // After unmount the harness is gone too, so we can't query — just
    // assert that nothing threw.
    expect(true).toBe(true);
  });

  it("reports filled=no when no slot is mounted", () => {
    render(<Harness>nothing</Harness>);
    expect(screen.getByTestId("filled-flag").textContent).toBe("no");
  });

  it("renders nothing when the provider has no target yet", () => {
    // Mount provider with explicit target=null. The slot must render null
    // (not throw) so AppLayout can render the slot's children before the
    // portal target div has been created on first paint.
    const { container } = render(
      <TopbarSlotProvider target={null}>
        <TopbarSlot>
          <span data-testid="should-not-render">x</span>
        </TopbarSlot>
      </TopbarSlotProvider>,
    );
    expect(container.querySelector('[data-testid="should-not-render"]')).toBeNull();
  });

  it("throws when used outside of a provider", () => {
    // Suppress React's automatic console.error during the render that
    // throws. We're asserting on the throw, not the noisy DEV log.
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() =>
      render(
        <TopbarSlot>
          <span>x</span>
        </TopbarSlot>,
      ),
    ).toThrow(/outside of a TopbarSlotProvider|outside of TopbarSlotProvider/i);
    errSpy.mockRestore();
  });

  it("decrements slotCount when slot unmounts so AppLayout can show its fallback again", () => {
    function Toggle() {
      const [show, setShow] = useState(true);
      return (
        <Harness>
          <button data-testid="toggle" onClick={() => setShow((s) => !s)}>
            x
          </button>
          {show && (
            <TopbarSlot>
              <span>content</span>
            </TopbarSlot>
          )}
        </Harness>
      );
    }
    render(<Toggle />);

    expect(screen.getByTestId("filled-flag").textContent).toBe("yes");
    act(() => {
      screen.getByTestId("toggle").click();
    });
    expect(screen.getByTestId("filled-flag").textContent).toBe("no");
  });
});

// vi import — vitest globals are off so we import explicitly.
import { vi } from "vitest";
