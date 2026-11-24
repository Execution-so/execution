import { ArrowDownRight, ArrowUpRight, Loader2 } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useDashboardStats, useVelocityHistory } from "@/hooks/use-api";
import { LineChart, Line, ResponsiveContainer } from "recharts";
import { cn } from "@/lib/utils";
import { tokens } from "@/lib/design-tokens";

export function MergedVelocityTrendCard() {
  const { currentWorkspace } = useAuth();
  const wsId = currentWorkspace?.id ?? null;

  const { data: stats, isLoading: statsLoading } = useDashboardStats(wsId);
  const { data: history, isLoading: historyLoading } = useVelocityHistory(wsId);

  // Extract current velocity from stats
  const current = stats?.velocity
    ? Math.round(Number(stats.velocity.velocityPoints))
    : null;

  // Extract snapshots and calculate WoW delta
  const snapshots = history?.snapshots ?? [];
  const previous = snapshots.length >= 2
    ? Math.round(Number(snapshots[1].velocityPoints))
    : null;
  const wowDelta = current != null && previous != null ? current - previous : null;

  // Build sparkline data from last 8 snapshots
  const sparkData = snapshots
    .slice(0, 8)
    .reverse()
    .map((s: any, i: number) => ({
      i,
      v: Number(s.velocityPoints),
    }));

  const isLoading = statsLoading || historyLoading;

  return (
    <div className="rounded-lg border border-border bg-card p-4">
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-medium text-foreground">Velocity</h3>
        {wowDelta != null && (
          <div
            className={cn(
              "flex items-center gap-1 text-xs font-medium",
              wowDelta >= 0 ? "text-(--steady)" : "text-(--drift)"
            )}
          >
            {wowDelta >= 0 ? (
              <ArrowUpRight className="h-3 w-3" />
            ) : (
              <ArrowDownRight className="h-3 w-3" />
            )}
            {Math.abs(wowDelta)} WoW
          </div>
        )}
      </div>

      {/* Large velocity score */}
      <div className="text-4xl font-semibold text-foreground tabular-nums mb-3">
        {isLoading ? (
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        ) : current != null ? (
          current
        ) : (
          "-"
        )}
      </div>

      {/* Sparkline chart */}
      <div className="h-12">
        {isLoading ? (
          <div className="flex items-center justify-center h-full">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : sparkData.length === 0 ? (
          <div className="text-xs text-muted-foreground flex items-center h-full">
            First snapshot computes next Monday.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={sparkData}>
              <Line
                type="monotone"
                dataKey="v"
                stroke={tokens.accent.violet}
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}
