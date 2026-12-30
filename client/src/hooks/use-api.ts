import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest, dataQueryFn } from "@/lib/queryClient";
import { settingsCopy } from "@/lib/copy/settings";
import type { InitiativeStatusEnum } from "@/lib/initiative-status-tone";
import type { InitiativeStatus } from "@/components/roadmap/board-columns";

// Types
export interface Workspace {
  id: string;
  name: string;
  slug: string;
  avatarUrl: string | null;
  domain: string | null;
  timezone: string;
  plan: string;
  onboardingCompleted: boolean;
}

export interface Team {
  id: string;
  workspaceId: string;
  parentTeamId: string | null;
  name: string;
  description: string | null;
  color: string | null;
  isDefault: boolean;
  orderIndex: number;
  memberCount?: number;
  /** Null until the team's first task sets it. */
  taskKey?: string | null;
  /** Null means cycles are off. */
  cycleWeeks?: number | null;
  cycleStartDay?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface TeamMember {
  userId: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  role: "lead" | "editor" | "viewer";
  isPrimaryTeam: boolean;
  joinedAt: string;
  kind?: "person" | "agent";
}

export interface Plan {
  id: string;
  workspaceId: string;
  parentPlanId: string | null;
  teamId: string | null;
  name: string;
  description: string | null;
  ownerId: string;
  timePeriodStart: string;
  timePeriodEnd: string;
  status: string;
  visibility: string;
  progressPercentage: string;
  orderIndex: number;
  /** A quick start plan: its Key Results show with no objectives layer. */
  measuresOnly?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Objective {
  id: string;
  planId: string;
  parentObjectiveId?: string | null;
  title: string;
  description: string | null;
  ownerId: string | null;
  status?: string;
  progressPercentage?: string;
  orderIndex: number | null;
  createdAt: string;
  updatedAt: string;
  keyResults?: KeyResult[];
}

export interface KeyResult {
  id: string;
  objectiveId: string;
  title: string;
  description: string | null;
  ownerId: string;
  /** Sent by the plan read (GET /plans/:planId) only. */
  ownerName?: string | null;
  baseline: string | null;
  target: string | null;
  currentValue: string | null;
  progressPercentage: string;
  unit: string | null;
  status: string;
  weight: string;
  measurementFrequency: string;
  orderIndex: number;
  /** Weighted average of its initiatives' progress (plan detail only); null when none count. */
  workProgress?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssigneeSummary {
  userId: string;
  fullName: string;
  avatarUrl: string | null;
}

export interface Initiative {
  id: string;
  workspaceId: string;
  teamId: string;
  title: string;
  description: string | null;
  ownerId: string;
  status: string;
  startDate: string | null;
  endDate: string | null;
  progressPercentage: string;
  /** numeric(3,2) as a string; how much it counts toward its KR's work progress. */
  weight?: string;
  externalLink: string | null;
  externalIntegrationType: string | null;
  externalIntegrationId: string | null;
  externalLastSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
  ownerName: string | null;
  ownerAvatarUrl: string | null;
  assignees?: AssigneeSummary[];
  /** All KRs linked to this initiative (Task 9). Populated by the list endpoint. */
  keyResultIds?: string[];
  /** Title of the first linked KR for display in row chrome (Task 9). */
  primaryKrTitle?: string | null;
}

export interface InitiativeComment {
  id: string;
  initiativeId: string;
  userId: string;
  parentCommentId: string | null;
  content: string;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
  user: {
    id: string;
    fullName: string;
    avatarUrl: string | null;
  };
}

export interface Task {
  id: string;
  initiativeId: string;
  assigneeId: string | null;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  dueDate: string | null;
  orderIndex: number;
  createdAt: string;
  updatedAt: string;
}

export interface Blocker {
  id: string;
  workspaceId: string;
  reportedById: string;
  assignedToId: string | null;
  title: string;
  description: string | null;
  severity: string;
  status: string;
  resolution: string | null;
  createdAt: string;
  updatedAt: string;
  relatedObjectiveId: string | null;
  relatedKeyResultId: string | null;
  relatedInitiativeId: string | null;
  relatedTaskId: string | null;
}

// Workspace hooks
export function useWorkspaces() {
  return useQuery<{ workspaces: Workspace[] }>({
    queryKey: ["/api/workspaces"],
    queryFn: dataQueryFn,
  });
}

export function useWorkspace(workspaceId: string | null) {
  return useQuery<{ workspace: Workspace }>({
    queryKey: ["/api/workspaces", workspaceId],
    queryFn: dataQueryFn,
    enabled: !!workspaceId,
  });
}

export function useCreateWorkspace() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { name: string }) => {
      const res = await apiRequest("POST", "/api/workspaces", data);
      return (await res.json()).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/workspaces"] });
    },
  });
}

// Plan hooks
export function usePlans(workspaceId: string | null, teamId?: string | null) {
  const url = teamId
    ? `/api/workspaces/${workspaceId}/plans?teamId=${teamId}`
    : `/api/workspaces/${workspaceId}/plans`;
  return useQuery<{ plans: Plan[] }>({
    queryKey: [`/api/workspaces/${workspaceId}/plans`, teamId ?? "all"],
    queryFn: async () => {
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${localStorage.getItem("accessToken")}`,
        },
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to fetch plans");
      return (await res.json()).data;
    },
    enabled: !!workspaceId,
    // Each plan carries its computed progress. Check-ins and objective and key
    // result create and delete all move it, from screens other than the list,
    // and refresh only the plan detail query. Refetching whenever the list is
    // shown covers every one of them; the cached list still renders first.
    refetchOnMount: "always",
  });
}

export function usePlan(workspaceId: string | null, planId: string | null) {
  return useQuery<{ plan: Plan; objectives: Objective[] }>({
    queryKey: [`/api/workspaces/${workspaceId}/plans/${planId}`],
    queryFn: dataQueryFn,
    enabled: !!workspaceId && !!planId,
  });
}

/**
 * Real plan↔initiative counts via the existing
 * `plans → objectives → key_results → initiative_kr_links → initiatives` chain
 * (counted DISTINCT). Replaces the client-side `initiative.teamId === plan.teamId`
 * proxy used by PlansHeader at B1 ship. See Task 8 of phase-c1-settings plan.
 */
export function usePlanInitiativeCounts(workspaceId: string | null) {
  return useQuery<{ planId: string; count: number }[]>({
    queryKey: [`/api/workspaces/${workspaceId}/plans/initiative-counts`],
    queryFn: async () => {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/plans/initiative-counts`,
        {
          headers: {
            Authorization: `Bearer ${localStorage.getItem("accessToken")}`,
          },
          credentials: "include",
        },
      );
      if (!res.ok) throw new Error("Failed to fetch plan initiative counts");
      const json = await res.json();
      return (json?.data ?? []) as { planId: string; count: number }[];
    },
    enabled: !!workspaceId,
  });
}

