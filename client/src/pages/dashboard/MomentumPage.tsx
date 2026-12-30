/**
 * MomentumPage - Dashboard v3 "Strategic" surface (Task 28; kit rebuild T11).
 *
 * Branches on `useSetupState().isComplete`:
 *   - false → `<MomentumEmpty>`     (welcome / setup checklist + integrations + insights skeleton)
 *   - true  → `<MomentumPopulated>` (data-backed headline + stat row + ruled sections)
 * The checklist is the owner's and the admins'; editors and viewers always get
 * the populated branch. `<JoinerWelcome>` sits above either branch for someone
 * who joined in the last 14 days.
 *
 * Eng-review override (E3): PaceHero / YourWeekHero consume their SSE state
 * hooks internally. We just pass `workspaceId` (and `teamId` on team page)
 * through to them.
 *
 * Phase 3 rebrand (spec 6.2, G2, G12): the page's own `<h1>` IS PaceHero's
 * narrative sentence rendered in `asHeadline` mode - PaceHero stays the sole
 * owner of the narrative SSE hook (a second `useDashboardNarrative` call would
 * mint a second single-use stream token and double-trigger the server-side
 * compute), it just returns a plain `<h1>` instead of the full orb/card when
 * asked to. Populated cards each take a `frame="none"` prop so they drop
 * their own border/background inside a `.rulehead` section.
 */
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Loader2, LineChart } from "lucide-react";
import { Link, useLocation } from "wouter";
import posthog from "posthog-js";
import { TopbarSlot } from "@/components/shell/TopbarSlot";
import { useAuth } from "@/context/AuthContext";
import { useSetupState } from "@/hooks/use-setup-state";
import { useQuarterHealth } from "@/hooks/use-quarter-health";
import { useDashboardPrefs } from "@/hooks/use-dashboard-prefs";
import { useAttentionSlot } from "@/hooks/use-attention-slot";
import {
  ATTENTION_SLOT_REGISTRY,
  parseSlotPref,
} from "@/components/dashboard/attention-slot-registry";
import { MomentumDecisions, OvernightCards, PaceHeadline } from "@/edition";
import { useFeature } from "@/hooks/use-feature";
import { useCatalogApps } from "@/lib/native-kinds";
import { momentumCopy } from "@/lib/copy/momentum";
import { useDriftFindings, type DriftBreakdown } from "@/hooks/use-drift-radar";
import { useActivityHeatmap, type HeatmapRowName } from "@/hooks/use-activity-heatmap";

const ACTIVITY_DAYS = 14;
// The rail's words for each heatmap row, one and many.
const ACTIVITY_NOUN: Record<HeatmapRowName, [string, string]> = {
  Strategy: ["strategy change", "strategy changes"],
  "OKR check-ins": ["check-in", "check-ins"],
  "PR merges": ["pull request merged", "pull requests merged"],
  Decisions: ["decision", "decisions"],
};
import { useStrategyCommits } from "@/hooks/use-strategy-commits";
import { useWorkspaceIntegrations } from "@/hooks/use-integrations";
import { useGithubInstallation, usePullRequests } from "@/hooks/use-github-app";
import { useTeamDashboardBreakdown, usePlans, usePlanInitiativeCounts } from "@/hooks/use-api";
import { useRecentCheckins } from "@/hooks/use-recent-checkins";
import {
  useInitiativeLeaderboard,
  type InitiativeLeaderboardMode,
} from "@/hooks/use-initiative-leaderboard";
import { useDriftTrend } from "@/hooks/use-dashboard-metrics";
import type { DriftTrendPeriod } from "@/hooks/use-dashboard-metrics";
import type { TeamMomentumTeam } from "@/components/dashboard/populated/TeamMomentumCard";
import type { VelocityBlocker } from "@/components/dashboard/populated/VelocityBlockersCard";
import type { DraftStrategyPlan } from "@/components/dashboard/empty/DraftStrategyCard";
import type { DriftSignal } from "@/components/dashboard/populated/DriftSignalsCard";
import type { RecentCheckinRow as CardCheckinRow } from "@/components/dashboard/populated/RecentCheckinsCard";
import type { LeaderboardInitiative } from "@/components/dashboard/populated/InitiativeLeaderboard";
import { SetupStateHero, setupStepKeys } from "@/components/dashboard/SetupStateHero";
import { JoinerWelcome } from "@/components/dashboard/JoinerWelcome";
import { AttentionStrip } from "@/components/dashboard/AttentionStrip";
import { QuarterStatRow } from "@/components/dashboard/QuarterStatRow";
import { DraftStrategyCard } from "@/components/dashboard/empty/DraftStrategyCard";
import {
  IntegrationCard,
  type IntegrationStatus,
} from "@/components/dashboard/empty/IntegrationCard";
import { InsightsSkeletonCard } from "@/components/dashboard/empty/InsightsSkeletonCard";
import { DriftSignalsExplainer } from "@/components/dashboard/empty/DriftSignalsExplainer";
import { DriftTrendCard } from "@/components/dashboard/populated/DriftTrendCard";
import { TeamMomentumCard } from "@/components/dashboard/populated/TeamMomentumCard";
import { VelocityBlockersCard } from "@/components/dashboard/populated/VelocityBlockersCard";
import { UpcomingCard } from "@/components/dashboard/populated/UpcomingCard";
import { useUpcoming } from "@/hooks/use-upcoming";
import { RecentCheckinsCard } from "@/components/dashboard/populated/RecentCheckinsCard";
import { InitiativeLeaderboard } from "@/components/dashboard/populated/InitiativeLeaderboard";
import { StrategyCommitLogCard } from "@/components/dashboard/populated/StrategyCommitLogCard";

