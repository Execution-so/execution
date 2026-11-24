import { describe, it, expect } from "vitest";
import { renderWithProviders, screen } from "@/test/test-utils";
import { ProfileField } from "./ProfileField";

describe("ProfileField", () => {
  it("shows the value and a check when filled", () => {
    const { container } = renderWithProviders(
      <ProfileField label="Headcount" value="12 people" idx={0} />,
    );
    expect(screen.getByText("Headcount")).toBeInTheDocument();
    expect(screen.getByText("12 people")).toBeInTheDocument();
    expect(container.querySelector("polyline")).toBeTruthy();
  });

  it("shows 'listening…' when empty and renders no check", () => {
    const { container } = renderWithProviders(
      <ProfileField label="Cadence" value="" idx={3} />,
    );
    expect(screen.getByText("listening…")).toBeInTheDocument();
    expect(container.querySelector("polyline")).toBeNull();
  });

  it("marks the checkmark decorative (aria-hidden) for screen readers", () => {
    const { container } = renderWithProviders(
      <ProfileField label="Stage" value="Seed" idx={1} />,
    );
    expect(container.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
  });

  it("flashes when a field transitions empty -> filled", () => {
    const { container, rerender } = renderWithProviders(
      <ProfileField label="Stage" value="" idx={1} />,
    );
    expect(container.firstChild).not.toHaveClass("pf-flash-row");
    rerender(<ProfileField label="Stage" value="Seed" idx={1} />);
    expect(container.firstChild).toHaveClass("pf-flash-row");
  });

  it("does NOT flash when it mounts already filled (reload guard)", () => {
    const { container } = renderWithProviders(
      <ProfileField label="Stage" value="Seed" idx={1} />,
    );
    expect(container.firstChild).not.toHaveClass("pf-flash-row");
  });
});