export function useCreatePlan(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { name: string; timePeriodStart: string; timePeriodEnd: string; description?: string; teamId?: string | null }) => {
      const res = await apiRequest("POST", `/api/workspaces/${workspaceId}/plans`, data);
      return (await res.json()).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/plans`] });
    },
  });
}

export function useUpdatePlan(workspaceId: string, planId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: Partial<Plan>) => {
      const res = await apiRequest("PATCH", `/api/workspaces/${workspaceId}/plans/${planId}`, data);
      return (await res.json()).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/plans`] });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/plans/${planId}`] });
    },
  });
}

export function useDeletePlan(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (planId: string) => {
      await apiRequest("DELETE", `/api/workspaces/${workspaceId}/plans/${planId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/plans`] });
    },
  });
}

// Objective hooks
export function useObjectives(planId: string | null) {
  return useQuery<{ objectives: Objective[] }>({
    queryKey: [`/api/plans/${planId}/objectives`],
    enabled: !!planId,
  });
}

export function useCreateObjective(workspaceId: string, planId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { title: string; description?: string }) => {
      const res = await apiRequest("POST", `/api/workspaces/${workspaceId}/plans/${planId}/objectives`, data);
      return (await res.json()).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/plans/${planId}`] });
    },
  });
}

export function useUpdateObjective(workspaceId: string, planId: string, objectiveId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: Partial<Objective>) => {
      const res = await apiRequest("PATCH", `/api/workspaces/${workspaceId}/plans/${planId}/objectives/${objectiveId}`, data);
      return (await res.json()).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/plans/${planId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/plans/strategy-hierarchy`] });
    },
  });
}

export function useDeleteObjective(workspaceId: string, planId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (objectiveId: string) => {
      await apiRequest("DELETE", `/api/workspaces/${workspaceId}/plans/${planId}/objectives/${objectiveId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/plans/${planId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/plans/strategy-hierarchy`] });
    },
  });
}

export function useDeleteKeyResult(workspaceId: string, planId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (keyResultId: string) => {
      await apiRequest("DELETE", `/api/workspaces/${workspaceId}/plans/${planId}/key-results/${keyResultId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/plans/${planId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/plans/strategy-hierarchy`] });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/initiatives/key-results`] });
    },
  });
}

export interface KRCheckin {
  id: string;
  keyResultId: string;
  userId: string;
  userFullName: string | null;
  previousValue: string | null;
  newValue: string;
  confidence: string | null;
  status: string | null;
  comment: string | null;
  isAutomated: boolean;
  visibility: string;
  createdAt: string;
}

export function useKRCheckins(workspaceId: string | null, planId: string | null, keyResultId: string | null) {
  return useQuery<{ checkins: KRCheckin[] }>({
    queryKey: [`/api/workspaces/${workspaceId}/plans/${planId}/key-results/${keyResultId}/checkins`],
    queryFn: dataQueryFn,
    enabled: !!workspaceId && !!planId && !!keyResultId,
  });
}

export function useCreateKeyResultForObjective(workspaceId: string, planId: string, objectiveId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { title: string; unit?: string; baseline?: number; target: number; ownerId: string }) => {
      const res = await apiRequest(
        "POST",
        `/api/workspaces/${workspaceId}/plans/${planId}/objectives/${objectiveId}/key-results`,
        data
      );
      return (await res.json()).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/plans/${planId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/plans/strategy-hierarchy`] });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/initiatives/key-results`] });
    },
  });
}

// Key Result hooks
export function useKeyResults(objectiveId: string | null) {
  return useQuery<{ keyResults: KeyResult[] }>({
    queryKey: [`/api/objectives/${objectiveId}/key-results`],
    enabled: !!objectiveId,
  });
}

export function useCreateKeyResult(objectiveId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { title: string; targetValue: number; unit?: string; measurementType?: string }) => {
      const res = await apiRequest("POST", `/api/objectives/${objectiveId}/key-results`, data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/objectives/${objectiveId}/key-results`] });
    },
  });
}

export function useUpdateKeyResult(workspaceId: string, planId: string, keyResultId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: Partial<KeyResult>) => {
      const res = await apiRequest("PATCH", `/api/workspaces/${workspaceId}/plans/${planId}/key-results/${keyResultId}`, data);
      return (await res.json()).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/plans`] });
      // Plan Detail reads its KRs through usePlan, keyed by the plan id; the
      // list key above does not prefix-match it (H25, code review 2026-07-07).
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/plans/${planId}`] });
    },
  });
}

// Initiative hooks
export function useInitiatives(workspaceId: string | null, teamId?: string | null) {
  const url = teamId
    ? `/api/workspaces/${workspaceId}/initiatives?teamId=${teamId}`
    : `/api/workspaces/${workspaceId}/initiatives`;
  return useQuery<{ initiatives: Initiative[] }>({
    queryKey: [`/api/workspaces/${workspaceId}/initiatives`, teamId ?? "all"],
    queryFn: async () => {
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${localStorage.getItem("accessToken")}`,
        },
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to fetch initiatives");
      return (await res.json()).data;
    },
    enabled: !!workspaceId,
  });
}

export function useInitiative(workspaceId: string | null, initiativeId: string | null) {
  return useQuery<{
    initiative: Initiative;
    taskCount?: number;
    keyResultIds: string[];
    kr: {
      id: string;
      title: string;
      status: string;
      currentValue: string | null;
      baseline: string | null;
      target: string | null;
      unit: string | null;
      progressPercent: number;
    } | null;
    owner: { id: string; fullName: string; avatarUrl: string | null } | null;
    tags: string[];
    comments: InitiativeComment[];
    assignees: AssigneeSummary[];
  }>({
    queryKey: [`/api/workspaces/${workspaceId}/initiatives/${initiativeId}`],
    queryFn: dataQueryFn,
    enabled: !!workspaceId && !!initiativeId,
  });
}

