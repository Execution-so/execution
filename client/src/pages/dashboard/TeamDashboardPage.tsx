/**
 * TeamDashboardPage: Dashboard v3 "Team" surface, rebrand phase 3 (Task 17,
 * spec 6.9, E5, G2).
 *
 * - Reads `?team=` from the URL via wouter's `useSearch()`.
 * - Falls back to user's active team / default ("Company") / first myTeam
 *   (mirroring the existing `TeamDashboard.tsx` resolution order).
 *
 * Editorial kit shape (G2): a boxed `.kpi` stat row is the only boxed
 * surface. The main column is `.rulehead` ruled sections wrapping the
 * existing cards rendered with `frame="none"` (no box, no repeated internal
 * header; the `.rulehead` above them carries the title). The rail is three
 * `.railblk`s.
 *
 * The old boxed `YourWeekHero` narrative card is gone from this page. Its
 * one load-bearing piece, the Pace-computed "sentence" for the current
 * week, is now the page's own data-backed `<h1>` (G12), read directly off
 * a single `useTeamNarrative` call so we don't open a second SSE stream
 * (YourWeekHero's own hook call would mint its own token + EventSource).
 * The two dead CTA stubs it carried ("Post Pace's draft check-in" /
 * "Update KRs manually") were TODO no-ops (Task 29), not real behavior, so
 * dropping the card loses nothing that worked.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { useSearch, useLocation } from "wouter";
import { formatDistanceToNow } from "date-fns";
import posthog from "posthog-js";
import { toast } from "sonner";
import { TopbarSlot } from "@/components/shell/TopbarSlot";
import { useAuth } from "@/context/AuthContext";
import { useTeamDashboard } from "@/hooks/use-team-dashboard";
import { useForYou } from "@/hooks/use-for-you";
import { useTeamMomentum } from "@/hooks/use-team-momentum";
import { useTeamHeadline } from "@/edition";
import { useInviteMember } from "@/hooks/use-api";
import { hrefForEntity } from "@/lib/entity-href";
import { formatKRValue } from "@/lib/utils";
import type { ForYouRailItem } from "@/components/dashboard/team/ForYouRail";
import { TeamContextBar } from "@/components/dashboard/team/TeamContextBar";
import { InitiativeStatusRow } from "@/components/dashboard/shared/InitiativeStatusRow";
import { YourInitiativesCard } from "@/components/dashboard/team/YourInitiativesCard";
import { TeamKeyResultsCard } from "@/components/dashboard/team/TeamKeyResultsCard";
import { TeamDriftCard } from "@/components/dashboard/team/TeamDriftCard";
import { TeamRecentActivityCard } from "@/components/dashboard/team/TeamRecentActivityCard";
import { ForYouRail } from "@/components/dashboard/team/ForYouRail";
import { PaceNudgesRail } from "@/components/dashboard/team/PaceNudgesRail";
import { TeammatesRail } from "@/components/dashboard/team/TeammatesRail";
import { InviteMemberDialog } from "@/components/settings/InviteMemberDialog";
import { toastInviteLink } from "@/components/settings/invite-toast";
import { tokens } from "@/lib/design-tokens";
import { agentActionLabel, agentActionSummary, isNightlyAction } from "@/lib/agent-action-labels";

/* ─── Loading shell ──────────────────────────────────────────────────── */

function LoadingShell() {
  return (
    <>
      <div
        data-testid="team-dashboard-loading"
        className="flex items-center justify-center"
        style={{ minHeight: 240 }}
      >
        <Loader2 className="animate-spin" style={{ color: tokens.accent.violetLight }} />
      </div>
    </>
  );
}

/* ─── Breadcrumb (Team / Your week, spec 6.9; no "Home" segment) ───────── */

function Breadcrumb() {
  return (
    <nav aria-label="Breadcrumb" className="flex items-center gap-2">
      <span className="crumb">Team</span>
      <span className="crumb" aria-hidden="true">
        /
      </span>
      <span className="crumb" aria-current="page" style={{ fontWeight: 500 }}>
        Your week
      </span>
    </nav>
  );
}

/* ─── Resolve the active team from query + auth context ──────────────── */

interface ResolvedTeam {
  id: string;
  name: string;
}

