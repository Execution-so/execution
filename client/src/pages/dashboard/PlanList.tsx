import { useMemo, useState } from "react";
import posthog from "posthog-js";
import { toast } from "sonner";
import { Calendar as CalendarIcon, ChevronRight, Loader2, AlertTriangle } from "lucide-react";
import { Link, useLocation } from "wouter";
import { usePace } from "@/layouts/AppLayout";
import { TopbarSlot } from "@/components/shell/TopbarSlot";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/context/AuthContext";
import {
  usePlans,
  useCreatePlan,
  useTeams,
  useWorkspaceMembers,
  useStrategyHierarchy,
  useInitiatives,
  usePlanInitiativeCounts,
  type Plan,
  type Initiative,
  type KeyResult,
  type Objective,
  type Team,
} from "@/hooks/use-api";
import { useDriftFindings } from "@/hooks/use-drift-radar";
import { useAssignableTeams } from "@/hooks/use-assignable-teams";
import { EmptyState } from "@/components/ui/empty-state";
import { plansCopy } from "@/lib/copy/plans";
import { PlansHeader } from "@/components/plans/PlansHeader";
import { PlansFilterBar } from "@/components/plans/PlansFilterBar";
import { PlanStatusChips } from "@/components/plans/PlanStatusChips";
import { PlanRow, type OwnerChip } from "@/components/plans/PlanRow";
import { PlanCard } from "@/components/plans/PlanCard";
import { PlansPaceRead, usePlansView } from "@/edition";
import {
  applyInsightFilter,
  applySearchFilter,
  applyStatusFilter,
  computeDriftingPlanIds,
  computeHeaderTotals,
  computeStatusCounts,
  STALE_DAYS_THRESHOLD,
  type InsightFilter,
  type PlanFilterContext,
  type PlanWithObjectives,
  type StatusFilter,
} from "@/lib/plans-filters";

/**
 * Plans page (spec 6.4, rebrand phase 3 - Task 13).
 *
 * Data-backed counts headline (G12), the view seg (List, Timeline, and any
 * view the edition adds), a labelled filter input, status chips, and one
 * `.card` table (`.planrow`s expanding to their objectives) that becomes
 * `.row` cards below 768px (G9).
 */

const DAY_MS = 1000 * 60 * 60 * 24;

/** Mono caption next to the progress bar: "61% - week 7 of 13" or "35% - nothing in 12d". */
function planCaption(plan: Plan, daysSinceLastCheckin: number | null): string {
  const progress = Math.round(parseFloat(plan.progressPercentage || "0"));
  const start = new Date(plan.timePeriodStart).getTime();
  if (daysSinceLastCheckin === null || daysSinceLastCheckin >= STALE_DAYS_THRESHOLD) {
    const days = daysSinceLastCheckin ?? Math.max(0, Math.round((Date.now() - start) / DAY_MS));
    return `${progress}% · nothing in ${days}d`;
  }
  const end = new Date(plan.timePeriodEnd).getTime();
  const totalDays = Math.max(1, Math.round((end - start) / DAY_MS));
  const totalWeeks = Math.max(1, Math.ceil(totalDays / 7));
  const elapsedDays = Math.min(totalDays, Math.max(0, Math.round((Date.now() - start) / DAY_MS)));
  const weekN = Math.min(totalWeeks, Math.floor(elapsedDays / 7) + 1);
  return `${progress}% · week ${weekN} of ${totalWeeks}`;
}

