import { usePace } from "@/layouts/AppLayout";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Share2,
  MoreHorizontal,
  Target,
  Flag,
  ChevronRight,
  Plus,
  Loader2,
  Pencil,
  Trash2,
  ArrowRight,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import posthog from "posthog-js";
import { Link, useRoute, useLocation, useSearch } from "wouter";
import { krValueLabel } from "@/lib/utils";
import { formatKrAmount } from "@/lib/format-metric";
import { krDetailCopy } from "@/lib/copy/krDetail";
import { useState, useEffect, useRef } from "react";
import { useAuth } from "@/context/AuthContext";
import {
  usePlan,
  useWorkspaceMembers,
  usePlans,
  useDeletePlan,
  useDeleteObjective,
  useDeleteKeyResult,
} from "@/hooks/use-api";
import { useAssignableTeams } from "@/hooks/use-assignable-teams";
import { KeyResultDetails } from "@/components/dashboard/KeyResultDetails";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { CheckInModal } from "@/components/dashboard/CheckInModal";
import { EditPlanModal } from "@/components/dashboard/EditPlanModal";
import { CreateObjectiveModal } from "@/components/dashboard/CreateObjectiveModal";
import { EditObjectiveModal } from "@/components/dashboard/EditObjectiveModal";
import { AddKeyResultModal } from "@/components/dashboard/AddKeyResultModal";
import { KrBoard } from "@/components/plans/KrBoard";
import { KrNestedTable } from "@/components/plans/KrNestedTable";
import { PlanDecisions, PlanForecast, PlanPaceRead } from "@/edition";
import { Pill } from "@/components/shared/Atoms";
import { TopbarSlot } from "@/components/shell/TopbarSlot";
import { tokens } from "@/lib/design-tokens";
import { planDetailCopy } from "@/lib/copy/planDetail";
import { parseDateOnly } from "@/lib/date-only";

type PillTone = "violet" | "red" | "amber" | "green" | "neutral";

function planStatusTone(status: string): PillTone {
  switch (status) {
    case "active":
    case "on_track":
      return "green";
    case "at_risk":
      return "amber";
    case "behind":
    case "archived":
      return "red";
    case "completed":
      return "violet";
    default:
      return "neutral";
  }
}

function krStatusTone(status: string): PillTone {
  switch (status) {
    case "on_track":
    case "achieved":
      return "green";
    case "at_risk":
      return "amber";
    case "behind":
      return "red";
    default:
      return "neutral";
  }
}

function krDotColor(status: string): string {
  switch (status) {
    case "on_track":
    case "achieved":
      return tokens.status.successLight;
    case "at_risk":
      return tokens.status.warningLight;
    case "behind":
      return tokens.status.errorLight;
    default:
      return tokens.fg.muted;
  }
}

function krBarBg(status: string): string {
  switch (status) {
    case "on_track":
    case "achieved":
      return `linear-gradient(90deg,${tokens.accent.violet},${tokens.accent.violetLight})`;
    case "at_risk":
      return `linear-gradient(90deg,${tokens.status.warning},${tokens.status.warningLight})`;
    case "behind":
      return `linear-gradient(90deg,${tokens.status.error},${tokens.status.errorLight})`;
    default:
      return tokens.border.strong;
  }
}

export default function PlanDetail() {
  return <PlanDetailContent />;
}

const VIEWS = ["list", "board", "nested"] as const;
type PlanView = (typeof VIEWS)[number];
// A UI preference, kept in localStorage like the dashboard's drift period.
const VIEW_KEY = "planDetailView";

