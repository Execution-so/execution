import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { DriftFinding } from "@/hooks/use-drift-radar";

export type { DriftFinding } from "@/hooks/use-drift-radar";

export type KrStatus = "not_started" | "on_track" | "at_risk" | "behind" | "achieved";
export type VelocityTrend = "up" | "down" | "flat";

export interface TeamHeader {
  id: string;
  name: string;
  color: string | null;
  memberCount: number;
  planCount: number;
  daysRemaining: number | null;
  forecastFinalPct: number | null;
}

export interface TeamKr {
  id: string;
  title: string;
  status: KrStatus;
  progressPct: number;
  objectiveTitle: string;
  planName: string;
  isPast: boolean;
  ownerName: string;
  currentValue: string;
  targetValue: string;
  unit: string;
}

export interface InitiativeCounts {
  active: number;
  blocked: number;
  planned: number;
  completed: number;
}

export interface ActivityItem {
  id: string;
  eventType: string;
  entityType: string | null;
  entityId: string | null;
  payload: unknown;
  createdAt: string;
  userId: string | null;
  userFullName: string | null;
  userAvatarUrl: string | null;
}

export interface TeamVelocity {
  current: number;
  deltaPct: number;
  trend: VelocityTrend;
  sparkline: number[];
}

export type YourInitiativeStatus =
  | "not_started"
  | "in_progress"
  | "blocked"
  | "completed";

export interface YourInitiative {
  id: string;
  title: string;
  status: YourInitiativeStatus;
  progressPct: number;
  krLabel: string;
  dueDate?: string;
}

export interface OwnerStats {
  ownedKrs: number;
  ownedInitiatives: number;
  updatesDue: number;
}

export interface TeamDashboardData {
  team: TeamHeader;
  keyResults: TeamKr[];
  initiativeCounts: InitiativeCounts;
  drift: { items: DriftFinding[]; count: number };
  recentActivity: { items: ActivityItem[]; count: number };
  velocity: TeamVelocity;
  yourInitiatives: YourInitiative[];
  ownerStats: OwnerStats;
}

export function useTeamDashboard(workspaceId: string | null, teamId: string | null) {
  return useQuery<TeamDashboardData>({
    queryKey: ["team-dashboard", workspaceId, teamId],
    enabled: !!workspaceId && !!teamId,
    staleTime: 30_000,
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        `/api/workspaces/${workspaceId}/dashboard/team/${teamId}`
      );
      const json = await res.json();
      if (!json.success) throw new Error(json.error ?? "team dashboard load failed");
      return json.data as TeamDashboardData;
    },
  });
}
