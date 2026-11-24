import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PlansHeader } from "./PlansHeader";

const props = {
  totals: { plans: 2, krs: 5, initiatives: 3 },
  views: [
    { id: "list", label: "List" },
    { id: "timeline", label: "Timeline" },
  ],
  viewMode: "list",
  onViewModeChange: () => {},
  onQuickCreate: () => {},
  onCreateWithAI: () => {},
};
const views = () =>
  within(screen.getByTestId("plans-view-toggle"))
    .getAllByRole("button")
    .map((button) => button.textContent);

// protects=the view seg offers the views the page hands it, in order, and marks the one shown;
// fails_when=the header adds, drops or reorders a view, or a click does not ask for that view.
describe("PlansHeader view toggle", () => {
  it("offers the views it is given, in order", () => {
    render(<PlansHeader {...props} />);
    expect(views()).toEqual(["List", "Timeline"]);
    expect(screen.getByTestId("plans-view-toggle-list")).toHaveAttribute("aria-pressed", "true");
  });

  it("asks for the view clicked", async () => {
    const onViewModeChange = vi.fn();
    render(<PlansHeader {...props} onViewModeChange={onViewModeChange} />);
    await userEvent.click(screen.getByTestId("plans-view-toggle-timeline"));
    expect(onViewModeChange).toHaveBeenCalledWith("timeline");
  });
});
