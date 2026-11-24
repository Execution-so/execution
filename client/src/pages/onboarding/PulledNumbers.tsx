import { useState } from "react";
import { toast } from "sonner";
import { getAuthHeaders } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { formatMetricValue } from "@/lib/format-metric";
import type { AgenticRead } from "@shared/onboarding-signals";

const SOURCE_LABELS: Record<string, string> = {
  posthog: "PostHog",
  stripe: "Stripe",
  amplitude: "Amplitude",
  mixpanel: "Mixpanel",
  linear: "Linear",
  jira: "Jira",
  github: "GitHub",
  notion: "Notion",
  hubspot: "HubSpot",
  salesforce: "Salesforce",
};
export const prettySource = (tool: string) => SOURCE_LABELS[tool] ?? tool;
const rowKey = (r: AgenticRead) => `${r.tool}|${r.metricKey}`;

interface Props {
  reads: AgenticRead[];
  conversationId: string;
  workspaceId: string;
}

/**
 * PulledNumbers - the numbers Pace auto-pulled from connected tools during the
 * signal run. Each row can be flagged "looks wrong"; the flag POSTs to
 * /api/onboarding/read-gaps (server re-derives + records a wrong_value gap).
 * On success the button swaps to an aria-live ack and the row stays (matches GapCta).
 * See CLAUDE.md pitfall #19 for the dual-header auth.
 */
export function PulledNumbers({ reads, conversationId, workspaceId }: Props) {
  const [acked, setAcked] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState<Set<string>>(new Set());

  if (reads.length === 0) return null;

  const flag = async (r: AgenticRead) => {
    const key = rowKey(r);
    setLoading((s) => new Set(s).add(key));
    try {
      const res = await fetch(`/api/onboarding/read-gaps`, {
        method: "POST",
        credentials: "include",
        headers: {
          ...getAuthHeaders(),
          "x-workspace-id": workspaceId,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ conversationId, tool: r.tool, metricKey: r.metricKey }),
      });
      if (!res.ok) throw new Error(`POST failed: ${res.status}`);
      setAcked((s) => new Set(s).add(key));
      toast.success("Thanks, we'll review this read.");
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setLoading((s) => {
        const n = new Set(s);
        n.delete(key);
        return n;
      });
    }
  };

  return (
    <div className="mt-7">
      <p className="caption mb-3">
        While reading your tools, I pulled these numbers straight in. Flag any that look off.
      </p>
      <div className="flex flex-col gap-2">
        {reads.map((r) => {
          const key = rowKey(r);
          const isAcked = acked.has(key);
          const isLoading = loading.has(key);
          return (
            <div key={key} className="card flex items-center gap-3 px-3 py-2.5">
              <span className="stamp stamp-quiet shrink-0">{prettySource(r.tool)}</span>
              <span className="font-medium text-(length:--step--1)">{r.label}</span>
              <span className="display text-(length:--step-1) ml-auto">{formatMetricValue(r.value, r.unit)}</span>
              <span aria-live="polite">
                {isAcked ? (
                  <span className="caption">Noted, we&apos;ll review this read.</span>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={isLoading}
                    onClick={() => flag(r)}
                    aria-label={`Flag ${r.label} as wrong`}
                  >
                    {isLoading ? "…" : "× looks wrong"}
                  </Button>
                )}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