function resolveActiveTeamId(args: {
  teamFromQuery: string | null;
  isAdmin: boolean;
  workspaceTeams: Array<{ id: string; isDefault: boolean }>;
  myTeams: Array<{ id: string; isDefault: boolean }>;
  activeTeamId: string | null;
}): string | null {
  const { teamFromQuery, isAdmin, workspaceTeams, myTeams, activeTeamId } = args;
  const pool = isAdmin ? workspaceTeams : myTeams;

  // 1. Explicit URL parameter takes precedence (within the user's pool).
  if (teamFromQuery && pool.some((t) => t.id === teamFromQuery)) {
    return teamFromQuery;
  }
  // 2. Active team from auth context (if accessible).
  if (activeTeamId && pool.some((t) => t.id === activeTeamId)) {
    return activeTeamId;
  }
  // 3. Default team ("Company") if in the pool.
  const defaultTeam = pool.find((t) => t.isDefault);
  if (defaultTeam) return defaultTeam.id;
  // 4. First team in the pool.
  return pool[0]?.id ?? null;
}

/* ─── Page ──────────────────────────────────────────────────────────── */

/** "2 hours ago" for a row timestamp; empty when there is none. */
const ago = (iso?: string | null) => (iso ? formatDistanceToNow(new Date(iso), { addSuffix: true }) : "");

