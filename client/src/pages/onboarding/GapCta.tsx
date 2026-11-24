import { useState } from "react";
import { toast } from "sonner";
import { getAuthHeaders } from "@/lib/queryClient";
import { tokens } from "@/lib/design-tokens";
import { Button } from "@/components/ui/button";

interface GapCtaProps {
  gapId: string;
  workspaceId: string;
  tool: string;
  metric: string;
}

/**
 * GapCta - rendered when Pace couldn't read a metric.
 * Clicking "Tell us" fires the demand PATCH so the product team knows users want
 * this metric supported. After success the button is replaced with an
 * acknowledgement message.
 *
 * The PATCH endpoint is protected by requireWorkspace which resolves the workspace
 * from req.params.workspaceId OR the x-workspace-id header. Because the path has
 * no workspaceId param, we must send both Authorization AND x-workspace-id headers
 * via a raw fetch (apiRequest only adds Authorization). See CLAUDE.md pitfall #19.
 */
export function GapCta({ gapId, workspaceId, tool, metric }: GapCtaProps) {
  const [acknowledged, setAcknowledged] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleTellUs = async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/onboarding/read-gaps/${gapId}/demand`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          ...getAuthHeaders(),
          "x-workspace-id": workspaceId,
        },
      });
      if (!res.ok) throw new Error(`PATCH failed: ${res.status}`);
      setAcknowledged(true);
      toast.success(`Thanks - we'll prioritize ${tool} / ${metric}.`);
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  if (acknowledged) {
    return (
      <span
        className="text-xs"
        style={{ color: tokens.fg.muted }}
        aria-live="polite"
      >
        Noted - we&apos;ll prioritize this.
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 text-xs" style={{ color: tokens.fg.muted }}>
      Metric unavailable for {tool}.
      <Button
        variant="ghost"
        size="sm"
        className="h-auto p-0 text-xs underline"
        disabled={loading}
        onClick={handleTellUs}
      >
        Tell us
      </Button>
    </span>
  );
}