function PlanDetailContent() {
  const { currentWorkspace } = useAuth();
  const canEdit = currentWorkspace?.role !== "viewer";
  const { teams: assignableTeams, isAdmin } = useAssignableTeams();
  const { openChat } = usePace();
  const [, setLocation] = useLocation();
  const [, params] = useRoute("/plans/:id");
  const planId = params?.id || null;
  const { data, isLoading } = usePlan(currentWorkspace?.id || null, planId);
  const deletePlan = useDeletePlan(currentWorkspace?.id || "");
  const deleteObjective = useDeleteObjective(currentWorkspace?.id || "", planId || "");
  const deleteKeyResult = useDeleteKeyResult(currentWorkspace?.id || "", planId || "");

  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  // Which plan the first-load auto-expand already ran for (H23).
  const autoExpandedPlanRef = useRef<string | null>(null);
  const [selectedKR, setSelectedKR] = useState<any>(null);
  const [selectedKRObjectiveTitle, setSelectedKRObjectiveTitle] = useState<string>("");
  const { data: membersData } = useWorkspaceMembers(currentWorkspace?.id || null);
  const [picking, setPicking] = useState(false);
  const [checkInKR, setCheckInKR] = useState<typeof selectedKR>(null);
  const [isCheckInOpen, setIsCheckInOpen] = useState(false);
  const [isEditPlanOpen, setIsEditPlanOpen] = useState(false);
  const [isCreateObjectiveOpen, setIsCreateObjectiveOpen] = useState(false);
  const [addKrForObjective, setAddKrForObjective] = useState<{ id: string; title: string } | null>(
    null,
  );
  const [editObjective, setEditObjective] = useState<any | null>(null);
  const [view, setView] = useState<PlanView>(() => {
    const saved = window.localStorage.getItem(VIEW_KEY);
    return VIEWS.find((v) => v === saved) ?? "list";
  });
  const { data: plansData } = usePlans(currentWorkspace?.id || null, null);

  const toggleExpand = (id: string) => {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // ?kr= query-param deep-link scroll - hooks must be called before any early returns.
  const search = useSearch();
  const krId = new URLSearchParams(search).get("kr");
  const objectives = data?.objectives || [];
  const totalKRs = objectives.reduce((sum, obj) => sum + (obj.keyResults?.length || 0), 0);
  // Count expanded objectives so the effect re-runs once auto-expand fires (KR rows become visible).
  const expandedCount = Object.keys(expanded).length;

  useEffect(() => {
    if (!krId || totalKRs === 0) return;
    const el = document.querySelector<HTMLElement>(`[data-kr-id="${krId}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [krId, totalKRs, expandedCount]);

  // #checkin-<id> URL-fragment deep-link scroll. Citation chips for kr_checkins
  // sources generate hrefs like /plans?kr=<krId>#checkin-<checkinId>. We defer
  // the scroll so the kr-anchor effect above can run first (which expands the
  // KR row that contains the check-in list before we scroll within it).
  useEffect(() => {
    const hash = typeof window !== "undefined" ? window.location.hash : "";
    if (!hash.startsWith("#checkin-")) return;
    const checkinId = hash.slice("#checkin-".length);
    if (!checkinId) return;
    const t = setTimeout(() => {
      const el = document.querySelector<HTMLElement>(
        `[data-checkin-anchor="${checkinId}"]`,
      );
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 150);
    return () => clearTimeout(t);
  }, []);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 size={32} className="animate-spin" style={{ color: tokens.accent.violetLight }} />
      </div>
    );
  }

  const plan = data?.plan;

  const canEditThisPlan =
    canEdit &&
    (isAdmin || !plan?.teamId || assignableTeams.some((t) => t.id === plan.teamId));

  if (!plan) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-(--ink-3)">
        <Target size={48} className="mb-4 opacity-30" />
        <p className="text-lg">Plan not found</p>
        <Link href="/plans" asChild>
          <a href="/plans" className="btn btn-line btn-sm mt-4">
            {planDetailCopy.back}
          </a>
        </Link>
      </div>
    );
  }

  // Stats
  const now = new Date();
  const startDate = parseDateOnly(plan.timePeriodStart);
  const endDate = parseDateOnly(plan.timePeriodEnd);
  const totalDays = Math.max(
    1,
    Math.round((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24)),
  );
  const daysElapsed = Math.max(
    0,
    Math.min(totalDays, Math.round((now.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24))),
  );
  const daysLeft = Math.max(0, totalDays - daysElapsed);
  const elapsedPct = Math.min(100, Math.max(0, Math.round((daysElapsed / totalDays) * 100)));

  const completedKRs = objectives.reduce(
    (sum, obj) => sum + (obj.keyResults?.filter((kr) => kr.status === "achieved").length || 0),
    0,
  );
  const avgProgress =
    objectives.length > 0
      ? Math.round(
          objectives.reduce((sum, obj) => sum + Number(obj.progressPercentage || 0), 0) /
            objectives.length,
        )
      : 0;

  // First-load auto-expand, once per plan. "Collapse all" also empties
  // `expanded`, so without the per-plan gate it re-expanded a tick later
  // (H23, code review 2026-07-07). The ref is declared with the other hooks
  // above the early returns.
  if (
    planId &&
    autoExpandedPlanRef.current !== planId &&
    Object.keys(expanded).length === 0 &&
    objectives.length > 0
  ) {
    autoExpandedPlanRef.current = planId;
    const initial: Record<string, boolean> = {};
    objectives.forEach((obj) => {
      initial[obj.id] = true;
    });
    setTimeout(() => setExpanded(initial), 0);
  }

  // A quick start plan lists its Key Results with no objectives layer. They
  // still hang off one objective (key_results.objective_id is required), which
  // this page leaves out. Adding an objective here clears the flag; the length
  // check covers the ways to add one that do not (Pace's CREATE_OKR).
  const measuresOnly = !!plan.measuresOnly && objectives.length === 1;

  const planTone = planStatusTone(plan.status);
  // WEEK N OF M (spec 6.5 eyebrow): derived from the plan's own dates,
  // already computed above as totalDays/daysElapsed.
  const totalWeeks = Math.max(1, Math.ceil(totalDays / 7));
  const weekN = Math.min(totalWeeks, Math.max(1, Math.ceil((daysElapsed + 1) / 7)));

  return (
    <>
      {/* Topbar slot: breadcrumb + Share/overflow (spec 6.5) */}
      <TopbarSlot>
        <div className="flex items-center justify-end md:justify-between w-full gap-3">
          <nav aria-label="Breadcrumb" className="hidden md:flex items-center gap-2 min-w-0">
            <Link href="/plans" asChild>
              <a href="/plans" className="crumb">{planDetailCopy.breadcrumb}</a>
            </Link>
            <ChevronRight size={14} className="crumb" aria-hidden="true" />
            <span aria-current="page" className="crumb truncate" style={{ fontWeight: 500 }}>
              {plan.name}
            </span>
          </nav>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              className="btn btn-line btn-sm"
              onClick={() => {
                navigator.clipboard.writeText(window.location.href);
                toast.success("Link copied to clipboard");
              }}
            >
              <Share2 size={13} />
              <span className="max-md:sr-only">{planDetailCopy.actions.share}</span>
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label="Plan menu" className="iconbtn">
                  <MoreHorizontal size={14} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {!canEditThisPlan && (
                  <div className="px-2 py-2 text-xs text-muted-foreground max-w-[220px]">
                    You aren't a member of this plan's team, so you can't edit it. Ask a workspace
                    admin.
                  </div>
                )}
                {canEditThisPlan && (
                  <DropdownMenuItem
                    className="gap-2 cursor-pointer"
                    onClick={() => setIsEditPlanOpen(true)}
                  >
                    <Pencil size={14} className="text-muted-foreground" />
                    {planDetailCopy.actions.edit}
                  </DropdownMenuItem>
                )}
                {canEditThisPlan && (
                  <DropdownMenuItem
                    className="gap-2 cursor-pointer focus:bg-(--drift-tint) text-(--drift)"
                    onClick={() => {
                      if (
                        confirm(
                          "Are you sure you want to delete this plan? All objectives, key results, and related data will be permanently removed.",
                        )
                      ) {
                        deletePlan.mutate(planId!, {
                          onSuccess: () => {
                            posthog.capture("plan_deleted");
                            toast.success("Plan deleted");
                            setLocation("/plans");
                          },
                          onError: (err) => {
                            toast.error(err?.message || "Failed to delete plan");
                          },
                        });
                      }
                    }}
                  >
                    <Trash2 size={14} />
                    {planDetailCopy.actions.delete}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </TopbarSlot>

      {/* Title row (spec 6.5): eyebrow + serif h1 + status stamp */}
      <div className="mb-5">
        <p className="eyebrow mb-2">
          COMPANY PLAN · WEEK {weekN} OF {totalWeeks}
        </p>
        <h1 className="flex flex-wrap items-center gap-3">
          {plan.name}
          <Pill
            tone={planTone}
            dot
            style={{
              padding: "4px 10px",
              font: '600 10.5px/1 var(--mono)',
              letterSpacing: "0.06em",
              textTransform: "uppercase",
            }}
          >
            {plan.status}
          </Pill>
        </h1>
      </div>

      <div className="grid grid-cols-12 gap-6 lg:gap-8 items-start">
        {/* Main column */}
        <div className="col-span-12 lg:col-span-9 space-y-5">
          {/* Pace Ch.5 strategic call-out */}
          {currentWorkspace && (
            <PlanPaceRead
              workspaceId={currentWorkspace.id}
              planId={plan.id}
              planName={plan.name}
              onAddKeyResult={() => {
                if (objectives.length === 0) {
                  setIsCreateObjectiveOpen(true);
                } else {
                  setAddKrForObjective({ id: objectives[0].id, title: objectives[0].title });
                }
              }}
              onLogCheckin={() => {
                const choices = objectives.flatMap(obj => obj.keyResults ?? []);
                if (!choices.length) return toast.info("Add a Key Result before logging a check-in.");
                if (choices.length === 1) {
                  setCheckInKR(choices[0]);
                  setIsCheckInOpen(true);
                } else setPicking(true);
              }}
            />
          )}
          {/* Stat row (spec 6.5, E5/G15.6: existing planDetailCopy.stats labels) */}
          <div
            data-testid="plan-stat-row"
            className={`grid grid-cols-2 gap-3 ${measuresOnly ? "md:grid-cols-3" : "md:grid-cols-4"}`}
          >
            <div role="group" aria-label={planDetailCopy.stats.daysLeft} className="kpi">
              <div className="k">{planDetailCopy.stats.daysLeft}</div>
              <div className="v">{daysLeft}</div>
            </div>
            <div role="group" aria-label={planDetailCopy.stats.overallProgress} className="kpi">
              <div className="k">{planDetailCopy.stats.overallProgress}</div>
              <div className="v">
                {avgProgress}
                <span className="u">%</span>
              </div>
            </div>
            <div role="group" aria-label={planDetailCopy.stats.krsCompleted} className="kpi">
              <div className="k">{planDetailCopy.stats.krsCompleted}</div>
              <div className="v">
                {completedKRs}
                <span className="u">/{totalKRs}</span>
              </div>
            </div>
            {!measuresOnly && (
              <div role="group" aria-label={planDetailCopy.stats.objectives} className="kpi">
                <div className="k">{planDetailCopy.stats.objectives}</div>
                <div className="v">{objectives.length}</div>
              </div>
            )}
          </div>

          {/* AI forecast strip */}
          <PlanForecast planId={plan.id} />

          {/* Plan details header */}
          <div className="rulehead">
            <h2>{planDetailCopy.sections.planDetails}</h2>
            <div className="actions flex-wrap">
              <div className="seg" role="group" aria-label={planDetailCopy.views.label}>
                {VIEWS.map((v) => (
                  <button
                    key={v}
                    type="button"
                    className={view === v ? "sel" : undefined}
                    aria-pressed={view === v}
                    onClick={() => {
                      setView(v);
                      window.localStorage.setItem(VIEW_KEY, v);
                    }}
                  >
                    {planDetailCopy.views[v]}
                  </button>
                ))}
              </div>
              {/* Nothing to fold on a measures only plan: its rows are always open. */}
              {!measuresOnly && view === "list" && (
                <>
                  <button type="button" className="btn btn-line btn-sm" onClick={() => {
                    const all: Record<string, boolean> = {};
                    objectives.forEach((obj) => {
                      all[obj.id] = true;
                    });
                    setExpanded(all);
                  }}>
                    {planDetailCopy.actions.expandAll}
                  </button>
                  <button type="button" className="btn btn-line btn-sm" onClick={() => setExpanded({})}>
                    {planDetailCopy.actions.collapseAll}
                  </button>
                </>
              )}
              {canEdit && objectives.length > 0 && (
                <button
                  type="button"
                  className="btn btn-line btn-sm"
                  onClick={() => setIsCreateObjectiveOpen(true)}
                  data-testid="add-objective"
                >
                  <Plus size={12} />
                  {planDetailCopy.actions.addObjective}
                </button>
              )}
            </div>
          </div>

          {objectives.length === 0 ? (
            <div className="text-center py-8 text-(--ink-3)">
              <Target size={32} className="mx-auto mb-3 opacity-30" />
              <p className="mb-4">{planDetailCopy.empty.noObjectives.title}</p>
              <p className="mb-4 text-(length:--step--1)">
                {planDetailCopy.empty.noObjectives.description}
              </p>
              {canEdit && (
                <button
                  type="button"
                  className="btn btn-ink btn-sm"
                  onClick={() => setIsCreateObjectiveOpen(true)}
                >
                  <Plus size={14} /> {planDetailCopy.actions.addObjective}
                </button>
              )}
            </div>
          ) : view === "board" ? (
            <KrBoard
              objectives={objectives}
              measuresOnly={measuresOnly}
              onOpen={(kr, objectiveTitle) => {
                setSelectedKR(kr);
                setSelectedKRObjectiveTitle(objectiveTitle);
              }}
            />
          ) : view === "nested" && currentWorkspace ? (
            <KrNestedTable
              workspaceId={currentWorkspace.id}
              planId={plan.id}
              objectives={objectives}
              measuresOnly={measuresOnly}
            />
          ) : (
            <div className="space-y-2.5">
              {objectives.map((obj) => {
                const objProgress = Math.round(Number(obj.progressPercentage || 0));
                const isExpanded = measuresOnly || !!expanded[obj.id];
                return (
                  <div key={obj.id} id={`objective-${obj.id}`} className="objcard p-0 overflow-hidden">
                    {/* Objective header. Left out on a measures only plan (the
                        block below keeps its indentation to keep the change small). */}
                    {!measuresOnly && (
                    <div
                      // Two columns: the header button, then the menu.
                      className="transition-colors grid grid-cols-[minmax(0,1fr)_32px] items-center gap-3.5"
                      style={{
                        padding: "14px 18px",
                        background: isExpanded ? `${tokens.accent.violet}0A` : "transparent",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => toggleExpand(obj.id)}
                        // Below md the bar is left out (the percent stays) and
                        // the title wraps, the same as a Key Result row.
                        className="cursor-pointer grid w-full items-center gap-2.5 text-left grid-cols-[16px_minmax(0,1fr)_auto] md:gap-3.5 md:grid-cols-[16px_1fr_130px]"
                        style={{
                          background: "transparent",
                          border: "none",
                          padding: 0,
                          font: "inherit",
                          color: "inherit",
                        }}
                      >
                      <ChevronRight
                        size={12}
                        style={{
                          color: tokens.fg.muted,
                          transition: "transform 120ms",
                          transform: isExpanded ? "rotate(90deg)" : "rotate(0deg)",
                        }}
                      />
                      <div className="flex items-center gap-2 min-w-0">
                        <Flag size={13} style={{ color: tokens.accent.violetLight, flexShrink: 0 }} />
                        <span
                          className="min-w-0 break-words md:truncate"
                          style={{
                            font: '600 14.5px/1.3 var(--sans)',
                            color: tokens.fg[1],
                            letterSpacing: "-0.005em",
                          }}
                        >
                          {obj.title}
                        </span>
                        <span
                          className="hidden sm:inline"
                          style={{ font: '400 11.5px/1 var(--sans)', color: tokens.fg.muted, flexShrink: 0 }}
                        >
                          · {obj.keyResults?.length || 0} key results
                        </span>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <div
                          className="hidden md:block"
                          style={{
                            flex: 1,
                            height: 5,
                            background: tokens.border.subtle,
                            borderRadius: 999,
                            overflow: "hidden",
                          }}
                        >
                          <div
                            style={{
                              width: `${objProgress}%`,
                              height: "100%",
                              background: `linear-gradient(90deg,${tokens.accent.violet},${tokens.accent.violetLight})`,
                            }}
                          />
                        </div>
                        <span
                          style={{
                            font: '600 12px/1 var(--mono)',
                            color: tokens.accent.violetLight,
                            minWidth: 32,
                            textAlign: "right",
                          }}
                        >
                          {objProgress}%
                        </span>
                      </div>
                      </button>
                      {canEdit ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              aria-label="Objective menu"
                              style={{
                                background: "transparent",
                                border: "none",
                                color: tokens.fg.muted,
                                cursor: "pointer",
                                width: 28,
                                height: 28,
                                borderRadius: 6,
                                display: "inline-flex",
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              <MoreHorizontal size={14} />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                            <DropdownMenuItem
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditObjective(obj);
                              }}
                            >
                              <Pencil size={14} className="mr-2" /> Edit
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className="text-(--drift) focus:text-(--drift)"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (
                                  confirm(
                                    `Delete objective "${obj.title}"? All key results under it will also be removed.`,
                                  )
                                ) {
                                  deleteObjective.mutate(obj.id, {
                                    onSuccess: () => toast.success("Objective deleted"),
                                    onError: (err: Error) =>
                                      toast.error(err.message || "Failed to delete objective"),
                                  });
                                }
                              }}
                            >
                              <Trash2 size={14} className="mr-2" /> Delete
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : (
                        <span />
                      )}
                    </div>
                    )}

                    {/* KR rows */}
                    {isExpanded && (
                      <>
                        {(obj.keyResults || []).map((kr, krIndex) => {
                          const krProgress = Math.round(Number(kr.progressPercentage || 0));
                          // Nobody measured it yet: the value cell says so, and there is no percent.
                          const measured = kr.baseline != null && kr.currentValue != null;
                          const dot = krDotColor(kr.status);
                          const bar = krBarBg(kr.status);
                          const tone = krStatusTone(kr.status);
                          return (
                            <div
                              key={kr.id}
                              data-kr-id={kr.id}
                              // Two columns: the row button, then the menu. The
                              // button lays out its own columns (below).
                              className="group krrow grid grid-cols-[minmax(0,1fr)_44px] md:grid-cols-[minmax(0,1fr)_24px] items-center gap-3.5"
                              style={{
                                padding: "11px 18px",
                                // With no header above it, the first row needs no rule.
                                borderTop:
                                  measuresOnly && krIndex === 0 ? "none" : `1px solid ${tokens.border.subtle}`,
                              }}
                              data-testid="plan-detail-kr-row"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedKR(kr);
                                  setSelectedKRObjectiveTitle(obj.title);
                                }}
                                // Below md the progress bar is left out (the
                                // percent stays) and the title wraps, so a phone
                                // shows the whole title and not its first letter.
                                // From md the title takes three quarters of the
                                // free width and the bar keeps 80px; at 1fr each
                                // a title was cut at 208px beside a wide bar.
                                className="cursor-pointer grid w-full items-center gap-2.5 text-left grid-cols-[24px_minmax(0,1fr)_auto_auto] md:gap-3.5 md:grid-cols-[24px_minmax(0,3fr)_110px_minmax(80px,1fr)_60px]"
                                style={{
                                  background: "transparent",
                                  border: "none",
                                  padding: 0,
                                  font: "inherit",
                                  color: "inherit",
                                }}
                              >
                              <div className="flex items-center gap-1.5">
                                <span
                                  style={{
                                    width: 7,
                                    height: 7,
                                    borderRadius: 999,
                                    background: dot,
                                    boxShadow: `0 0 6px ${dot}`,
                                  }}
                                />
                                <Target size={11} style={{ color: tokens.fg.muted }} />
                              </div>
                              <span
                                className="break-words md:truncate"
                                title={kr.title}
                                style={{ font: '500 13px/1.3 var(--sans)', color: tokens.fg[2] }}
                              >
                                {kr.title}
                              </span>
                              <span
                                style={{
                                  font: '400 11.5px/1 var(--mono)',
                                  color: tokens.fg[4],
                                  textAlign: "right",
                                }}
                              >
                                {krValueLabel(kr.currentValue, krDetailCopy.empty.noBaseline)} / {formatKrAmount(kr.target, kr.unit === "count" ? null : kr.unit)}
                              </span>
                              <div className="hidden md:flex items-center gap-2.5 min-w-0">
                                <div
                                  style={{
                                    flex: 1,
                                    height: 5,
                                    background: tokens.border.subtle,
                                    borderRadius: 999,
                                    overflow: "hidden",
                                  }}
                                >
                                  <div
                                    style={{
                                      width: `${krProgress}%`,
                                      height: "100%",
                                      background: bar,
                                    }}
                                  />
                                </div>
                              </div>
                              <span
                                style={{
                                  font: '600 12px/1 var(--mono)',
                                  color:
                                    tone === "red"
                                      ? tokens.status.errorLight
                                      : krProgress > 0
                                        ? tokens.accent.violetLight
                                        : tokens.fg.muted,
                                  textAlign: "right",
                                }}
                              >
                                {measured && `${krProgress}%`}
                              </span>
                              </button>
                              {canEdit ? (
                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
                                    <button
                                      type="button"
                                      aria-label="Key result menu"
                                      // Hidden until hover only where a pointer
                                      // can hover; a touch screen always shows it.
                                      className="max-md:min-h-11 max-md:min-w-11 max-md:grid max-md:place-items-center transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
                                      style={{
                                        background: "transparent",
                                        border: "none",
                                        color: tokens.fg.muted,
                                        cursor: "pointer",
                                      }}
                                    >
                                      <MoreHorizontal size={13} />
                                    </button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                                    <DropdownMenuItem
                                      className="text-(--drift) focus:text-(--drift)"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (
                                          confirm(
                                            `Delete key result "${kr.title}"? All check-ins and links to initiatives will be removed.`,
                                          )
                                        ) {
                                          deleteKeyResult.mutate(kr.id, {
                                            onSuccess: () => toast.success("Key result deleted"),
                                            onError: (err: Error) =>
                                              toast.error(err.message || "Failed to delete key result"),
                                          });
                                        }
                                      }}
                                    >
                                      <Trash2 size={14} className="mr-2" /> Delete
                                    </DropdownMenuItem>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              ) : (
                                <span />
                              )}
                            </div>
                          );
                        })}
                        {canEdit && (
                          <div
                            style={{
                              padding: "8px 18px 8px 56px",
                              borderTop: `1px solid ${tokens.border.subtle}`,
                            }}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setAddKrForObjective({ id: obj.id, title: obj.title });
                              }}
                              className="inline-flex items-center gap-1.5"
                              style={{
                                background: "transparent",
                                border: "none",
                                font: '500 12px/1 var(--sans)',
                                color: tokens.fg.muted,
                                cursor: "pointer",
                                padding: "4px 0",
                              }}
                            >
                              <Plus size={14} /> {planDetailCopy.actions.addKeyResult}
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <PlanDecisions planId={planId || undefined} />
        </div>

        {/* Right rail: .railblk sections; moves under main below 768 (spec 6.5) */}
        <aside className="col-span-12 lg:col-span-3 lg:sticky lg:top-20">
          <div className="railblk">
            <p className="eyebrow mb-2">{planDetailCopy.sections.timeline}</p>
            <div className="flex items-center gap-2 text-(--ink-2)">
              {parseDateOnly(plan.timePeriodStart).toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
              })}
              <ArrowRight size={11} className="text-(--ink-3)" />
              {parseDateOnly(plan.timePeriodEnd).toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
              })}
            </div>
            <div className="text-(--ink-3) mt-1">{planDetailCopy.rail.daysRemaining(daysLeft)}</div>
            <div className="mt-3 h-1 rounded-(--r-pill) bg-(--paper-3) overflow-hidden">
              <div
                className="h-full rounded-(--r-pill) bg-(--ed-accent)"
                style={{ width: `${elapsedPct}%` }}
              />
            </div>
            <div className="flex justify-between mt-2 mono text-(--ink-3)">
              <span>{planDetailCopy.rail.dayProgress(daysElapsed, totalDays)}</span>
              <span>{totalDays}</span>
            </div>
          </div>

          {plan.description && (
            <div className="railblk">
              <p className="eyebrow mb-2">{planDetailCopy.sections.description}</p>
              <p className="m-0 text-(--ink-2)">{plan.description}</p>
            </div>
          )}

          <div className="railblk">
            <p className="eyebrow mb-2">{planDetailCopy.sections.status}</p>
            <Pill tone={planTone} dot style={{ padding: "4px 10px", font: '600 11px/1 var(--sans)' }}>
              <span style={{ textTransform: "capitalize" }}>{plan.status}</span>
            </Pill>
          </div>

          <div className="railblk">
            <p className="eyebrow mb-2">{planDetailCopy.sections.owners}</p>
            <span>{membersData?.members.find(m => m.userId === plan.ownerId)?.fullName || "Unassigned"}</span>
          </div>

          <div className="railblk">
            <p className="eyebrow mb-2">Cadence</p>
            <p className="m-0 text-(--ink-2) capitalize">
              {currentWorkspace?.defaultCheckinCadence ?? "weekly"}
            </p>
          </div>

          <button
            type="button"
            onClick={() => openChat(planDetailCopy.rail.askPacePrefill(plan.name))}
            className="btn btn-ink btn-block mt-4"
            data-testid="plan-detail-ask-pace"
          >
            <Sparkles size={12} />
            {planDetailCopy.rail.askPace}
          </button>
        </aside>
      </div>

      <KeyResultDetails
        isOpen={!!selectedKR}
        onClose={() => setSelectedKR(null)}
        keyResult={selectedKR}
        onCreateCheckIn={() => setIsCheckInOpen(true)}
        workspaceId={currentWorkspace?.id}
        planId={planId}
        objectiveTitle={selectedKRObjectiveTitle}
        planName={data?.plan?.name}
        teamId={data?.plan?.teamId}
      />

      <Dialog open={picking} onOpenChange={setPicking}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto">
          <DialogTitle>Choose a Key Result to check in</DialogTitle>
          {objectives.map(obj => <div key={obj.id}>
            {!measuresOnly && <p className="eyebrow">{obj.title}</p>}
            {obj.keyResults?.map(kr => <button type="button" key={kr.id}
              className="block w-full text-left py-3 border-b border-(--rule) hover:underline"
              onClick={() => { setPicking(false); setCheckInKR(kr); setIsCheckInOpen(true); }}>{kr.title}</button>)}
          </div>)}
        </DialogContent>
      </Dialog>
      <CheckInModal
        isOpen={isCheckInOpen}
        onClose={() => { setIsCheckInOpen(false); setCheckInKR(null); }}
        keyResult={checkInKR ?? selectedKR}
        workspaceId={currentWorkspace?.id}
        planId={planId}
      />

      {plan && currentWorkspace && (
        <EditPlanModal
          isOpen={isEditPlanOpen}
          onClose={() => setIsEditPlanOpen(false)}
          workspaceId={currentWorkspace.id}
          plan={plan}
          allPlans={plansData?.plans || []}
        />
      )}

      {plan && currentWorkspace && (
        <CreateObjectiveModal
          isOpen={isCreateObjectiveOpen}
          onClose={() => setIsCreateObjectiveOpen(false)}
          workspaceId={currentWorkspace.id}
          planId={plan.id}
          planName={plan.name}
          teamId={plan.teamId}
        />
      )}

      {plan && currentWorkspace && addKrForObjective && (
        <AddKeyResultModal
          isOpen={!!addKrForObjective}
          onClose={() => setAddKrForObjective(null)}
          workspaceId={currentWorkspace.id}
          planId={plan.id}
          objectiveId={addKrForObjective.id}
          objectiveTitle={addKrForObjective.title}
          teamId={plan.teamId}
        />
      )}

      {plan && currentWorkspace && editObjective && (
        <EditObjectiveModal
          isOpen={!!editObjective}
          onClose={() => setEditObjective(null)}
          workspaceId={currentWorkspace.id}
          planId={plan.id}
          objective={editObjective}
        />
      )}
    </>
  );
}
