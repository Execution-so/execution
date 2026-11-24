import { describe, it, expect, vi } from "vitest";
import { renderWithProviders, screen } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";

import { RailHeader } from "./RailHeader";

describe("RailHeader", () => {
  it("renders the title and icon", () => {
    renderWithProviders(<RailHeader icon="sparkles" title="For you" />);
    expect(screen.getByText("For you")).toBeInTheDocument();
    expect(screen.getByTestId("rail-header")).toBeInTheDocument();
  });

  it("renders a count badge when count is provided", () => {
    renderWithProviders(<RailHeader icon="sparkles" title="For you" count={4} />);
    const badge = screen.getByTestId("rail-header-count");
    expect(badge.textContent).toBe("4");
  });

  it("renders a count badge of 0 (falsy but valid)", () => {
    renderWithProviders(<RailHeader icon="sparkles" title="For you" count={0} />);
    const badge = screen.getByTestId("rail-header-count");
    expect(badge.textContent).toBe("0");
  });

  it("omits the count badge when count is undefined", () => {
    renderWithProviders(<RailHeader icon="sparkles" title="For you" />);
    expect(screen.queryByTestId("rail-header-count")).not.toBeInTheDocument();
  });

  it("renders a clickable CTA button when ctaLabel + onCtaClick are provided", async () => {
    const onCtaClick = vi.fn();
    renderWithProviders(
      <RailHeader
        icon="sparkles"
        title="For you"
        count={4}
        ctaLabel="See all"
        onCtaClick={onCtaClick}
      />,
    );
    const cta = screen.getByTestId("rail-header-cta");
    expect(cta.tagName).toBe("BUTTON");
    expect(cta.textContent).toBe("See all");
    await userEvent.click(cta);
    expect(onCtaClick).toHaveBeenCalledTimes(1);
  });

  it("renders a non-interactive CTA when ctaLabel is set without onCtaClick", () => {
    renderWithProviders(
      <RailHeader icon="sparkles" title="For you" ctaLabel="See all" />,
    );
    const cta = screen.getByTestId("rail-header-cta");
    expect(cta.tagName).toBe("SPAN");
    expect(cta.textContent).toBe("See all");
  });

  it("omits the CTA when no ctaLabel is provided", () => {
    renderWithProviders(<RailHeader icon="sparkles" title="For you" />);
    expect(screen.queryByTestId("rail-header-cta")).not.toBeInTheDocument();
  });

  it("falls back to the default icon for unknown icon keys", () => {
    renderWithProviders(<RailHeader icon="not-a-real-icon" title="For you" />);
    // Component shouldn't crash and should still render its title.
    expect(screen.getByText("For you")).toBeInTheDocument();
  });
});
