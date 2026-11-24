import { ReactElement } from "react";
import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";

/**
 * Phase C-1 Task 3 — parameterized density application tests.
 *
 * Per eng review fix 2.2: ONE file using `describe.each(surfaces)` instead of
 * 5+ near-identical per-surface test files. Each surface row asserts that the
 * mocked compact density token (`rowGap` / `rowPadY` / `cardPad` /
 * `cardStackGap`) lands as inline CSS on the data-testid we wired in.
 *
 * Mocking strategy: every surface mocks `@/hooks/use-density` to a known
 * compact bundle, plus whatever data hooks the component needs to render
 * happy-path JSX. The point is to verify the token wires through, NOT to
 * exercise the surface's full data flow (those tests live elsewhere).
 *
 * NOTE on viewport: `spacious` density expands to rowPadY 16 + cardPad 24 +
 * cardStackGap 24. Verifying that those values don't break layout at 390px
 * mobile width is a manual smoke-test (Step 3.5 of the plan), NOT covered
 * here — vitest/jsdom can't reliably exercise viewport overflow.
 */

// ---------- Shared density mock (compact tokens for assertions) ----------
vi.mock("@/hooks/use-density", () => ({
  useDensity: () => ({
    rowGap: 2,
    rowPadY: 8,
    cardPad: 12,
    cardStackGap: 12,
  }),
}));

// ---------- Per-surface dependency mocks ----------

// AttentionStrip needs useAuth (slot features), useDashboardPrefs, AttentionSlot, AttentionSlotPicker.
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ currentWorkspace: null }) }));
vi.mock("@/hooks/use-dashboard-prefs", () => ({
  useDashboardPrefs: () => ({
    dashboardDefault: "strategy",
    dashboardAttentionSlots: "drift,decisions,agent_actions,pace_insights",
  }),
}));

vi.mock("@/components/dashboard/AttentionSlot", () => ({
  AttentionSlot: ({ slotKey }: { slotKey: string }) => (
    <div data-testid={`mock-slot-${slotKey}`}>{slotKey}</div>
  ),
}));

vi.mock("@/components/dashboard/AttentionSlotPicker", () => ({
  AttentionSlotPicker: () => null,
}));

// ---------- Imports of surfaces under test ----------
// Imports go AFTER vi.mock() declarations are hoisted by vitest.
import { AttentionStrip } from "@/components/dashboard/AttentionStrip";
import { InitiativeRowDesktop } from "@/components/initiatives/InitiativeRowDesktop";
import { TeamKRsCard } from "@/components/dashboard/team/TeamKRsCard";
import { RecentActivityCard } from "@/components/dashboard/team/RecentActivityCard";
import type { Initiative } from "@/hooks/use-api";
import type { TeamKr, ActivityItem } from "@/hooks/use-team-dashboard";

// ---------- Test fixtures ----------
const fakeInitiative: Initiative = {
  id: "init-1",
  workspaceId: "ws-1",
  title: "Test initiative",
  description: "Some description",
  status: "in_progress",
  priority: "medium",
  ownerId: "user-1",
  teamId: "team-1",
  startDate: null,
  endDate: "2026-06-01",
  progressPercentage: "42",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  // Non-essentials cast loose — the row component ignores extras
} as unknown as Initiative;

const fakeKr: TeamKr = {
  id: "kr-1",
  title: "Ship density tokens",
  planName: "Q2 Plan",
  objectiveTitle: "Polish v2 UX",
  status: "on_track",
  progressPct: 50,
  isPast: false,
} as unknown as TeamKr;

const fakeActivity: ActivityItem = {
  id: "evt-1",
  eventType: "checkin_submitted",
  payload: { title: "weekly check-in" },
  userFullName: "Sohaib",
  createdAt: new Date().toISOString(),
} as unknown as ActivityItem;

// ---------- Surface table for describe.each ----------
type SurfaceCase = {
  /** Display name for the test output */
  name: string;
  /** Render function returning the JSX under test */
  render: () => ReactElement;
  /** data-testid of the element that should receive the density token */
  testId: string;
  /** CSS property to assert on (style object key, e.g. `gap`, `paddingTop`) */
  styleKey: keyof CSSStyleDeclaration;
  /** Expected CSS value (string with px) */
  expected: string;
  /** Token name being verified — useful in failure output */
  token: "rowGap" | "rowPadY" | "cardPad" | "cardStackGap";
};

const surfaces: SurfaceCase[] = [
  {
    name: "AttentionStrip — slot grid uses cardStackGap",
    render: () => <AttentionStrip />,
    testId: "attention-row",
    styleKey: "gap",
    expected: "12px",
    token: "cardStackGap",
  },
  {
    name: "InitiativeRowDesktop — vertical padding uses rowPadY",
    render: () => <InitiativeRowDesktop initiative={fakeInitiative} />,
    testId: "initiative-row-desktop",
    styleKey: "paddingTop",
    expected: "8px",
    token: "rowPadY",
  },
  {
    name: "TeamKRsCard — card body uses cardPad",
    render: () => <TeamKRsCard keyResults={[fakeKr]} />,
    testId: "team-krs-card",
    styleKey: "padding",
    expected: "12px",
    token: "cardPad",
  },
  {
    name: "RecentActivityCard — card body uses cardPad",
    render: () => <RecentActivityCard items={[fakeActivity]} />,
    testId: "recent-activity-card",
    styleKey: "padding",
    expected: "12px",
    token: "cardPad",
  },
];

describe("density application across v2 surfaces", () => {
  describe.each(surfaces)("$name", ({ render: renderFn, testId, styleKey, expected, token }) => {
    it(`applies ${token} (=${expected}) to [data-testid='${testId}']`, () => {
      const { container } = render(renderFn());
      const node = container.querySelector(`[data-testid='${testId}']`) as HTMLElement | null;
      expect(node).not.toBeNull();
      // We assert via inline style so density tokens are verifiable independent
      // of any computed-style cascading (jsdom doesn't run a real CSS engine).
      expect(node!.style[styleKey as any]).toBe(expected);
    });
  });
});