export interface KrLinkedInitiative {
  id: string;
  title: string;
  status: InitiativeStatusEnum;
  startDate: string;
  endDate: string;
}

/**
 * The initiatives linked to one Key Result, newest first. The key starts with
 * the initiatives list key on purpose: every hook that invalidates that list
 * (create, update, delete) refreshes this one too. The default queryFn joins
 * the key into the route's path.
 */
export function useKrInitiatives(workspaceId: string | null, keyResultId: string | null) {
  return useQuery<{ success: boolean; data: { initiatives: KrLinkedInitiative[] } }>({
    queryKey: [`/api/workspaces/${workspaceId}/initiatives`, "key-results", keyResultId],
    enabled: !!workspaceId && !!keyResultId,
  });
}

export function useCreateInitiative(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { title: string; description?: string; startDate: string; endDate: string; keyResultIds: string[]; priority?: string; status?: string; teamId?: string; ownerId?: string; assigneeIds?: string[] }) => {
      const res = await apiRequest("POST", `/api/workspaces/${workspaceId}/initiatives`, data);
      return (await res.json()).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/initiatives`] });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/initiatives/roadmap-data`] });
    },
  });
}

export function useUpdateInitiative(workspaceId: string, initiativeId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    // The PATCH takes weight as a number; reads return it as a string. keyResultId swaps the Key Result in one step.
    mutationFn: async (data: Partial<Omit<Initiative, "weight">> & { weight?: number; keyResultId?: string }) => {
      const res = await apiRequest("PATCH", `/api/workspaces/${workspaceId}/initiatives/${initiativeId}`, data);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error((body as { error?: string }).error || `Failed to update initiative (${res.status})`);
      }
      return (await res.json()).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/initiatives`] });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/initiatives/${initiativeId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/initiatives/roadmap-data`] });
      // Plan detail carries each KR's work progress, which weight, status and
      // progress all move.
      queryClient.invalidateQueries({
        predicate: (q) => String(q.queryKey[0]).startsWith(`/api/workspaces/${workspaceId}/plans/`),
      });
    },
  });
}

/**
 * Dedicated hook for drag-to-reschedule and drag-to-resize on the Roadmap.
 *
 * Performs an optimistic update against the roadmap-data cache so the bar
 * snaps to its new position immediately, then rolls back on error.
 *
 * Cache key shape mirrors `useRoadmapData`: a 2-element tuple of
 * [urlString, teamId | "all"] - the same key the roadmap query uses.
 */
export type RoadmapMovePayload = {
  startDate?: string;
  endDate?: string;
  status?: InitiativeStatus;
  progressPercentage?: number;
  keyResultId?: string;
  teamId?: string;
  ownerId?: string;
};

/**
 * Patches one initiative in place, or moves it to the lane of `laneKrId` first.
 * Only the lanes that change get a new reference (React.memo on the lanes).
 * A target lane that is not in the cache leaves the initiative where it is.
 */
function placeInitiative(
  lanes: RoadmapSwimLane[],
  initiativeId: string,
  patch: Record<string, unknown>,
  laneKrId?: string,
): RoadmapSwimLane[] {
  const from = lanes.find((l) => l.initiatives.some((i) => i.id === initiativeId));
  const to = laneKrId ? lanes.find((l) => l.keyResult?.id === laneKrId) : undefined;
  if (!from) return lanes;
  const target = to ?? from;
  const moved = { ...from.initiatives.find((i) => i.id === initiativeId)!, ...patch } as Initiative;
  return lanes.map((lane) => {
    if (lane === from && lane === target) {
      return { ...lane, initiatives: lane.initiatives.map((i) => (i.id === initiativeId ? moved : i)) };
    }
    if (lane === from) return { ...lane, initiatives: lane.initiatives.filter((i) => i.id !== initiativeId) };
    if (lane === target) return { ...lane, initiatives: [...lane.initiatives, moved] };
    return lane;
  });
}

