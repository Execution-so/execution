/**
 * SetupStateHero - Pace's "welcome / setup checklist" hero for brand-new
 * workspaces. Replaces the templated 3-step `ActivationHero` once the user
 * is in pre-setup mode (drafts exist, no real engagement signal yet).
 *
 * Pragmatic interpretation of the Task 22 design review override:
 *   - Don't fork `ActivationHero`; that component is the post-setup
 *     engagement hero and has its own consumers + tests.
 *   - Instead, add a sibling component that consumes the new
 *     `useSetupState` hook (Task 20) and renders the 4-step checklist:
 *       1. Review your draft strategy
 *       2. Create your first team
 *       3. Invite teammates
 *       4. Connect your tools
 *   - The tip card at the bottom uses the canonical `<PaceSays>` primitive
 *     per DR1 - never a custom violet card.
 *
 * The "active" step is the first incomplete one (per the design file:
 * only one step is highlighted at a time). All others are either `done`
 * (✓, struck-through) or `todo` (dashed circle).
 *
 * Visuals come from the editorial kit (DESIGN.md 0.5): serif `h1`,
 * `.rulehead` over `.row`s, `.stamp-*` tags, `.btn-ink` / `.btn-line`
 * CTAs. Layout is Tailwind. The only inline style is the progress width.
 *
 * Props are mostly callbacks so the parent (Task 23 Dashboard page) can
 * wire navigation. The component itself is presentational + reads its
 * checklist state from `useSetupState(workspaceId)`.
 */
import { ReactNode } from "react";
import { Check, ArrowRight } from "lucide-react";
import {
  useSetupState,
  type WorkspaceSetupState,
} from "@/hooks/use-setup-state";
import { PaceSays } from "@/components/pace/PaceSays";
import { BRAND } from "@shared/brand";

export type SetupStepKey =
  | "reviewedDrafts"
  | "createdTeam"
  | "invitedTeammates"
  | "connectedTools";

export type SetupStepStatus = "done" | "active" | "todo";

interface SetupStepDef {
  key: SetupStepKey;
  title: string;
  sub: string;
  /** Shown once the step is done, where `sub` would no longer be true. */
  doneSub?: string;
  cta: string;
}

const STEPS: SetupStepDef[] = [
  {
    key: "reviewedDrafts",
    title: "Review your draft strategy",
    sub: "Pace prepared draft plans, KRs, and initiatives from your kickoff conversation. Approve or refine them before sharing with the team.",
    // A live plan also comes from the quick start and from sample data, with
    // no kickoff conversation behind it.
    doneSub: "Your workspace has a live plan.",
    cta: "Review drafts",
  },
  {
    key: "createdTeam",
    title: "Create your first team",
    sub: "Group people around plans so Pace can score per-team momentum and route findings to the right owners.",
    cta: "Create team",
  },
  {
    key: "invitedTeammates",
    title: "Invite teammates",
    // No member cap here: it differs by tier and edition (self-host has none).
    sub: "Bring in the people who own your KRs. Owners get tagged automatically when their KRs drift.",
    cta: "Invite people",
  },
  {
    key: "connectedTools",
    title: "Connect your tools",
    sub: "GitHub, Slack and Linear/Jira power 4 of the 5 drift signals. We'll backfill the last 30 days when you connect.",
    cta: "Connect",
  },
];

// Drift Radar off (Cloud Free, self-host): no drift signals to promise.
const FREE_STEP_SUBS: Partial<Record<SetupStepKey, string>> = {
  invitedTeammates: "Bring in the people who own your KRs. Owners get tagged automatically when their KRs slip.",
  // Only what the free edition does: Pace reads all three, and the Linear and
  // Jira sync sets a linked initiative's progress from its done issues. Key
  // Result progress still moves by check-in, and GitHub sets no progress.
  connectedTools: "GitHub, Linear and Jira show me the work behind each Key Result. An initiative linked to a Linear or Jira project takes its progress from the issues that are done.",
};

export interface SetupStateHeroProps {
  workspaceId: string | null | undefined;
  /** Optional override for the setup state (useful for storybook / tests / parent-controlled rendering). When provided, the internal `useSetupState` query is ignored. */
  setupStateOverride?: WorkspaceSetupState;
  /** Callbacks for each step's CTA. Parent (e.g. Dashboard) handles wouter navigation. */
  onReviewDrafts?: () => void;
  onCreateTeam?: () => void;
  onInviteTeammates?: () => void;
  onConnectTools?: () => void;
  onSkip?: () => void;
  /** Pace-orb counts to surface in the welcome copy. Falls back to a generic line if unset. */
  paceDraftSummary?: { plans: number; keyResults: number; initiatives: number };
  /** Optional tip body. Falls back to a default if unset. */
  tip?: ReactNode;
  /** False when Drift Radar is off for the workspace: drift copy gives way to what the free edition does. */
  driftRadar?: boolean;
}

