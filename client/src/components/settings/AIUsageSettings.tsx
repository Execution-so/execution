import { useState } from "react";
import { Brain, Loader2, Pencil, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ResponsiveContainer,
} from "recharts";
import { formatDistanceToNow } from "date-fns";
import { cn } from "@/lib/utils";
import { useAuth } from "@/context/AuthContext";
import {
  useAdminStats,
  useAIRequestLogs,
  useUpdateAIQuota,
  useResetAIUsage,
} from "@/hooks/use-api";
import { BillingSettings, useTokenBudget } from "@/edition";
import { tokens } from "@/lib/design-tokens";
import { useDensity } from "@/hooks/use-density";
import { PaceSays } from "@/components/pace/PaceSays";
import { SkeletonChart, SkeletonTableRow } from "@/components/ui/skeleton-screens";
import { settingsCopy } from "@/lib/copy/settings";

const fmt = new Intl.NumberFormat();

function ProgressBar({
  value,
  max,
  className,
}: {
  value: number;
  max: number;
  className?: string;
}) {
  const pct = max > 0 ? Math.min((value / max) * 100, 100) : 0;
  const color =
    pct > 80 ? "bg-(--drift)" : pct > 50 ? "bg-(--caution)" : "bg-(--steady)";

  return (
    <div
      className={cn("h-3 w-full rounded-full overflow-hidden", className)}
      style={{ background: tokens.bg.surface }}
    >
      <div
        className={cn("h-full rounded-full transition-all", color)}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export function AIUsageSettings({ workspaceId }: { workspaceId: string }) {
  const density = useDensity();
  const { currentWorkspace } = useAuth();
  const isOwner =
    currentWorkspace?.role === "owner" ||
    (currentWorkspace as any)?.workspaceRole === "owner";

  const { data: statsData, isLoading: statsLoading } =
    useAdminStats(workspaceId);
  const { data: requestsData, isLoading: requestsLoading } =
    useAIRequestLogs(workspaceId, { limit: 20 });
  const updateQuotaMutation = useUpdateAIQuota(workspaceId);
  const resetUsageMutation = useResetAIUsage(workspaceId);

  const [editQuotaOpen, setEditQuotaOpen] = useState(false);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [newQuota, setNewQuota] = useState("");

  // The edition's token budget is authoritative (workspace table). An edition
  // with no plans (the free one) has no budget: it shows this month's weighted
  // tokens on their own, with no limit, no bar and no quota to edit. The static
  // value decides, since the budget is also undefined while it loads.
  const hasBudget = BillingSettings !== null;
  const budget = useTokenBudget();
  const weightedTokens = budget?.used ?? statsData?.aiUsage?.totalWeightedTokens ?? 0;
  const quotaLimit = budget?.budget ?? 10000000;
  const usagePct = budget?.usagePercent ?? 0;

  // Use admin stats for Haiku/Sonnet breakdown only
  const aiUsage = statsData?.aiUsage;
  const haikuTokens = aiUsage?.haikuTokensUsed ?? 0;
  const sonnetTokens = aiUsage?.sonnetTokensUsed ?? 0;

  const modelChartData = [
    { name: "Pace Basic", tokens: haikuTokens, weighted: haikuTokens },
    {
      name: "Pace Advanced",
      tokens: sonnetTokens,
      weighted: sonnetTokens * 5,
    },
  ];

  const handleEditQuota = async () => {
    const val = parseInt(newQuota, 10);
    if (isNaN(val) || val < 0) return;
    await updateQuotaMutation.mutateAsync({ quotaLimit: val });
    setEditQuotaOpen(false);
    setNewQuota("");
  };

  const handleResetUsage = async () => {
    await resetUsageMutation.mutateAsync();
    setResetDialogOpen(false);
  };

  if (statsLoading) {
    return (
      <div className="max-w-5xl space-y-8">
        <PaceSays>{settingsCopy.cards.aiUsage.paceSays}</PaceSays>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <SkeletonChart />
          <SkeletonChart />
          <SkeletonChart />
        </div>
        <SkeletonChart />
        <div
          className="rounded-2xl"
          style={{
            background: tokens.bg.subtle,
            border: `1px solid ${tokens.border.default}`,
            padding: density.cardPad,
          }}
        >
          <SkeletonTableRow columns={6} />
          <SkeletonTableRow columns={6} />
          <SkeletonTableRow columns={6} />
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl space-y-8">
      {/* Pace nudge - sits above the quota gauge */}
      <PaceSays>{settingsCopy.cards.aiUsage.paceSays}</PaceSays>

      {/* Header */}
      <div>
        <h1
          className="text-2xl font-display font-medium flex items-center gap-2"
          style={{ color: tokens.fg[1] }}
        >
          <Brain size={20} className="text-primary" /> AI Usage
        </h1>
        <p className="text-sm mt-1" style={{ color: tokens.fg[4] }}>
          {hasBudget
            ? "Monitor Pace AI token consumption and manage your quota."
            : "Pace AI token use this month. No limit applies: the AI key is your own."}
        </p>
      </div>

      {/* Stats cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div
          className="rounded-2xl"
          style={{
            background: tokens.bg.subtle,
            border: `1px solid ${tokens.border.default}`,
            padding: density.cardPad,
          }}
        >
          <div
            className="text-xs uppercase tracking-wider mb-2"
            style={{ color: tokens.fg[4] }}
          >
            Weighted Tokens
          </div>
          <div
            className="text-2xl font-semibold"
            style={{ color: tokens.fg[1] }}
          >
            {fmt.format(weightedTokens)}
            {hasBudget && (
              <span
                className="text-sm font-normal"
                style={{ color: tokens.fg[4] }}
              >
                {" "}/ {fmt.format(quotaLimit)}
              </span>
            )}
          </div>
          {hasBudget && (
            <ProgressBar
              value={weightedTokens}
              max={quotaLimit}
              className="mt-3"
            />
          )}
          <div
            className="text-[11px] mt-1.5"
            style={{ color: tokens.fg[4] }}
          >
            {hasBudget ? `${usagePct.toFixed(1)}% of monthly quota used` : "This month"}
          </div>
        </div>

        <div
          className="rounded-2xl"
          style={{
            background: tokens.bg.subtle,
            border: `1px solid ${tokens.border.default}`,
            padding: density.cardPad,
          }}
        >
          <div
            className="text-xs uppercase tracking-wider mb-2"
            style={{ color: tokens.fg[4] }}
          >
            Pace Basic Tokens
          </div>
          <div
            className="text-2xl font-semibold"
            style={{ color: tokens.fg[1] }}
          >
            {fmt.format(haikuTokens)}
          </div>
          <div
            className="text-[11px] mt-1.5"
            style={{ color: tokens.fg[4] }}
          >
            1x cost multiplier
          </div>
        </div>

        <div
          className="rounded-2xl"
          style={{
            background: tokens.bg.subtle,
            border: `1px solid ${tokens.border.default}`,
            padding: density.cardPad,
          }}
        >
          <div
            className="text-xs uppercase tracking-wider mb-2"
            style={{ color: tokens.fg[4] }}
          >
            Pace Advanced Tokens
          </div>
          <div
            className="text-2xl font-semibold"
            style={{ color: tokens.fg[1] }}
          >
            {fmt.format(sonnetTokens)}
          </div>
          <div
            className="text-[11px] mt-1.5"
            style={{ color: tokens.fg[4] }}
          >
            5x cost multiplier
          </div>
        </div>
      </div>

      {/* Owner actions */}
      {isOwner && (
        <div className="flex items-center gap-3">
          {/* No budget, no quota to edit: nothing would enforce the number. */}
          {hasBudget && (
            <Button
              variant="outline"
              size="sm"
              className="hover:bg-muted gap-2"
              style={{
                borderColor: tokens.border.default,
                color: tokens.fg[3],
              }}
              onClick={() => {
                setNewQuota(String(quotaLimit));
                setEditQuotaOpen(true);
              }}
            >
              <Pencil size={14} /> Edit Quota
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            className="hover:bg-muted gap-2"
            style={{
              borderColor: tokens.border.default,
              color: tokens.fg[3],
            }}
            onClick={() => setResetDialogOpen(true)}
          >
            <RotateCcw size={14} /> Reset Usage
          </Button>
        </div>
      )}

      {/* Model distribution chart */}
      <div
        className="rounded-2xl"
        style={{
          background: tokens.bg.subtle,
          border: `1px solid ${tokens.border.default}`,
          padding: density.cardPad,
        }}
      >
        <h3
          className="text-sm font-medium mb-1"
          style={{ color: tokens.fg[1] }}
        >
          Token Distribution
        </h3>
        <p className="text-xs mb-4" style={{ color: tokens.fg[4] }}>
          Raw vs weighted token usage by tier.
        </p>
        <div className="h-48 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={modelChartData}>
              <CartesianGrid
                stroke={tokens.border.default}
                strokeDasharray="3 3"
              />
              <XAxis
                dataKey="name"
                stroke={tokens.fg[4]}
                tick={{ fill: tokens.fg[4], fontSize: 11 }}
                axisLine={{ stroke: tokens.border.default }}
              />
              <YAxis
                stroke={tokens.fg[4]}
                tick={{ fill: tokens.fg[4], fontSize: 11 }}
                axisLine={{ stroke: tokens.border.default }}
                tickFormatter={(v) => fmt.format(v)}
              />
              <Tooltip
                contentStyle={{
                  background: tokens.bg.surface,
                  border: `1px solid ${tokens.border.default}`,
                  borderRadius: 8,
                  color: tokens.fg[1],
                }}
                cursor={{ fill: "rgba(28,26,23,0.04)" }}
                formatter={(value: number) => fmt.format(value)}
              />
              <Bar
                dataKey="tokens"
                fill={tokens.accent.violet}
                radius={[4, 4, 0, 0]}
                barSize={40}
                name="Raw Tokens"
              />
              <Bar
                dataKey="weighted"
                fill={tokens.status.success}
                radius={[4, 4, 0, 0]}
                barSize={40}
                name="Weighted"
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Recent AI Requests table */}
      <div
        className="rounded-2xl overflow-hidden"
        style={{
          background: tokens.bg.subtle,
          border: `1px solid ${tokens.border.default}`,
        }}
      >
        <div
          className="px-6 py-4"
          style={{ borderBottom: `1px solid ${tokens.border.default}` }}
        >
          <h3
            className="text-sm font-medium"
            style={{ color: tokens.fg[1] }}
          >
            Recent AI Requests
          </h3>
          <p className="text-xs mt-0.5" style={{ color: tokens.fg[4] }}>
            Last 20 Pace interactions across your workspace.
          </p>
        </div>

        <div
          className="grid grid-cols-12 gap-3 px-6 py-2.5 text-[11px] font-semibold uppercase tracking-[0.16em]"
          style={{
            background: tokens.bg.surface,
            color: tokens.fg[4],
          }}
        >
          <div className="col-span-2">Date</div>
          <div className="col-span-2">User</div>
          <div className="col-span-2">Tier</div>
          <div className="col-span-2">Type</div>
          <div className="col-span-2 text-right">Tokens</div>
          <div className="col-span-2 text-right">Weighted</div>
        </div>

        <div
          className="divide-y"
          style={{ borderColor: tokens.border.default }}
        >
          {requestsLoading ? (
            <>
              <SkeletonTableRow columns={6} className="px-6" />
              <SkeletonTableRow columns={6} className="px-6" />
              <SkeletonTableRow columns={6} className="px-6" />
            </>
          ) : !requestsData?.logs?.length ? (
            <div
              className="flex items-center justify-center py-12"
              style={{ color: tokens.fg[4] }}
            >
              <p className="text-sm">No AI requests yet.</p>
            </div>
          ) : (
            requestsData.logs.map((entry) => (
              <div
                key={entry.id}
                className="grid grid-cols-12 gap-3 px-6 text-sm hover:bg-muted transition-colors"
                style={{
                  paddingTop: density.rowPadY,
                  paddingBottom: density.rowPadY,
                  color: tokens.fg[2],
                  borderColor: tokens.border.default,
                }}
              >
                <div
                  className="col-span-2 text-xs"
                  style={{ color: tokens.fg[4] }}
                >
                  {formatDistanceToNow(new Date(entry.createdAt), {
                    addSuffix: true,
                  })}
                </div>
                <div
                  className="col-span-2 text-xs truncate"
                  style={{ color: tokens.fg[3] }}
                >
                  {entry.user?.fullName || "Unknown"}
                </div>
                <div className="col-span-2">
                  <span
                    className={cn(
                      "inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium border",
                      entry.model === "claude-haiku" || entry.model === "interface"
                        ? "border-(--steady-rule) bg-(--steady-tint) text-(--steady)"
                        : "border-(--ed-accent-rule) bg-(--ed-accent-tint) text-primary",
                    )}
                  >
                    {entry.model === "claude-haiku" || entry.model === "interface" ? "Basic" : "Advanced"}
                  </span>
                </div>
                <div
                  className="col-span-2 text-xs capitalize"
                  style={{ color: tokens.fg[4] }}
                >
                  {entry.requestType || "chat"}
                </div>
                <div
                  className="col-span-2 text-xs text-right tabular-nums"
                  style={{ color: tokens.fg[3] }}
                >
                  {entry.totalTokens != null
                    ? fmt.format(entry.totalTokens)
                    : "-"}
                </div>
                <div
                  className="col-span-2 text-xs text-right tabular-nums"
                  style={{ color: tokens.fg[3] }}
                >
                  {entry.weightedTokens != null
                    ? fmt.format(entry.weightedTokens)
                    : "-"}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Edit Quota Dialog */}
      <Dialog open={editQuotaOpen} onOpenChange={setEditQuotaOpen}>
        <DialogContent
          style={{
            background: tokens.bg.surface,
            borderColor: tokens.border.default,
            color: tokens.fg[1],
          }}
        >
          <DialogHeader>
            <DialogTitle>Edit Monthly Quota</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label style={{ color: tokens.fg[3] }}>
                Weighted Token Quota
              </Label>
              <Input
                type="number"
                min={0}
                value={newQuota}
                onChange={(e) => setNewQuota(e.target.value)}
                style={{
                  background: tokens.bg.subtle,
                  borderColor: tokens.border.default,
                  color: tokens.fg[1],
                }}
                placeholder="100000"
              />
              <p className="text-xs" style={{ color: tokens.fg[4] }}>
                Current usage: {fmt.format(weightedTokens)} weighted tokens
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setEditQuotaOpen(false)}
              className="hover:bg-muted"
              style={{ color: tokens.fg[4] }}
            >
              Cancel
            </Button>
            <Button
              onClick={handleEditQuota}
              disabled={updateQuotaMutation.isPending || !newQuota}
              className="bg-primary hover:bg-primary/90"
              style={{ color: tokens.bg.canvas }}
            >
              {updateQuotaMutation.isPending ? (
                <Loader2 size={14} className="animate-spin mr-2" />
              ) : null}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reset Usage AlertDialog */}
      <AlertDialog open={resetDialogOpen} onOpenChange={setResetDialogOpen}>
        <AlertDialogContent
          style={{
            background: tokens.bg.surface,
            borderColor: tokens.border.default,
            color: tokens.fg[1],
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Reset AI Usage?</AlertDialogTitle>
            <AlertDialogDescription style={{ color: tokens.fg[4] }}>
              This will reset all token counters to zero for the current
              month. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              className="bg-transparent hover:bg-muted"
              style={{
                borderColor: tokens.border.default,
                color: tokens.fg[3],
              }}
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleResetUsage}
              className="bg-(--drift) hover:opacity-90"
              style={{ color: tokens.bg.canvas }}
              disabled={resetUsageMutation.isPending}
            >
              {resetUsageMutation.isPending ? (
                <Loader2 size={14} className="animate-spin mr-2" />
              ) : null}
              Reset Usage
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