export function useRoadmapInitiativeMove(
  workspaceId: string,
  teamId: string | null | undefined,
) {
  const queryClient = useQueryClient();
  const cacheKey = [
    `/api/workspaces/${workspaceId}/initiatives/roadmap-data`,
    teamId ?? "all",
  ] as const;

  return useMutation({
    mutationFn: async ({
      initiativeId,
      payload,
    }: {
      initiativeId: string;
      payload: RoadmapMovePayload;
      /** Display only, never sent: the new owner's name for the optimistic row (M1). */
      ownerName?: string | null;
    }) => {
      let res: Response;
      try {
        res = await apiRequest("PATCH", `/api/workspaces/${workspaceId}/initiatives/${initiativeId}`, payload);
      } catch (e) {
        // apiRequest throws "403: message"; expose the code as `status` and the server's reason as the message (M3).
        const m = /^(\d{3}):\s*([\s\S]*)$/.exec((e as Error).message);
        throw m ? Object.assign(new Error(m[2]), { status: Number(m[1]) }) : e;
      }
      return (await res.json()).data;
    },

    onMutate: async ({ initiativeId, payload, ownerName }) => {
      // A refetch this cancels (say an earlier row move's R11 refetch) runs again once this move settles (M2).
      const state = queryClient.getQueryState(cacheKey);
      const refetchCancelled = state?.fetchStatus === "fetching" || !!state?.isInvalidated;
      // Cancel in-flight refetches so they don't overwrite the optimistic update.
      await queryClient.cancelQueries({ queryKey: cacheKey });

      // Per-initiative snapshot: a failed move restores only its own fields,
      // so a second move that succeeded meanwhile is not undone.
      const current = queryClient.getQueryData<RoadmapData>(cacheKey);
      const existing =
        current?.swimLanes.flatMap((l) => l.initiatives).find((i) => i.id === initiativeId) ??
        current?.undatedInitiatives?.find((i) => i.id === initiativeId);
      // Mirrors the server: completing sets progress to 100 unless the caller sent one.
      const { progressPercentage, keyResultId, ...rest } = payload;
      const patch: Record<string, unknown> = { ...rest };
      if (ownerName !== undefined && payload.ownerId !== undefined) patch.ownerName = ownerName;
      if (progressPercentage !== undefined) patch.progressPercentage = String(progressPercentage);
      else if (payload.status === "completed" && existing && existing.status !== "completed") {
        patch.progressPercentage = "100";
      }
      const fromLaneKrId = current?.swimLanes.find((l) => l.initiatives.some((i) => i.id === initiativeId))?.keyResult?.id;
      const previous: Record<string, unknown> = {};
      for (const k of Object.keys(patch)) {
        previous[k] = (existing as Record<string, unknown> | undefined)?.[k];
      }

      // Optimistically update the swim-lane initiative in place and remove it
      // from the undated tray if it is there (avoids tray-flicker until onSettled
      // invalidates the query - filter is a no-op for already-dated initiatives).
      //
      // Surgical update: only the lane containing the moved initiative gets a
      // new object reference - every other lane keeps its existing ref. With
      // RoadmapKRLane wrapped in React.memo (shallow-equal on `lane`), this
      // means lanes that didn't contain the moved initiative skip re-rendering
      // entirely on drag commit. Without this filter, .map() would create a
      // fresh object for all 25 lanes and force them all to re-render.
      queryClient.setQueryData<RoadmapData>(cacheKey, (old) => {
        if (!old) return old;
        const next = placeInitiative(old.swimLanes, initiativeId, patch, keyResultId);
        return {
          ...old,
          swimLanes: next,
          undatedInitiatives: old.undatedInitiatives?.filter((i) => i.id !== initiativeId) ?? old.undatedInitiatives,
        };
      });

      return { initiativeId, previous, fromLaneKrId, movedLane: keyResultId !== undefined, refetchCancelled };
    },

    onSuccess: (response: { initiative?: Initiative }, { initiativeId, payload }) => {
      // Names and lanes for a new row come from the server (R11); date and status moves skip it.
      if (payload.keyResultId || payload.teamId || payload.ownerId) {
        void queryClient.invalidateQueries({ queryKey: cacheKey });
      }
      // Same keys useUpdateInitiative refreshes; roadmap-data is reconciled below.
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/initiatives`] });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/initiatives/${initiativeId}`] });
      // Reconcile with the server's response - picks up any fields the server
      // may have changed (e.g., updatedAt). Surgical: only the lane containing
      // the moved initiative gets a new ref. We deliberately do NOT invalidate
      // the cache here: the optimistic write + this reconciliation is enough,
      // and skipping the refetch eliminates a second full re-render of the
      // roadmap (which was the visible "snap back and forth" on drag commit).
      const updated = response.initiative;
      if (!updated) return;
      // An initiative that came from the undated tray sits in no lane yet, so
      // the surgical reconciliation below would find nothing and the bar
      // would not appear until an unrelated refetch (H17, code review
      // 2026-07-07). One refetch for that case only.
      const current = queryClient.getQueryData<RoadmapData>(cacheKey);
      const inLane = current?.swimLanes.some((lane) =>
        lane.initiatives.some((i) => i.id === initiativeId),
      );
      if (current && !inLane) {
        void queryClient.invalidateQueries({ queryKey: cacheKey });
        return;
      }
      queryClient.setQueryData<RoadmapData>(cacheKey, (old) => {
        if (!old) return old;
        const newSwimLanes = old.swimLanes.map((lane) => {
          if (!lane.initiatives.some((i) => i.id === initiativeId)) return lane;
          return {
            ...lane,
            initiatives: lane.initiatives.map((i) =>
              i.id === initiativeId ? { ...i, ...updated } : i,
            ),
          };
        });
        return { ...old, swimLanes: newSwimLanes };
      });
    },

    onError: (_err, _vars, ctx) => {
      // Restore only this initiative's fields, then refetch server truth once.
      if (ctx) {
        queryClient.setQueryData<RoadmapData>(cacheKey, (old) =>
          old && {
            ...old,
            swimLanes: placeInitiative(old.swimLanes, ctx.initiativeId, ctx.previous, ctx.movedLane ? ctx.fromLaneKrId : undefined),
          },
        );
      }
      queryClient.invalidateQueries({ queryKey: cacheKey });
    },

    onSettled: (_data, err, _vars, ctx) => {
      // onError already refetches.
      if (!err && ctx?.refetchCancelled) void queryClient.invalidateQueries({ queryKey: cacheKey });
    },
  });
}

export function useDeleteInitiative(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (initiativeId: string) => {
      await apiRequest("DELETE", `/api/workspaces/${workspaceId}/initiatives/${initiativeId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/initiatives`] });
    },
  });
}

// Initiative comment hook
export function useAddInitiativeComment(workspaceId: string, initiativeId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { content: string; parentCommentId?: string }) => {
      const res = await apiRequest("POST", `/api/workspaces/${workspaceId}/initiatives/${initiativeId}/comments`, data);
      return (await res.json()).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/initiatives/${initiativeId}`] });
    },
  });
}

// Workspace Key Results hook (with objective context for dropdowns)
export interface KeyResultWithContext extends KeyResult {
  objectiveTitle: string;
  objectiveId: string;
  planId: string;
  planName: string;
}

export function useWorkspaceKeyResults(workspaceId: string | null, teamId?: string | null) {
  const url = teamId
    ? `/api/workspaces/${workspaceId}/initiatives/key-results?teamId=${teamId}`
    : `/api/workspaces/${workspaceId}/initiatives/key-results`;
  return useQuery<{ keyResults: KeyResultWithContext[] }>({
    queryKey: [`/api/workspaces/${workspaceId}/initiatives/key-results`, teamId ?? "all"],
    queryFn: async () => {
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${localStorage.getItem("accessToken")}`,
        },
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to fetch key results");
      return (await res.json()).data;
    },
    enabled: !!workspaceId,
  });
}

// KR Relationship types and hooks
export interface KrRelationship {
  id: string;
  krId: string;
  relatedKrId: string;
  relationshipType: "parent" | "dependency" | "related";
  createdAt: string;
}

export interface StrategyHierarchyData {
  companyTeam: Team | null;
  companyPlans: (Plan & { objectives: (Objective & { keyResults: KeyResult[] })[] })[];
  teamPlans: (Plan & { objectives: (Objective & { keyResults: KeyResult[] })[] })[];
  teams: Team[];
  krRelationships: KrRelationship[];
}

export function useStrategyHierarchy(workspaceId: string | null) {
  return useQuery<StrategyHierarchyData>({
    queryKey: [`/api/workspaces/${workspaceId}/plans/strategy-hierarchy`],
    queryFn: dataQueryFn,
    enabled: !!workspaceId,
  });
}

// Roadmap data hook (KR swim lanes with grouped initiatives)
export interface RoadmapSwimLane {
  keyResult: KeyResult;
  objectiveTitle: string;
  objectiveId: string;
  planId: string;
  planName: string;
  initiatives: Initiative[];
}

