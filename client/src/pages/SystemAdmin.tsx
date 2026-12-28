import { useState, useEffect } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/context/AuthContext";
import {
  useSystemAdminStats,
  usePlatformUsers,
  useDeleteUser,
  useAllBetaFeedback,
  useAdminWorkspaces,
  useChangeTier,
  useResetWorkspaceUsage,
  useWaitlistAdminList,
  useReadGaps,
  useCatalogHealth,
  type PlatformUser,
  type ReadGapRow,
} from "@/hooks/use-system-admin";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  LayoutDashboard,
  Users,
  MessageSquare,
  Package,
  ArrowLeft,
  Trash2,
  Search,
  Shield,
  Star,
  Building,
  RotateCcw,
  Mail,
  AlertCircle,
  Activity,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { tokens } from "@/lib/design-tokens";
import { BRAND_SLUG } from "@shared/brand";
import { TIER_NAMES } from "@shared/tiers";

type AdminTab = "overview" | "workspaces" | "users" | "feedback" | "packages" | "waitlist" | "read-gaps" | "catalog-health";

export default function SystemAdmin() {
  const [, setLocation] = useLocation();
  const { user, isLoading: authLoading } = useAuth();
  const [activeTab, setActiveTab] = useState<AdminTab>("overview");

  // Redirect non-admins
  useEffect(() => {
    if (!authLoading && (!user || !user.isSystemAdmin)) {
      setLocation("/dashboard");
    }
  }, [authLoading, user, setLocation]);

  if (authLoading || !user?.isSystemAdmin) {
    return (
      <div
        className="min-h-screen flex items-center justify-center"
        style={{ background: tokens.bg.canvas }}
      >
        <div role="status" aria-live="polite" style={{ color: tokens.fg.muted }}>
          Redirecting…
        </div>
      </div>
    );
  }

  const tabs: { id: AdminTab; label: string; icon: typeof LayoutDashboard }[] = [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "workspaces", label: "Workspaces", icon: Building },
    { id: "users", label: "Users", icon: Users },
    { id: "feedback", label: "Feedback", icon: MessageSquare },
    { id: "packages", label: "Packages", icon: Package },
    { id: "waitlist", label: "Waitlist", icon: Mail },
    { id: "read-gaps", label: "Read Gaps", icon: AlertCircle },
    { id: "catalog-health", label: "Catalog Health", icon: Activity },
  ];

  return (
    <div
      className="min-h-screen"
      style={{ background: tokens.bg.canvas, color: tokens.fg[1] }}
    >
      {/* Top bar */}
      <header
        className="h-14 flex items-center justify-between px-6"
        style={{ borderBottom: `1px solid ${tokens.border.default}` }}
      >
        <div className="flex items-center gap-3">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center font-bold text-sm"
            style={{
              background: `${tokens.accent.violet}33`,
              border: `1px solid ${tokens.accent.violet}33`,
              color: tokens.accent.violetLight,
            }}
          >
            V
          </div>
          <span className="text-sm font-semibold" style={{ color: tokens.fg[2] }}>
            System Admin
          </span>
        </div>
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setLocation("/dashboard")}
            style={{ color: tokens.fg[4] }}
          >
            <ArrowLeft size={14} className="mr-1" />
            Back to App
          </Button>
          <Avatar className="h-8 w-8">
            <AvatarFallback
              className="text-xs"
              style={{
                background: `${tokens.accent.violet}33`,
                color: tokens.accent.violetLight,
              }}
            >
              {user.fullName.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase()}
            </AvatarFallback>
          </Avatar>
        </div>
      </header>

      <div className="flex">
        {/* Sidebar */}
        <aside
          className="w-56 min-h-[calc(100vh-56px)] p-3"
          style={{
            background: tokens.bg.subtle,
            borderRight: `1px solid ${tokens.border.default}`,
          }}
        >
          <nav className="space-y-1">
            {tabs.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors"
                  style={{
                    background: isActive ? tokens.bg.elevated : "transparent",
                    color: isActive ? tokens.fg[1] : tokens.fg.muted,
                  }}
                >
                  <tab.icon size={16} />
                  {tab.label}
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Content */}
        <main className="flex-1 p-8 max-w-6xl">
          {activeTab === "overview" && <OverviewTab />}
          {activeTab === "workspaces" && <WorkspacesTab />}
          {activeTab === "users" && <UsersTab />}
          {activeTab === "feedback" && <FeedbackTab />}
          {activeTab === "packages" && <PackagesTab />}
          {activeTab === "waitlist" && <WaitlistTab />}
          {activeTab === "read-gaps" && <ReadGapsTab />}
          {activeTab === "catalog-health" && <CatalogHealthTab />}
        </main>
      </div>
    </div>
  );
}

