import { useQuery } from "@tanstack/react-query";
import { Activity, Loader2 } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { getAuthHeaders } from "@/lib/queryClient";

interface ShippingPulseData {
  state: "active" | "slowing" | "stalled" | "unmapped";
  mergedPRsLast7d: number;
  mergedPRsLast14d: number;
  mergedPRsLast28d: number;
  deltaPercent: number | null;
}

const STATE_META: Record<ShippingPulseData["state"], { label: string; dot: string; text: string; bg: string }> = {
  active: { label: "Active", dot: "bg-(--steady)", text: "text-(--steady)", bg: "bg-(--steady-tint) border-(--steady-rule)" },
  slowing: { label: "Slowing", dot: "bg-(--caution)", text: "text-(--caution)", bg: "bg-(--caution-tint) border-(--caution-rule)" },
  stalled: { label: "Stalled", dot: "bg-(--drift)", text: "text-(--drift)", bg: "bg-(--drift-tint) border-(--drift-rule)" },
  unmapped: { label: "Unmapped", dot: "bg-muted-foreground", text: "text-muted-foreground", bg: "bg-muted border-border" },
};

interface ShippingPulseBadgeProps {
  initiativeId: string;
}

export function ShippingPulseBadge({ initiativeId }: ShippingPulseBadgeProps) {
  const { currentWorkspace } = useAuth();
  const workspaceId = currentWorkspace?.id;

  const { data, isLoading } = useQuery<ShippingPulseData>({
    queryKey: [`/api/workspaces/${workspaceId}/github/shipping-pulse/${initiativeId}`],
    queryFn: async () => {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/github/shipping-pulse/${initiativeId}`,
        { credentials: "include", headers: getAuthHeaders() }
      );
      if (!res.ok) throw new Error("Failed to fetch shipping pulse");
      const json = await res.json();
      return json.data;
    },
    enabled: !!workspaceId && !!initiativeId,
    staleTime: 5 * 60 * 1000,
  });

  if (isLoading) {
    return (
      <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-muted border border-border text-[10px] text-muted-foreground">
        <Loader2 size={10} className="animate-spin" />
        Pulse
      </div>
    );
  }

  if (!data) return null;

  const meta = STATE_META[data.state];
  return (
    <div
      className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md border ${meta.bg}`}
      title={
        data.state === "unmapped"
          ? "No GitHub repo mapped to this initiative"
          : `${data.mergedPRsLast7d} PR${data.mergedPRsLast7d === 1 ? "" : "s"} merged in last 7 days${data.deltaPercent !== null ? ` (${data.deltaPercent > 0 ? "+" : ""}${data.deltaPercent}% vs prior)` : ""}`
      }
    >
      <Activity size={11} className={meta.text} />
      <span className={`text-[10px] font-bold uppercase tracking-wider ${meta.text}`}>{meta.label}</span>
      {data.state !== "unmapped" && (
        <span className="text-[10px] text-muted-foreground">· {data.mergedPRsLast7d} PRs/7d</span>
      )}
    </div>
  );
}
