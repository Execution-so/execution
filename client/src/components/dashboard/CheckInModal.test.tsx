import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/test-utils";
import { CheckInModal } from "./CheckInModal";
import type { KeyResult } from "@/hooks/use-api";

vi.mock("@/hooks/use-formatted-date", () => ({ useFormattedDate: () => () => "13 Nov 2026" }));

const kr: KeyResult = {
  id: "kr-1",
  objectiveId: "obj-1",
  title: "Triple weekly active users",
  description: null,
  ownerId: "user-1",
  baseline: "300",
  target: "900",
  currentValue: "450",
  progressPercentage: "25",
  unit: "users",
  status: "on_track",
  weight: "1",
  measurementFrequency: "weekly",
  orderIndex: 0,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

const open = (keyResult: KeyResult) =>
  renderWithProviders(
    <CheckInModal isOpen onClose={() => {}} keyResult={keyResult} workspaceId="ws-1" planId="plan-1" />,
  );

describe("CheckInModal baseline line", () => {
  it("shows the current value and the baseline when both are measured", () => {
    open(kr);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Current: 450 users");
    expect(dialog).toHaveTextContent("Baseline: 300 users");
  });

  it("on a Key Result with no baseline, says it is not measured and this check-in sets the baseline", () => {
    open({ ...kr, baseline: null, currentValue: null });
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Current: Not measured yet - Target: 900 users");
    expect(dialog).toHaveTextContent("This first check-in sets the baseline.");
    expect(dialog).not.toHaveTextContent("Baseline: 0");
    expect(screen.getByRole("spinbutton")).not.toHaveAttribute("placeholder", "0");
  });
});