/**
 * The steps this workspace's checklist shows. No team step where the tier
 * allows one team (Cloud Free, self-host): the default team already fills it.
 * A state from before `teamStep` existed keeps all four.
 */
export function setupStepKeys(state: WorkspaceSetupState): SetupStepKey[] {
  return STEPS.map((step) => step.key).filter((key) => key !== "createdTeam" || state.teamStep !== false);
}

/**
 * Compute step statuses from the setup state - only the first incomplete
 * step is "active"; everything else is either "done" or "todo".
 */
export function computeStepStatuses(
  state: WorkspaceSetupState,
): Record<SetupStepKey, SetupStepStatus> {
  const flags: Record<SetupStepKey, boolean> = {
    reviewedDrafts: state.reviewedDrafts,
    createdTeam: state.createdTeam,
    invitedTeammates: state.invitedTeammates,
    connectedTools: state.connectedTools,
  };
  let activeAssigned = false;
  const result: Record<SetupStepKey, SetupStepStatus> = {
    reviewedDrafts: "todo",
    createdTeam: "todo",
    invitedTeammates: "todo",
    connectedTools: "todo",
  };
  for (const key of setupStepKeys(state)) {
    if (flags[key]) {
      result[key] = "done";
    } else if (!activeAssigned) {
      result[key] = "active";
      activeAssigned = true;
    }
  }
  return result;
}

