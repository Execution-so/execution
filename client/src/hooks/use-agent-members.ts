import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { AGENT_LIMIT_ERROR, AGENT_NAME_TAKEN_ERROR, type AgentMemberDto, type AgentMemberKey, type AgentMemberList } from "@shared/agent-members";

/** Agent members in Settings (decision 0015). Owners and admins only: the server answers anyone else 403. */
const listUrl = (ws: string) => `/api/workspaces/${ws}/agents`;
const PAGE = 100; // the server's largest page
const membersKey = (ws: string) => [`/api/workspaces/${ws}/members`];

export function useAgentMembers(workspaceId: string | null) {
  return useQuery<AgentMemberList>({
    queryKey: [listUrl(workspaceId ?? "")],
    // Every page: Business and Enterprise have no agent limit, and Settings must reach each one.
    queryFn: async () => {
      const items: AgentMemberDto[] = [];
      let total = 0;
      do {
        const res = await apiRequest("GET", `${listUrl(workspaceId!)}?limit=${PAGE}&offset=${items.length}`);
        const page = (await res.json()).data as AgentMemberList;
        items.push(...page.items);
        total = page.total;
        if (page.items.length === 0) break;
      } while (items.length < total);
      return { items, total };
    },
    enabled: !!workspaceId,
  });
}

function useAgentMutation<V>(workspaceId: string, request: (v: V) => Promise<Response>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: V) => (await (await request(v)).json()).data as AgentMemberKey | null,
    // A key is shown once: drop the mutation, and the key in it, as soon as nothing watches it.
    gcTime: 0,
    // The member list feeds every assignee picker, so it changes with the agents.
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: [listUrl(workspaceId)] }),
        qc.invalidateQueries({ queryKey: membersKey(workspaceId) }),
      ]),
  });
}

export const useAddAgent = (ws: string) =>
  useAgentMutation(ws, (body: { name: string; teamId: string }) => apiRequest("POST", `/api/workspaces/${ws}/agents`, body));

export const useRegenerateAgentKey = (ws: string) =>
  useAgentMutation(ws, (agentUserId: string) => apiRequest("POST", `/api/workspaces/${ws}/agents/${agentUserId}/regenerate-key`));

export const useRemoveAgent = (ws: string) =>
  useAgentMutation(ws, (agentUserId: string) => apiRequest("DELETE", `/api/workspaces/${ws}/agents/${agentUserId}`));

/** apiRequest throws "<status>: <error>"; the agent limit is a 403 with this error. */
export const isAgentLimitError = (err: unknown) => err instanceof Error && err.message.startsWith(`403: ${AGENT_LIMIT_ERROR}`);
export const isNameTakenError = (err: unknown) => err instanceof Error && err.message.startsWith(`409: ${AGENT_NAME_TAKEN_ERROR}`);
export const isNotFoundError = (err: unknown) => err instanceof Error && err.message.startsWith("404");
