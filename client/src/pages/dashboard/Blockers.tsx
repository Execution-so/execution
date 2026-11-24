import { usePace } from "@/layouts/AppLayout";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertTriangle, Clock, ShieldAlert, Search,
  MoreHorizontal, Loader2, CheckCircle2, ExternalLink, Sparkles, XCircle
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { tokens } from "@/lib/design-tokens";
import { cn } from "@/lib/utils";
import { useState, useMemo } from "react";
import { useAuth } from "@/context/AuthContext";
import { useDashboardStats, useTeams } from "@/hooks/use-api";
import { useLocation, Link as RouterLink } from "wouter";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { toast } from "sonner";
import { DriftTabs } from "@/edition";
import { parseDateOnly } from "@/lib/date-only";

interface Blocker {
  id: string;
  title: string;
  description: string;
  severity: "critical" | "warning";
  type: "blocked" | "behind" | "at_risk";
  endDate?: string;
  status: string;
  planId?: string | null;
  teamId?: string | null;
  ownerId?: string | null;
}

export default function Blockers() {
  return <BlockersContent />;
}

function BlockersContent() {
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [selectedTeamId, setSelectedTeamId] = useState("all");
  const { currentWorkspace, user } = useAuth();
  const canEdit = currentWorkspace?.role !== "viewer";
  const { data, isLoading } = useDashboardStats(currentWorkspace?.id ?? null);
  const { data: teamsData } = useTeams(currentWorkspace?.id ?? null);
  const [, navigate] = useLocation();
  const { openChat } = usePace();
  const queryClient = useQueryClient();

  const resolveInitiative = useMutation({
    mutationFn: async (initiativeId: string) => {
      const res = await apiRequest(
        "PATCH",
        `/api/workspaces/${currentWorkspace?.id}/initiatives/${initiativeId}`,
        { status: "in_progress" }
      );
      if (!res.ok) throw new Error("Failed to unblock initiative");
      return (await res.json()).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${currentWorkspace?.id}/dashboard/stats`] });
      toast.success("Initiative unblocked");
    },
    onError: () => {
      toast.error("Failed to unblock initiative");
    },
  });

  const cancelInitiative = useMutation({
    mutationFn: async (initiativeId: string) => {
      const res = await apiRequest(
        "PATCH",
        `/api/workspaces/${currentWorkspace?.id}/initiatives/${initiativeId}`,
        { status: "cancelled" }
      );
      if (!res.ok) throw new Error("Failed to cancel initiative");
      return (await res.json()).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${currentWorkspace?.id}/dashboard/stats`] });
      toast.success("Initiative cancelled");
    },
    onError: () => {
      toast.error("Failed to cancel initiative");
    },
  });

  const requestUpdate = useMutation({
    mutationFn: async (initiativeId: string) => {
      const token = localStorage.getItem("accessToken");
      const res = await fetch(`/api/notifications/request-initiative-update/${initiativeId}`, {
        method: "POST",
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          "x-workspace-id": currentWorkspace?.id ?? "",
        },
      });
      if (!res.ok) throw new Error("Failed to send update request");
      return res.json();
    },
    onSuccess: () => {
      toast.success("Update request sent to initiative owner");
    },
    onError: () => {
      toast.error("Failed to send update request");
    },
  });

  const blockers = useMemo<Blocker[]>(() => {
    if (!data) return [];

    const items: Blocker[] = [];

    if (data.blockedInitiatives) {
      for (const initiative of data.blockedInitiatives) {
        items.push({
          id: initiative.id,
          title: initiative.title,
          description: initiative.description || "Blocked initiative with no additional details.",
          severity: "critical",
          type: "blocked",
          endDate: initiative.endDate,
          status: initiative.status,
          planId: initiative.planId,
          teamId: initiative.teamId,
          ownerId: initiative.ownerId,
        });
      }
    }

    if (data.atRiskKRs) {
      for (const kr of data.atRiskKRs) {
        if (kr.status === "behind") {
          items.push({
            id: kr.id,
            title: kr.title,
            description: "This key result is behind schedule and needs attention.",
            severity: "critical",
            type: "behind",
            status: kr.status,
            planId: kr.planId,
            teamId: kr.teamId,
          });
        } else {
          items.push({
            id: kr.id,
            title: kr.title,
            description: "This key result is at risk and may fall behind.",
            severity: "warning",
            type: "at_risk",
            status: kr.status,
            planId: kr.planId,
            teamId: kr.teamId,
          });
        }
      }
    }

    return items;
  }, [data]);

  const filteredBlockers = useMemo(() => {
    return blockers.filter((b) => {
      const matchesSeverity = filter === "all" || b.severity === filter;
      const matchesSearch =
        search.trim() === "" ||
        b.title.toLowerCase().includes(search.toLowerCase());
      const matchesTeam = selectedTeamId === "all" || b.teamId === selectedTeamId;
      return matchesSeverity && matchesSearch && matchesTeam;
    });
  }, [blockers, filter, search, selectedTeamId]);

  const blockedInitiatives = filteredBlockers.filter((b) => b.type === "blocked");
  const atRiskKRs = filteredBlockers.filter((b) => b.type === "behind" || b.type === "at_risk");

  const criticalCount = blockers.filter((b) => b.severity === "critical").length;
  const warningCount = blockers.filter((b) => b.severity === "warning").length;

  const teams = (teamsData?.teams ?? []).filter((t) => !t.isDefault);

  const getIcon = (type: string) => {
    switch (type) {
      case "blocked":
        return <ShieldAlert size={18} />;
      case "behind":
        return <Clock size={18} />;
      case "at_risk":
        return <AlertTriangle size={18} />;
      default:
        return <AlertTriangle size={18} />;
    }
  };

  const getTypeLabel = (type: string) => {
    switch (type) {
      case "blocked":
        return "BLOCKED";
      case "behind":
        return "BEHIND";
      case "at_risk":
        return "AT RISK";
      default:
        return type.toUpperCase();
    }
  };

  const renderBlockerRow = (blocker: Blocker) => (
    <div
      key={blocker.id}
      className="flex items-center gap-6 p-6 rounded-xl transition-colors group"
      style={{
        background: tokens.bg.surface,
        border: `1px solid ${tokens.border.default}`,
      }}
    >
      <div
        className="w-12 h-12 rounded-full flex items-center justify-center shrink-0 border"
        style={
          blocker.severity === "critical"
            ? {
                background: `${tokens.status.error}1A`,
                borderColor: `${tokens.status.error}33`,
                color: tokens.status.error,
              }
            : {
                background: `${tokens.status.warning}1A`,
                borderColor: `${tokens.status.warning}33`,
                color: tokens.status.warning,
              }
        }
      >
        {getIcon(blocker.type)}
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-3 mb-1">
          {blocker.type === "blocked" ? (
            <RouterLink href={`/initiatives/${blocker.id}`}>
              <h3
                className="font-bold truncate hover:text-primary cursor-pointer transition-colors"
                style={{ color: tokens.fg[1] }}
              >
                {blocker.title}
              </h3>
            </RouterLink>
          ) : blocker.planId ? (
            <RouterLink href={`/plans/${blocker.planId}`}>
              <h3
                className="font-bold truncate hover:text-primary cursor-pointer transition-colors"
                style={{ color: tokens.fg[1] }}
              >
                {blocker.title}
              </h3>
            </RouterLink>
          ) : (
            <h3 className="font-bold truncate" style={{ color: tokens.fg[1] }}>
              {blocker.title}
            </h3>
          )}
          {blocker.severity === "critical" && (
            <Badge
              variant="destructive"
              className="border-0 text-[10px] uppercase"
              style={{
                background: `${tokens.status.error}33`,
                color: tokens.status.error,
              }}
            >
              Critical
            </Badge>
          )}
        </div>
        <p className="text-sm" style={{ color: tokens.fg[4] }}>{blocker.description}</p>
      </div>

      <div className="flex items-center gap-8 text-sm">
        <div className="text-right">
          <div
            className="text-[10px] font-bold uppercase tracking-wider mb-1"
            style={{ color: tokens.fg.muted }}
          >
            Type
          </div>
          <div className="font-medium" style={{ color: tokens.fg[3] }}>{getTypeLabel(blocker.type)}</div>
        </div>
        <div className="text-right">
          <div
            className="text-[10px] font-bold uppercase tracking-wider mb-1"
            style={{ color: tokens.fg.muted }}
          >
            Status
          </div>
          <div className="font-medium capitalize" style={{ color: tokens.fg[3] }}>
            {blocker.status.replace(/_/g, " ")}
          </div>
        </div>
        {blocker.endDate && (
          <div className="text-right">
            <div
              className="text-[10px] font-bold uppercase tracking-wider mb-1"
              style={{ color: tokens.fg.muted }}
            >
              Due
            </div>
            <div className="font-medium" style={{ color: tokens.fg[3] }}>
              {parseDateOnly(blocker.endDate).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
            </div>
          </div>
        )}
      </div>

      <div
        className="flex items-center gap-2 pl-6"
        style={{ borderLeft: `1px solid ${tokens.border.default}` }}
      >
        {blocker.type === "blocked" && (
          user?.id === blocker.ownerId ? (
            <Button
              variant="outline"
              size="sm"
              aria-label={`Resolve blocker: ${blocker.title}`}
              style={{
                background: tokens.bg.elevated,
                border: `1px solid ${tokens.border.default}`,
                color: tokens.fg[3],
              }}
              disabled={resolveInitiative.isPending}
              onClick={() => {
                if (!canEdit) {
                  toast.error("Your permission level is Viewer. You are unable to resolve blockers. Ask your workspace admin for a higher permission.");
                  return;
                }
                resolveInitiative.mutate(blocker.id);
              }}
            >
              {resolveInitiative.isPending && resolveInitiative.variables === blocker.id ? (
                <Loader2 className="h-4 w-4 animate-spin mr-1" />
              ) : null}
              Resolve
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              aria-label={`Request update on blocker: ${blocker.title}`}
              style={{
                background: tokens.bg.elevated,
                border: `1px solid ${tokens.border.default}`,
                color: tokens.fg[3],
              }}
              disabled={requestUpdate.isPending}
              onClick={() => requestUpdate.mutate(blocker.id)}
            >
              {requestUpdate.isPending && requestUpdate.variables === blocker.id ? (
                <Loader2 className="h-4 w-4 animate-spin mr-1" />
              ) : null}
              Request Update
            </Button>
          )
        )}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`More actions for ${blocker.title}`}
              style={{ color: tokens.fg.muted }}
            >
              <MoreHorizontal size={16} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            {blocker.type === "blocked" ? (
              <>
                <DropdownMenuItem onClick={() => navigate(`/initiatives/${blocker.id}`)}>
                  <ExternalLink className="mr-2 h-4 w-4" />
                  View Details
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => openChat(`The initiative "${blocker.title}" is currently blocked. Can you help me analyze what might be causing this blocker and suggest next steps to unblock it?`)}>
                  <Sparkles className="mr-2 h-4 w-4" />
                  Ask Pace
                </DropdownMenuItem>
                <DropdownMenuItem
                  style={{ color: tokens.status.error }}
                  onClick={() => {
                    if (!canEdit) {
                      toast.error("Your permission level is Viewer. You are unable to cancel initiatives. Ask your workspace admin for a higher permission.");
                      return;
                    }
                    cancelInitiative.mutate(blocker.id);
                  }}
                >
                  <XCircle className="mr-2 h-4 w-4" />
                  Mark as Cancelled
                </DropdownMenuItem>
              </>
            ) : (
              <>
                {blocker.planId && (
                  <DropdownMenuItem onClick={() => navigate(`/plans/${blocker.planId}`)}>
                    <ExternalLink className="mr-2 h-4 w-4" />
                    View Plan
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={() => openChat(`The key result "${blocker.title}" is currently ${blocker.status === "behind" ? "behind schedule" : "at risk"}. Can you analyze why and suggest actions to get it back on track?`)}>
                  <Sparkles className="mr-2 h-4 w-4" />
                  Ask Pace
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );

  return (
      <div className="flex flex-col h-full">
        {DriftTabs && <DriftTabs />}
        {/* Header */}
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1
              className="text-3xl font-display font-medium mb-2"
              style={{ color: tokens.fg[1] }}
            >
              Velocity Blockers
            </h1>
            <p style={{ color: tokens.fg[4] }}>
              Identify and resolve friction points slowing down execution.
            </p>
          </div>
          <div className="flex gap-3">
            <div
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium"
              style={{
                background: `${tokens.status.error}1A`,
                border: `1px solid ${tokens.status.error}33`,
                color: tokens.status.error,
              }}
            >
              <AlertTriangle size={16} />
              {criticalCount} Critical
            </div>
            <div
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium"
              style={{
                background: `${tokens.status.warning}1A`,
                border: `1px solid ${tokens.status.warning}33`,
                color: tokens.status.warning,
              }}
            >
              <AlertTriangle size={16} />
              {warningCount} Warning{warningCount !== 1 ? "s" : ""}
            </div>
          </div>
        </div>

        {/* Toolbar */}
        <div className="flex items-center gap-4 mb-6">
          <div className="relative flex-1 max-w-md">
            <Search
              className="absolute left-3 top-1/2 -translate-y-1/2"
              size={16}
              style={{ color: tokens.fg.muted }}
            />
            <Input
              aria-label="Search blockers"
              placeholder="Search blockers..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-10 focus:border-primary/50"
              style={{
                background: tokens.bg.elevated,
                border: `1px solid ${tokens.border.default}`,
                color: tokens.fg[1],
              }}
            />
          </div>

          <div
            className="flex items-center rounded-lg p-1"
            style={{
              background: tokens.bg.elevated,
              border: `1px solid ${tokens.border.default}`,
            }}
          >
            <button
              onClick={() => setFilter("all")}
              className="px-4 py-1.5 text-sm font-medium rounded-md transition-colors"
              style={
                filter === "all"
                  ? { background: tokens.bg.subtle, color: tokens.fg[1] }
                  : { color: tokens.fg[4], background: "transparent" }
              }
            >
              All
            </button>
            <button
              onClick={() => setFilter("critical")}
              className="px-4 py-1.5 text-sm font-medium rounded-md transition-colors"
              style={
                filter === "critical"
                  ? { background: `${tokens.status.error}33`, color: tokens.status.error }
                  : { color: tokens.fg[4], background: "transparent" }
              }
            >
              Critical
            </button>
            <button
              onClick={() => setFilter("warning")}
              className="px-4 py-1.5 text-sm font-medium rounded-md transition-colors"
              style={
                filter === "warning"
                  ? { background: `${tokens.status.warning}33`, color: tokens.status.warning }
                  : { color: tokens.fg[4], background: "transparent" }
              }
            >
              Warning
            </button>
          </div>

          <Select value={selectedTeamId} onValueChange={setSelectedTeamId}>
            <SelectTrigger
              className="w-[200px] ml-auto"
              style={{
                background: tokens.bg.elevated,
                border: `1px solid ${tokens.border.default}`,
                color: tokens.fg[3],
              }}
            >
              <SelectValue placeholder="Filter by Team" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Company</SelectItem>
              {teams.map((team) => (
                <SelectItem key={team.id} value={team.id}>
                  {team.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Loading state */}
        {isLoading && (
          <div className="flex-1 space-y-3 py-2">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        )}

        {/* Empty state */}
        {!isLoading && filteredBlockers.length === 0 && (
          <div className="flex-1 flex flex-col items-center justify-center py-20 text-center">
            <div
              className="w-16 h-16 rounded-full flex items-center justify-center mb-4"
              style={{
                background: `${tokens.status.success}1A`,
                border: `1px solid ${tokens.status.success}33`,
              }}
            >
              <CheckCircle2 size={28} style={{ color: tokens.status.success }} />
            </div>
            <h3 className="font-bold text-lg mb-2" style={{ color: tokens.fg[1] }}>
              No blockers detected
            </h3>
            <p className="text-sm max-w-sm" style={{ color: tokens.fg[4] }}>
              {blockers.length === 0
                ? "No blockers detected - all systems running smoothly"
                : "No blockers match your current filters. Try adjusting your search or filter criteria."}
            </p>
          </div>
        )}

        {/* Grouped List */}
        {!isLoading && filteredBlockers.length > 0 && (
          <div className="space-y-8">
            {/* Blocked Initiatives Section */}
            {blockedInitiatives.length > 0 && (
              <div>
                <div className="flex items-center gap-2 mb-4">
                  <ShieldAlert size={18} style={{ color: tokens.status.error }} />
                  <h2 className="font-bold text-lg" style={{ color: tokens.fg[1] }}>
                    Blocked Initiatives
                  </h2>
                  <Badge
                    variant="outline"
                    className="text-xs ml-1"
                    style={{
                      background: `${tokens.status.error}1A`,
                      color: tokens.status.error,
                      borderColor: `${tokens.status.error}33`,
                    }}
                  >
                    {blockedInitiatives.length}
                  </Badge>
                </div>
                <div className="space-y-3">
                  {blockedInitiatives.map(renderBlockerRow)}
                </div>
              </div>
            )}

            {/* At-Risk Key Results Section */}
            {atRiskKRs.length > 0 && (
              <div>
                <div className="flex items-center gap-2 mb-4">
                  <AlertTriangle size={18} style={{ color: tokens.status.warning }} />
                  <h2 className="font-bold text-lg" style={{ color: tokens.fg[1] }}>
                    At-Risk Key Results
                  </h2>
                  <Badge
                    variant="outline"
                    className="text-xs ml-1"
                    style={{
                      background: `${tokens.status.warning}1A`,
                      color: tokens.status.warning,
                      borderColor: `${tokens.status.warning}33`,
                    }}
                  >
                    {atRiskKRs.length}
                  </Badge>
                </div>
                <div className="space-y-3">
                  {atRiskKRs.map(renderBlockerRow)}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
  );
}
