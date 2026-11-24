import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, X, Loader2 } from "lucide-react";
import { toast } from "sonner";
import posthog from "posthog-js";
import { apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/context/AuthContext";
import type { ForYouApprovalItem } from "@/hooks/use-for-you";
import { FOR_YOU_QUERY_KEY } from "@/hooks/use-for-you";

interface Props {
  item: ForYouApprovalItem;
}

function actionLabel(actionType: string): string {
  return actionType.replace(/_/g, " ").toLowerCase();
}

export function ApprovalRow({ item }: Props) {
  const qc = useQueryClient();
  const { currentWorkspace } = useAuth();

  const removeFromCache = () => {
    qc.setQueriesData({ queryKey: [FOR_YOU_QUERY_KEY] }, (old: unknown) => {
      if (!old || typeof old !== "object") return old;
      const payload = old as {
        needsApproval: { items: ForYouApprovalItem[]; count: number };
        totalUnread: number;
      };
      return {
        ...payload,
        needsApproval: {
          items: payload.needsApproval.items.filter(
            (i: ForYouApprovalItem) => i.id !== item.id,
          ),
          count: Math.max(0, payload.needsApproval.count - 1),
        },
        totalUnread: Math.max(0, payload.totalUnread - 1),
      };
    });
  };

  const approve = useMutation({
    mutationFn: async () => {
      // Workspace-prefixed: the agent-actions router is ONLY mounted at
      // /api/workspaces/:workspaceId/agent-actions - the previous bare
      // /api/agent-actions/… path 404'd silently (dogfood finding 2026-06-06).
      const res = await apiRequest("POST", `/api/workspaces/${currentWorkspace?.id}/agent-actions/${item.id}/approve`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error ?? "approve failed");
      return json;
    },
    onMutate: removeFromCache,
    onSuccess: () => {
      posthog.capture("for_you_action_taken", { section: "needs_approval", action: "approve", success: true });
      toast.success("Action approved");
      qc.invalidateQueries({ queryKey: [FOR_YOU_QUERY_KEY] });
    },
    onError: (err: Error) => {
      posthog.capture("for_you_action_taken", { section: "needs_approval", action: "approve", success: false });
      toast.error(err?.message ?? "Failed to approve");
      qc.invalidateQueries({ queryKey: [FOR_YOU_QUERY_KEY] });
    },
  });

  const reject = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/workspaces/${currentWorkspace?.id}/agent-actions/${item.id}/reject`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error ?? "reject failed");
      return json;
    },
    onMutate: removeFromCache,
    onSuccess: () => {
      posthog.capture("for_you_action_taken", { section: "needs_approval", action: "reject", success: true });
      toast.success("Action rejected");
      qc.invalidateQueries({ queryKey: [FOR_YOU_QUERY_KEY] });
    },
    onError: (err: Error) => {
      posthog.capture("for_you_action_taken", { section: "needs_approval", action: "reject", success: false });
      toast.error(err?.message ?? "Failed to reject");
      qc.invalidateQueries({ queryKey: [FOR_YOU_QUERY_KEY] });
    },
  });

  const pending = approve.isPending || reject.isPending;

  return (
    <div className="flex items-center gap-2 rounded-md px-2 py-1.5 bg-muted">
      <div className="flex-1 min-w-0">
        <p className="text-xs text-foreground truncate">{actionLabel(item.actionType)}</p>
        {item.proposerName && (
          <p className="text-[10px] text-muted-foreground truncate">
            by {item.proposerName}
          </p>
        )}
      </div>
      <button
        onClick={() => approve.mutate()}
        disabled={pending}
        aria-label="Approve"
        title="Approve"
        className="p-1 rounded hover:bg-(--steady-tint) text-(--steady) disabled:opacity-50"
      >
        {approve.isPending ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : (
          <Check className="w-3.5 h-3.5" />
        )}
      </button>
      <button
        onClick={() => reject.mutate()}
        disabled={pending}
        aria-label="Reject"
        title="Reject"
        className="p-1 rounded hover:bg-(--drift-tint) text-(--drift) disabled:opacity-50"
      >
        {reject.isPending ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : (
          <X className="w-3.5 h-3.5" />
        )}
      </button>
    </div>
  );
}