export interface InitiativeDependency {
  id: string;
  workspaceId: string;
  fromInitiativeId: string;
  toInitiativeId: string;
  createdAt: string;
}

export interface RoadmapData {
  swimLanes: RoadmapSwimLane[];
  undatedInitiatives: Initiative[];
  unlinkedInitiatives?: Initiative[];
  dependencies: InitiativeDependency[];
  topLevelPlans: Array<{
    id: string;
    name: string;
    timePeriodEnd: string;
  }>;
}

export function useRoadmapData(workspaceId: string | null, teamId?: string | null) {
  const url = teamId
    ? `/api/workspaces/${workspaceId}/initiatives/roadmap-data?teamId=${teamId}`
    : `/api/workspaces/${workspaceId}/initiatives/roadmap-data`;
  return useQuery<RoadmapData>({
    queryKey: [`/api/workspaces/${workspaceId}/initiatives/roadmap-data`, teamId ?? "all"],
    queryFn: async () => {
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${localStorage.getItem("accessToken")}`,
        },
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to fetch roadmap data");
      return (await res.json()).data;
    },
    enabled: !!workspaceId,
  });
}

// Task hooks
export function useTasks(initiativeId: string | null) {
  return useQuery<{ tasks: Task[] }>({
    queryKey: [`/api/initiatives/${initiativeId}/tasks`],
    enabled: !!initiativeId,
  });
}

export function useCreateTask(initiativeId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { title: string; description?: string; priority?: string; dueDate?: string }) => {
      const res = await apiRequest("POST", `/api/initiatives/${initiativeId}/tasks`, data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/initiatives/${initiativeId}/tasks`] });
    },
  });
}

export function useUpdateTask(initiativeId: string, taskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: Partial<Task>) => {
      const res = await apiRequest("PATCH", `/api/initiatives/${initiativeId}/tasks/${taskId}`, data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/initiatives/${initiativeId}/tasks`] });
    },
  });
}

export function useDeleteTask(initiativeId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (taskId: string) => {
      await apiRequest("DELETE", `/api/initiatives/${initiativeId}/tasks/${taskId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/initiatives/${initiativeId}/tasks`] });
    },
  });
}

// Blocker hooks
export function useBlockers(workspaceId: string | null) {
  return useQuery<{ blockers: Blocker[] }>({
    queryKey: [`/api/workspaces/${workspaceId}/blockers`],
    enabled: !!workspaceId,
  });
}

export function useCreateBlocker(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { title: string; description?: string; severity?: string }) => {
      const res = await apiRequest("POST", `/api/workspaces/${workspaceId}/blockers`, data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/blockers`] });
    },
  });
}

export function useUpdateBlocker(workspaceId: string, blockerId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: Partial<Blocker>) => {
      const res = await apiRequest("PATCH", `/api/workspaces/${workspaceId}/blockers/${blockerId}`, data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/blockers`] });
    },
  });
}

// Dashboard stats hook
export interface DashboardData {
  atRiskKRs: any[];
  blockedInitiatives: any[];
  velocity: {
    id: string;
    velocityPoints: string;
    krProgressDelta: string;
    initiativesCompleted: number;
    checkinRate: string;
    blockersResolved: number;
    weekStartDate: string;
    weekEndDate: string;
  } | null;
  insights: any[];
  stats: {
    totalPlans: number;
    activePlans: number;
    totalObjectives: number;
    completedObjectives: number;
    totalKeyResults: number;
    onTrackKeyResults: number;
    totalInitiatives: number;
    completedInitiatives: number;
    activeBlockers: number;
  };
}

export function useDashboardStats(workspaceId: string | null) {
  return useQuery<DashboardData>({
    queryKey: [`/api/workspaces/${workspaceId}/dashboard/stats`],
    queryFn: dataQueryFn,
    enabled: !!workspaceId,
  });
}

// Overdue initiatives - leadership signal on the strategy dashboard.
export interface OverdueInitiativeItem {
  id: string;
  title: string;
  ownerName: string | null;
  ownerAvatarUrl: string | null;
  status: string;
  endDate: string;
  daysOverdue: number;
}

export interface OverdueInitiativesData {
  count: number;
  items: OverdueInitiativeItem[];
}

export function useOverdueInitiatives(workspaceId: string | null) {
  return useQuery<OverdueInitiativesData>({
    queryKey: [`/api/workspaces/${workspaceId}/dashboard/overdue-initiatives`],
    enabled: !!workspaceId,
    // Past-due is a slow-moving signal - refetch on focus rather than constantly.
    staleTime: 60 * 1000,
    queryFn: async () => {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/dashboard/overdue-initiatives`,
        {
          headers: {
            Authorization: `Bearer ${localStorage.getItem("accessToken")}`,
          },
          credentials: "include",
        }
      );
      if (!res.ok) throw new Error("Failed to fetch overdue initiatives");
      const json = await res.json();
      // Envelope shape: {success, data: {count, items}}. Defensive fallback
      // for any cached payloads still in the legacy flat shape.
      if (json && typeof json === "object" && "data" in json && json.success) {
        return json.data as OverdueInitiativesData;
      }
      return json as OverdueInitiativesData;
    },
  });
}

// Velocity history hook
export interface VelocitySnapshot {
  id: string;
  workspaceId: string;
  weekStartDate: string;
  weekEndDate: string;
  krProgressDelta: string;
  initiativesCompleted: number;
  checkinRate: string;
  blockersResolved: number;
  velocityPoints: string;
  createdAt: string;
}

export function useVelocityHistory(workspaceId: string | null) {
  return useQuery<{ snapshots: VelocitySnapshot[] }>({
    queryKey: [`/api/workspaces/${workspaceId}/velocity`],
    queryFn: dataQueryFn,
    enabled: !!workspaceId,
  });
}

// Team Dashboard Breakdown types & hook
export interface StalledKR {
  id: string;
  title: string;
  ownerName: string | null;
  lastCheckinDate: string | null;
  daysSinceCheckin: number;
  status: string;
}

export interface TeamBreakdownItem {
  id: string;
  name: string;
  color: string | null;
  isDefault: boolean;
  velocityScore: number;
  velocityChangePercent: number;
  velocityTrend: "up" | "down" | "flat";
  totalKRs: number;
  achievedKRs: number;
  onTrackKRs: number;
  atRiskKRs: number;
  behindKRs: number;
  totalInitiatives: number;
  completedInitiatives: number;
  blockedInitiatives: number;
  checkinCompliancePercent: number;
  stalledKRs: StalledKR[];
}

