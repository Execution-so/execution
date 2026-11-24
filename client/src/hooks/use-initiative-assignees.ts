import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { AssigneeSummary } from "./use-api";

function assigneesUrl(workspaceId: string, initiativeId: string) {
  return `/api/workspaces/${workspaceId}/initiatives/${initiativeId}/assignees`;
}

export function useInitiativeAssignees(
  workspaceId: string | null,
  initiativeId: string | null
) {
  return useQuery<AssigneeSummary[]>({
    queryKey: [
      `/api/workspaces/${workspaceId}/initiatives/${initiativeId}/assignees`,
    ],
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        assigneesUrl(workspaceId!, initiativeId!)
      );
      const json = await res.json();
      return json.data.assignees as AssigneeSummary[];
    },
    enabled: Boolean(workspaceId && initiativeId),
    staleTime: 30_000,
  });
}

function invalidateAssigneesCaches(
  qc: ReturnType<typeof useQueryClient>,
  workspaceId: string,
  initiativeId: string
) {
  qc.invalidateQueries({
    queryKey: [
      `/api/workspaces/${workspaceId}/initiatives/${initiativeId}/assignees`,
    ],
  });
  qc.invalidateQueries({
    queryKey: [`/api/workspaces/${workspaceId}/initiatives/${initiativeId}`],
  });
  qc.invalidateQueries({
    queryKey: [`/api/workspaces/${workspaceId}/initiatives`],
  });
  qc.invalidateQueries({
    queryKey: [`/api/workspaces/${workspaceId}/initiatives/roadmap-data`],
  });
}

/**
 * Compute the next assignees list given the current list and a set of userIds
 * being added. Members data (from the workspace-members cache) is used to fill
 * in fullName/avatarUrl. If a user isn't in cache, we stub them so the UI
 * updates immediately; the onSuccess invalidation replaces the stub with real
 * data from the server.
 */
function buildOptimisticAdd(
  current: AssigneeSummary[],
  userIds: string[],
  members: Array<{
    userId: string;
    fullName: string;
    avatarUrl: string | null;
  }>
): AssigneeSummary[] {
  const existingIds = new Set(current.map((a) => a.userId));
  const next = [...current];
  for (const id of userIds) {
    if (existingIds.has(id)) continue;
    const m = members.find((x) => x.userId === id);
    next.push({
      userId: id,
      fullName: m?.fullName ?? "…",
      avatarUrl: m?.avatarUrl ?? null,
    });
  }
  return next;
}

export function useAddAssignees(workspaceId: string, initiativeId: string) {
  const qc = useQueryClient();
  const assigneesKey = [
    `/api/workspaces/${workspaceId}/initiatives/${initiativeId}/assignees`,
  ];
  const initiativeKey = [
    `/api/workspaces/${workspaceId}/initiatives/${initiativeId}`,
  ];

  return useMutation({
    mutationFn: async (userIds: string[]) => {
      const res = await apiRequest(
        "POST",
        assigneesUrl(workspaceId, initiativeId),
        { userIds }
      );
      const json = await res.json();
      return json.data.assignees as AssigneeSummary[];
    },
    onMutate: async (userIds: string[]) => {
      await qc.cancelQueries({ queryKey: assigneesKey });
      await qc.cancelQueries({ queryKey: initiativeKey });

      const previousAssignees =
        qc.getQueryData<AssigneeSummary[]>(assigneesKey) ?? [];
      const previousInitiative =
        qc.getQueryData<{ assignees?: AssigneeSummary[] } & Record<string, unknown>>(
          initiativeKey
        );

      // Pull member details from the workspace-members cache when available so
      // the optimistic row has a real name/avatar immediately.
      const membersKey = [`/api/workspaces/${workspaceId}/members`];
      const membersData = qc.getQueryData<{
        members: Array<{
          userId: string;
          fullName: string;
          avatarUrl: string | null;
        }>;
      }>(membersKey);
      const members = membersData?.members ?? [];

      // Update the standalone assignees cache.
      const nextAssignees = buildOptimisticAdd(
        previousAssignees,
        userIds,
        members
      );
      qc.setQueryData(assigneesKey, nextAssignees);

      // Also update the nested initiative cache - InitiativeDetail reads from
      // there, so without this the UI wouldn't reflect the change until the
      // invalidation-triggered refetch completes.
      if (previousInitiative) {
        const prevEmbedded = (previousInitiative.assignees ??
          []) as AssigneeSummary[];
        const nextEmbedded = buildOptimisticAdd(prevEmbedded, userIds, members);
        qc.setQueryData(initiativeKey, {
          ...previousInitiative,
          assignees: nextEmbedded,
        });
      }

      return { previousAssignees, previousInitiative };
    },
    onError: (_err, _vars, context) => {
      if (context?.previousAssignees !== undefined) {
        qc.setQueryData(assigneesKey, context.previousAssignees);
      }
      if (context?.previousInitiative !== undefined) {
        qc.setQueryData(initiativeKey, context.previousInitiative);
      }
    },
    onSuccess: () => invalidateAssigneesCaches(qc, workspaceId, initiativeId),
  });
}

export function useRemoveAssignee(workspaceId: string, initiativeId: string) {
  const qc = useQueryClient();
  const assigneesKey = [
    `/api/workspaces/${workspaceId}/initiatives/${initiativeId}/assignees`,
  ];
  const initiativeKey = [
    `/api/workspaces/${workspaceId}/initiatives/${initiativeId}`,
  ];

  return useMutation({
    mutationFn: async (userId: string) => {
      const res = await apiRequest(
        "DELETE",
        `${assigneesUrl(workspaceId, initiativeId)}/${userId}`
      );
      const json = await res.json();
      return json.data.assignees as AssigneeSummary[];
    },
    onMutate: async (userId: string) => {
      await qc.cancelQueries({ queryKey: assigneesKey });
      await qc.cancelQueries({ queryKey: initiativeKey });

      const previousAssignees =
        qc.getQueryData<AssigneeSummary[]>(assigneesKey) ?? [];
      const previousInitiative =
        qc.getQueryData<{ assignees?: AssigneeSummary[] } & Record<string, unknown>>(
          initiativeKey
        );

      qc.setQueryData(
        assigneesKey,
        previousAssignees.filter((a) => a.userId !== userId)
      );

      if (previousInitiative) {
        const prevEmbedded = (previousInitiative.assignees ??
          []) as AssigneeSummary[];
        qc.setQueryData(initiativeKey, {
          ...previousInitiative,
          assignees: prevEmbedded.filter((a) => a.userId !== userId),
        });
      }

      return { previousAssignees, previousInitiative };
    },
    onError: (_err, _vars, context) => {
      if (context?.previousAssignees !== undefined) {
        qc.setQueryData(assigneesKey, context.previousAssignees);
      }
      if (context?.previousInitiative !== undefined) {
        qc.setQueryData(initiativeKey, context.previousInitiative);
      }
    },
    onSuccess: () => invalidateAssigneesCaches(qc, workspaceId, initiativeId),
  });
}
