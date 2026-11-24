import { describe, it, expect } from "vitest";
import { renderWithProviders, screen } from "@/test/test-utils";
import { PhaseDot } from "./PhaseDot";

describe("PhaseDot", () => {
  it("renders a checkmark when status is done", () => {
    const { container } = renderWithProviders(
      <PhaseDot status="done" label="Reading context" idx={0} total={6} />,
    );
    expect(container.querySelector("polyline")).toBeTruthy();
    expect(screen.getByText("Reading context")).toBeInTheDocument();
  });

  it("renders a violet inner dot when status is active", () => {
    const { container } = renderWithProviders(
      <PhaseDot status="active" label="Drafting" idx={3} total={6} />,
    );
    expect(container.querySelector("polyline")).toBeNull();
    expect(screen.getByText("Drafting")).toBeInTheDocument();
  });

  it("renders muted when status is pending", () => {
    renderWithProviders(<PhaseDot status="pending" label="Mapping" idx={5} total={6} />);
    expect(screen.getByText("Mapping")).toBeInTheDocument();
  });
});
