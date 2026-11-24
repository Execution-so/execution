import posthog from "posthog-js";
import { toast } from "sonner";
import { useEffect, useMemo, useState } from "react";
import {
  Calendar,
  Info,
  LayoutDashboard,
  Loader2,
  Rocket,
  Search,
  Sparkles,
  Target,
} from "lucide-react";
import { useLocation, useSearch } from "wouter";
import { format } from "date-fns";

import { usePace } from "@/layouts/AppLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Calendar as CalendarComponent } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonTableRow } from "@/components/ui/skeleton-screens";

import { cn } from "@/lib/utils";
import { tokens } from "@/lib/design-tokens";
import { initiativesCopy } from "@/lib/copy/initiatives";

import { useAuth } from "@/context/AuthContext";
import { useAssignableTeams } from "@/hooks/use-assignable-teams";
import {
  useInitiatives,
  useCreateInitiative,
  useWorkspaceKeyResults,
  useTeams,
  useWorkspaceMembers,
  AssigneeSummary,
} from "@/hooks/use-api";
import { useDriftFindings } from "@/hooks/use-drift-radar";
import { AssigneePicker } from "@/components/initiatives/AssigneePicker";

import { InitiativesHeader } from "@/components/initiatives/InitiativesHeader";
import { InitiativeStatusSummary } from "@/components/initiatives/InitiativeStatusSummary";
import { InitiativeFilterPills } from "@/components/initiatives/InitiativeFilterPills";
import { InitiativeTable } from "@/components/initiatives/InitiativeTable";
import {
  computeStatusCounts,
  driftByInitiative,
  filterInitiatives,
  parseFilterParam,
  type Filter,
} from "@/components/initiatives/initiative-summary";
import { toDateOnly } from "@/lib/date-only";

/**
 * Initiatives - v2 redesign (B3).
 *
 * Layout (top to bottom):
 *   - Header: breadcrumb / title / subtitle+count line / Export + New CTA
 *   - 5-card status summary (Active / Planned / Blocked / Drifting / Completed)
 *   - Filter pills + search + Display button
 *   - Inline create row (when isCreating)
 *   - Table (desktop) or stacked card list (mobile <md)
 *   - Empty state (Pace-voiced) when nothing matches
 *
 * Visual budget: ZERO gradient tiles in page content. Only the "New
 * initiative" button in the header carries the gradient.
 *
 * Detail page (`/initiatives/:id`) is intentionally untouched - it gets its
 * own redesign in Phase C.
 */

