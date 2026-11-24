import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderWithProviders, screen, fireEvent } from "@/test/test-utils";
import { PaceNudgesRail } from "./PaceNudgesRail";
import type { PaceNudge } from "@/hooks/use-pace-nudges";

vi.mock("@/hooks/use-density", () => ({
  useDensity: () => ({ rowGap: 4, rowPadY: 12, cardPad: 16, cardStackGap: 16 }),
}));

const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    error: (...args: unknown[]) => toastError(...args),
    success: vi.fn(),
  },
}));

const NUDGES_FIXTURE: PaceNudge[] = [
  {
    id: "n1",
    text: '"Finish new corporate website" is blocked - 11 days now.',
    severity: "red",
    entityType: "driftFinding",
    entityId: "f1",
    teamId: null,
    when: "2h ago",
    createdAt: "2026-05-11T10:00:00.000Z",
  },
  {
    id: "n2",
    text: "Total active users is flat - KR may slip.",
    severity: "amber",
    entityType: "kr",
    entityId: "kr2",
    teamId: null,
    when: "1d ago",
    createdAt: "2026-05-10T10:00:00.000Z",
  },
  {
    id: "n3",
    text: "Number of AI products publicly launched: 0 this week.",
    severity: "violet",
    entityType: "driftFinding",
    entityId: "f3",
    teamId: null,
    when: "2d ago",
    createdAt: "2026-05-09T10:00:00.000Z",
  },
];

// Build a minimal stub matching the React Query result shape PaceNudgesRail uses.
// We mirror just the slice the component reads.
type StubQuery = ReturnType<
  typeof import("@/hooks/use-pace-nudges").usePaceNudges
>;

function stub(partial: Partial<StubQuery>): StubQuery {
  return {
    data: undefined,
    isError: false,
    isLoading: false,
    isFetching: false,
    refetch: vi.fn(),
    ...partial,
  } as unknown as StubQuery;
}

describe("PaceNudgesRail", () => {
  beforeEach(() => {
    toastError.mockClear();
  });

  it("renders the section with accessible name", () => {
    renderWithProviders(
      <PaceNudgesRail
        workspaceId="ws-1"
        nudgesOverride={stub({ data: { nudges: NUDGES_FIXTURE } })}
      />,
    );
    expect(
      screen.getByRole("region", { name: "Pace nudges" }),
    ).toBeInTheDocument();
  });

  it("renders one row per nudge", () => {
    renderWithProviders(
      <PaceNudgesRail
        workspaceId="ws-1"
        nudgesOverride={stub({ data: { nudges: NUDGES_FIXTURE } })}
      />,
    );
    expect(screen.getAllByTestId("pace-nudges-rail-row")).toHaveLength(3);
  });

  it("renders nudge text and timestamp", () => {
    renderWithProviders(
      <PaceNudgesRail
        workspaceId="ws-1"
        nudgesOverride={stub({ data: { nudges: NUDGES_FIXTURE } })}
      />,
    );
    expect(
      screen.getByText(
        /Finish new corporate website" is blocked - 11 days now\./,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("2h ago")).toBeInTheDocument();
    expect(screen.getByText("1d ago")).toBeInTheDocument();
  });

  it("renders severity dots with the matching severity", () => {
    renderWithProviders(
      <PaceNudgesRail
        workspaceId="ws-1"
        nudgesOverride={stub({ data: { nudges: NUDGES_FIXTURE } })}
      />,
    );
    const rows = screen.getAllByTestId("pace-nudges-rail-row");
    expect(rows[0]).toHaveAttribute("data-severity", "red");
    expect(rows[1]).toHaveAttribute("data-severity", "amber");
    expect(rows[2]).toHaveAttribute("data-severity", "violet");
  });

  it("renders header count when populated", () => {
    renderWithProviders(
      <PaceNudgesRail
        workspaceId="ws-1"
        nudgesOverride={stub({ data: { nudges: NUDGES_FIXTURE } })}
      />,
    );
    expect(screen.getByTestId("rail-header-count")).toHaveTextContent("3");
  });

  it("renders empty state when nudges are empty", () => {
    renderWithProviders(
      <PaceNudgesRail
        workspaceId="ws-1"
        nudgesOverride={stub({ data: { nudges: [] } })}
      />,
    );
    expect(screen.getByTestId("pace-nudges-rail-empty")).toBeInTheDocument();
    expect(
      screen.getByText(
        /No nudges yet - Pace will surface findings as your drift signals fire\./,
      ),
    ).toBeInTheDocument();
    // No count badge when empty (count omitted)
    expect(screen.queryByTestId("rail-header-count")).not.toBeInTheDocument();
  });

  it("renders empty state while loading (data undefined)", () => {
    renderWithProviders(
      <PaceNudgesRail
        workspaceId="ws-1"
        nudgesOverride={stub({ data: undefined, isLoading: true })}
      />,
    );
    expect(screen.getByTestId("pace-nudges-rail-empty")).toBeInTheDocument();
    expect(screen.getByRole("region")).toHaveAttribute("aria-busy", "true");
  });

  it("renders error UI + fires Sonner toast on query error", () => {
    const refetch = vi.fn();
    renderWithProviders(
      <PaceNudgesRail
        workspaceId="ws-1"
        nudgesOverride={stub({
          data: undefined,
          isError: true,
          refetch,
        })}
      />,
    );
    expect(screen.getByTestId("pace-nudges-rail-error")).toBeInTheDocument();
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError.mock.calls[0][0]).toMatch(/Couldn't load Pace nudges/);
  });

  it("Retry button calls refetch", () => {
    const refetch = vi.fn();
    renderWithProviders(
      <PaceNudgesRail
        workspaceId="ws-1"
        nudgesOverride={stub({
          data: undefined,
          isError: true,
          refetch,
        })}
      />,
    );
    const retry = screen.getByTestId("pace-nudges-rail-retry");
    fireEvent.click(retry);
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