export interface AccelerationPathway {
  id: string;
  type: "stalled_krs" | "blocked_initiatives" | "low_checkin_compliance";
  title: string;
  description: string;
  impact: "high" | "medium" | "low";
  estimatedPoints: number;
  teamId: string | null;
  teamName: string | null;
  relatedEntities: Array<{ id: string; title: string; type: string }>;
}

export interface TeamDashboardBreakdown {
  teams: TeamBreakdownItem[];
  timeToImpact: {
    checkinCompliancePercent: number;
    avgInitiativeCycleTimeDays: number | null;
  };
  pathways: AccelerationPathway[];
}

export function useTeamDashboardBreakdown(workspaceId: string | null, teamId?: string | null) {
  const params = teamId ? `?teamId=${teamId}` : "";
  return useQuery<TeamDashboardBreakdown>({
    queryKey: [`/api/workspaces/${workspaceId}/dashboard/team-breakdown${params}`],
    queryFn: dataQueryFn,
    enabled: !!workspaceId,
    retry: 2,
    staleTime: 60_000,
  });
}

// AI/Pace hooks
export function useAIChat(workspaceId: string) {
  return useMutation({
    mutationFn: async (data: { message: string; conversationId?: string }) => {
      const res = await apiRequest("POST", `/api/workspaces/${workspaceId}/ai/chat`, data);
      return res.json();
    },
  });
}

export function useAISuggestions(workspaceId: string) {
  return useQuery<{ suggestions: any[] }>({
    queryKey: [`/api/workspaces/${workspaceId}/ai/suggestions`],
    enabled: !!workspaceId,
  });
}

// Workspace members hook
export interface WorkspaceMemberDto {
  userId: string;
  email: string;
  fullName: string | null;
  avatarUrl: string | null;
  role: string;
  /** "agent" for an agent member (decision 0015); its status is "suspended" once removed. */
  kind?: "person" | "agent";
  status?: string;
}

const AGENT_TAG = settingsCopy.cards.agents.tag;

export const isAgentMember = (m: Pick<WorkspaceMemberDto, "kind">) => m.kind === "agent";

/** People only: an agent owns nothing in v1, and is managed under Settings, Agents. */
export const peopleOnly = <T extends Pick<WorkspaceMemberDto, "kind">>(members: T[]) => members.filter((m) => !isAgentMember(m));

/** Who can take new work: everyone but a removed agent, unless it already has this work (`keep`). */
export const assignableMembers = <T extends WorkspaceMemberDto>(members: T[], keep: readonly (string | null | undefined)[] = []) =>
  members.filter((m) => !isAgentMember(m) || m.status === "active" || keep.includes(m.userId));

/** A member's name, with the Agent tag where it is one. */
export const memberLabel = (m: WorkspaceMemberDto) => {
  const name = m.fullName ?? m.email;
  return isAgentMember(m) ? `${name} (${AGENT_TAG})` : name;
};

/** Options for an assignee select: assignable members, agents tagged. */
export const assigneeOptions = (members: WorkspaceMemberDto[], keep: readonly (string | null | undefined)[] = []) =>
  assignableMembers(members, keep).map((m) => ({ id: m.userId, label: memberLabel(m) }));

export function useWorkspaceMembers(workspaceId: string | null) {
  return useQuery<{ members: WorkspaceMemberDto[] }>({
    queryKey: [`/api/workspaces/${workspaceId}/members`],
    queryFn: dataQueryFn,
    enabled: !!workspaceId,
  });
}

export interface PendingInvitation {
  id: string;
  email: string;
  role: string;
  teamAssignments: { teamId: string; role: string }[] | null;
  expired: boolean;
  expiresAt: string;
  createdAt: string;
}

export function useWorkspaceInvitations(workspaceId: string | null) {
  return useQuery<{ invitations: PendingInvitation[] }>({
    queryKey: [`/api/workspaces/${workspaceId}/invitations`],
    queryFn: async () => {
      const token = localStorage.getItem("accessToken");
      const headers: Record<string, string> = {};
      if (token) headers["Authorization"] = `Bearer ${token}`;
      const res = await fetch(`/api/workspaces/${workspaceId}/invitations`, {
        credentials: "include",
        headers,
      });
      if (!res.ok) throw new Error(`Failed to fetch invitations: ${res.status}`);
      return (await res.json()).data;
    },
    enabled: !!workspaceId,
    staleTime: 30 * 1000, // 30 seconds - invitations change frequently
  });
}

export function useInviteMember(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: {
      email: string;
      role?: string;
      teamAssignments?: { teamId: string; role: string }[];
      /** A goal owner invite: the Key Results this person is named the owner of. */
      keyResultIds?: string[];
    }) => {
      const res = await apiRequest("POST", `/api/workspaces/${workspaceId}/members/invite`, data);
      if (!res.ok) {
        const text = await res.text();
        let message = `Failed to invite member (${res.status})`;
        try {
          const json = JSON.parse(text);
          if (json.error) message = json.error;
        } catch {}
        throw new Error(message);
      }
      return (await res.json()).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/members`] });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/invitations`] });
    },
  });
}

export function useUpdateWorkspaceMemberRole(workspaceId: string) {
  const queryClient = useQueryClient();
  const key = [`/api/workspaces/${workspaceId}/members`];
  return useMutation({
    mutationFn: async ({ userId, role }: { userId: string; role: string }) => {
      const res = await apiRequest("PATCH", `/api/workspaces/${workspaceId}/members/${userId}`, { role });
      return (await res.json()).data;
    },
    onMutate: async ({ userId, role }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<{ members: WorkspaceMemberDto[] }>(key);
      queryClient.setQueryData<{ members: WorkspaceMemberDto[] }>(key, (old) => {
        if (!old?.members) return old;
        return { members: old.members.map((m) => (m.userId === userId ? { ...m, role } : m)) };
      });
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(key, ctx.previous);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: key });
    },
  });
}