function PlanListContent() {
  const [, setLocation] = useLocation();
  const { openChat } = usePace();
  const { currentWorkspace, activeTeamId } = useAuth();
  const canEdit = currentWorkspace?.role !== "viewer";

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [insightFilter, setInsightFilter] = useState<InsightFilter>(null);
  const [chosenView, setViewMode] = useState("list");
  const extraView = usePlansView();
  const views = [
    { id: "list", label: plansCopy.views.list },
    ...(extraView ? [{ id: extraView.id, label: extraView.label }] : []),
    { id: "timeline", label: plansCopy.views.timeline },
  ];
  // A view that went away (the tier changed) falls back to the list.
  const viewMode = views.some((v) => v.id === chosenView) ? chosenView : "list";

  // Create-plan modal state
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [newPlanName, setNewPlanName] = useState("");
  const [newPlanStartDate, setNewPlanStartDate] = useState("");
  const [newPlanEndDate, setNewPlanEndDate] = useState("");
  const [newPlanDescription, setNewPlanDescription] = useState("");
  const [newPlanTeamId, setNewPlanTeamId] = useState<string | null>(null);

  // Data hooks
  const {
    data: plansData,
    isLoading: plansLoading,
    error: plansError,
    refetch: refetchPlans,
  } = usePlans(currentWorkspace?.id || null, activeTeamId);
  const { data: initiativesData } = useInitiatives(currentWorkspace?.id || null);
  const { data: hierarchyData, isLoading: hierarchyLoading } = useStrategyHierarchy(currentWorkspace?.id || null);
  const { data: driftFindings } = useDriftFindings();
  const { data: teamsData } = useTeams(currentWorkspace?.id || null);
  const { data: membersData } = useWorkspaceMembers(currentWorkspace?.id || null);
  // Real per-plan initiative counts via the JOIN endpoint
  // (replaces the old `initiative.teamId === plan.teamId` proxy below).
  const { data: planInitiativeCounts, isLoading: countsLoading } =
    usePlanInitiativeCounts(currentWorkspace?.id || null);

  const createPlan = useCreatePlan(currentWorkspace?.id || "");
  const { teams: assignableTeams } = useAssignableTeams();

  const plans: Plan[] = plansData?.plans ?? [];
  const initiatives: Initiative[] = initiativesData?.initiatives ?? [];
  const teamsList: Team[] = teamsData?.teams ?? [];
  const teamsMap = useMemo(() => new Map(teamsList.map((t) => [t.id, t])), [teamsList]);

  // Stitch together the per-plan objectives + KRs from the strategy hierarchy.
  // The hierarchy returns objectives nested under plans across companyPlans + teamPlans.
  const planIdToObjectives = useMemo(() => {
    const map = new Map<string, (Objective & { keyResults: KeyResult[] })[]>();
    if (!hierarchyData) return map;
    const all = [...(hierarchyData.companyPlans ?? []), ...(hierarchyData.teamPlans ?? [])];
    for (const p of all) {
      map.set(p.id, p.objectives ?? []);
    }
    return map;
  }, [hierarchyData]);

  // Real per-plan initiative count, sourced from the /plans/initiative-counts
  // endpoint. Counts via the actual initiative_kr_links -> key_results ->
  // objectives -> plans chain, so it includes cross-team initiatives and
  // excludes orphan initiatives that aren't linked to any KR.
  const planIdToInitiativeCount = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of planInitiativeCounts ?? []) {
      map.set(row.planId, row.count);
    }
    return map;
  }, [planInitiativeCounts]);

  // initiativeId -> planId - derived from the teamId proxy because drift
  // findings reference initiative IDs (best-effort for the most-drifted line).
  const initiativeIdToPlanId = useMemo(() => {
    const m = new Map<string, string>();
    for (const init of initiatives) {
      for (const plan of plans) {
        if (plan.teamId && plan.teamId === init.teamId) {
          m.set(init.id, plan.id);
        }
      }
    }
    return m;
  }, [initiatives, plans]);

  // Filter context (drifting plan ids + check-in recency/counts): powers the
  // insight filter (D2: Drifting / At risk / Stale / Zero check-ins, kept
  // from the pre-restyle page) and the row caption's "week N of M" /
  // "nothing in Nd" choice.
  const filterCtx: PlanFilterContext = useMemo(() => {
    const ctx: PlanFilterContext = {
      driftingPlanIds: computeDriftingPlanIds(driftFindings ?? [], initiativeIdToPlanId),
      daysSinceLastCheckinByPlan: new Map(),
      checkinCountByPlan: new Map(),
    };
    const now = Date.now();
    for (const plan of plans) {
      const krs = (planIdToObjectives.get(plan.id) ?? []).flatMap((o) => o.keyResults ?? []);
      if (krs.length === 0) {
        ctx.daysSinceLastCheckinByPlan.set(plan.id, null);
        ctx.checkinCountByPlan.set(plan.id, 0);
        continue;
      }
      let mostRecent = -Infinity;
      let nonZero = 0;
      for (const kr of krs) {
        const t = new Date(kr.updatedAt).getTime();
        if (!Number.isNaN(t) && t > mostRecent) mostRecent = t;
        const baseline = parseFloat(kr.baseline ?? "0");
        const current = parseFloat(kr.currentValue ?? "0");
        if (current !== baseline) nonZero += 1;
      }
      ctx.daysSinceLastCheckinByPlan.set(
        plan.id,
        mostRecent === -Infinity ? null : Math.floor((now - mostRecent) / DAY_MS),
      );
      ctx.checkinCountByPlan.set(plan.id, nonZero);
    }
    return ctx;
  }, [driftFindings, initiativeIdToPlanId, plans, planIdToObjectives]);

  // Compose plans with objectives for header totals.
  const plansWithObjectives: PlanWithObjectives[] = useMemo(
    () => plans.map((p) => ({ ...p, objectives: planIdToObjectives.get(p.id) ?? [] })),
    [plans, planIdToObjectives],
  );

  // Header totals: KRs come from the hierarchy; initiatives come from the
  // real-count endpoint (sum across plans). Falls back to the workspace-level
  // initiatives list while the counts query is in flight.
  const headerTotals = useMemo(() => {
    const base = computeHeaderTotals({ plans: plansWithObjectives, initiatives });
    if (planInitiativeCounts) {
      const realInitiatives = planInitiativeCounts.reduce((sum, c) => sum + c.count, 0);
      return { ...base, initiatives: realInitiatives };
    }
    return base;
  }, [plansWithObjectives, initiatives, planInitiativeCounts]);

  const filteredPlans = useMemo(() => {
    let list: Plan[] = plans;
    list = applyStatusFilter(list, statusFilter);
    list = applyInsightFilter(list, insightFilter, filterCtx);
    list = applySearchFilter(list, searchQuery);
    return list;
  }, [plans, statusFilter, insightFilter, searchQuery, filterCtx]);

  // Group-by-team pinning: Pace-generated plans pinned (proxy: the Company
  // default team). Sort: company-team plans first, then by name.
  const orderedPlans = useMemo(() => {
    const companyTeamId = teamsList.find((t) => t.isDefault)?.id ?? null;
    return [...filteredPlans].sort((a, b) => {
      const aIsCompany = a.teamId && a.teamId === companyTeamId ? 1 : 0;
      const bIsCompany = b.teamId && b.teamId === companyTeamId ? 1 : 0;
      if (aIsCompany !== bIsCompany) return bIsCompany - aIsCompany;
      return a.name.localeCompare(b.name);
    });
  }, [filteredPlans, teamsList]);

  const statusCounts = useMemo(() => computeStatusCounts(plans), [plans]);

  // ── handlers ────────────────────────────────────────────────────────────
  const handleCreateWithAI = () => {
    if (!canEdit) {
      toast.error(
        "Your permission level is Viewer. You are unable to create plans. Ask your workspace admin for a higher permission.",
      );
      return;
    }
    posthog.capture("plan_created_ai");
    openChat(plansCopy.actions.createWithAIPrefill);
  };

  const handleQuickCreate = () => {
    if (!canEdit) {
      toast.error(
        "Your permission level is Viewer. You are unable to create plans. Ask your workspace admin for a higher permission.",
      );
      return;
    }
    if (assignableTeams.length === 0) {
      toast.error("You aren't a member of any team. Ask a workspace admin to add you.");
      return;
    }
    const fallback = assignableTeams.find((t) => t.isDefault) ?? assignableTeams[0];
    const preselect =
      activeTeamId && assignableTeams.some((t) => t.id === activeTeamId) ? activeTeamId : fallback?.id ?? null;
    setNewPlanTeamId(preselect);
    setIsCreateOpen(true);
  };

  const handleManualCreate = async () => {
    if (!newPlanName.trim() || !newPlanStartDate || !newPlanEndDate) return;
    try {
      const result = await createPlan.mutateAsync({
        name: newPlanName.trim(),
        description: newPlanDescription.trim() || undefined,
        timePeriodStart: newPlanStartDate,
        timePeriodEnd: newPlanEndDate,
        teamId: newPlanTeamId,
      });
      setNewPlanName("");
      setNewPlanDescription("");
      setNewPlanStartDate("");
      setNewPlanEndDate("");
      setNewPlanTeamId(null);
      setIsCreateOpen(false);
      posthog.capture("plan_created_manual");
      if (result?.plan?.id) setLocation(`/plans/${result.plan.id}`);
    } catch (error) {
      console.error("Failed to create plan:", error);
    }
  };

  const clearFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
    setInsightFilter(null);
  };

  // Owner chip for a plan - until the backend exposes member fan-out per
  // plan, show the owner only.
  const ownerForPlan = (plan: Plan): OwnerChip => ({
    initial: (membersData?.members.find((m) => m.userId === plan.ownerId)?.fullName?.[0] ?? "·").toUpperCase(),
    color: teamsMap.get(plan.teamId ?? "")?.color ?? "var(--ed-accent)",
  });

  const teamForPlan = (plan: Plan): Team | null => (plan.teamId ? teamsMap.get(plan.teamId) ?? null : null);

  const teamLabel = activeTeamId ? teamsMap.get(activeTeamId)?.name ?? plansCopy.filters.allTeams : plansCopy.filters.allTeams;

  if (!currentWorkspace) {
    return <EmptyState title="No workspace selected." description="Switch into a workspace from the top-bar to see your plans." />;
  }

  const isLoadingCounts = plansLoading || hierarchyLoading || countsLoading;

  return (
    <div className="p-6 max-w-5xl mx-auto">
      <TopbarSlot>
        <nav aria-label="Breadcrumb" className="hidden md:flex items-center gap-2 shrink-0">
          <Link href="/dashboard" asChild>
            <a href="/dashboard" className="crumb">
              Home
            </a>
          </Link>
          <ChevronRight size={14} className="crumb" aria-hidden="true" />
          <span aria-current="page" className="crumb" style={{ fontWeight: 500 }}>
            Plans
          </span>
          <ChevronRight size={14} className="crumb" aria-hidden="true" />
          <span className="crumb" style={{ fontWeight: 500 }}>
            {teamLabel}
          </span>
        </nav>
      </TopbarSlot>

      <PlansHeader
        totals={headerTotals}
        views={views}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        onQuickCreate={handleQuickCreate}
        onCreateWithAI={handleCreateWithAI}
        isLoadingCounts={isLoadingCounts}
      />

      {viewMode === "list" && (
        <>
          {plans.length > 0 && (
            <>
              <PlansFilterBar
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                insightFilter={insightFilter}
                onInsightFilterChange={setInsightFilter}
              />
              <div className="mb-4">
                <PlanStatusChips active={statusFilter} counts={statusCounts} onChange={setStatusFilter} />
              </div>
            </>
          )}

          {plansError && (
            <div className="alert-drift flex items-center justify-between gap-3 mb-4" role="alert">
              <span>{plansCopy.errors.loadFailed}</span>
              <button type="button" className="btn btn-line btn-sm" onClick={() => refetchPlans()}>
                Retry
              </button>
            </div>
          )}

          {isLoadingCounts && !plansError && (
            <div className="card" data-testid="plans-skeleton">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="row skel" style={{ height: 52 }} />
              ))}
            </div>
          )}

          {!isLoadingCounts && !plansError && plans.length === 0 && (
            <EmptyState title={plansCopy.empty.noPlans.title} />
          )}

          {!isLoadingCounts && !plansError && plans.length > 0 && orderedPlans.length === 0 && (
            <EmptyState
              title={plansCopy.empty.filteredEmpty}
              secondaryCTA={{ label: "Clear filters", onClick: clearFilters }}
            />
          )}

          {!isLoadingCounts && !plansError && orderedPlans.length > 0 && (
            <>
              <div className="card tbl hidden md:block">
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className="th text-left">{plansCopy.table.headers.plan}</th>
                      <th className="th text-left">{plansCopy.table.headers.progress}</th>
                      <th className="th text-left hidden lg:table-cell">{plansCopy.table.headers.timeline}</th>
                      <th className="th text-left">{plansCopy.table.headers.status}</th>
                      <th className="th text-right hidden lg:table-cell">{plansCopy.table.headers.owners}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orderedPlans.map((plan) => {
                      const objectives = planIdToObjectives.get(plan.id) ?? [];
                      return (
                        <PlanRow
                          key={plan.id}
                          plan={plan}
                          objectives={objectives}
                          krCount={objectives.flatMap((o) => o.keyResults ?? []).length}
                          initiativeCount={planIdToInitiativeCount.get(plan.id) ?? 0}
                          team={teamForPlan(plan)}
                          owner={ownerForPlan(plan)}
                          caption={planCaption(plan, filterCtx.daysSinceLastCheckinByPlan.get(plan.id) ?? null)}
                          onClick={() => setLocation(`/plans/${plan.id}`)}
                        />
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="md:hidden flex flex-col gap-2">
                {orderedPlans.map((plan) => (
                  <PlanCard
                    key={plan.id}
                    plan={plan}
                    owner={ownerForPlan(plan)}
                    caption={planCaption(plan, filterCtx.daysSinceLastCheckinByPlan.get(plan.id) ?? null)}
                    onClick={() => setLocation(`/plans/${plan.id}`)}
                  />
                ))}
              </div>

              {currentWorkspace && <PlansPaceRead workspaceId={currentWorkspace.id} className="mt-4" />}
            </>
          )}
        </>
      )}

      {extraView && viewMode === extraView.id && <extraView.View workspaceId={currentWorkspace.id} />}

      {/* Timeline View - coming soon */}
      {viewMode === "timeline" && (
        <EmptyState
          icon={CalendarIcon}
          title={plansCopy.empty.timelineComingSoon.title}
          description={plansCopy.empty.timelineComingSoon.description}
          secondaryCTA={{ label: "Switch to Roadmap", onClick: () => setLocation("/roadmap") }}
        />
      )}

      {/* Create-plan dialog (carry over) */}
      <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create a new plan</DialogTitle>
            <DialogDescription className="text-muted-foreground">
              Set up a planning period to track your objectives and key results.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div>
              <label className="text-sm font-medium text-muted-foreground mb-2 block">Plan name</label>
              <Input
                placeholder="Q1 2026 Goals"
                value={newPlanName}
                onChange={(e) => setNewPlanName(e.target.value)}
                disabled={createPlan.isPending}
              />
            </div>
            <div>
              <label className="text-sm font-medium text-muted-foreground mb-2 block">
                Description <span className="text-muted-foreground font-normal">(optional)</span>
              </label>
              <Textarea
                placeholder="Describe the goals and focus of this plan..."
                value={newPlanDescription}
                onChange={(e) => setNewPlanDescription(e.target.value)}
                disabled={createPlan.isPending}
                className="resize-none min-h-[60px]"
              />
            </div>
            <div>
              <label className="text-sm font-medium text-muted-foreground mb-2 block">Team</label>
              <Select value={newPlanTeamId || ""} onValueChange={(val) => setNewPlanTeamId(val)}>
                <SelectTrigger>
                  <SelectValue placeholder="Select team" />
                </SelectTrigger>
                <SelectContent>
                  {assignableTeams.length === 0 ? (
                    <div className="px-2 py-2 text-xs text-muted-foreground">
                      You aren't a member of any team yet. Ask an admin to add you.
                    </div>
                  ) : (
                    assignableTeams.map((team) => (
                      <SelectItem key={team.id} value={team.id}>
                        <span className="flex items-center gap-2">
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: team.color || "var(--ed-accent)" }}
                          />
                          {team.name}
                        </span>
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-sm font-medium text-muted-foreground mb-2 block">Start date</label>
                <Input
                  type="date"
                  value={newPlanStartDate}
                  onChange={(e) => setNewPlanStartDate(e.target.value)}
                  disabled={createPlan.isPending}
                />
              </div>
              <div>
                <label className="text-sm font-medium text-muted-foreground mb-2 block">End date</label>
                <Input
                  type="date"
                  value={newPlanEndDate}
                  onChange={(e) => setNewPlanEndDate(e.target.value)}
                  disabled={createPlan.isPending}
                />
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">We recommend one plan per quarter per team.</p>
            {(() => {
              if (!newPlanTeamId || !newPlanStartDate || !newPlanEndDate) return null;
              const overlapping = plans.filter(
                (p) =>
                  p.teamId === newPlanTeamId &&
                  p.timePeriodStart &&
                  p.timePeriodEnd &&
                  p.timePeriodStart.split("T")[0] <= newPlanEndDate &&
                  p.timePeriodEnd.split("T")[0] >= newPlanStartDate,
              );
              if (overlapping.length === 0) return null;
              return (
                <div className="flex items-start gap-2 p-3 rounded-lg bg-(--caution-tint) border border-(--caution-rule)">
                  <AlertTriangle size={16} className="text-(--caution) shrink-0 mt-0.5" />
                  <div className="text-xs text-(--caution)">
                    This plan overlaps with{" "}
                    <span className="font-semibold text-(--caution)">
                      {overlapping.map((p) => p.name).join(", ")}
                    </span>
                    . We recommend one plan per quarter per team to maintain focus.
                  </div>
                </div>
              );
            })()}
          </div>

          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setIsCreateOpen(false)}
              disabled={createPlan.isPending}
              className="text-muted-foreground hover:text-foreground hover:bg-muted"
            >
              Cancel
            </Button>
            <Button
              onClick={handleManualCreate}
              disabled={!newPlanName.trim() || !newPlanStartDate || !newPlanEndDate || createPlan.isPending}
              className="bg-primary hover:bg-primary/90"
            >
              {createPlan.isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Creating...
                </>
              ) : (
                "Create Plan"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
}

export default function PlanList() {
  return <PlanListContent />;
}
