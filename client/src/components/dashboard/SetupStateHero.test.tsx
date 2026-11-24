import { BRAND } from "@shared/brand";
import { describe, it, expect, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import { renderWithProviders, screen } from "@/test/test-utils";
import {
  SetupStateHero,
  computeStepStatuses,
  type SetupStateHeroProps,
} from "./SetupStateHero";
import type { WorkspaceSetupState } from "@/hooks/use-setup-state";

const baseState: WorkspaceSetupState = {
  reviewedDrafts: false,
  createdTeam: false,
  invitedTeammates: false,
  connectedTools: false,
  teamStep: true,
  isComplete: false,
};

function renderHero(
  override: Partial<SetupStateHeroProps> = {},
  state: WorkspaceSetupState = baseState,
) {
  return renderWithProviders(
    <SetupStateHero
      workspaceId="ws-1"
      setupStateOverride={state}
      {...override}
    />,
  );
}

describe("computeStepStatuses", () => {
  it("marks the first step active when nothing is done", () => {
    const result = computeStepStatuses({ ...baseState });
    expect(result.reviewedDrafts).toBe("active");
    expect(result.createdTeam).toBe("todo");
    expect(result.invitedTeammates).toBe("todo");
    expect(result.connectedTools).toBe("todo");
  });

  it("marks completed steps done and the next incomplete one active", () => {
    const result = computeStepStatuses({
      ...baseState,
      reviewedDrafts: true,
      createdTeam: true,
    });
    expect(result.reviewedDrafts).toBe("done");
    expect(result.createdTeam).toBe("done");
    expect(result.invitedTeammates).toBe("active");
    expect(result.connectedTools).toBe("todo");
  });

  it("marks all done when every step completes", () => {
    const result = computeStepStatuses({
      ...baseState,
      reviewedDrafts: true,
      createdTeam: true,
      invitedTeammates: true,
      connectedTools: true,
    });
    expect(result.reviewedDrafts).toBe("done");
    expect(result.createdTeam).toBe("done");
    expect(result.invitedTeammates).toBe("done");
    expect(result.connectedTools).toBe("done");
  });

  it("handles non-sequential completion (later step done before earlier)", () => {
    const result = computeStepStatuses({
      ...baseState,
      connectedTools: true,
    });
    expect(result.reviewedDrafts).toBe("active");
    expect(result.connectedTools).toBe("done");
    // Once an active is assigned, subsequent incomplete remain 'todo'
    expect(result.createdTeam).toBe("todo");
    expect(result.invitedTeammates).toBe("todo");
  });
});

describe("SetupStateHero", () => {
  it("renders all 4 checklist steps", () => {
    renderHero();
    expect(screen.getByTestId("setup-step-reviewedDrafts")).toBeInTheDocument();
    expect(screen.getByTestId("setup-step-createdTeam")).toBeInTheDocument();
    expect(screen.getByTestId("setup-step-invitedTeammates")).toBeInTheDocument();
    expect(screen.getByTestId("setup-step-connectedTools")).toBeInTheDocument();
  });

  // Cloud Free and self-host allow one team, and the default team is it.
  it("leaves the team step off a tier with one team, and counts three steps", () => {
    renderHero({}, { ...baseState, teamStep: false, reviewedDrafts: true });
    expect(screen.queryByTestId("setup-step-createdTeam")).not.toBeInTheDocument();
    expect(screen.getByTestId("setup-step-invitedTeammates")).toHaveAttribute("data-status", "active");
    expect(screen.getByText("3 steps · ~4 minutes")).toBeInTheDocument();
    expect((screen.getByTestId("setup-state-hero-progress-fill") as HTMLElement).style.width).toBe(`${(1 / 3) * 100}%`);
  });

  it("owns the page h1 (R23) and keeps the tour anchor on it", () => {
    renderHero();
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1).toHaveAttribute("id", "setup-state-hero-title");
    expect(h1).toHaveAttribute("data-tour-anchor", "momentum-header");
  });

  it("stacks the checklist and tip into one column on phones", () => {
    renderHero();
    // The tip's parent is the two-column grid; at 393px it measured
    // 202px + 144px side by side, squeezing every step to 20 lines.
    const grid = screen.getByTestId("setup-state-hero-tip").parentElement!;
    expect(grid).toHaveClass("grid-cols-1");
    expect(grid.className).toMatch(/md:grid-cols-\[/);
  });

  it("lets a step's CTA wrap under its text instead of squeezing the text", () => {
    renderHero();
    // Measured at 393px: text column width 0, CTA flexShrink 0.
    expect(screen.getByTestId("setup-step-reviewedDrafts")).toHaveClass("flex-wrap");
  });

  it("wears the editorial kit, not the v2 violet banner", () => {
    // Rebrand phase 3 left this hero on inline v2 styles: a violet-tinted
    // welcome box, gradient CTAs and mono violet tags. The kit vocabulary
    // (0.5) covers every piece, so the classes are asserted and no inline
    // style is left on the welcome block.
    renderHero({ onSkip: vi.fn() }, { ...baseState, reviewedDrafts: true });
    expect(screen.getByTestId("setup-state-hero-welcome")).not.toHaveAttribute("style");
    expect(screen.getByRole("heading", { level: 2, name: /get started/i }).parentElement).toHaveClass("rulehead");
    expect(screen.getByTestId("setup-step-reviewedDrafts-done")).toHaveClass("stamp", "stamp-steady");
    expect(screen.getByTestId("setup-step-createdTeam-next-up")).toHaveClass("stamp", "stamp-accent");
    expect(screen.getByTestId("setup-step-createdTeam-cta")).toHaveClass("btn", "btn-ink");
    expect(screen.getByTestId("setup-step-invitedTeammates-cta")).toHaveClass("btn", "btn-line");
    expect(screen.getByTestId("setup-state-hero-skip")).toHaveClass("btn", "btn-line");
  });

  it("renders the welcome banner with the PACE · READY pill", () => {
    renderHero();
    expect(screen.getByText("PACE · READY")).toBeInTheDocument();
    expect(screen.getByText(/^Welcome to /i)).toHaveTextContent(`Welcome to ${BRAND.name}`);
  });

  it("shows the personalised draft summary when paceDraftSummary is provided", () => {
    renderHero({
      paceDraftSummary: { plans: 3, keyResults: 9, initiatives: 14 },
    });
    expect(
      screen.getByText(/3 plans, 9 key results,/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/14 initiatives/i)).toBeInTheDocument();
  });

  it("falls back to a generic title when no paceDraftSummary is provided", () => {
    renderHero();
    expect(
      screen.getByText(/Welcome\. Let's get your workspace ready/i),
    ).toBeInTheDocument();
  });

  it("first step shows 'NEXT UP' tag when nothing is done", () => {
    renderHero();
    expect(
      screen.getByTestId("setup-step-reviewedDrafts-next-up"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("setup-step-createdTeam-next-up")).toBeNull();
  });

  it("renders DONE pill on completed steps and NEXT UP on next incomplete", () => {
    renderHero({}, { ...baseState, reviewedDrafts: true });
    expect(
      screen.getByTestId("setup-step-reviewedDrafts-done"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("setup-step-createdTeam-next-up"),
    ).toBeInTheDocument();
  });

  it("wires onReviewDrafts to the first step's CTA", () => {
    const onReviewDrafts = vi.fn();
    renderHero({ onReviewDrafts });
    fireEvent.click(screen.getByTestId("setup-step-reviewedDrafts-cta"));
    expect(onReviewDrafts).toHaveBeenCalledTimes(1);
  });

  it("wires onCreateTeam to the second step's CTA", () => {
    const onCreateTeam = vi.fn();
    renderHero({ onCreateTeam });
    fireEvent.click(screen.getByTestId("setup-step-createdTeam-cta"));
    expect(onCreateTeam).toHaveBeenCalledTimes(1);
  });

  it("wires onInviteTeammates and onConnectTools to their CTAs", () => {
    const onInviteTeammates = vi.fn();
    const onConnectTools = vi.fn();
    renderHero({ onInviteTeammates, onConnectTools });
    fireEvent.click(screen.getByTestId("setup-step-invitedTeammates-cta"));
    fireEvent.click(screen.getByTestId("setup-step-connectedTools-cta"));
    expect(onInviteTeammates).toHaveBeenCalledTimes(1);
    expect(onConnectTools).toHaveBeenCalledTimes(1);
  });

  it("renders the Skip-for-now button when onSkip is provided", () => {
    const onSkip = vi.fn();
    renderHero({ onSkip });
    const skip = screen.getByTestId("setup-state-hero-skip");
    fireEvent.click(skip);
    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  it("hides the Skip-for-now button when onSkip is not provided", () => {
    renderHero();
    expect(screen.queryByTestId("setup-state-hero-skip")).toBeNull();
  });

  it("returns null when setup is already complete", () => {
    const { container } = renderHero(
      {},
      {
        reviewedDrafts: true,
        createdTeam: true,
        invitedTeammates: true,
        connectedTools: true,
        teamStep: true,
        isComplete: true,
      },
    );
    expect(screen.queryByTestId("setup-state-hero")).toBeNull();
    expect(container.firstChild).toBeNull();
  });

  it("renders the PaceSays tip card with the default copy", () => {
    renderHero();
    // PaceSays uses data-testid="pace-says" by default
    const paceSays = screen.getByTestId("pace-says");
    expect(paceSays).toBeInTheDocument();
    expect(paceSays.textContent).toContain("Focus Drift");
  });

  it("with Drift Radar off, promises no drift signals and no member cap (Cloud Free, self-host)", () => {
    renderHero({ driftRadar: false });
    const hero = screen.getByTestId("setup-state-hero");
    expect(hero.textContent).not.toMatch(/drift signals|Focus Drift|drift findings|free tier/i);
    expect(hero.textContent).toContain("stale check-ins, at-risk KRs and blocked work");
    expect(screen.getByTestId("pace-says").textContent).toContain("Start with GitHub");
  });

  // fails_when=a workspace whose plan came from the quick start or the sample
  // data is told about a kickoff conversation it never had
  it("claims no kickoff conversation and no drafts once a plan is live", () => {
    renderHero({}, { ...baseState, reviewedDrafts: true });
    const hero = screen.getByTestId("setup-state-hero");
    expect(hero.textContent).not.toMatch(/kickoff conversation|Review my drafts/);
    expect(screen.getByTestId("setup-step-reviewedDrafts")).toHaveTextContent("Your workspace has a live plan.");
    expect(hero.textContent).toContain("Build out your team and connect the tools");
  });

  it("still points at the drafts while no plan is live", () => {
    renderHero();
    const hero = screen.getByTestId("setup-state-hero");
    expect(screen.getByTestId("setup-step-reviewedDrafts")).toHaveTextContent(/from your kickoff conversation/);
    expect(hero.textContent).toContain("Review my drafts, build out your team, and connect the tools");
  });

  it("never names a member cap, which differs by tier and edition", () => {
    renderHero();
    expect(screen.getByTestId("setup-state-hero").textContent).not.toMatch(/up to \d+ people|free tier/i);
  });

  it("accepts a custom tip override", () => {
    renderHero({ tip: <span>Custom Pace tip body</span> });
    expect(screen.getByText("Custom Pace tip body")).toBeInTheDocument();
  });

  it("progress fill width matches completion ratio", () => {
    renderHero({}, { ...baseState, reviewedDrafts: true, createdTeam: true });
    const fill = screen.getByTestId("setup-state-hero-progress-fill");
    // 2 of 4 → 50%
    expect((fill as HTMLElement).style.width).toBe("50%");
  });

  it("renders a loading skeleton when no state is available", () => {
    // No override + workspaceId disabled (null) → useSetupState query is disabled, data is undefined
    renderWithProviders(<SetupStateHero workspaceId={null} />);
    expect(screen.getByTestId("setup-state-hero-skeleton")).toBeInTheDocument();
    expect(
      screen.getByTestId("setup-state-hero-skeleton").getAttribute("aria-busy"),
    ).toBe("true");
  });
});