/**
 * Render an ISO timestamp as a relative `when` string used by
 * `RecentCheckinsCard` ("Just now" / "2h ago" / "3d ago" / "May 4").
 * Falls back to a localized date once we cross the 7-day threshold so old
 * check-ins still anchor visually.
 */
function formatRelativeWhen(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const diffSec = Math.max(0, (Date.now() - t) / 1000);
  if (diffSec < 60) return "Just now";
  const min = Math.round(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(diffSec / 3600);
  if (hr < 24) return `${hr}h ago`;
  const d = Math.round(diffSec / 86400);
  if (d < 7) return `${d}d ago`;
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// ponytail: no plan start-date field exists yet (`QuarterHealthRow` only
// carries `daysRemaining`), so the eyebrow assumes a standard 13-week
// quarter. Swap for real day-1 math once the backend exposes a start date.
const QUARTER_WEEKS = 13;
function weekOfQuarter(daysRemaining: number): number {
  return Math.min(QUARTER_WEEKS, Math.max(1, QUARTER_WEEKS - Math.ceil(daysRemaining / 7) + 1));
}

/* ─── Loading shell ──────────────────────────────────────────────────── */

function LoadingShell() {
  return (
    <>
      <div data-testid="momentum-loading" className="flex items-center justify-center min-h-60">
        <Loader2 className="animate-spin text-(--ed-accent)" />
      </div>
    </>
  );
}

/* ─── Empty branch ──────────────────────────────────────────────────── */

// Read the same saved mappings as Pull Requests without triggering a GitHub sync.
function SavedGoals({ planId }: { planId: string }) {
  const { data } = usePullRequests();
  const goals = data?.keyResults.filter(kr => kr.planId === planId).slice(0, 3);
  if (!goals?.length) return null;
  return (
    <ul className="space-y-2 pl-4 py-1">
      {goals.map(kr => {
        const pr = data?.pullRequests.find(item => item.keyResultId === kr.id);
        return (
          <li key={kr.id} className="break-words">
            <Link href={"/plans/" + planId + "?kr=" + kr.id} className="underline">{kr.title}</Link>
            {pr && <Link className="block caption underline" href="/commit-mappings">
              {pr.repo}#{pr.number} {pr.title}
            </Link>}
          </li>
        );
      })}
    </ul>
  );
}

interface MomentumEmptyProps {
  workspaceId: string;
  /** "Skip for now" on the checklist. Left out: the checklist offers no skip. */
  onSkip?: () => void;
}

export function MomentumEmpty({ workspaceId, onSkip }: MomentumEmptyProps) {
  const [, setLocation] = useLocation();
  // Cloud Free and self-host: no drift signals, no Slack bot; no Composio apps in the free edition.
  const features = useAuth().currentWorkspace?.features;
  const driftRadar = features?.driftRadarBasic !== false;
  const catalogApps = useCatalogApps();

  // Real integration statuses (active/error/disconnected → connected/pending/not_connected).
  // The backend table covers slack/linear/jira; github lives in a separate GitHub App
  // record (read below) and notion + google are still "coming soon" - those stay
  // `not_connected`.
  const { data: integrationsResp } = useWorkspaceIntegrations(workspaceId);
  const { data: githubInstallation } = useGithubInstallation();
  const integrationsByType = useMemo(() => {
    const map = new Map<string, IntegrationStatus>();
    const items = integrationsResp?.data ?? [];
    for (const it of items) {
      const status: IntegrationStatus =
        it.status === "active"
          ? "connected"
          : it.status === "error"
            ? "pending"
            : "not_connected";
      // Most-recent wins if multiple rows exist for the same type.
      map.set(it.integrationType, status);
    }
    return map;
  }, [integrationsResp]);

  const allIntegrations: Array<{
    id: "github" | "slack" | "linear" | "jira" | "notion" | "google";
    name: string;
    sub: string;
    why: string;
    status: IntegrationStatus;
  }> = [
    {
      id: "github",
      name: "GitHub",
      sub: "Repos & PRs",
      why: driftRadar
        ? "Shows which goals have recent pull requests."
        : "Merged PRs show which initiatives are moving.",
      status: githubInstallation ? "connected" : "not_connected",
    },
    {
      id: "slack",
      name: "Slack",
      sub: "Conversations & channels",
      why: "Receive updates about work in Slack.",
      status: integrationsByType.get("slack") ?? "not_connected",
    },
    {
      id: "linear",
      name: "Linear",
      sub: "Issues & cycles",
      why: "Maps issues to Key Results. Choose Linear or Jira.",
      status: integrationsByType.get("linear") ?? "not_connected",
    },
    {
      id: "jira",
      name: "Jira",
      sub: "Issues & sprints",
      why: "Maps tickets to Key Results. Choose Jira or Linear.",
      status: integrationsByType.get("jira") ?? "not_connected",
    },
    {
      id: "notion",
      name: "Notion",
      sub: "Strategy docs",
      why: "Pace pulls strategy notes and retros into the graph.",
      status: "not_connected",
    },
    {
      id: "google",
      name: "Google Calendar",
      sub: "Meetings & syncs",
      why: "Improves Owner Engagement signal accuracy.",
      status: "not_connected",
    },
  ];
  const integrations = allIntegrations.filter(
    (i) =>
      (i.id !== "slack" || features?.slackBot !== false) &&
      ((i.id !== "notion" && i.id !== "google") || catalogApps),
  );

  // Draft plans: filtered from the workspace plans list. Meta line shows
  // initiative count (KR count would need an extra aggregation query - skipped
  // for now; the card still reads correctly).
  const { data: plansResp } = usePlans(workspaceId);
  const { data: planInitCounts } = usePlanInitiativeCounts(workspaceId);
  const hasAnyPlan = (plansResp?.plans ?? []).length > 0;
  const draftPlans = useMemo<DraftStrategyPlan[]>(() => {
    const plans = plansResp?.plans ?? [];
    const drafts = plans.filter((p) => p.status === "draft");
    const countById = new Map<string, number>();
    for (const row of planInitCounts ?? []) countById.set(row.planId, row.count);
    return drafts.map((p) => {
      const initCount = countById.get(p.id) ?? 0;
      return {
        id: p.id,
        type: "Plan" as const,
        title: p.name,
        meta:
          initCount > 0
            ? `${initCount} ${initCount === 1 ? "initiative" : "initiatives"}`
            : "Drafted plan",
      };
    });
  }, [plansResp, planInitCounts]);

  // Data-backed headline (G12): SetupStateHero's own <h2> IS the headline in
  // this branch (its default welcome line) - no separate page <h1> here, or
  // the sentence renders twice (fix-wave finding 6). The tour anchor moves
  // onto that <h2> (see SetupStateHero.tsx) so onboarding still finds it.
  return (
    <div data-testid="momentum-empty" className="space-y-6 pb-24">
      {hasAnyPlan && <section className="card p-4">
        <h2 className="eyebrow mb-2">Your plans</h2>
        {(plansResp?.plans ?? []).slice(0, 3).map(plan => (
          <div key={plan.id}>
            <Link className="block underline py-1" href={"/plans/" + plan.id}>{plan.name}</Link>
            <SavedGoals planId={plan.id} />
          </div>
        ))}
        {githubInstallation && <Link className="btn btn-line btn-sm mt-2" href="/commit-mappings">Review pull requests</Link>}
      </section>}
      <SetupStateHero
        workspaceId={workspaceId}
        onReviewDrafts={() => setLocation("/plans")}
        onCreateTeam={() => setLocation("/settings?section=teams")}
        onInviteTeammates={() => setLocation("/settings?section=team-members")}
        onConnectTools={() => setLocation("/integrations")}
        onSkip={onSkip}
        driftRadar={driftRadar}
      />

      {/* Drafted plans lead the empty branch (spec 6.2 / 6a). DraftStrategyCard
          shows the "draft your first strategy" prompt while the workspace has
          no plan at all; once a plan is saved active (the onboarding commit
          path) and nothing is left in draft, the card has nothing to say, so
          it steps aside (ruling A, 2026-09-06). */}
      {(!hasAnyPlan || draftPlans.length > 0) && (
      <DraftStrategyCard
        plans={draftPlans}
        onReviewAndApprove={() => setLocation("/plans")}
        onStartOver={() => setLocation("/plans")}
        onOpenPlans={() => setLocation("/plans")}
        onDraftWithPace={() => setLocation("/pace")}
      />
      )}

      {/* Integrations grid. The tiles are bordered .toolcards, so the grid
          itself carries no card chrome (no card-in-a-card). */}
      <section
        data-testid="momentum-empty-integrations"
        aria-label="Integrations"
        className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-2.5"
      >
        {integrations.map((i) => (
          <IntegrationCard
            key={i.id}
            id={i.id}
            name={i.name}
            sub={i.sub}
            why={i.why}
            status={i.status}
            onConnectClick={() => setLocation("/integrations")}
            onConfigureClick={() => setLocation("/integrations")}
          />
        ))}
      </section>

      {/* Bottom row: insights skeleton + drift signal explainer. Stacks
          below md - a fixed two-column split left this squeezed to an
          overlapping, illegible card at 390 (Task 19, screenshot pass). */}
      {driftRadar && (
      <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-3.5">
        <InsightsSkeletonCard connected={integrations.some(i => i.status === "connected")} />
        <DriftSignalsExplainer full={features?.driftRadarFull === true} />
      </div>
      )}
    </div>
  );
}

/* ─── Populated branch ──────────────────────────────────────────────── */

interface MomentumPopulatedProps {
  workspaceId: string;
  ownerFirstName: string;
  tier: "free" | "pro" | "pro_plus" | "enterprise";
}

export function MomentumPopulated({
  workspaceId,
  ownerFirstName,
  tier,
}: MomentumPopulatedProps) {
  const [, setLocation] = useLocation();
  // Pace's weekly read starts at Team; below it the page keeps its plain title.
  const paceNarratives = useFeature("paceNarratives");
  const { data: quarterHealthRows } = useQuarterHealth(workspaceId);
  const quarterRows = quarterHealthRows ?? [];
  const primaryPlan = quarterRows[0];
  // Cloud Free and self-host have no Drift Radar. The drift stat, the trend,
  // the drift-derived blockers and the weighted score would sit empty for
  // good there ("Drift radar inactive, connect a tool" with every tool
  // connected), so they are left out.
  const driftRadar = useAuth().currentWorkspace?.features?.driftRadarBasic !== false;

  // ─── Data hookups (Task 29) ────────────────────────────────────────

  // Drift findings: feature-gated for free tier; the hook returns an empty
  // array when 403'd. We don't render the trend series (would need a separate
  // time-series endpoint - left for a later task) but we DO surface the
  // count + severity via the stat row + rail.
  const driftQuery = useDriftFindings();
  const driftFindings = driftQuery.data ?? [];

  // C8 (codex): filter to composite findings once, then use for BOTH
  // driftTotalScore and per-signal averages. customer_signal findings carry
  // driftScore with different semantics (churn-risk %, ticket-surge intensity)
  // and their signalBreakdown has a different shape (CsDriftBreakdown) without
  // the 5-axis fields - including them silently skews the composite health metrics.
  // Allowlist (=== "composite") matches the server aggregates: a FUTURE signalType
  // must opt in here, never silently pollute the average.
  const compositeFindings = useMemo(
    () => driftFindings.filter((f) => f.signalType === "composite"),
    [driftFindings],
  );

  const driftTotalScore = useMemo(() => {
    if (compositeFindings.length === 0) return 0;
    // Average of composite finding scores - same shape as DriftRadar page summary.
    const sum = compositeFindings.reduce((acc, f) => acc + Number(f.driftScore || 0), 0);
    return Math.round(sum / compositeFindings.length);
  }, [compositeFindings]);

  // Drift signals breakdown: average each per-signal score across composite findings,
  // skipping unavailable readings. Weights mirror the default model from
  // `server/lib/drift-radar/score-computer.ts` - execution 30 / momentum 25 /
  // focus 20 / goal 15 / ownerEngagement 10.
  const driftSignals = useMemo<DriftSignal[]>(() => {
    if (compositeFindings.length === 0) return [];
    const avg = (key: "goal" | "execution" | "momentum" | "ownerEngagement" | "focus") => {
      let sum = 0;
      let n = 0;
      for (const f of compositeFindings) {
        const raw = (f.signalBreakdown as DriftBreakdown)?.[key];
        if (raw === null || raw === undefined) continue;
        sum += Number(raw);
        n += 1;
      }
      return n === 0 ? null : Math.round(sum / n);
    };
    const goal = avg("goal");
    const execution = avg("execution");
    const momentum = avg("momentum");
    const owner = avg("ownerEngagement");
    const focus = avg("focus");
    const out: DriftSignal[] = [
      { name: "Check-ins", weight: 30, score: execution ?? 0 },
      { name: "Slowdown", weight: 25, score: momentum ?? 0 },
      { name: "Focus", weight: 20, score: focus ?? 0 },
      { name: "Schedule", weight: 15, score: goal ?? 0 },
      { name: "Inactivity", weight: 10, score: owner ?? 0 },
    ];
    return out;
  }, [compositeFindings]);

  // Activity heatmap - backend returns `{ rows, windowStart, windowEnd }`
  // matching the card's row shape directly.
  const { data: activityData } = useActivityHeatmap({ workspaceId, days: ACTIVITY_DAYS });

  // Strategy commit log. The server's `when` is a timestamp and the card prints
  // what it is given, so it is made relative here, as for the check-ins below.
  const { data: commitsData } = useStrategyCommits({ workspaceId, limit: 10 });
  const strategyCommits = useMemo(
    () => (commitsData?.commits ?? []).map((c) => ({ ...c, when: formatRelativeWhen(c.when) })),
    [commitsData],
  );

  // Team momentum cards: use the existing team-breakdown endpoint, take the
  // top 5 teams by velocityScore, and adapt to TeamMomentumTeam. Sparkline
  // data isn't exposed by team-breakdown - we pass a single-value array so
  // sparkPath() short-circuits (it returns "" for length < 2).
  const { data: teamBreakdown } = useTeamDashboardBreakdown(workspaceId);
  const teamMomentumTeams = useMemo<TeamMomentumTeam[]>(() => {
    const rows = teamBreakdown?.teams ?? [];
    return [...rows]
      .sort((a, b) => b.velocityScore - a.velocityScore)
      .slice(0, 5)
      .map((t) => {
        const onTrack = t.onTrackKRs + t.achievedKRs;
        return {
          name: t.name,
          color: t.color,
          score: Math.round(t.velocityScore),
          trend: `${t.velocityChangePercent >= 0 ? "+" : ""}${Math.round(t.velocityChangePercent)}`,
          sub: t.totalKRs > 0 ? `${onTrack}/${t.totalKRs} KRs on track` : "No KRs yet",
          spark: [t.velocityScore],
        };
      });
  }, [teamBreakdown]);

  // Velocity blockers: drift findings with high/medium severity. The card
  // wants {sev, title, meta, sub, cta, onCtaClick}, adapted directly
  // from DriftFinding. Low-severity findings are excluded (they belong on
  // the radar page, not the dashboard's blocker row).
  const velocityBlockers = useMemo<VelocityBlocker[]>(() => {
    return driftFindings
      .filter((f) => f.severity === "high" || f.severity === "medium")
      .slice(0, 4)
      .map((f) => {
        const firstEvidence = f.evidence?.[0];
        return {
          sev: f.severity === "high" ? ("critical" as const) : ("warning" as const),
          title: f.claim ?? "Drift finding",
          meta: firstEvidence?.label ?? f.signalType.replace(/_/g, " "),
          sub: f.suggestedAction ?? "",
          cta: "Review" as const,
          onCtaClick: () => setLocation("/drift-radar"),
        };
      });
  }, [driftFindings, setLocation]);

  // Recent check-ins: workspace-wide, top 10, last 30 days. Adapter formats
  // a relative `when` string ("2h ago" / "3d ago") so the card stays terse.
  const { data: recentCheckinsData } = useRecentCheckins(workspaceId);
  const recentCheckins = useMemo<CardCheckinRow[]>(() => {
    if (!recentCheckinsData) return [];
    return recentCheckinsData.map((c) => ({
      id: c.id,
      krTitle: c.krTitle,
      teamName: c.teamName ?? undefined,
      ownerName: c.ownerName?.trim() || "Pace",
      newValue: c.newValue,
      target: c.target ?? "",
      status: c.status ?? "not_started",
      when: formatRelativeWhen(c.createdAt),
    }));
  }, [recentCheckinsData]);

  // Initiative leaderboard: mode is persisted in component state. Backend
  // returns top 10 already filtered + sorted per mode; FE adds `rank` (1..N)
  // and maps to the card's `LeaderboardInitiative` shape.
  const [leaderboardMode, setLeaderboardMode] =
    useState<InitiativeLeaderboardMode>("momentum");
  const { data: leaderboardData } = useInitiativeLeaderboard(
    workspaceId,
    leaderboardMode
  );
  const leaderboardInitiatives = useMemo<LeaderboardInitiative[]>(() => {
    if (!leaderboardData) return [];
    return leaderboardData.map((r, i) => ({
      id: r.id,
      rank: i + 1,
      title: r.title,
      // Always show 7-day momentum delta as the secondary signal - the mode
      // changes the SORT, not what data we display.
      momentum: r.momentumDelta,
      progress: r.progressPct,
      status: r.status,
      teamLabel: r.teamLabel ?? undefined,
    }));
  }, [leaderboardData]);

  const upcomingQuery = useUpcoming(workspaceId);
  const upcomingItems = upcomingQuery.data ?? [];

  // Drift trend period: 7d/30d/90d. Persisted via localStorage (UI preference,
  // not server-side - see eng review D7).
  const [driftPeriod, setDriftPeriod] = useState<DriftTrendPeriod>(() => {
    if (typeof window === "undefined") return "7d";
    const saved = window.localStorage.getItem("dashboardDriftPeriod");
    if (saved === "7d" || saved === "30d" || saved === "90d") return saved;
    return "7d";
  });
  const driftTrendQuery = useDriftTrend(driftRadar ? workspaceId : null, driftPeriod);
  const driftTrend = driftTrendQuery.data;
  const driftInactive = driftTrend && driftTrend.score === null;

  // Primary action (G12): the first configured AttentionSlot's own route.
  // Shares AttentionStrip's pref (`dashboardAttentionSlots`) so the button
  // always points at whichever slot the strip itself shows first.
  const { dashboardAttentionSlots } = useDashboardPrefs();
  const { currentWorkspace: slotWorkspace } = useAuth();
  const attentionSlotKeys = parseSlotPref(dashboardAttentionSlots, slotWorkspace?.features);
  const firstSlot = ATTENTION_SLOT_REGISTRY[attentionSlotKeys[0]];

  // 6a "no attention items" line: parseSlotPref always returns exactly 4
  // keys, so 4 fixed calls stay rules-of-hooks-safe. Each shares the
  // AttentionSlot tile's own ["attention-slot", key, workspaceId] query
  // cache (useAttentionSlot is a plain useQuery) - no extra fetch. Lives at
  // the page level (not inside AttentionStrip) so it stays under the same
  // QueryClientProvider this page's tests already render under.
  const attnSlot0 = useAttentionSlot(attentionSlotKeys[0], workspaceId);
  const attnSlot1 = useAttentionSlot(attentionSlotKeys[1], workspaceId);
  const attnSlot2 = useAttentionSlot(attentionSlotKeys[2], workspaceId);
  const attnSlot3 = useAttentionSlot(attentionSlotKeys[3], workspaceId);
  const attentionAllClear = [attnSlot0, attnSlot1, attnSlot2, attnSlot3].every(
    (s) => !s.isLoading && !s.isError && s.severity === "none",
  );

  const weekN = primaryPlan ? weekOfQuarter(primaryPlan.daysRemaining) : null;

  // Rail ("What Pace noticed"): today's DriftSignalsCard + ActivityCard data,
  // as rows instead of their own boxed cards (spec 6.2) - no new data (E5).
  const driftRailItems = useMemo(
    () =>
      driftSignals
        .filter((s) => s.score > 0)
        .slice()
        .sort((a, b) => b.score - a.score)
        .slice(0, 3),
    [driftSignals],
  );
  const activityRailItems = useMemo(() => {
    return (activityData?.rows ?? [])
      .map((r) => ({ name: r.name, total: r.total }))
      .filter((r) => r.total > 0)
      .sort((a, b) => b.total - a.total)
      .slice(0, 2);
  }, [activityData]);

  return (
    <div data-testid="momentum-populated" className="pb-24">
      {primaryPlan && (
        <p className="eyebrow">
          WEEK {weekN} OF {QUARTER_WEEKS}
        </p>
      )}
      <div className="flex items-start justify-between gap-4">
        {PaceHeadline && paceNarratives ? (
          <PaceHeadline workspaceId={workspaceId} ownerFirstName={ownerFirstName} tier={tier} />
        ) : (
          <h1 data-tour-anchor="momentum-header">{momentumCopy.title}</h1>
        )}
        {firstSlot && (
          <Link href={firstSlot.routeOnSeeAll} asChild>
            <a href={firstSlot.routeOnSeeAll} className="btn btn-ink btn-sm shrink-0">
              Review
            </a>
          </Link>
        )}
      </div>

      {driftQuery.isError && (
        <div className="alert-drift flex items-center justify-between gap-3 mt-4" role="alert">
          <span>Could not refresh drift data. Sections keep their last known state.</span>
          <button
            type="button"
            className="btn btn-line btn-sm"
            onClick={() => driftQuery.refetch()}
          >
            Retry
          </button>
        </div>
      )}

      {quarterRows.length > 0 && (
        <QuarterStatRow rows={quarterRows} driftSignalsOpen={driftRadar ? compositeFindings.length : undefined} />
      )}

      <div className="grid grid-cols-1 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-8 mt-6">
        <div data-testid="momentum-main">
          {/* F3 1A: first in the main column, so first on phones too. */}
          <OvernightCards />

          <section aria-labelledby="h-attention">
            {/* tabIndex: focus lands here when the last overnight card leaves (16A). */}
            <h2 id="h-attention" tabIndex={-1} className="sr-only">
              Needs attention
            </h2>
            <AttentionStrip />
            {attentionAllClear && (
              <p data-testid="attention-empty" className="caption mt-3">
                Nothing needs you this week.
              </p>
            )}
          </section>

          {driftRadar && (
          <section>
            {driftInactive ? (
              <>
                <div className="rulehead">
                  <h2>Drift trend</h2>
                </div>
                <div
                  data-testid="drift-trend-inactive"
                  aria-label="Drift score trend"
                  className="card flex flex-col items-center justify-center gap-2 p-6 min-h-[220px] text-center"
                >
                  <LineChart size={20} className="text-(--ink-3)" aria-hidden="true" />
                  <span className="text-(length:--step-0) font-semibold text-(--ink-1)">Drift radar inactive</span>
                  <span className="caption max-w-[280px]">
                    Connect Jira, Linear, ClickUp or GitHub to start tracking initiative drift.
                  </span>
                  <Link href="/integrations" asChild>
                    <a href="/integrations" className="btn btn-line btn-sm mt-2">
                      Connect integrations
                    </a>
                  </Link>
                </div>
              </>
            ) : (
              <DriftTrendCard
                series={driftTrend?.series ?? []}
                period={driftPeriod}
                score={driftTrend?.score ?? 0}
                severity={driftTrend?.severity ?? "LOW"}
                delta={driftTrend?.delta ?? 0}
                onPeriodChange={(p) => {
                  setDriftPeriod(p);
                  if (typeof window !== "undefined") {
                    window.localStorage.setItem("dashboardDriftPeriod", p);
                  }
                }}
                frame="none"
              />
            )}
          </section>
          )}

          {driftRadar && (
          <section>
            <VelocityBlockersCard
              blockers={velocityBlockers}
              onViewAll={() => setLocation("/drift-radar/blockers")}
              frame="none"
            />
          </section>
          )}

          <div className="rulehead">
            <h2>THIS WEEK</h2>
          </div>

          <section>
            <InitiativeLeaderboard
              mode={leaderboardMode}
              initiatives={leaderboardInitiatives}
              onModeChange={setLeaderboardMode}
              frame="none"
            />
          </section>

          <section>
            <RecentCheckinsCard workspaceId={workspaceId} checkins={recentCheckins} frame="none" />
          </section>

          <MomentumDecisions />

          <section>
            <StrategyCommitLogCard commits={strategyCommits} frame="none" />
          </section>

          <section>
            <UpcomingCard items={upcomingItems} frame="none" />
          </section>

          <section>
            <TeamMomentumCard teams={teamMomentumTeams} frame="none" />
          </section>
        </div>

        <aside aria-label="What Pace noticed" className="railblk">
          <h2 className="eyebrow">WHAT PACE NOTICED</h2>
          {driftRadar && (
            <p data-testid="drift-signals-total" className="caption">
              Weighted score · {driftTotalScore}/100
            </p>
          )}
          {driftRailItems.map((s) => (
            <div key={s.name} className="row">
              <span
                className={`stamp ${
                  s.score >= 70 ? "stamp-drift" : s.score >= 40 ? "stamp-caution" : "stamp-accent"
                }`}
              >
                {s.score}
              </span>
              <span>{s.name}</span>
            </div>
          ))}
          {activityRailItems.map((a) => (
            <div key={a.name} className="row">
              <span className="stamp stamp-quiet">{a.total}</span>
              <span>
                {ACTIVITY_NOUN[a.name][a.total === 1 ? 0 : 1]} in {ACTIVITY_DAYS} days
              </span>
            </div>
          ))}
          {driftRailItems.length === 0 && activityRailItems.length === 0 && (
            <p className="caption">Nothing new to flag this week.</p>
          )}
        </aside>
      </div>
    </div>
  );
}

/* ─── Page ──────────────────────────────────────────────────────────── */

// "Skip for now" on the setup checklist, remembered for each workspace.
// ponytail: kept in this browser, so the checklist comes back on a second
// device or after site data is cleared. Move it to the server (a column on
// workspace_members) if that turns out to bother anyone.
const setupSkippedKey = (workspaceId: string) => `momentumSetupSkipped:${workspaceId}`;

export default function MomentumPage() {
  const { user, currentWorkspace } = useAuth();
  const workspaceId = currentWorkspace?.id ?? null;
  const { data: setupState, isLoading } = useSetupState(workspaceId ?? undefined);

  // Read on each render, not copied into state: the workspace can change under
  // this page, and state seeded from storage would show the checklist for a
  // frame first. Writing re-renders through the reducer.
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const setupSkipped =
    !!workspaceId && window.localStorage.getItem(setupSkippedKey(workspaceId)) === "1";
  const setSetupSkipped = (skipped: boolean) => {
    if (!workspaceId) return;
    if (skipped) {
      window.localStorage.setItem(setupSkippedKey(workspaceId), "1");
      posthog.capture("dashboard_setup_skipped", { workspaceId });
    } else {
      window.localStorage.removeItem(setupSkippedKey(workspaceId));
    }
    rerender();
  };

  // Compute owner first name + tier once per render. AuthContext.fullName is
  // canonical; fall back to email-localpart if name is empty for any reason.
  const ownerFirstName = useMemo(() => {
    const full = user?.fullName?.trim() ?? "";
    if (full) return full.split(/\s+/)[0];
    const email = user?.email ?? "";
    return email.split("@")[0] || "there";
  }, [user?.fullName, user?.email]);

  const tier = useMemo<"free" | "pro" | "pro_plus" | "enterprise">(() => {
    const raw = currentWorkspace?.subscriptionTier ?? currentWorkspace?.plan ?? "pro";
    if (raw === "free" || raw === "pro" || raw === "pro_plus" || raw === "enterprise") {
      return raw;
    }
    return "pro";
  }, [currentWorkspace?.subscriptionTier, currentWorkspace?.plan]);

  // The setup checklist is the owner's and the admins': three of its steps
  // need an admin, and an editor or viewer who joined should not be handed a
  // creator's to-do list. Everyone else gets the populated dashboard.
  const canSetUp = currentWorkspace?.role === "owner" || currentWorkspace?.role === "admin";

  // Telemetry: fire dashboard_view once setup state has resolved. The empty
  // vs populated state is part of the event so a single mount maps cleanly
  // to a single capture.
  const viewEmittedRef = useRef<{ workspaceId: string; state: string } | null>(
    null,
  );
  useEffect(() => {
    if (!workspaceId || !setupState) return;
    // What is on screen: a skipped checklist shows the populated dashboard.
    const state = setupState.isComplete || setupSkipped || !canSetUp ? "populated" : "empty";
    const last = viewEmittedRef.current;
    if (last?.workspaceId === workspaceId && last?.state === state) return;
    posthog.capture("dashboard_view", {
      surface: "momentum",
      state,
      workspaceId,
    });
    viewEmittedRef.current = { workspaceId, state };
  }, [workspaceId, setupState, setupSkipped, canSetUp]);

  // Telemetry: detect setup step false→true transitions. Compare against the
  // last seen value per step. Also detect "every step flipped" → setup_complete.
  const prevSetupStateRef = useRef<Record<string, boolean> | null>(null);
  useEffect(() => {
    if (!workspaceId || !setupState) return;
    const prev = prevSetupStateRef.current;
    const next: Record<string, boolean> = {
      reviewedDrafts: setupState.reviewedDrafts,
      createdTeam: setupState.createdTeam,
      invitedTeammates: setupState.invitedTeammates,
      connectedTools: setupState.connectedTools,
    };
    if (prev) {
      const steps = setupStepKeys(setupState);
      for (const step of steps) {
        if (!prev[step] && next[step]) {
          posthog.capture("dashboard_setup_step_completed", {
            step,
            workspaceId,
          });
        }
      }
      const prevComplete = steps.every((k) => prev[k]);
      const nextComplete = steps.every((k) => next[k]);
      if (!prevComplete && nextComplete) {
        posthog.capture("dashboard_setup_complete", {
          workspaceId,
          // Frontend AuthContext does not expose workspace.createdAt - wire
          // this from the server payload when it lands. Sending null keeps
          // the event shape stable for downstream funnels.
          daysSinceCreation: null,
        });
      }
    }
    prevSetupStateRef.current = next;
  }, [workspaceId, setupState]);

  if (!workspaceId || isLoading || !setupState) {
    return <LoadingShell />;
  }

  return (
    <>
      <TopbarSlot>
        <nav aria-label="Breadcrumb" className="crumb">
          Momentum
        </nav>
      </TopbarSlot>
      <main>
        <JoinerWelcome workspaceId={workspaceId} firstName={ownerFirstName} />
        {setupState.isComplete || setupSkipped || !canSetUp ? (
          <>
            {/* Skipped, not finished: say how far setup got and offer the way back. */}
            {!setupState.isComplete && canSetUp && (
              <p data-testid="momentum-setup-skipped" className="caption flex flex-wrap items-center gap-3 mb-4">
                {momentumCopy.setup.skipped(
                  setupStepKeys(setupState).filter((step) => setupState[step]).length,
                  setupStepKeys(setupState).length,
                )}
                <button type="button" className="btn btn-line btn-sm" onClick={() => setSetupSkipped(false)}>
                  {momentumCopy.setup.resume}
                </button>
              </p>
            )}
            <MomentumPopulated
              workspaceId={workspaceId}
              ownerFirstName={ownerFirstName}
              tier={tier}
            />
          </>
        ) : (
          <MomentumEmpty workspaceId={workspaceId} onSkip={() => setSetupSkipped(true)} />
        )}
      </main>
    </>
  );
}
