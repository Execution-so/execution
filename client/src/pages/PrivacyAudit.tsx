import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, ShieldCheck, Download, Trash2, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { tokens } from "@/lib/design-tokens";
import { toast } from "sonner";
import { getAuthHeaders } from "@/lib/queryClient";

interface PaceTagRow {
  id: string;
  content: string;
  metadata: { tags?: { initiativeIds?: string[]; freeFormTopic?: string; confidence?: number; classifiedAt?: string } } | null;
  createdAt: string;
  conversationId: string;
  workspaceId: string;
}

export default function PrivacyAudit() {
  const queryClient = useQueryClient();
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const { data: rows, isLoading } = useQuery<PaceTagRow[]>({
    queryKey: ["/api/privacy/pace-tags"],
    queryFn: async () => {
      const res = await fetch("/api/privacy/pace-tags?limit=100", {
        credentials: "include",
        headers: getAuthHeaders(),
      });
      const json = await res.json();
      return json.data ?? [];
    },
  });

  const exportMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/privacy/pace-tags/export", {
        method: "POST",
        credentials: "include",
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Export failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `pace-tags-${new Date().toISOString().split("T")[0]}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    },
    onSuccess: () => toast.success("Tagged messages exported"),
    onError: () => toast.error("Failed to export tagged messages"),
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/privacy/pace-tags", {
        method: "DELETE",
        credentials: "include",
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error("Delete failed");
      return res.json();
    },
    onSuccess: (data) => {
      toast.success(`Cleared tags from ${data.data?.rowsAffected ?? 0} messages`);
      setConfirmingDelete(false);
      queryClient.invalidateQueries({ queryKey: ["/api/privacy/pace-tags"] });
    },
    onError: () => toast.error("Failed to clear tags"),
  });

  return (
    <>
      <div className="p-6 max-w-4xl mx-auto">
        {/* Header */}
        <div className="mb-8">
          <div className="flex items-center gap-3 mb-2">
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center"
              style={{
                background: `${tokens.status.success}1A`,
                color: tokens.status.success,
                border: `1px solid ${tokens.status.success}33`,
              }}
            >
              <ShieldCheck size={20} />
            </div>
            <div>
              <h1 className="text-2xl font-bold" style={{ color: tokens.fg[1] }}>Privacy &amp; Data</h1>
              <p className="text-sm mt-0.5" style={{ color: tokens.fg[4] }}>
                Review and control what Pace has tagged from your conversations.
              </p>
            </div>
          </div>
        </div>

        {/* What this is */}
        <div
          className="mb-6 p-5 rounded-2xl"
          style={{
            background: tokens.bg.canvas,
            border: `1px solid ${tokens.border.default}`,
          }}
        >
          <h2 className="text-sm font-bold mb-2" style={{ color: tokens.fg[1] }}>What's tagged here</h2>
          <p className="text-xs leading-relaxed" style={{ color: tokens.fg[4] }}>
            Pace classifies your user messages against your workspace's active initiatives so it can detect Focus Drift. Each tag includes the initiatives the message references and a brief topic. Pace never reads your private channels - only your own conversations with Pace.
          </p>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-3 mb-6">
          <Button
            variant="outline"
            disabled={exportMutation.isPending}
            onClick={() => exportMutation.mutate()}
            className="hover:bg-muted"
            style={{
              border: `1px solid ${tokens.border.default}`,
              color: tokens.fg[3],
            }}
          >
            {exportMutation.isPending ? (
              <Loader2 size={14} className="mr-2 animate-spin" />
            ) : (
              <Download size={14} className="mr-2" />
            )}
            Export tagged messages
          </Button>
          {!confirmingDelete ? (
            <Button
              variant="outline"
              onClick={() => setConfirmingDelete(true)}
              className="hover:bg-(--drift-tint)"
              style={{
                border: `1px solid ${tokens.status.error}33`,
                color: tokens.status.error,
              }}
            >
              <Trash2 size={14} className="mr-2" />
              Clear all tags
            </Button>
          ) : (
            <div
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg"
              style={{
                background: `${tokens.status.error}1A`,
                border: `1px solid ${tokens.status.error}33`,
              }}
            >
              <AlertTriangle size={14} style={{ color: tokens.status.error }} />
              <span className="text-xs" style={{ color: tokens.status.errorLight }}>Confirm? This can't be undone.</span>
              <Button
                size="sm"
                variant="ghost"
                disabled={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate()}
                className="hover:bg-(--drift-tint) h-7"
                style={{ color: tokens.status.error }}
              >
                {deleteMutation.isPending ? <Loader2 size={12} className="animate-spin" /> : "Delete"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setConfirmingDelete(false)}
                className="h-7"
                style={{ color: tokens.fg[4] }}
              >
                Cancel
              </Button>
            </div>
          )}
        </div>

        {/* List */}
        {isLoading && (
          <div className="space-y-2">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        )}

        {!isLoading && (!rows || rows.length === 0) && (
          <div
            className="text-center py-16 px-6 rounded-2xl"
            style={{
              background: tokens.bg.canvas,
              border: `1px solid ${tokens.border.default}`,
            }}
          >
            <p className="text-sm" style={{ color: tokens.fg[4] }}>No tagged messages yet. Pace will tag your future conversations as you chat.</p>
          </div>
        )}

        {!isLoading && rows && rows.length > 0 && (
          <div className="space-y-2">
            {rows.map((row) => (
              <TagRow key={row.id} row={row} />
            ))}
          </div>
        )}
      </div>
    </>
  );
}

function TagRow({ row }: { row: PaceTagRow }) {
  const tags = row.metadata?.tags;
  const topic = tags?.freeFormTopic || "(no topic)";
  const initiativeCount = tags?.initiativeIds?.length ?? 0;
  const confidence = typeof tags?.confidence === "number" ? Math.round(tags.confidence * 100) : 0;

  return (
    <div
      className="p-4 rounded-xl transition-colors"
      style={{
        background: tokens.bg.canvas,
        border: `1px solid ${tokens.border.default}`,
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.background = tokens.bg.surface;
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = tokens.bg.canvas;
      }}
    >
      <div className="flex items-start justify-between gap-4 mb-2">
        <p className="text-xs leading-relaxed flex-1" style={{ color: tokens.fg[3] }}>{row.content.slice(0, 240)}{row.content.length > 240 && "…"}</p>
        <span className="text-[10px] whitespace-nowrap" style={{ color: tokens.fg.muted }}>
          {new Date(row.createdAt).toLocaleDateString()}
        </span>
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <span
          className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium"
          style={{
            background: `${tokens.accent.violet}1A`,
            color: tokens.accent.violetLight,
            border: `1px solid ${tokens.accent.violet}33`,
          }}
        >
          {topic}
        </span>
        {initiativeCount > 0 && (
          <span
            className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium"
            style={{
              background: `${tokens.status.success}1A`,
              color: tokens.status.success,
              border: `1px solid ${tokens.status.success}33`,
            }}
          >
            {initiativeCount} initiative{initiativeCount !== 1 ? "s" : ""}
          </span>
        )}
        <span
          className="inline-flex items-center px-2 py-0.5 rounded text-[10px]"
          style={{
            color: tokens.fg.muted,
            border: `1px solid ${tokens.border.default}`,
          }}
        >
          confidence {confidence}%
        </span>
      </div>
    </div>
  );
}
