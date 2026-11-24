import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import {
  ATTENTION_SLOT_REGISTRY,
  type AttentionSlotDefinition,
  type SlotData,
  type SlotSeverity,
} from "@/components/dashboard/attention-slot-registry";

interface AttentionSlotResult {
  definition: AttentionSlotDefinition | undefined;
  data: SlotData;
  severity: SlotSeverity;
  isLoading: boolean;
  isError: boolean;
}

interface EnvelopeResponse {
  success: boolean;
  data?: { items?: unknown[]; count?: number };
}

export function useAttentionSlot(slotKey: string, workspaceId: string | null): AttentionSlotResult {
  const definition = ATTENTION_SLOT_REGISTRY[slotKey];
  const enabled = !!workspaceId && !!definition;
  const path = definition && workspaceId ? definition.fetchPath(workspaceId) : "";

  const q = useQuery({
    queryKey: ["attention-slot", slotKey, workspaceId],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api${path}`);
      if (!res.ok) throw new Error(`Failed to load ${slotKey}`);
      return (await res.json()) as EnvelopeResponse;
    },
    enabled,
    staleTime: 30_000,
  });

  const items = q.data?.data?.items ?? [];
  const slotData: SlotData = {
    count: q.data?.data?.count ?? 0,
    topItem: items[0] ?? null,
  };
  const severity: SlotSeverity = definition ? definition.computeSeverity(slotData) : "none";

  return {
    definition,
    data: slotData,
    severity,
    isLoading: q.isLoading,
    isError: q.isError,
  };
}
