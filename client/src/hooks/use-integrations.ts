import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

export interface IntegrationItem {
  id: string;
  workspaceId: string;
  integrationType: "jira" | "linear" | "clickup" | "slack";
  integrationName: string | null;
  status: "active" | "error" | "disconnected";
  configuration: any;
  lastSyncedAt: string | null;
  hasCredentials: boolean;
  createdAt: string;
  updatedAt: string;
}

export function useWorkspaceIntegrations(workspaceId: string | null) {
  const url = `/api/workspaces/${workspaceId}/integrations`;
  return useQuery<{ success: boolean; data: IntegrationItem[] }>({
    queryKey: [url],
    enabled: !!workspaceId,
    // Connection status is mutable and security-relevant - a stale "Connected" card after a
    // disconnect can mislead users into thinking credentials are still active. Always refetch on
    // mount and treat data as immediately stale so window-focus / reconnects re-fetch too.
    refetchOnMount: "always",
    staleTime: 0,
  });
}

export function useConnectIntegration(workspaceId: string) {
  return useMutation({
    mutationFn: async (type: string) => {
      const res = await apiRequest("POST", `/api/workspaces/${workspaceId}/integrations/${type}/connect`);
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || `Failed to connect ${type} (${res.status})`);
      }
      return res.json();
    },
  });
}

export function useUpdateIntegrationConfig(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ integrationId, configuration }: { integrationId: string; configuration: Record<string, unknown> }) => {
      const res = await apiRequest("PATCH", `/api/workspaces/${workspaceId}/integrations/${integrationId}/config`, { configuration });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || `Failed to update config (${res.status})`);
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/integrations`] });
    },
  });
}

export function useTestIntegration(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (integrationId: string) => {
      const res = await apiRequest("POST", `/api/workspaces/${workspaceId}/integrations/${integrationId}/test`);
      if (!res.ok) {
        throw new Error(`Failed to test integration (${res.status})`);
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/integrations`] });
    },
  });
}

export function useDisconnectIntegration(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (integrationId: string) => {
      const res = await apiRequest("DELETE", `/api/workspaces/${workspaceId}/integrations/${integrationId}`);
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Failed to disconnect (${res.status})`);
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/integrations`] });
    },
  });
}
