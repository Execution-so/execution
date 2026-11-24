import { describe, it, expect, vi } from "vitest";
import { renderWithProviders, screen, fireEvent } from "@/test/test-utils";
import {
  VelocityBlockersCard,
  type VelocityBlocker,
} from "./VelocityBlockersCard";

const noop = () => undefined;

const FIXTURE: VelocityBlocker[] = [
  {
    sev: "critical",
    title: "Finish new corporate website",
    meta: "Type · Blocked · Due Apr 29",
    sub: "Directly related to acquiring consulting clients",
    cta: "Resolve",
    onCtaClick: noop,
  },
  {
    sev: "warning",
    title: "Total active users across all launched AI products",
    meta: "Type · At Risk",
    sub: "KR is at risk and may fall behind",
    cta: "Review",
    onCtaClick: noop,
  },
];

describe("VelocityBlockersCard", () => {
  it("renders the card title as a level-2 heading", () => {
    renderWithProviders(<VelocityBlockersCard blockers={FIXTURE} />);
    expect(screen.getByRole("heading", { level: 2, name: "Velocity blockers" })).toBeInTheDocument();
  });

  it("renders one row per blocker", () => {
    renderWithProviders(<VelocityBlockersCard blockers={FIXTURE} />);
    expect(screen.getAllByTestId("velocity-blocker-row")).toHaveLength(2);
  });

  it("renders critical and warning counts in the header", () => {
    renderWithProviders(<VelocityBlockersCard blockers={FIXTURE} />);
    expect(screen.getByTestId("velocity-blockers-critical-count")).toHaveTextContent(
      "1 CRITICAL",
    );
    expect(screen.getByTestId("velocity-blockers-warning-count")).toHaveTextContent(
      "1 WARNING",
    );
  });

  it("fires onCtaClick when a CTA button is clicked", () => {
    const handler = vi.fn();
    renderWithProviders(
      <VelocityBlockersCard
        blockers={[{ ...FIXTURE[0], onCtaClick: handler }]}
      />,
    );
    fireEvent.click(screen.getByTestId("velocity-blocker-cta"));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("renders the empty state when blockers is empty", () => {
    renderWithProviders(<VelocityBlockersCard blockers={[]} />);
    expect(screen.getByTestId("velocity-blockers-empty")).toBeInTheDocument();
    expect(
      screen.getByText(/No active blockers\. Pace is monitoring your initiatives\./),
    ).toBeInTheDocument();
  });

  it("renders a custom empty state copy", () => {
    renderWithProviders(
      <VelocityBlockersCard blockers={[]} emptyState="Nothing to block you. Ship it." />,
    );
    expect(screen.getByText("Nothing to block you. Ship it.")).toBeInTheDocument();
  });

  it("fires onViewAll when View all is clicked", () => {
    const onViewAll = vi.fn();
    renderWithProviders(
      <VelocityBlockersCard blockers={FIXTURE} onViewAll={onViewAll} />,
    );
    fireEvent.click(screen.getByTestId("velocity-blockers-view-all"));
    expect(onViewAll).toHaveBeenCalledTimes(1);
  });

  it("hides View all when there are no blockers", () => {
    renderWithProviders(
      <VelocityBlockersCard blockers={[]} onViewAll={vi.fn()} />,
    );
    expect(screen.queryByTestId("velocity-blockers-view-all")).toBeNull();
  });

  it("wears the editorial kit with no inline style; frame maps to .card or nothing", () => {
    const { unmount } = renderWithProviders(
      <VelocityBlockersCard blockers={FIXTURE} onViewAll={vi.fn()} />,
    );
    const root = screen.getByTestId("velocity-blockers-card");
    expect(root).toHaveClass("card");
    // DESIGN.md 0.6: no inline style except a truly dynamic, non-colour value. This card has none.
    expect(root.querySelectorAll("[style]")).toHaveLength(0);
    expect(
      screen.getByRole("heading", { level: 2, name: "Velocity blockers" }).parentElement,
    ).toHaveClass("rulehead");
    expect(screen.getByTestId("velocity-blockers-critical-count")).toHaveClass("stamp", "stamp-drift");
    expect(screen.getByTestId("velocity-blockers-warning-count")).toHaveClass("stamp", "stamp-caution");
    expect(screen.getByTestId("velocity-blockers-view-all")).toHaveClass("btn", "btn-line", "btn-sm");
    const rows = screen.getAllByTestId("velocity-blocker-row");
    expect(rows[0]).toHaveClass("row");
    expect(rows[0].querySelector(".dot")).toHaveClass("bg-(--drift)");
    expect(rows[0].querySelector(".stamp")).toHaveClass("stamp-drift");
    expect(rows[1].querySelector(".dot")).toHaveClass("bg-(--caution)");
    expect(rows[1].querySelector(".stamp")).toHaveClass("stamp-caution");
    expect(screen.getAllByTestId("velocity-blocker-cta")[0]).toHaveClass("btn", "btn-line", "btn-sm");
    unmount();

    // frame="none" (what Momentum passes) adds no box: Momentum's own test asserts zero .card in main.
    renderWithProviders(<VelocityBlockersCard blockers={FIXTURE} frame="none" />);
    expect(screen.getByTestId("velocity-blockers-card")).not.toHaveClass("card");
  });

  it("rows expose a severity data attribute", () => {
    renderWithProviders(<VelocityBlockersCard blockers={FIXTURE} />);
    const rows = screen.getAllByTestId("velocity-blocker-row");
    expect(rows[0].dataset.severity).toBe("critical");
    expect(rows[1].dataset.severity).toBe("warning");
  });

  it("sets the meta line in the kit mono class, not the Tailwind font-mono utility", () => {
    renderWithProviders(<VelocityBlockersCard blockers={FIXTURE} />);
    const meta = screen.getByText("Type · Blocked · Due Apr 29");
    expect(meta).toHaveClass("caption", "mono");
    expect(meta).not.toHaveClass("font-mono");
  });

  it("lets a long claim wrap to two lines and the stamp drop under it on a narrow row", () => {
    // Measured 2026-09-07 on Momentum: the claim got 149px beside the stamp at
    // 393 and truncated to one line at 1360 too (486px for a 60-char claim).
    renderWithProviders(<VelocityBlockersCard blockers={FIXTURE} />);
    const title = screen.getByText("Finish new corporate website");
    expect(title).toHaveClass("line-clamp-3", "sm:line-clamp-2");
    expect(title).not.toHaveClass("truncate");
    expect(title.parentElement).toHaveClass("flex-wrap", "items-start");
  });
});