function CreateInitiativeRow({
  onCancel,
  onCreate,
  isLoading,
  workspaceId,
  teamId,
}: {
  onCancel: () => void;
  onCreate: (data: any) => void;
  isLoading: boolean;
  workspaceId: string;
  teamId?: string | null;
}) {
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [startDate, setStartDate] = useState<Date>(new Date());
  const [endDate, setEndDate] = useState<Date>();
  const [priority, setPriority] = useState("medium");
  const [status, setStatus] = useState("not_started");
  const [selectedKrId, setSelectedKrId] = useState<string>("");
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const { data: krData } = useWorkspaceKeyResults(workspaceId, teamId);
  const { data: membersData } = useWorkspaceMembers(workspaceId);
  const members = membersData?.members ?? [];
  const selectedAssignees: AssigneeSummary[] = assigneeIds
    .map((id) => {
      const m = members.find((x: any) => x.userId === id);
      return m
        ? { userId: m.userId, fullName: m.fullName, avatarUrl: m.avatarUrl }
        : null;
    })
    .filter((a): a is AssigneeSummary => a !== null);

  const { teams: assignableTeams } = useAssignableTeams();
  const { activeTeamId } = useAuth();
  const [selectedTeamId, setSelectedTeamId] = useState<string>("");

  useEffect(() => {
    if (selectedTeamId) return;
    if (assignableTeams.length === 0) return;
    const activeInList = activeTeamId
      ? assignableTeams.find((t) => t.id === activeTeamId)?.id
      : null;
    setSelectedTeamId(activeInList ?? assignableTeams[0].id);
  }, [assignableTeams, activeTeamId, selectedTeamId]);

  const krList = krData?.keyResults || [];
  const krsByObjective = krList.reduce<
    Record<string, { objectiveTitle: string; krs: typeof krList }>
  >((acc, kr) => {
    if (!acc[kr.objectiveId]) {
      acc[kr.objectiveId] = { objectiveTitle: kr.objectiveTitle, krs: [] };
    }
    acc[kr.objectiveId].krs.push(kr);
    return acc;
  }, {});

  const handleCreate = () => {
    if (!title || !endDate || !selectedKrId || !selectedTeamId) return;
    onCreate({
      title,
      description: desc,
      startDate: toDateOnly(startDate),
      endDate: toDateOnly(endDate),
      priority,
      status,
      keyResultIds: [selectedKrId],
      teamId: selectedTeamId,
      assigneeIds,
    });
  };

  return (
    <div
      data-testid="create-initiative-row"
      className="rounded-lg p-4 mb-4 animate-in fade-in slide-in-from-top-2"
      style={{
        background: tokens.bg.surface,
        border: `1px solid ${tokens.border.default}`,
      }}
    >
      <div className="flex items-start gap-4 mb-4">
        <div className="w-8 h-8 rounded-full bg-accent flex items-center justify-center text-primary mt-1 shrink-0">
          <Target size={16} />
        </div>
        <div className="flex-1 space-y-3">
          <Input
            autoFocus
            placeholder="Initiative title"
            className="bg-transparent border-none text-lg font-medium p-0 h-auto focus-visible:ring-0 placeholder:text-muted-foreground"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            disabled={isLoading}
          />
          <Textarea
            placeholder="Add a short summary..."
            className="bg-transparent border-none p-0 min-h-[40px] resize-none focus-visible:ring-0 text-muted-foreground placeholder:text-muted-foreground text-sm"
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            disabled={isLoading}
          />
        </div>
      </div>

      <div className="pl-12 flex flex-wrap items-center gap-2">
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              disabled={isLoading}
              className={cn(
                "h-7 text-xs gap-2 hover:bg-muted",
                startDate ? "text-foreground" : "text-muted-foreground",
              )}
            >
              <Calendar size={12} />
              {startDate ? format(startDate, "MMM d") : "Start"}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0 rounded-(--r-lg) border-(--rule) bg-(--surface) shadow-(--lift-2)" align="start">
            <CalendarComponent
              mode="single"
              selected={startDate}
              onSelect={(date) => date && setStartDate(date)}
              initialFocus
              className="text-foreground"
            />
          </PopoverContent>
        </Popover>

        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              disabled={isLoading}
              className={cn(
                "h-7 text-xs gap-2 hover:bg-muted",
                endDate ? "text-foreground" : "text-muted-foreground",
              )}
            >
              <Calendar size={12} />
              {endDate ? format(endDate, "MMM d, yyyy") : "End date *"}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0 rounded-(--r-lg) border-(--rule) bg-(--surface) shadow-(--lift-2)" align="start">
            <CalendarComponent
              mode="single"
              selected={endDate}
              onSelect={setEndDate}
              initialFocus
              className="text-foreground"
            />
          </PopoverContent>
        </Popover>

        <Select value={priority} onValueChange={setPriority} disabled={isLoading}>
          <SelectTrigger className="h-7 w-[110px] text-xs text-muted-foreground">
            <SelectValue placeholder="Priority" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="low">Low</SelectItem>
            <SelectItem value="medium">Medium</SelectItem>
            <SelectItem value="high">High</SelectItem>
            <SelectItem value="critical">Critical</SelectItem>
          </SelectContent>
        </Select>

        <Select
          value={selectedTeamId}
          onValueChange={setSelectedTeamId}
          disabled={isLoading || assignableTeams.length === 0}
        >
          <SelectTrigger className="h-7 w-[140px] text-xs text-muted-foreground">
            <SelectValue placeholder="Team" />
          </SelectTrigger>
          <SelectContent>
            {assignableTeams.map((team) => (
              <SelectItem key={team.id} value={team.id}>
                <span className="flex items-center gap-2">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: team.color ?? tokens.fg.muted }}
                  />
                  {team.name}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={status} onValueChange={setStatus} disabled={isLoading}>
          <SelectTrigger className="h-7 w-[110px] text-xs text-muted-foreground">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="not_started">Planned</SelectItem>
            <SelectItem value="in_progress">Active</SelectItem>
            <SelectItem value="blocked">Blocked</SelectItem>
            <SelectItem value="completed">Completed</SelectItem>
          </SelectContent>
        </Select>

        <AssigneePicker
          workspaceId={workspaceId}
          value={selectedAssignees}
          onChange={setAssigneeIds}
          disabled={isLoading}
          placeholder="Assignees"
          triggerClassName="h-7 text-xs text-muted-foreground hover:bg-muted w-[140px]"
        />

        <div className="flex items-center gap-1">
          <Select value={selectedKrId} onValueChange={setSelectedKrId} disabled={isLoading}>
            <SelectTrigger
              className={cn(
                "h-7 w-[200px] text-xs",
                selectedKrId ? "text-foreground" : "text-muted-foreground",
              )}
            >
              <SelectValue placeholder="Link to Key Result *" />
            </SelectTrigger>
            <SelectContent className="max-h-[300px]">
              {Object.entries(krsByObjective).map(([objId, group]) => (
                <div key={objId}>
                  <div className="px-2 py-1.5 text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    {group.objectiveTitle}
                  </div>
                  {group.krs.map((kr) => (
                    <SelectItem key={kr.id} value={kr.id} className="text-xs">
                      {kr.title}
                    </SelectItem>
                  ))}
                </div>
              ))}
              {krList.length === 0 && (
                <div className="px-3 py-2 text-xs text-muted-foreground">
                  No Key Results found. Create OKRs first.
                </div>
              )}
            </SelectContent>
          </Select>
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Info size={14} className="text-muted-foreground cursor-help shrink-0" />
              </TooltipTrigger>
              <TooltipContent
                side="top"
                className="text-xs max-w-[250px]"
              >
                Think about the outcome: when this initiative is completed, which Key
                Result will it move? Choose the primary metric it impacts.
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>

        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={onCancel}
            disabled={isLoading}
            className="h-7 text-xs text-muted-foreground hover:text-foreground"
          >
            Cancel
          </Button>
          {assignableTeams.length === 0 ? (
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span>
                    <Button
                      size="sm"
                      disabled
                      className="h-7 text-xs bg-primary/50 text-primary-foreground cursor-not-allowed"
                    >
                      Create
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  You must be a member of a team to create initiatives - ask an admin to add you.
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          ) : (
            <Button
              size="sm"
              onClick={handleCreate}
              disabled={
                !title.trim() ||
                !endDate ||
                !selectedKrId ||
                !selectedTeamId ||
                isLoading
              }
              className="h-7 text-xs bg-primary hover:bg-primary/90 text-primary-foreground"
            >
              {isLoading ? (
                <>
                  <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                  Creating...
                </>
              ) : (
                "Create"
              )}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Toolbar = filter pills + search input + Display button. */
function InitiativesToolbar({
  filter,
  onFilterChange,
  search,
  onSearchChange,
  counts,
}: {
  filter: Filter;
  onFilterChange: (f: Filter) => void;
  search: string;
  onSearchChange: (s: string) => void;
  counts: ReturnType<typeof computeStatusCounts>;
}) {
  return (
    <div
      className="flex items-center gap-2.5 mb-3.5 flex-wrap"
      data-testid="initiatives-toolbar"
    >
      <InitiativeFilterPills active={filter} onChange={onFilterChange} counts={counts} />

      <div
        className="flex-1 min-w-[200px]"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "8px 12px",
          background: tokens.bg.surface,
          border: `1px solid ${tokens.border.default}`,
          borderRadius: 8,
        }}
      >
        <Search size={12} color={tokens.fg.muted} />
        <input
          data-testid="initiatives-search"
          placeholder={initiativesCopy.searchPlaceholder}
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          style={{
            flex: 1,
            background: "transparent",
            border: "none",
            outline: "none",
            font: '400 12.5px/1 Inter, system-ui, sans-serif',
            color: tokens.fg[3],
          }}
        />
      </div>

      <button
        type="button"
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 7,
          padding: "8px 13px",
          borderRadius: 8,
          background: tokens.bg.surface,
          border: `1px solid ${tokens.border.default}`,
          font: '500 12px/1 Inter, system-ui, sans-serif',
          color: tokens.fg[3],
          cursor: "pointer",
        }}
      >
        <LayoutDashboard size={11} color={tokens.fg.muted} />
        {initiativesCopy.actions.display}
      </button>
    </div>
  );
}

export default function Initiatives() {
  return <InitiativesContent />;
}

function InitiativesContent() {
  const { currentWorkspace, activeTeamId } = useAuth();
  const { openChat } = usePace();
  const [, setLocation] = useLocation();
  const canEdit = currentWorkspace?.role !== "viewer";
  const initialSearch = useSearch();

  const [isCreating, setIsCreating] = useState(false);
  // Read-once: `?filter=overdue` (from the dashboard's "View all" link) seeds
  // the initial pill. Later pill clicks are local state only - we don't
  // write the filter back into the URL.
  const [filter, setFilter] = useState<Filter>(() =>
    parseFilterParam(new URLSearchParams(initialSearch).get("filter")),
  );
  const [searchQuery, setSearchQuery] = useState("");

  const { data, isLoading, error } = useInitiatives(
    currentWorkspace?.id || null,
    activeTeamId,
  );
  const createInitiative = useCreateInitiative(currentWorkspace?.id || "");
  const { data: allTeamsData } = useTeams(currentWorkspace?.id ?? null);

  // Drift findings - used to compute the cross-cutting "Drifting" count
  // and to flag rows. Tier-gated; on a plan without Drift Radar this returns
  // empty data and we silently degrade (no DRIFT pills, drifting count = 0).
  const { data: driftData, isFeatureGated: driftGated } = useDriftFindings();
  const allDriftFindings = driftGated ? [] : (driftData ?? []);

  const teamById = useMemo(() => {
    const m = new Map<string, { name: string; color: string | null }>();
    for (const t of allTeamsData?.teams ?? []) {
      m.set(t.id, { name: t.name, color: t.color });
    }
    return m;
  }, [allTeamsData]);

  const initiatives = data?.initiatives || [];

  // Initiatives with at least one active drift finding, each with the finding
  // its row names as the reason. Computed from the same data the count uses so
  // the row's DRIFT pill and the summary card stay in lockstep.
  const drifts = useMemo(() => driftByInitiative(allDriftFindings), [allDriftFindings]);

  // Counts always reflect the FULL list, not the filtered/searched subset,
  // per LANE SPEC §6 ("Status-card counts always reflect total").
  const counts = useMemo(
    () => computeStatusCounts(initiatives, allDriftFindings),
    [initiatives, allDriftFindings],
  );

  const visibleInitiatives = useMemo(
    () => filterInitiatives(initiatives, filter, searchQuery),
    [initiatives, filter, searchQuery],
  );

  const handleCreate = async (newInit: any) => {
    try {
      await createInitiative.mutateAsync(newInit);
      posthog.capture("initiatives:create_submitted", { title: newInit.title });
      setIsCreating(false);
    } catch (err) {
      console.error("Failed to create initiative:", err);
    }
  };

  const handleNewInitiative = () => {
    if (!canEdit) {
      toast.error(
        "Your permission level is Viewer. You are unable to create new initiatives. Ask your workspace admin for a higher permission.",
      );
      return;
    }
    posthog.capture("initiatives:new_clicked");
    setIsCreating(true);
  };

  const handleExport = () => {
    posthog.capture("initiatives:export_clicked");
    toast.info("Export is coming soon. We're scoping CSV + JSON formats.");
  };

  const handleSuggestWithPace = () => {
    posthog.capture("initiatives:suggest_with_pace_clicked");
    openChat(initiativesCopy.pacePrefill);
  };

  if (!currentWorkspace) {
    return (
      <div className="flex flex-col items-center justify-center h-64 text-center">
        <Rocket size={48} className="text-muted-foreground mb-4" />
        <h3 className="text-lg font-medium text-foreground mb-2">No Workspace Selected</h3>
        <p className="text-muted-foreground">
          Please select or create a workspace to view initiatives.
        </p>
      </div>
    );
  }

  // Highlight the matching summary card when a status filter is active so
  // users see the connection between the pill and the summary number.
  const summaryHighlight =
    filter === "Active"
      ? "active"
      : filter === "Planned"
        ? "planned"
        : filter === "Blocked"
          ? "blocked"
          : filter === "Completed"
            ? "completed"
            : null;

  const hasInitiatives = initiatives.length > 0;
  const isFiltered = filter !== "All" || searchQuery.trim().length > 0;

  return (
    <div className="flex flex-col h-full">
      <InitiativesHeader
          total={counts.total}
          drifting={counts.drifting}
          blocked={counts.blocked}
          onExport={handleExport}
          onNewInitiative={handleNewInitiative}
          newInitiativeDisabled={isCreating}
        />

        <InitiativeStatusSummary counts={counts} highlight={summaryHighlight} />

        <InitiativesToolbar
          filter={filter}
          onFilterChange={(f) => {
            posthog.capture("initiatives:filter_changed", { filter: f });
            setFilter(f);
          }}
          search={searchQuery}
          onSearchChange={setSearchQuery}
          counts={counts}
        />

        {isCreating && (
          <CreateInitiativeRow
            onCancel={() => setIsCreating(false)}
            onCreate={handleCreate}
            isLoading={createInitiative.isPending}
            workspaceId={currentWorkspace.id}
            teamId={activeTeamId}
          />
        )}

        {isLoading && (
          <div
            data-testid="initiatives-skeleton"
            style={{
              background: tokens.bg.surface,
              border: `1px solid ${tokens.border.default}`,
              borderRadius: 12,
              overflow: "hidden",
            }}
          >
            {Array.from({ length: 6 }).map((_, i) => (
              <SkeletonTableRow key={i} columns={5} />
            ))}
          </div>
        )}

        {error && (
          <div
            style={{
              padding: "16px",
              borderRadius: 8,
              background: `${tokens.status.error}14`,
              border: `1px solid ${tokens.status.error}40`,
              color: tokens.status.errorLight,
              font: '500 13px/1.5 Inter, system-ui, sans-serif',
            }}
          >
            We couldn't load initiatives. Try refreshing - Pace will retry on the next visit.
          </div>
        )}

        {!isLoading && !error && visibleInitiatives.length === 0 && !isCreating && (
          <>
            {!hasInitiatives ? (
              <EmptyState
                title={initiativesCopy.empty.noInitiatives.title}
                description={initiativesCopy.empty.noInitiatives.description}
                icon={Sparkles}
                primaryCTA={{
                  label: initiativesCopy.empty.noInitiatives.primaryCTA.label,
                  onClick: handleSuggestWithPace,
                }}
                secondaryCTA={{
                  label: initiativesCopy.empty.noInitiatives.secondaryCTA.label,
                  onClick: handleNewInitiative,
                }}
              />
            ) : (
              <EmptyState
                title={initiativesCopy.empty.noMatch.title}
                description={initiativesCopy.empty.noMatch.description}
                icon={Search}
                primaryCTA={
                  isFiltered
                    ? {
                        label: "Clear filters",
                        onClick: () => {
                          setFilter("All");
                          setSearchQuery("");
                        },
                      }
                    : undefined
                }
              />
            )}
          </>
        )}

        {!isLoading && !error && visibleInitiatives.length > 0 && (
          <InitiativeTable
            initiatives={visibleInitiatives}
            teamById={teamById}
            drifts={drifts}
            onRowClick={(id) => {
              posthog.capture("initiatives:row_clicked", { id });
              setLocation(`/initiatives/${id}`);
            }}
          />
        )}
    </div>
  );
}