export function SetupStateHero({
  workspaceId,
  setupStateOverride,
  onReviewDrafts,
  onCreateTeam,
  onInviteTeammates,
  onConnectTools,
  onSkip,
  paceDraftSummary,
  tip,
  driftRadar = true,
}: SetupStateHeroProps) {
  const query = useSetupState(workspaceId);
  const setupState = setupStateOverride ?? query.data;

  if (!setupState) {
    // Loading / disabled: a minimal skeleton so the layout doesn't jump.
    return (
      <div
        data-testid="setup-state-hero-skeleton"
        aria-busy="true"
        className="card min-h-40 animate-pulse"
      />
    );
  }

  if (setupState.isComplete) {
    // Setup is done: render nothing; the regular dashboard or `ActivationHero` takes over.
    return null;
  }

  const statuses = computeStepStatuses(setupState);
  const shown = setupStepKeys(setupState);
  const steps = STEPS.filter((step) => shown.includes(step.key));
  const completedCount = steps.filter((step) => statuses[step.key] === "done").length;
  const totalSteps = steps.length;

  const stepCallbacks: Record<SetupStepKey, (() => void) | undefined> = {
    reviewedDrafts: onReviewDrafts,
    createdTeam: onCreateTeam,
    invitedTeammates: onInviteTeammates,
    connectedTools: onConnectTools,
  };

  return (
    <section
      data-testid="setup-state-hero"
      aria-labelledby="setup-state-hero-title"
    >
      {/* Pace welcome */}
      <div data-testid="setup-state-hero-welcome">
        <div className="flex items-center gap-3 mb-3">
          <span className="stamp stamp-accent">PACE · READY</span>
          <span className="caption">Welcome to {BRAND.name}</span>
        </div>
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <h1
            id="setup-state-hero-title"
            data-tour-anchor="momentum-header"
            className="max-w-3xl"
          >
            {paceDraftSummary ? (
              <>
                I drafted {paceDraftSummary.plans} plans,{" "}
                {paceDraftSummary.keyResults} key results, and{" "}
                {paceDraftSummary.initiatives} initiatives from our chat.
              </>
            ) : (
              "Welcome. Let's get your workspace ready."
            )}
          </h1>
          <div className="flex items-center gap-3 shrink-0 pt-2">
            <span className="caption">
              <b className="text-(--ink-1)">{completedCount}</b> of {totalSteps}{" "}
              steps
            </span>
            <div
              className="w-22 h-1 rounded-full bg-(--paper-3) overflow-hidden"
              aria-hidden="true"
            >
              <div
                data-testid="setup-state-hero-progress-fill"
                className="h-full bg-(--ink-1) transition-[width] duration-200"
                style={{ width: `${(completedCount / totalSteps) * 100}%` }}
              />
            </div>
          </div>
        </div>
        <p className="text-(--ink-2) max-w-[580px] mt-2">
          {/* No drafts to review once a plan is live (the quick start and the
              sample data make theirs live at once). */}
          {setupState.reviewedDrafts ? "Build out your team" : "Review my drafts, build out your team,"} and
          connect the tools where work actually happens. Once you do, I'll start surfacing{" "}
          {driftRadar
            ? "drift findings and velocity blockers in real time."
            : "stale check-ins, at-risk KRs and blocked work as they happen."}
        </p>
      </div>

      {/* Two-column: checklist + tip. One column on phones: side by side at
          393px the checklist gets 202px and every step wraps to 20 lines. */}
      <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-x-8 gap-y-4">
        {/* Checklist */}
        <div>
          <div className="rulehead">
            <h2>Get started</h2>
            <span className="caption">{totalSteps} steps · ~4 minutes</span>
            {onSkip && (
              <div className="actions">
                <button
                  type="button"
                  onClick={onSkip}
                  data-testid="setup-state-hero-skip"
                  className="btn btn-line btn-sm"
                >
                  Skip for now
                </button>
              </div>
            )}
          </div>
          <ol>
            {steps.map((step) => {
              const status = statuses[step.key];
              const isDone = status === "done";
              const isActive = status === "active";
              return (
                <li
                  key={step.key}
                  data-testid={`setup-step-${step.key}`}
                  data-status={status}
                  className="row flex-wrap items-start px-0 first:border-t-0"
                >
                  {/* status indicator */}
                  <span
                    aria-hidden="true"
                    className={`flex items-center justify-center w-6 h-6 rounded-full shrink-0 mt-0.5 border ${
                      isDone
                        ? "border-(--steady-rule) bg-(--steady-tint) text-(--steady)"
                        : isActive
                          ? "border-(--ed-accent-rule) bg-(--ed-accent-tint)"
                          : "border-dashed border-(--rule-strong)"
                    }`}
                  >
                    {isDone ? (
                      <Check size={12} />
                    ) : isActive ? (
                      <span className="dot bg-(--ed-accent)" />
                    ) : null}
                  </span>
                  {/* 220px basis: at 393 the CTA drops under the text instead of
                    squeezing it to five lines; at md both fit on one line. */}
                  <div className="flex-[1_1_220px] min-w-0">
                    <div className="flex items-center gap-2 mb-0.5">
                      <h3
                        className={
                          isDone ? "line-through text-(--ink-3)" : undefined
                        }
                      >
                        {step.title}
                      </h3>
                      {isActive && (
                        <span
                          data-testid={`setup-step-${step.key}-next-up`}
                          className="stamp stamp-accent"
                        >
                          Next up
                        </span>
                      )}
                    </div>
                    <p className="caption">
                      {(isDone && step.doneSub) || (!driftRadar && FREE_STEP_SUBS[step.key]) || step.sub}
                    </p>
                  </div>
                  {!isDone ? (
                    <button
                      type="button"
                      onClick={stepCallbacks[step.key]}
                      data-testid={`setup-step-${step.key}-cta`}
                      className={`btn btn-sm shrink-0 ml-auto ${isActive ? "btn-ink" : "btn-line"}`}
                    >
                      {step.cta}
                      <ArrowRight size={12} />
                    </button>
                  ) : (
                    <span
                      data-testid={`setup-step-${step.key}-done`}
                      className="stamp stamp-steady ml-auto mt-1"
                    >
                      Done
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </div>

        {/* Right column: Pace tip card */}
        <div
          data-testid="setup-state-hero-tip"
          className="flex flex-col gap-3 md:mt-6"
        >
          <PaceSays label="PACE'S TIP">
            {tip ?? (!driftRadar ? (
              <span>
                Start with GitHub: merged PRs are the quickest way for me to see
                which initiatives are actually moving.
              </span>
            ) : (
              <span>
                Connect Slack first: most teams only need 35 messages tagged
                before{" "}
                <strong className="text-(--ed-accent) font-medium">
                  Focus Drift
                </strong>{" "}
                activates. GitHub is the heaviest lifter for execution and
                momentum signals.
              </span>
            ))}
          </PaceSays>
          <p className="caption flex items-center gap-2">
            Stuck? Ask Pace anything.
            <kbd className="stamp stamp-quiet">⌘ K</kbd>
          </p>
        </div>
      </div>
    </section>
  );
}
