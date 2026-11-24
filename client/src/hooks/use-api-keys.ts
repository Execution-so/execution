import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";

const API_BASE = "/api/workspaces";

export interface ApiKeyItem {
  id: string;
  workspaceId: string;
  name: string;
  keyPrefix: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  createdByUserId: string;
  revokedAt: string | null;
  revokedByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateApiKeyResult {
  id: string;
  name: string;
  keyPrefix: string;
  rawKey: string;
  expiresAt: string | null;
  createdAt: string;
}

export function useApiKeys() {
  const { currentWorkspace, accessToken } = useAuth();
  const workspaceId = currentWorkspace?.id;

  return useQuery<ApiKeyItem[]>({
    queryKey: ["api-keys", workspaceId],
    queryFn: async () => {
      const res = await fetch(`${API_BASE}/${workspaceId}/api-keys`, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to fetch API keys");
      const json = await res.json();
      return json.data;
    },
    enabled: !!workspaceId,
    staleTime: 30_000,
  });
}

export function useCreateApiKey() {
  const { currentWorkspace, accessToken } = useAuth();
  const workspaceId = currentWorkspace?.id;
  const queryClient = useQueryClient();

  return useMutation<CreateApiKeyResult, Error, { name: string; expiresAt?: string }>({
    mutationFn: async (body) => {
      const res = await fetch(`${API_BASE}/${workspaceId}/api-keys`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        credentials: "include",
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Failed to create API key");
      }
      const json = await res.json();
      return json.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["api-keys", workspaceId] });
    },
  });
}

export function useRevokeApiKey() {
  const { currentWorkspace, accessToken } = useAuth();
  const workspaceId = currentWorkspace?.id;
  const queryClient = useQueryClient();

  return useMutation<void, Error, string>({
    mutationFn: async (keyId) => {
      const res = await fetch(`${API_BASE}/${workspaceId}/api-keys/${keyId}`, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        credentials: "include",
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Failed to revoke API key");
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["api-keys", workspaceId] });
    },
  });
}