export function useRemoveWorkspaceMember(workspaceId: string) {
  const queryClient = useQueryClient();
  const key = [`/api/workspaces/${workspaceId}/members`];
  return useMutation({
    mutationFn: async (userId: string) => {
      const res = await apiRequest("DELETE", `/api/workspaces/${workspaceId}/members/${userId}`);
      return res.json();
    },
    onMutate: async (userId) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<{ members: WorkspaceMemberDto[] }>(key);
      queryClient.setQueryData<{ members: WorkspaceMemberDto[] }>(key, (old) => {
        if (!old?.members) return old;
        return { members: old.members.filter((m) => m.userId !== userId) };
      });
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(key, ctx.previous);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: key });
    },
  });
}

export function useRevokeWorkspaceInvitation(workspaceId: string) {
  const queryClient = useQueryClient();
  const key = [`/api/workspaces/${workspaceId}/invitations`];
  return useMutation({
    mutationFn: async (invitationId: string) => {
      const res = await apiRequest("DELETE", `/api/workspaces/${workspaceId}/invitations/${invitationId}`);
      return res.json();
    },
    onMutate: async (invitationId) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<{ invitations: PendingInvitation[] }>(key);
      queryClient.setQueryData<{ invitations: PendingInvitation[] }>(key, (old) => {
        if (!old?.invitations) return old;
        return { invitations: old.invitations.filter((i) => i.id !== invitationId) };
      });
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(key, ctx.previous);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: key });
    },
  });
}

// Team hooks
export function useTeams(workspaceId: string | null) {
  return useQuery<{ teams: Team[] }>({
    queryKey: [`/api/workspaces/${workspaceId}/teams`],
    queryFn: dataQueryFn,
    enabled: !!workspaceId,
  });
}

export function useTeam(workspaceId: string | null, teamId: string | null) {
  return useQuery<{ team: Team; members: TeamMember[] }>({
    queryKey: [`/api/workspaces/${workspaceId}/teams/${teamId}`],
    queryFn: dataQueryFn,
    enabled: !!workspaceId && !!teamId,
  });
}

/**
 * Returns only the teams the current user is actually a member of in this workspace.
 * Used by useAssignableTeams to gate editors to their own teams.
 */
export function useMyTeams(workspaceId: string | null) {
  return useQuery<{
    teams: Array<{ id: string; name: string; color: string | null; isDefault: boolean; role: TeamMember["role"]; isPrimaryTeam: boolean }>;
  }>({
    queryKey: [`/api/workspaces/${workspaceId}/me/teams`],
    queryFn: dataQueryFn,
    enabled: !!workspaceId,
  });
}

export function useCreateTeam(workspaceId: string) {
  const queryClient = useQueryClient();
  const listKey = [`/api/workspaces/${workspaceId}/teams`];
  return useMutation({
    mutationFn: async (data: { name: string; description?: string; parentTeamId?: string | null; color?: string }) => {
      const res = await apiRequest("POST", `/api/workspaces/${workspaceId}/teams`, data);
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Failed to create team (${res.status})`);
      }
      return (await res.json()).data;
    },
    // Optimistically prepend a tempId team so the row appears immediately. The
    // tempId entry is replaced when onSettled invalidates the list. If the
    // mutation rejects, onError rolls back to the pre-mutate snapshot.
    onMutate: async (data) => {
      await queryClient.cancelQueries({ queryKey: listKey });
      const previous = queryClient.getQueryData<{ teams: Team[] }>(listKey);
      const now = new Date().toISOString();
      const optimistic: Team = {
        id: `temp-${Date.now()}`,
        workspaceId,
        parentTeamId: data.parentTeamId ?? null,
        name: data.name,
        description: data.description ?? null,
        color: data.color ?? null,
        isDefault: false,
        orderIndex: previous?.teams.length ?? 0,
        memberCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      queryClient.setQueryData<{ teams: Team[] }>(listKey, (old) =>
        old ? { teams: [...old.teams, optimistic] } : { teams: [optimistic] },
      );
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(listKey, ctx.previous);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: listKey });
      queryClient.invalidateQueries({ queryKey: ["dashboard-setup-state", workspaceId] });
    },
  });
}

export function useUpdateTeam(workspaceId: string, teamId: string) {
  const queryClient = useQueryClient();
  const listKey = [`/api/workspaces/${workspaceId}/teams`];
  const detailKey = [`/api/workspaces/${workspaceId}/teams/${teamId}`];
  return useMutation({
    mutationFn: async (data: Partial<Team>) => {
      const res = await apiRequest("PATCH", `/api/workspaces/${workspaceId}/teams/${teamId}`, data);
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Failed to update team (${res.status})`);
      }
      return (await res.json()).data;
    },
    onMutate: async (patch) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: listKey }),
        queryClient.cancelQueries({ queryKey: detailKey }),
      ]);
      const previousList = queryClient.getQueryData<{ teams: Team[] }>(listKey);
      const previousDetail = queryClient.getQueryData<{ team: Team; members: TeamMember[] }>(detailKey);
      queryClient.setQueryData<{ teams: Team[] }>(listKey, (old) => {
        if (!old?.teams) return old;
        return { teams: old.teams.map((t) => (t.id === teamId ? { ...t, ...patch } : t)) };
      });
      queryClient.setQueryData<{ team: Team; members: TeamMember[] }>(detailKey, (old) => {
        if (!old?.team) return old;
        return { ...old, team: { ...old.team, ...patch } };
      });
      return { previousList, previousDetail };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previousList) queryClient.setQueryData(listKey, ctx.previousList);
      if (ctx?.previousDetail) queryClient.setQueryData(detailKey, ctx.previousDetail);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: listKey });
      queryClient.invalidateQueries({ queryKey: detailKey });
    },
  });
}

export function useDeleteTeam(workspaceId: string) {
  const queryClient = useQueryClient();
  const listKey = [`/api/workspaces/${workspaceId}/teams`];
  return useMutation({
    mutationFn: async (teamId: string) => {
      const res = await apiRequest("DELETE", `/api/workspaces/${workspaceId}/teams/${teamId}`);
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Failed to delete team (${res.status})`);
      }
    },
    onMutate: async (teamId) => {
      await queryClient.cancelQueries({ queryKey: listKey });
      const previous = queryClient.getQueryData<{ teams: Team[] }>(listKey);
      queryClient.setQueryData<{ teams: Team[] }>(listKey, (old) => {
        if (!old?.teams) return old;
        return { teams: old.teams.filter((t) => t.id !== teamId) };
      });
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(listKey, ctx.previous);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: listKey });
    },
  });
}

export function useTeamMembers(workspaceId: string | null, teamId: string | null) {
  return useQuery<{ members: TeamMember[] }>({
    queryKey: [`/api/workspaces/${workspaceId}/teams/${teamId}/members`],
    queryFn: dataQueryFn,
    enabled: !!workspaceId && !!teamId,
  });
}

export function useAddTeamMember(workspaceId: string, teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { userId: string; role?: string }) => {
      const res = await apiRequest("POST", `/api/workspaces/${workspaceId}/teams/${teamId}/members`, data);
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Failed to add team member (${res.status})`);
      }
      return (await res.json()).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/teams/${teamId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/teams/${teamId}/members`] });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/teams`] });
    },
  });
}