// ============================================================================
// OVERVIEW TAB
// ============================================================================

function OverviewTab() {
  const { data: stats, isLoading } = useSystemAdminStats();

  if (isLoading) {
    return <TabSkeleton rows={3} />;
  }

  const cards = [
    {
      label: "Total Users",
      value: stats?.platformStats.totalUsers ?? 0,
      color: tokens.accent.cyan,
    },
    {
      label: "Active Users",
      value: stats?.platformStats.activeUsers ?? 0,
      color: tokens.status.success,
    },
    {
      label: "Workspaces",
      value: stats?.platformStats.totalWorkspaces ?? 0,
      color: tokens.accent.violetLight,
    },
  ];

  return (
    <div>
      <h2 className="text-xl font-bold mb-6" style={{ color: tokens.fg[1] }}>
        Platform Overview
      </h2>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        {cards.map((card) => (
          <div
            key={card.label}
            className="rounded-xl p-5"
            style={{
              background: tokens.bg.surface,
              border: `1px solid ${tokens.border.default}`,
            }}
          >
            <div className="text-3xl font-bold mb-1" style={{ color: card.color }}>
              {card.value}
            </div>
            <div
              className="text-xs uppercase tracking-wider"
              style={{ color: tokens.fg.muted }}
            >
              {card.label}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ============================================================================
// USERS TAB
// ============================================================================

function UsersTab() {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const deleteUser = useDeleteUser();

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  const { data: platformUsers, isLoading } = usePlatformUsers({
    status: statusFilter || undefined,
    search: debouncedSearch || undefined,
  });

  const handleDelete = (u: PlatformUser) => {
    deleteUser.mutate(u.id, {
      onSuccess: () => toast.success(`User ${u.email} has been deleted`),
      onError: (e) => toast.error(e.message),
    });
  };

  if (isLoading) return <TabSkeleton rows={4} />;

  return (
    <div>
      <h2 className="text-xl font-bold mb-6" style={{ color: tokens.fg[1] }}>
        Platform Users
      </h2>

      <div className="flex items-center gap-3 mb-6">
        <div className="relative flex-1 max-w-sm">
          <Search
            size={14}
            className="absolute left-3 top-1/2 -translate-y-1/2"
            style={{ color: tokens.fg.muted }}
          />
          <Input
            placeholder="Search by name or email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 text-sm"
            style={{
              background: tokens.bg.surface,
              border: `1px solid ${tokens.border.default}`,
              color: tokens.fg[1],
            }}
          />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger
            className="w-36 text-sm"
            style={{
              background: tokens.bg.surface,
              border: `1px solid ${tokens.border.default}`,
              color: tokens.fg[2],
            }}
          >
            <SelectValue placeholder="All statuses" />
          </SelectTrigger>
          <SelectContent
            style={{
              background: tokens.bg.elevated,
              border: `1px solid ${tokens.border.default}`,
            }}
          >
            <SelectItem value="all">All</SelectItem>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="pending">Pending</SelectItem>
            <SelectItem value="suspended">Suspended</SelectItem>
            <SelectItem value="deleted">Deleted</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {!platformUsers?.length ? (
        <EmptyState text="No users found." />
      ) : (
        <div
          className="rounded-xl overflow-hidden"
          style={{
            background: tokens.bg.surface,
            border: `1px solid ${tokens.border.default}`,
          }}
        >
          <table className="w-full text-sm">
            <thead>
              <tr
                className="text-left text-xs uppercase tracking-wider"
                style={{
                  borderBottom: `1px solid ${tokens.border.default}`,
                  color: tokens.fg.muted,
                }}
              >
                <th className="px-5 py-3">User</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Workspaces</th>
                <th className="px-5 py-3">Last Login</th>
                <th className="px-5 py-3">Joined</th>
                <th className="px-5 py-3"></th>
              </tr>
            </thead>
            <tbody>
              {platformUsers.map((u) => (
                <tr
                  key={u.id}
                  className="last:border-0 transition-colors"
                  style={{ borderBottom: `1px solid ${tokens.border.default}` }}
                >
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-2">
                      <div>
                        <div
                          className="font-medium flex items-center gap-1.5"
                          style={{ color: tokens.fg[1] }}
                        >
                          {u.fullName}
                          {u.isSystemAdmin && (
                            <Shield size={12} style={{ color: tokens.status.warning }} />
                          )}
                        </div>
                        <div className="text-xs" style={{ color: tokens.fg.muted }}>
                          {u.email}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-5 py-3">
                    <StatusBadge status={u.status} />
                  </td>
                  <td className="px-5 py-3" style={{ color: tokens.fg[4] }}>
                    {u.workspaceCount}
                  </td>
                  <td className="px-5 py-3 text-xs" style={{ color: tokens.fg.muted }}>
                    {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleDateString() : "Never"}
                  </td>
                  <td className="px-5 py-3 text-xs" style={{ color: tokens.fg.muted }}>
                    {new Date(u.createdAt).toLocaleDateString()}
                  </td>
                  <td className="px-5 py-3">
                    {u.status !== "deleted" && !u.isSystemAdmin && (
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Delete user account: ${u.email}`}
                            style={{ color: tokens.fg.muted }}
                          >
                            <Trash2 size={14} />
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent
                          style={{
                            background: tokens.bg.surface,
                            border: `1px solid ${tokens.border.default}`,
                          }}
                        >
                          <AlertDialogHeader>
                            <AlertDialogTitle style={{ color: tokens.fg[1] }}>
                              Delete user account?
                            </AlertDialogTitle>
                            <AlertDialogDescription style={{ color: tokens.fg[4] }}>
                              This soft-deletes the user. They can no longer log in. Their
                              content stays for audit history.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel
                              style={{
                                background: "transparent",
                                border: `1px solid ${tokens.border.default}`,
                                color: tokens.fg[4],
                              }}
                            >
                              Cancel
                            </AlertDialogCancel>
                            <AlertDialogAction
                              onClick={() => handleDelete(u)}
                              style={{
                                background: tokens.status.error,
                                color: tokens.fg[1],
                              }}
                            >
                              Delete User
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// FEEDBACK TAB
// ============================================================================

function FeedbackTab() {
  const { data: feedback, isLoading } = useAllBetaFeedback();

  if (isLoading) return <TabSkeleton rows={3} />;

  return (
    <div>
      <h2 className="text-xl font-bold mb-6" style={{ color: tokens.fg[1] }}>
        Beta Feedback
      </h2>

      {!feedback?.length ? (
        <EmptyState text="No feedback submitted yet." />
      ) : (
        <div className="space-y-3">
          {feedback.map((f) => (
            <div
              key={f.id}
              className="rounded-xl p-5"
              style={{
                background: tokens.bg.surface,
                border: `1px solid ${tokens.border.default}`,
              }}
            >
              <div className="flex items-start justify-between mb-2">
                <div>
                  <span className="font-medium" style={{ color: tokens.fg[1] }}>
                    {f.user?.fullName ?? "Unknown"}
                  </span>
                  {f.user?.email && (
                    <span className="text-sm ml-2" style={{ color: tokens.fg[4] }}>
                      {f.user.email}
                    </span>
                  )}
                  <span className="text-sm ml-2" style={{ color: tokens.fg.muted }}>
                    {f.workspace?.name ?? "-"}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={f.status} />
                  <span className="text-xs" style={{ color: tokens.fg.muted }}>
                    {new Date(f.createdAt).toLocaleDateString()}
                  </span>
                </div>
              </div>
              {f.rating && (
                <div className="flex items-center gap-0.5 mb-2">
                  {[1, 2, 3, 4, 5].map((s) => (
                    <Star
                      key={s}
                      size={14}
                      style={{
                        color:
                          s <= f.rating! ? tokens.status.warning : tokens.fg.muted,
                        fill: s <= f.rating! ? tokens.status.warning : "transparent",
                      }}
                    />
                  ))}
                </div>
              )}
              <p className="text-sm" style={{ color: tokens.fg[3] }}>
                {f.feedbackText}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// PACKAGES TAB (placeholder)
// ============================================================================

function PackagesTab() {
  return (
    <div>
      <h2 className="text-xl font-bold mb-6" style={{ color: tokens.fg[1] }}>
        Packages
      </h2>
      <div
        className="rounded-xl p-8 text-center"
        style={{
          background: tokens.bg.surface,
          border: `1px solid ${tokens.border.default}`,
        }}
      >
        <Package
          size={40}
          className="mx-auto mb-4"
          style={{ color: tokens.fg.muted }}
        />
        <p style={{ color: tokens.fg[4] }}>
          Coming soon. Package management will be available once billing tiers are
          configured.
        </p>
      </div>
    </div>
  );
}

// ============================================================================
// WORKSPACES TAB
// ============================================================================

function WorkspacesTab() {
  const { data: workspaces, isLoading } = useAdminWorkspaces();
  const changeTier = useChangeTier();
  const resetUsage = useResetWorkspaceUsage();

  const tierOptions = [
    { value: "free", label: TIER_NAMES.free, color: tokens.fg[4] },
    { value: "pro", label: TIER_NAMES.pro, color: tokens.accent.cyan },
    { value: "pro_plus", label: TIER_NAMES.pro_plus, color: tokens.accent.violetLight },
    { value: "enterprise", label: TIER_NAMES.enterprise, color: tokens.status.warning },
  ];

  const fmt = new Intl.NumberFormat();

  if (isLoading) {
    return <TabSkeleton rows={4} />;
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-lg font-medium" style={{ color: tokens.fg[1] }}>
          {workspaces?.length || 0} Workspaces
        </h2>
      </div>

      {/* Table Header */}
      <div
        className="grid grid-cols-12 gap-4 px-4 py-2 text-xs font-bold uppercase tracking-wider"
        style={{ color: tokens.fg.muted }}
      >
        <div className="col-span-3">Workspace</div>
        <div className="col-span-2">Owner</div>
        <div className="col-span-2">Tier</div>
        <div className="col-span-3">Token Usage</div>
        <div className="col-span-2 text-right">Actions</div>
      </div>

      {/* Workspace Rows */}
      {(workspaces || []).map((ws) => {
        const usagePct =
          ws.monthlyTokenBudget > 0
            ? Math.min(
                100,
                Math.round((ws.monthlyTokensUsed / ws.monthlyTokenBudget) * 100),
              )
            : 0;
        const tone =
          usagePct > 90
            ? tokens.status.error
            : usagePct > 70
              ? tokens.status.warning
              : tokens.status.success;

        return (
          <div
            key={ws.id}
            className="grid grid-cols-12 gap-4 items-center px-4 py-3 rounded-xl transition-colors"
            style={{
              background: tokens.bg.surface,
              border: `1px solid ${tokens.border.default}`,
            }}
          >
            {/* Name + Members */}
            <div className="col-span-3">
              <div className="text-sm font-medium" style={{ color: tokens.fg[1] }}>
                {ws.name}
              </div>
              <div className="text-xs" style={{ color: tokens.fg.muted }}>
                {ws.memberCount} member{ws.memberCount !== 1 ? "s" : ""}
                {ws.stripeSubscriptionStatus && (
                  <span data-testid={`admin-ws-stripe-${ws.id}`}> · Stripe: {ws.stripeSubscriptionStatus.replace("_", " ")}</span>
                )}
              </div>
            </div>

            {/* Owner */}
            <div className="col-span-2">
              <div className="text-xs truncate" style={{ color: tokens.fg[4] }}>
                {ws.ownerEmail || "-"}
              </div>
            </div>

            {/* Tier Selector */}
            <div className="col-span-2">
              <Select
                value={ws.subscriptionTier}
                onValueChange={(tier) => {
                  changeTier.mutate(
                    { workspaceId: ws.id, tier },
                    {
                      onSuccess: () => toast.success(`Tier changed to ${tier}`),
                      onError: () => toast.error("Failed to change tier"),
                    },
                  );
                }}
              >
                <SelectTrigger
                  aria-label={`Subscription tier for ${ws.name}`}
                  className="h-7 text-xs w-28"
                  style={{
                    background: "transparent",
                    border: `1px solid ${tokens.border.default}`,
                    color: tokens.fg[2],
                  }}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent
                  style={{
                    background: tokens.bg.elevated,
                    border: `1px solid ${tokens.border.default}`,
                  }}
                >
                  {tierOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      <span
                        className="text-xs font-medium"
                        style={{ color: opt.color }}
                      >
                        {opt.label}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Token Usage */}
            <div className="col-span-3">
              <div
                className="flex items-center justify-between text-xs mb-1"
                style={{ color: tokens.fg.muted }}
              >
                <span>
                  {fmt.format(ws.monthlyTokensUsed)} / {fmt.format(ws.monthlyTokenBudget)}
                </span>
                <span className="font-mono">{usagePct}%</span>
              </div>
              <div
                className="h-1.5 rounded-full overflow-hidden"
                style={{ background: tokens.bg.subtle }}
              >
                <div
                  className="h-full rounded-full transition-all"
                  style={{ width: `${usagePct}%`, background: tone }}
                />
              </div>
            </div>

            {/* Actions */}
            <div className="col-span-2 flex items-center justify-end gap-2">
              {(ws.locked || ws.isTrialing) && ws.subscriptionTier !== "free" && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs"
                  disabled={changeTier.isPending}
                  aria-label={`Convert trial for ${ws.name}`}
                  onClick={() => {
                    // Same tier: setWorkspaceTier marks the trial converted, which unlocks it or converts mid-trial.
                    changeTier.mutate(
                      { workspaceId: ws.id, tier: ws.subscriptionTier },
                      {
                        onSuccess: () =>
                          toast.success(
                            ws.locked ? `${ws.name} converted, workspace unlocked` : `${ws.name} trial converted`,
                          ),
                        onError: () => toast.error("Failed to convert the trial"),
                      },
                    );
                  }}
                >
                  Convert trial
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs gap-1"
                style={{ color: tokens.fg.muted }}
                onClick={() => {
                  resetUsage.mutate(ws.id, {
                    onSuccess: () => toast.success("Usage reset to 0"),
                    onError: () => toast.error("Failed to reset usage"),
                  });
                }}
              >
                <RotateCcw size={12} /> Reset
              </Button>
            </div>
          </div>
        );
      })}

      {(!workspaces || workspaces.length === 0) && (
        <div
          className="text-center py-12 text-sm"
          style={{ color: tokens.fg.muted }}
        >
          No workspaces found
        </div>
      )}
    </div>
  );
}

// ============================================================================
// WAITLIST TAB
// ============================================================================

function WaitlistTab() {
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [offset, setOffset] = useState(0);
  const LIMIT = 50;

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q), 250);
    return () => clearTimeout(t);
  }, [q]);

  const { data, isLoading } = useWaitlistAdminList({ q: debouncedQ, limit: LIMIT, offset });

  const handleExport = async () => {
    const token = localStorage.getItem("accessToken");
    const res = await fetch("/api/system-admin/waitlist/export.csv", {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      toast.error("Export failed");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${BRAND_SLUG}-waitlist-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (isLoading) return <TabSkeleton rows={5} />;

  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold" style={{ color: tokens.fg[1] }}>
          Waitlist · {total.toLocaleString()} signups
        </h2>
        <Button onClick={handleExport} variant="default" size="sm">
          Export CSV
        </Button>
      </div>
      <Input
        placeholder="Search emails…"
        value={q}
        onChange={(e) => { setQ(e.target.value); setOffset(0); }}
      />
      {rows.length === 0 ? (
        <div style={{ color: tokens.fg.muted }}>No waitlist signups yet.</div>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr style={{ color: tokens.fg.muted }}>
              <th className="text-left py-2">Email</th>
              <th className="text-left py-2">Source</th>
              <th className="text-left py-2">Referer</th>
              <th className="text-left py-2">Company</th>
              <th className="text-left py-2">Team size</th>
              <th className="text-left py-2">Work lives</th>
              <th className="text-left py-2">Signed up</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} style={{ borderTop: `1px solid ${tokens.border.default}` }}>
                <td className="py-2">{r.email}</td>
                <td className="py-2">{r.source}</td>
                <td className="py-2 max-w-[240px] truncate" title={r.referer ?? ""}>{r.referer ?? "-"}</td>
                <td className="py-2">{r.details?.company ?? "-"}</td>
                <td className="py-2">{r.details?.teamSize ?? "-"}</td>
                <td className="py-2 max-w-[240px] truncate" title={r.details?.workLives ?? ""}>{r.details?.workLives ?? "-"}</td>
                <td className="py-2">{new Date(r.createdAt).toLocaleDateString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {total > 0 && (
        <div className="flex items-center justify-between" style={{ color: tokens.fg.muted }}>
          <span>Showing {offset + 1} - {Math.min(offset + rows.length, total)} of {total}</span>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - LIMIT))}>Prev</Button>
            <Button size="sm" variant="ghost" disabled={offset + rows.length >= total} onClick={() => setOffset(offset + LIMIT)}>Next</Button>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// READ GAPS TAB
// ============================================================================

function ReadGapsTab() {
  const { data: gaps, isLoading } = useReadGaps();

  if (isLoading) return <TabSkeleton rows={4} />;

  const sorted = Array.from(gaps ?? []).sort(
    (a: ReadGapRow, b: ReadGapRow) =>
      b.demandCount - a.demandCount || b.occurrences - a.occurrences,
  );

  return (
    <div>
      <h2 className="text-xl font-bold mb-2" style={{ color: tokens.fg[1] }}>
        Read Gaps
      </h2>
      <p className="text-sm mb-6" style={{ color: tokens.fg.muted }}>
        Metrics Pace could not resolve, sorted by user demand then frequency.
      </p>

      {sorted.length === 0 ? (
        <EmptyState text="No read gaps recorded yet." />
      ) : (
        <div
          className="rounded-xl overflow-hidden"
          style={{
            background: tokens.bg.surface,
            border: `1px solid ${tokens.border.default}`,
          }}
        >
          <table className="w-full text-sm">
            <thead>
              <tr
                className="text-left text-xs uppercase tracking-wider"
                style={{
                  borderBottom: `1px solid ${tokens.border.default}`,
                  color: tokens.fg.muted,
                }}
              >
                <th className="px-5 py-3">Tool</th>
                <th className="px-5 py-3">Metric</th>
                <th className="px-5 py-3">Reason</th>
                <th className="px-5 py-3 text-right">Occurrences</th>
                <th className="px-5 py-3 text-right">Demand</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((gap: ReadGapRow) => (
                <tr
                  key={`${gap.tool}:${gap.targetKey}:${gap.reason}`}
                  className="last:border-0"
                  style={{ borderBottom: `1px solid ${tokens.border.default}` }}
                >
                  <td className="px-5 py-3 font-medium" style={{ color: tokens.fg[1] }}>
                    {gap.tool}
                  </td>
                  <td className="px-5 py-3" style={{ color: tokens.fg[2] }}>
                    {gap.targetKey}
                  </td>
                  <td className="px-5 py-3 text-xs" style={{ color: tokens.fg.muted }}>
                    {gap.reason}
                  </td>
                  <td className="px-5 py-3 text-right font-mono" style={{ color: tokens.fg[3] }}>
                    {gap.occurrences}
                  </td>
                  <td className="px-5 py-3 text-right font-mono" style={{ color: tokens.accent.violetLight }}>
                    {gap.demandCount}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// CATALOG HEALTH TAB
// ============================================================================

function CatalogHealthTab() {
  const { data: rows, isLoading } = useCatalogHealth();

  if (isLoading) return <TabSkeleton rows={4} />;

  return (
    <div>
      <h2 className="text-xl font-bold mb-2 text-(--ink-1)">Catalog Health</h2>
      <p className="caption mb-6">
        Catalog apps that need an operator, the longest standing first.
      </p>

      {!rows?.length ? (
        <p className="card caption p-8 text-center">
          Catalog apps that need a look land here with the reason and the day it began: a refused
          derive, two keys under one display name, a key that does not resolve. Nothing is flagged
          right now.
        </p>
      ) : (
        <div className="card tbl">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className="eyebrow px-5 py-3">App</th>
                <th className="eyebrow px-5 py-3">Issue</th>
                <th className="eyebrow px-5 py-3">Reason</th>
                <th className="eyebrow px-5 py-3 text-right">Since</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.catalogKey} className="border-t border-(--rule)">
                  <td className="px-5 py-3">
                    <span className="font-medium text-(--ink-1)">{row.displayName}</span>{" "}
                    <span className="mono text-(--ink-3)">{row.catalogKey}</span>
                  </td>
                  <td className="px-5 py-3">
                    <span className="stamp stamp-caution">{row.healthIssue.replace(/_/g, " ")}</span>
                  </td>
                  <td className="caption px-5 py-3">{row.healthReason}</td>
                  <td className="caption mono px-5 py-3 text-right whitespace-nowrap">
                    {row.healthSince ? new Date(row.healthSince).toLocaleDateString() : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// SHARED COMPONENTS
// ============================================================================

function StatusBadge({ status }: { status: string }) {
  const variants: Record<string, { color: string; bg: string; border: string }> = {
    pending: {
      color: tokens.status.warning,
      bg: `${tokens.status.warning}1A`,
      border: `${tokens.status.warning}33`,
    },
    approved: {
      color: tokens.status.success,
      bg: `${tokens.status.success}1A`,
      border: `${tokens.status.success}33`,
    },
    rejected: {
      color: tokens.status.error,
      bg: `${tokens.status.error}1A`,
      border: `${tokens.status.error}33`,
    },
    active: {
      color: tokens.status.success,
      bg: `${tokens.status.success}1A`,
      border: `${tokens.status.success}33`,
    },
    suspended: {
      color: tokens.status.warning,
      bg: `${tokens.status.warning}1A`,
      border: `${tokens.status.warning}33`,
    },
    deleted: {
      color: tokens.fg.muted,
      bg: `${tokens.fg.muted}1A`,
      border: `${tokens.fg.muted}33`,
    },
    new: {
      color: tokens.accent.cyan,
      bg: `${tokens.accent.cyan}1A`,
      border: `${tokens.accent.cyan}33`,
    },
    reviewed: {
      color: tokens.accent.violetLight,
      bg: `${tokens.accent.violet}1A`,
      border: `${tokens.accent.violet}33`,
    },
    responded: {
      color: tokens.status.success,
      bg: `${tokens.status.success}1A`,
      border: `${tokens.status.success}33`,
    },
    resolved: {
      color: tokens.fg.muted,
      bg: `${tokens.fg.muted}1A`,
      border: `${tokens.fg.muted}33`,
    },
  };

  const v = variants[status] ?? {
    color: tokens.fg.muted,
    bg: `${tokens.fg.muted}1A`,
    border: `${tokens.fg.muted}33`,
  };

  return (
    <span
      className={cn(
        "text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full",
      )}
      style={{
        color: v.color,
        background: v.bg,
        border: `1px solid ${v.border}`,
      }}
    >
      {status}
    </span>
  );
}

function TabSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3 py-4">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-16 w-full" />
      ))}
    </div>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <div
      className="rounded-xl p-8 text-center"
      style={{
        background: tokens.bg.surface,
        border: `1px solid ${tokens.border.default}`,
      }}
    >
      <p style={{ color: tokens.fg[4] }}>{text}</p>
    </div>
  );
}