export default function TeamDashboardPage() {
  const {
    user,
    currentWorkspace,
    workspaceTeams,
    myTeams,
    activeTeamId,
    setActiveTeamId,
    isLoading: authLoading,
  } = useAuth();
  const search = useSearch();
  const [, navigate] = useLocation();

  const workspaceId = currentWorkspace?.id ?? null;
  const isAdmin =
    currentWorkspace?.role === "owner" || currentWorkspace?.role === "admin";

  const teamFromQuery = useMemo(() => {
    return new URLSearchParams(search).get("team");
  }, [search]);

  const resolvedTeamId = useMemo(
    () =>
      resolveActiveTeamId({
        teamFromQuery,
        isAdmin,
        workspaceTeams,
        myTeams,
        activeTeamId,
      }),
    [teamFromQuery, isAdmin, workspaceTeams, myTeams, activeTeamId],
  );

  // Keep AuthContext.activeTeamId in sync with the URL so other surfaces
  // (e.g. TeamSwitcher) reflect the current team. Mirrors the pattern used
  // by the existing `TeamDashboard.tsx`.
  useEffect(() => {
    if (resolvedTeamId && resolvedTeamId !== activeTeamId) {
      setActiveTeamId(resolvedTeamId);
    }
  }, [resolvedTeamId, activeTeamId, setActiveTeamId]);

  // Telemetry: dashboard_view emitted once the team has resolved. State is
  // hardcoded "populated" because TeamDashboardPage doesn't surface an empty
  // checklist branch; it only fires once a team exists.
  const viewEmittedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!workspaceId || !resolvedTeamId) return;
    if (viewEmittedRef.current === workspaceId) return;
    posthog.capture("dashboard_view", {
      surface: "team",
      state: "populated",
      workspaceId,
    });
    viewEmittedRef.current = workspaceId;
  }, [workspaceId, resolvedTeamId]);

  const activeTeam: ResolvedTeam | null = useMemo(() => {
    if (!resolvedTeamId) return null;
    const pool = isAdmin ? workspaceTeams : myTeams;
    const t = pool.find((x) => x.id === resolvedTeamId);
    return t ? { id: t.id, name: t.name } : null;
  }, [resolvedTeamId, isAdmin, workspaceTeams, myTeams]);

  // All hooks MUST be called unconditionally. React error 310 fires if we
  // add hooks below an early return; see the regression that crashed
  // /dashboard/team on prod (PR #17 first deploy). useTeamDashboard is
  // already null-safe (enabled: !!workspaceId && !!teamId); all the useMemos
  // below tolerate undefined teamData via optional chaining + empty fallbacks.
  const teamData = useTeamDashboard(workspaceId, resolvedTeamId).data;

  // React 310 safety: this hook MUST stay above any early return.
  // See memory/react-310-conditional-hooks-early-return.md for the prior regression.
  const teamMomentum = useTeamMomentum(workspaceId, resolvedTeamId);

  // Single SSE call for the headline sentence (G12); see the file doc
  // comment. YourWeekHero used to own this call, and calling it a second
  // time there would mint a second stream token and open a second
  // EventSource. Null in the free edition: the h1 falls back to the team name.
  const headline = useTeamHeadline(workspaceId, resolvedTeamId);

  const teamKrs = useMemo(() => {
    if (!teamData?.keyResults) return [];
    return teamData.keyResults.map((kr) => {
      const unit = !kr.unit || kr.unit === "count" ? "" : kr.unit === "%" ? "%" : ` ${kr.unit}`;
      const fmt = (v: string) => (v ? `${formatKRValue(v)}${unit}` : "");
      return {
        id: kr.id,
        title: kr.title,
        ownerName: kr.ownerName,
        progressPct: kr.progressPct,
        status: kr.status,
        // The server sends "" for a Key Result nobody measured yet: keep it empty, not 0.
        currentValue: kr.currentValue ? fmt(kr.currentValue) : null,
        targetValue: fmt(kr.targetValue),
      };
    });
  }, [teamData?.keyResults]);

  // E5: KRs on track count comes straight from the page's own `teamKrs`
  // (already fetched for TeamKeyResultsCard); no extra query.
  const krsOnTrackCount = useMemo(
    () => teamKrs.filter((kr) => kr.status === "on_track").length,
    [teamKrs],
  );

  const teamDriftFindings = useMemo(() => {
    if (!teamData?.drift?.items) return [];
    return teamData.drift.items.map((f) => ({
      id: f.id,
      title: f.claim ?? "Drift finding",
      severity:
        f.severity === "high"
          ? ("red" as const)
          : f.severity === "medium"
            ? ("amber" as const)
            : ("violet" as const),
      when: ago(f.computedAt ?? f.createdAt),
    }));
  }, [teamData?.drift?.items]);

  const teamActivityEvents = useMemo(() => {
    if (!teamData?.recentActivity?.items) return [];
    return teamData.recentActivity.items.slice(0, 8).map((a) => {
      const payload = (a.payload ?? {}) as Record<string, any>;
      return {
        id: a.id,
        actorName: a.userFullName ?? "Someone",
        verb: a.eventType.endsWith("_created") ? "created" : a.eventType.replace(/_/g, " "),
        targetLabel: [a.entityType?.replace(/_/g, " "), payload.title || payload.name].filter(Boolean).join(" · "),
        when: ago(a.createdAt),
        href: hrefForEntity(a.entityType, a.entityId, payload.planId ?? null) ?? undefined,
      };
    });
  }, [teamData?.recentActivity?.items]);

  // E5: velocity current + delta come straight off `teamData`, the same
  // numbers TeamVelocityCard used to render in its own boxed card. That
  // card is no longer used on this page; the stat row (`.kpi`) is its
  // replacement (same pattern as Momentum's forecast bar becoming a row).
  const teamVelocityCurrent = teamData?.velocity?.current ?? 0;
  const teamVelocityDelta = teamData?.velocity?.deltaPct ?? 0;
  const velocityDeltaText = `${teamVelocityDelta >= 0 ? "+" : ""}${teamVelocityDelta}%`;
  const initiativeCounts = teamData?.initiativeCounts ?? {
    active: 0,
    blocked: 0,
    planned: 0,
    completed: 0,
  };
  const yourInitiatives = teamData?.yourInitiatives ?? [];

  // For-you rail data. Workspace-scoped (user-scoped across all teams);
  // unaffected by the team selector. Endpoint exists from Phase 3b; this
  // wires the new v3 right-rail composite to it via an adapter that
  // flattens 5 streams (overdue / needsApproval / mentions / nudges /
  // dueSoon) into a top-N priority feed.
  const forYouData = useForYou().data;
  const forYouItems = useMemo<ForYouRailItem[]>(() => {
    if (!forYouData) return [];
    const items: ForYouRailItem[] = [];
    const pushItem = (it: ForYouRailItem) => {
      if (items.length < 6) items.push(it);
    };

    for (const i of forYouData.overdue.items.slice(0, 2)) {
      pushItem({
        id: `overdue-${i.krId}`,
        icon: "alert-triangle",
        title: i.krTitle,
        sub: `OVERDUE BY ${i.overdueByDays}D · ${i.planName.toUpperCase()}`,
        tone: "red",
        onClick: () => navigate(`/plans/${i.planId}`),
      });
    }
    for (const a of forYouData.needsApproval.items.slice(0, 1)) {
      // F3 3A: an overnight card shows Pace's observation and opens Momentum's block.
      const nightly = isNightlyAction(a.actionType, a);
      pushItem({
        id: `approval-${a.id}`,
        icon: "flag",
        title: nightly ? agentActionSummary(a.actionType, a) : agentActionLabel(a.actionType, a),
        sub: nightly
          ? agentActionLabel(a.actionType, a).toUpperCase()
          : a.proposerName ? `FROM ${a.proposerName.toUpperCase()}` : "AGENT ACTION",
        tone: "amber",
        onClick: () => navigate(nightly ? "/dashboard/momentum#overnight" : "/pace"),
      });
    }
    for (const m of forYouData.mentions.items.slice(0, 1)) {
      pushItem({
        id: `mention-${m.id}`,
        icon: "message-square",
        title: m.title,
        sub: "@MENTION",
        tone: "violet",
        onClick: () => {
          if (m.relatedEntityType === "initiative" && m.relatedEntityId) {
            navigate(`/initiatives/${m.relatedEntityId}`);
          } else {
            navigate("/pace");
          }
        },
      });
    }
    for (const n of forYouData.nudges.items.slice(0, 2)) {
      const tone = n.severity === "high" ? "red" : n.severity === "medium" ? "amber" : "violet";
      pushItem({
        id: `nudge-${n.id}`,
        icon: "sparkles",
        title: n.title,
        sub: `NUDGE · ${n.severity.toUpperCase()}`,
        tone,
        onClick: () => navigate("/drift-radar"),
      });
    }
    for (const d of forYouData.dueSoon.items.slice(0, 2)) {
      pushItem({
        id: `due-${d.krId}`,
        icon: "clock",
        title: d.krTitle,
        sub: `DUE IN ${d.dueInDays}D · ${d.planName.toUpperCase()}`,
        tone: "amber",
        onClick: () => navigate(`/plans/${d.planId}`),
      });
    }
    return items;
  }, [forYouData, navigate]);

  // "Invite teammate" opens the same InviteMemberDialog Settings uses,
  // instead of navigating away (spec 6.9).
  const [inviteOpen, setInviteOpen] = useState(false);
  const inviteMutation = useInviteMember(workspaceId ?? "");
  const inviteErrorMessage = inviteMutation.isError
    ? ((inviteMutation.error as Error | undefined)?.message ??
      "Failed to send invitation. Please try again.")
    : null;
  const handleInvite = async (data: {
    email: string;
    role: string;
    teamAssignments: { teamId: string; role: string }[] | undefined;
  }) => {
    try {
      const result = await inviteMutation.mutateAsync(data);
      setInviteOpen(false);
      if (!toastInviteLink(result, data.email)) toast.success(`Invitation sent to ${data.email}`);
    } catch {
      // Surfaced via inviteMutation.error -> InviteMemberDialog errorMessage.
    }
  };

  // Build the chip strip / invite-team-picker from the user's accessible pool.
  const teamPool = isAdmin ? workspaceTeams : myTeams;
  const contextTeams = teamPool.map((t) => ({
    id: t.id,
    name: t.name,
    color: t.color ?? undefined,
    isPrimary: t.isDefault,
  }));
  const inviteTeams = teamPool.map((t) => ({
    id: t.id,
    name: t.name,
    color: t.color ?? null,
    isDefault: t.isDefault,
  }));

  // ── Early returns AFTER all hooks ──────────────────────────────────
  // React's hook-count invariant requires us to call every hook on every
  // render. We can branch on render output here, but never above.
  if (authLoading || !workspaceId) {
    return <LoadingShell />;
  }

  if (!resolvedTeamId || !activeTeam) {
    // No team data (6a state table): the workspace has resolved but there
    // is truly no team to show (an empty pool: resolveActiveTeamId always
    // picks a team when the pool is non-empty). Friendlier than an
    // indefinite spinner; the team switcher stays available (it no-ops on
    // an empty pool).
    return (
      <>
        <TopbarSlot>
          <Breadcrumb />
        </TopbarSlot>
        <main data-testid="team-dashboard-page">
          <TeamContextBar
            teams={contextTeams}
            activeTeamId={resolvedTeamId ?? ""}
            onTeamSwitch={(id) => setActiveTeamId(id)}
            workspaceId={workspaceId}
          />
          <p className="mt-6" style={{ color: "var(--ink-2)" }}>
            Your week is empty. Pick a team or wait for the first check-in.
          </p>
        </main>
      </>
    );
  }

  const peopleCount = teamMomentum.data?.totalCount ?? 0;
  const totalInitiatives =
    initiativeCounts.active +
    initiativeCounts.blocked +
    initiativeCounts.planned +
    initiativeCounts.completed;

  return (
    <>
      <TopbarSlot>
        <Breadcrumb />
      </TopbarSlot>
      <main data-testid="team-dashboard-page">
        <div className="mb-6 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="eyebrow mb-2">
              {peopleCount} {peopleCount === 1 ? "PERSON" : "PEOPLE"} · {activeTeam.name}
            </div>
            <h1>
              {headline?.loading ? (
                <span
                  className="skel"
                  style={{ display: "inline-block", width: 320, height: 28 }}
                  aria-hidden="true"
                />
              ) : (
                (headline?.text ?? activeTeam.name)
              )}
            </h1>
          </div>
          <button
            type="button"
            className="btn btn-line btn-sm shrink-0"
            onClick={() => setInviteOpen(true)}
          >
            Invite teammate
          </button>
        </div>

        <InviteMemberDialog
          open={inviteOpen}
          onOpenChange={setInviteOpen}
          onSubmit={handleInvite}
          teams={inviteTeams}
          isPending={inviteMutation.isPending}
          errorMessage={inviteErrorMessage}
          canInviteAdmin={currentWorkspace?.role === "owner"}
        />

        <TeamContextBar
          teams={contextTeams}
          activeTeamId={resolvedTeamId}
          onTeamSwitch={(id) => setActiveTeamId(id)}
          workspaceId={workspaceId}
        />

        <div
          data-testid="team-stat-row"
          className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-6"
        >
          <div className="kpi" role="group" aria-label="Velocity">
            <div className="k">VELOCITY</div>
            <div className="v">
              {teamVelocityCurrent}
              <span className="u">{velocityDeltaText}</span>
            </div>
          </div>
          <div className="kpi" role="group" aria-label="KRs on track">
            <div className="k">KRS ON TRACK</div>
            <div className="v">{krsOnTrackCount}</div>
          </div>
          <div className="kpi" role="group" aria-label="Open drift">
            <div className="k">OPEN DRIFT</div>
            <div className="v">{teamDriftFindings.length}</div>
          </div>
          <div className="kpi" role="group" aria-label="Your initiatives">
            <div className="k">YOUR INITIATIVES</div>
            <div className="v">{yourInitiatives.length}</div>
          </div>
        </div>

        <div className="mt-2 grid md:grid-cols-[1fr_320px] gap-3.5">
          {/* Main column: ruled sections, zero .card (G2) */}
          <div data-testid="team-main" className="min-w-0">
            <div className="rulehead">
              <h2>{activeTeam.name} initiatives by status</h2>
            </div>
            <InitiativeStatusRow
              stats={[
                {
                  label: "Active",
                  value: initiativeCounts.active,
                  color: tokens.status.tonalFg.green,
                  icon: "circle-dot",
                  sub: "In progress",
                },
                {
                  label: "Blocked",
                  value: initiativeCounts.blocked,
                  color: tokens.status.errorLight,
                  icon: "circle-x",
                  sub: "Needs unblocking",
                  urgent: initiativeCounts.blocked > 0,
                },
                {
                  label: "Planned",
                  value: initiativeCounts.planned,
                  color: tokens.fg[4],
                  icon: "circle",
                  sub: "Not started",
                },
                {
                  label: "Completed",
                  value: initiativeCounts.completed,
                  color: tokens.status.successLight,
                  icon: "circle-check",
                  sub: `${totalInitiatives} total`,
                },
              ]}
            />

            <div className="rulehead">
              <h2>Your initiatives</h2>
            </div>
            <YourInitiativesCard
              frame="none"
              initiatives={yourInitiatives}
              onInitiativeClick={(id) => navigate(`/initiatives/${id}`)}
              emptyCta={{ label: "Browse initiatives", href: "/initiatives" }}
            />

            <div className="rulehead">
              <h2>Team Key Results</h2>
            </div>
            <TeamKeyResultsCard
              frame="none"
              krs={teamKrs}
              onKrClick={() => {
                /* Future: navigate to KR detail */
              }}
              emptyCta={{ label: "Create one in Plans", href: "/plans" }}
            />

            <div className="rulehead">
              <h2>Drift on this team</h2>
            </div>
            <TeamDriftCard frame="none" findings={teamDriftFindings} />

            <div className="rulehead">
              <h2>Recent activity</h2>
            </div>
            <TeamRecentActivityCard frame="none" events={teamActivityEvents} />
          </div>

          {/* Right rail: one ruled list of .railblks */}
          <aside
            data-testid="team-dashboard-rail"
            className="self-start lg:sticky lg:top-20"
          >
            <div className="railblk">
              <ForYouRail frame="none" items={forYouItems} />
            </div>
            <div className="railblk">
              <PaceNudgesRail
                frame="none"
                workspaceId={workspaceId}
                teamId={resolvedTeamId}
                userId={user?.id}
              />
            </div>
            <div className="railblk">
              <TeammatesRail
                frame="none"
                mates={teamMomentum.data?.mates ?? []}
                totalCount={teamMomentum.data?.totalCount ?? 0}
                degraded={teamMomentum.data?.degraded}
                onViewAll={() => navigate("/settings?section=team-members")}
                onInvite={() => setInviteOpen(true)}
              />
            </div>
          </aside>
        </div>
      </main>
    </>
  );
}

/* Exported for unit testing. */
export { resolveActiveTeamId };