export function useUpdateTeamMemberRole(workspaceId: string, teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, role }: { userId: string; role: string }) => {
      const res = await apiRequest("PATCH", `/api/workspaces/${workspaceId}/teams/${teamId}/members/${userId}`, { role });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Failed to update team member role (${res.status})`);
      }
      return (await res.json()).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/teams/${teamId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/teams/${teamId}/members`] });
    },
  });
}

export function useRemoveTeamMember(workspaceId: string, teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (userId: string) => {
      const res = await apiRequest("DELETE", `/api/workspaces/${workspaceId}/teams/${teamId}/members/${userId}`);
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Failed to remove team member (${res.status})`);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/teams/${teamId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/teams/${teamId}/members`] });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/teams`] });
    },
  });
}

// ============================================================================
// ADMIN - AI Usage
// ============================================================================

export interface AIRequestLogEntry {
  id: string;
  workspaceId: string;
  userId: string;
  model: string;
  requestType: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  weightedTokens: number | null;
  costUsd: string | null;
  createdAt: string;
  user: { id: string; fullName: string; email: string } | null;
}

export interface AdminWorkspaceStats {
  stats: {
    members: number;
    plans: number;
    objectives: number;
    keyResults: number;
    initiatives: number;
  };
  aiUsage: {
    haikuTokensUsed: number;
    sonnetTokensUsed: number;
    totalWeightedTokens: number;
    quotaLimit: number;
  };
}

export function useAdminStats(workspaceId: string | null) {
  return useQuery<AdminWorkspaceStats>({
    queryKey: [`/api/admin/workspace/${workspaceId}/stats`],
    queryFn: dataQueryFn,
    enabled: !!workspaceId,
  });
}

export function useAIRequestLogs(
  workspaceId: string | null,
  params: { limit?: number; offset?: number }
) {
  const searchParams = new URLSearchParams();
  if (params.limit) searchParams.set("limit", String(params.limit));
  if (params.offset) searchParams.set("offset", String(params.offset));
  const qs = searchParams.toString();
  const url = `/api/admin/workspace/${workspaceId}/ai-request-logs${qs ? `?${qs}` : ""}`;

  return useQuery<{ logs: AIRequestLogEntry[] }>({
    queryKey: [url],
    queryFn: dataQueryFn,
    enabled: !!workspaceId,
  });
}

export function useUpdateAIQuota(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { quotaLimit: number }) => {
      const res = await apiRequest("PATCH", `/api/admin/workspace/${workspaceId}/ai-quota`, data);
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Failed to update AI quota (${res.status})`);
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/admin/workspace/${workspaceId}/stats`] });
    },
  });
}

export function useResetAIUsage(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/admin/workspace/${workspaceId}/reset-ai-usage`);
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Failed to reset AI usage (${res.status})`);
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/admin/workspace/${workspaceId}/stats`] });
    },
  });
}

// ============================================================================
// AGENT ACTIONS
// ============================================================================

export interface AgentActionItem {
  action: {
    id: string;
    workspaceId: string;
    initiatedByUserId: string;
    approvedByUserId: string | null;
    conversationId: string | null;
    actionType: string;
    status: string;
    actionPayload: any;
    executionResult: any;
    errorMessage: string | null;
    linkedInitiativeId: string | null;
    linkedKeyResultId: string | null;
    proposedAt: string;
    approvedAt: string | null;
    executedAt: string | null;
    expiresAt: string;
    createdAt: string;
    updatedAt: string;
  };
  initiatedBy: {
    id: string;
    fullName: string;
    email: string;
  } | null;
}

export function useAgentActions(
  workspaceId: string | null,
  params?: { status?: string; actionType?: string; limit?: number; offset?: number }
) {
  const searchParams = new URLSearchParams();
  if (params?.status) searchParams.set("status", params.status);
  if (params?.actionType) searchParams.set("actionType", params.actionType);
  if (params?.limit) searchParams.set("limit", String(params.limit));
  if (params?.offset) searchParams.set("offset", String(params.offset));
  const qs = searchParams.toString();
  const url = `/api/workspaces/${workspaceId}/agent-actions${qs ? `?${qs}` : ""}`;

  return useQuery<{ success: boolean; data: { items: AgentActionItem[]; count: number } }>({
    queryKey: [url],
    enabled: !!workspaceId,
  });
}

/**
 * Invalidate every agent-actions list query for this workspace. useAgentActions
 * keys are single-string URLs that may carry a querystring
 * ("…/agent-actions?status=…&limit=50"), so an exact-key invalidate with the bare
 * URL never matches - a predicate prefix-match is required (dogfood 2026-06-06:
 * the history list stayed stale after approve).
 */
function invalidateAgentActionQueries(queryClient: ReturnType<typeof useQueryClient>, workspaceId: string) {
  const prefix = `/api/workspaces/${workspaceId}/agent-actions`;
  queryClient.invalidateQueries({
    predicate: (q) => typeof q.queryKey[0] === "string" && q.queryKey[0].startsWith(prefix),
  });
}

export function useApproveAgentAction(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (actionId: string) => {
      const res = await apiRequest("POST", `/api/workspaces/${workspaceId}/agent-actions/${actionId}/approve`);
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Failed to approve action (${res.status})`);
      }
      return res.json();
    },
    onSuccess: () => {
      invalidateAgentActionQueries(queryClient, workspaceId);
    },
  });
}

export function useRejectAgentAction(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ actionId, reason }: { actionId: string; reason?: string }) => {
      const res = await apiRequest("POST", `/api/workspaces/${workspaceId}/agent-actions/${actionId}/reject`, { reason });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Failed to reject action (${res.status})`);
      }
      return res.json();
    },
    onSuccess: () => {
      invalidateAgentActionQueries(queryClient, workspaceId);
    },
  });
}
