import posthog from "posthog-js";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  User,
  Building,
  CreditCard,
  Bell,
  Users,
  Lock,
  FileClock,
  Link as LinkIcon,
  Loader2,
  Brain,
  KeyRound,
  Settings2,
  AlertCircle,
  Trash2,
} from "lucide-react";
import { tokens } from "@/lib/design-tokens";
import { BRAND } from "@shared/brand";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { settingsCopy, TIMEZONE_OPTIONS } from "@/lib/copy/settings";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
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
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { Link as RouterLink, useSearch, useLocation } from "wouter";
import { TopbarSlot } from "@/components/shell/TopbarSlot";
import { useUserPrefs } from "@/hooks/use-user-prefs";
import { useSetUserPreference } from "@/hooks/use-user-preferences";
import {
  useDashboardPrefs,
  useUpdateDashboardPrefs,
} from "@/hooks/use-dashboard-prefs";
import { Switch as ToggleSwitch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { MonoTag } from "@/components/shared/Atoms";
import { usePaceEnabled, useUpdatePaceEnabled } from "@/hooks/use-pace-enabled";
import { useQueryClient } from "@tanstack/react-query";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AuditLogSettings, BillingSettings, PlanCard, SlackSettings } from "@/edition";
import { AIUsageSettings } from "@/components/settings/AIUsageSettings";
import { ModelKeySettings } from "@/components/settings/ModelKeySettings";
import { ApiKeysSettings } from "@/components/settings/ApiKeysSettings";
import { TeamMembersPanel } from "@/components/settings/TeamMembersPanel";
import { AgentMembersSection } from "@/components/settings/AgentMembersSection";
import { NotificationsPanel } from "@/components/settings/NotificationsPanel";
import { TeamsPanel } from "@/components/settings/TeamsPanel";
import { SecurityPanel } from "@/components/settings/SecurityPanel";
import { IntegrationsConnectionSummary } from "@/components/settings/IntegrationsConnectionSummary";
import { useAuth } from "@/context/AuthContext";
import { useWorkspaceMembers } from "@/hooks/use-api";

type SettingsSection =
  | "profile"
  | "general"
  | "team-members"
  | "teams"
  | "notifications"
  | "billing"
  | "integrations"
  | "security"
  | "audit-log"
  | "ai-usage"
  | "api-keys";

const VALID_SECTIONS: SettingsSection[] = [
  "profile", "general", "team-members", "teams", "notifications",
  "billing", "integrations", "security", "audit-log", "ai-usage", "api-keys",
];

// Below 768px (the kit's md breakpoint) Settings swaps the sidebar nav for a
// native <select>. Reads matchMedia directly (not window.innerWidth, unlike
// the shared useIsMobile hook) so it's driven by the media query the tests
// stub. Falls back to desktop when matchMedia isn't available at all (jsdom
// doesn't implement it, and most Settings tests never stub it).
function useIsPhoneNav(): boolean {
  const query = "(max-width: 767px)";
  const getMatches = () =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches
      : false;
  const [isPhone, setIsPhone] = useState(getMatches);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia(query);
    const onChange = () => setIsPhone(mql.matches);
    mql.addEventListener("change", onChange);
    setIsPhone(mql.matches);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return isPhone;
}

const DENSITY_OPTIONS = [
  { value: "compact" as const, label: settingsCopy.preferences.density.options.compact },
  { value: "comfortable" as const, label: settingsCopy.preferences.density.options.comfortable },
  { value: "spacious" as const, label: settingsCopy.preferences.density.options.spacious },
];

const ACCOUNT_ITEMS: Array<{ id: SettingsSection; label: string; icon: typeof User }> = [
  { id: "profile", label: settingsCopy.sections.profile, icon: User },
  { id: "notifications", label: settingsCopy.sections.notifications, icon: Bell },
  { id: "security", label: settingsCopy.sections.security, icon: Lock },
];

const WORKSPACE_ITEMS: Array<{ id: SettingsSection; label: string; icon: typeof User; adminOnly?: boolean }> = [
  { id: "general", label: settingsCopy.sections.general, icon: Settings2 },
  { id: "teams", label: settingsCopy.sections.teams, icon: Building },
  { id: "team-members", label: settingsCopy.sections.teamMembers, icon: Users, adminOnly: true },
  { id: "integrations", label: settingsCopy.sections.integrations, icon: LinkIcon, adminOnly: true },
  // Billing exists only where the edition ships a billing panel.
  ...(BillingSettings ? [{ id: "billing" as const, label: settingsCopy.sections.billing, icon: CreditCard, adminOnly: true }] : []),
  // The audit log exists only where the edition ships its view.
  ...(AuditLogSettings ? [{ id: "audit-log" as const, label: settingsCopy.sections.auditLog, icon: FileClock, adminOnly: true }] : []),
  { id: "ai-usage", label: settingsCopy.sections.aiUsage, icon: Brain, adminOnly: true },
  { id: "api-keys", label: settingsCopy.sections.apiKeys, icon: KeyRound, adminOnly: true },
];

export default function Settings() {
  const { user, currentWorkspace, accessToken, refreshUser, workspaces, setCurrentWorkspace } = useAuth();
  const workspaceId = currentWorkspace?.id ?? null;
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const { prefs, setPref: setUserPref, isPending: prefsPending } = useUserPrefs();
  const setFeaturePref = useSetUserPreference();
  const { dashboardDefault } = useDashboardPrefs();
  const updateDashboardPrefs = useUpdateDashboardPrefs();
  const [tourReplayError, setTourReplayError] = useState<string | null>(null);
  const [coachmarksReplayError, setCoachmarksReplayError] = useState<string | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const handleReplayTour = useCallback(async () => {
    setTourReplayError(null);
    try {
      await setUserPref("tourCompletedAt", null);
      setLocation("/dashboard");
    } catch (err) {
      setTourReplayError(err instanceof Error ? err.message : "Could not replay tour");
    }
  }, [setUserPref, setLocation]);

  const handleReplayCoachmarks = useCallback(async () => {
    setCoachmarksReplayError(null);
    try {
      await setUserPref("coachmarksSeen", {});
      posthog.capture("coachmark_replayed");
      toast.success("Surface coachmarks reset. They'll re-appear on your next visit.");
    } catch (err) {
      setCoachmarksReplayError(err instanceof Error ? err.message : "Could not replay coachmarks");
    }
  }, [setUserPref]);

  // Reset all dismissable hints (PaceSays nudges, since-last-visit strip,
  // C-2c roadmap right-click first-time tooltip, Pace's where we left off
  // card). Tour-completed is a separate
  // affordance via Replay tour, so we don't touch it here.
  const handleResetHints = useCallback(async () => {
    try {
      await Promise.all([
        setUserPref("notificationsNudgeDismissedAt", null),
        setUserPref("lastVisitDismissedAt", null),
        setFeaturePref.mutateAsync({ roadmapRightClickHintSeen: false, paceWhereWereWeOff: false }),
      ]);
      toast.success(settingsCopy.preferences.resetHintsToast);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not reset hints");
    }
  }, [setUserPref, setFeaturePref]);

  // Profile form state (identity fields only; workspace fields live below)
  const [profileFirstName, setProfileFirstName] = useState("");
  const [profileLastName, setProfileLastName] = useState("");
  const [profileJobTitle, setProfileJobTitle] = useState("");
  const [profileWorkspaceName, setProfileWorkspaceName] = useState("");
  const [profileAvatarUrl, setProfileAvatarUrl] = useState<string | null>(null);
  const [showAvatarPicker, setShowAvatarPicker] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileSavedAt, setProfileSavedAt] = useState<number | null>(null);
  const [profileSaveError, setProfileSaveError] = useState<string | null>(null);
  const [generalSaving, setGeneralSaving] = useState(false);
  const [generalSaveError, setGeneralSaveError] = useState<string | null>(null);
  // Snapshot of the identity fields as last loaded/saved: the Save button
  // in the profile TopbarSlot stays disabled until something differs from it.
  const [initialProfile, setInitialProfile] = useState({
    firstName: "",
    lastName: "",
    jobTitle: "",
    avatarUrl: null as string | null,
  });

  // Initialize profile form when user data loads
  useEffect(() => {
    if (user) {
      const parts = user.fullName.split(" ");
      const firstName = parts[0] || "";
      const lastName = parts.slice(1).join(" ") || "";
      const jobTitle = user.jobTitle || "";
      const avatarUrl = user.avatarUrl || null;
      setProfileFirstName(firstName);
      setProfileLastName(lastName);
      setProfileJobTitle(jobTitle);
      setProfileAvatarUrl(avatarUrl);
      setInitialProfile({ firstName, lastName, jobTitle, avatarUrl });
    }
  }, [user?.id]);

  useEffect(() => {
    if (currentWorkspace) {
      setProfileWorkspaceName(currentWorkspace.name || "");
    }
  }, [currentWorkspace?.id]);

  const profileDirty =
    profileFirstName !== initialProfile.firstName ||
    profileLastName !== initialProfile.lastName ||
    profileJobTitle !== initialProfile.jobTitle ||
    profileAvatarUrl !== initialProfile.avatarUrl;

  const handleSaveProfile = async () => {
    if (!accessToken) return;
    setProfileSaving(true);
    setProfileSaveError(null);
    try {
      const fullName = `${profileFirstName} ${profileLastName}`.trim();
      if (fullName.length < 2) {
        setProfileSaveError("Name must be at least 2 characters");
        return;
      }

      const userRes = await fetch("/api/auth/me", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          fullName,
          jobTitle: profileJobTitle || null,
          avatarUrl: profileAvatarUrl,
        }),
      });

      if (!userRes.ok) {
        const data = await userRes.json();
        throw new Error(data.error || "Failed to update profile");
      }

      setInitialProfile({
        firstName: profileFirstName,
        lastName: profileLastName,
        jobTitle: profileJobTitle,
        avatarUrl: profileAvatarUrl,
      });
      setProfileSavedAt(Date.now());
      setTimeout(() => setProfileSavedAt(null), 3000);
      // Refresh the cached user so the sidebar/topbar identity picks up the
      // change immediately (replaces the old full window.location.reload(),
      // which would have wiped the "Saved." indicator before it could show).
      await refreshUser?.();
    } catch (err: any) {
      setProfileSaveError(err.message || "Failed to save");
    } finally {
      setProfileSaving(false);
    }
  };

  // General (workspace) save, split out of the old combined handler now
  // that identity fields live on their own Profile section/Save button.
  const handleSaveGeneral = async () => {
    if (!accessToken || !currentWorkspace) return;
    setGeneralSaving(true);
    setGeneralSaveError(null);
    try {
      if (profileWorkspaceName !== currentWorkspace.name) {
        const wsRes = await fetch(`/api/workspaces/${currentWorkspace.id}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ name: profileWorkspaceName }),
        });
        if (!wsRes.ok) {
          const data = await wsRes.json();
          throw new Error(data.error || "Failed to update workspace");
        }
      }
      toast.success("Workspace updated.");
    } catch (err: any) {
      setGeneralSaveError(err.message || "Failed to save");
    } finally {
      setGeneralSaving(false);
    }
  };

  // Real workspace members from the API (used for RBAC).
  const { data: membersData } = useWorkspaceMembers(workspaceId);

  // activeSection is derived straight from the URL's ?section= query param
  // (via wouter's useSearch, so it tracks Link navigation and the mobile
  // <select> alike) rather than duplicated into its own state synced by an
  // effect: one source of truth, correct on the very first render.
  const searchString = useSearch();
  const activeSection = useMemo<SettingsSection>(() => {
    const s = new URLSearchParams(searchString).get("section");
    return VALID_SECTIONS.includes(s as SettingsSection) ? (s as SettingsSection) : "general";
  }, [searchString]);
  const isPhoneNav = useIsPhoneNav();

  // A link that names its workspace (Stripe's return to Billing, in-app
  // Stripe D18) opens in that workspace when this user is a member of it, so
  // switching workspaces in another tab during checkout cannot send it to the wrong one.
  // Applied once per link: a switch the user makes afterwards on this page is not undone.
  const linkedWorkspaceId = useMemo(() => new URLSearchParams(searchString).get("workspace"), [searchString]);
  const appliedLink = useRef<string | null>(null);
  useEffect(() => {
    if (!linkedWorkspaceId || appliedLink.current === linkedWorkspaceId) return;
    const linked = workspaces?.find((w) => w.id === linkedWorkspaceId);
    if (!linked) return;
    appliedLink.current = linkedWorkspaceId;
    if (linked.id !== currentWorkspace?.id) setCurrentWorkspace(linked);
  }, [linkedWorkspaceId, currentWorkspace?.id, workspaces, setCurrentWorkspace]);

  // Derive members list from API data (moved up for RBAC check)
  const members = membersData?.members ?? [];

  // RBAC: get current user's role from workspace members (most reliable source)
  const currentMember = members.find((m: any) => m.userId === user?.id);
  const workspaceRole = currentMember?.role || currentWorkspace?.role || "viewer";
  const isAdmin = workspaceRole === "owner" || workspaceRole === "admin";

  // Derive user profile fields
  const userFullName = user?.fullName ?? "";
  const userNameParts = userFullName.split(" ");
  const userFirstName = userNameParts[0] || "";
  const userLastName = userNameParts.slice(1).join(" ") || "";
  const userEmail = user?.email ?? "";
  const userInitials = userNameParts
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2) || "U";

  // Pre-made avatar options using DiceBear Shapes API. Colours are the kit's
  // 5-value URL palette (violet, error, warning, success, muted) - these are
  // DiceBear query-string parameters, not CSS, so the colour guard's ALLOW
  // entry for this file exempts them by comment rather than by class name.
  const avatarOptions = Array.from({ length: 30 }, (_, i) =>
    `https://api.dicebear.com/9.x/shapes/svg?seed=avatar${i}&backgroundColor=F5F3EF&shape1Color=5B2AC4,A93F26,7F5A12,2F6B4F,6D665F&shape2Color=5B2AC4,A93F26,7F5A12,2F6B4F,6D665F&shape3Color=5B2AC4,A93F26,7F5A12,2F6B4F,6D665F`
  );

  const renderProfile = () => (
    <div style={{ maxWidth: 760 }}>
      {/* Save lives in the topbar, not the page body: disabled until an
          identity field actually differs from what was loaded/last saved. */}
      <TopbarSlot>
        <div className="flex items-center justify-end gap-3 w-full">
          {profileSavedAt && (
            <span className="caption" role="status" aria-live="polite">Saved.</span>
          )}
          <button
            type="button"
            className="btn btn-ink btn-sm"
            disabled={!profileDirty || profileSaving}
            aria-busy={profileSaving}
            onClick={handleSaveProfile}
            data-testid="settings-save-profile"
          >
            {isPhoneNav ? "Save" : "Save changes"}
          </button>
        </div>
      </TopbarSlot>

      {/* Page heading */}
      <div className="eyebrow">WORKSPACE · {currentWorkspace?.name ?? ""}</div>
      <div style={{ marginTop: 6, marginBottom: 20 }}>
        <h1>{settingsCopy.profileTitle}</h1>
        <p className="text-(--ink-2)" style={{ marginTop: 5 }}>{settingsCopy.profileLead}</p>
      </div>

      {profileSaveError && (
        <div className="alert-drift" role="alert" style={{ marginBottom: 16 }}>
          {profileSaveError}
        </div>
      )}

      {/* Avatar row */}
      <div className="flex items-center gap-4 mb-5">
        <Avatar
          className="border-2"
          style={{
            width: 64,
            height: 64,
            borderColor: tokens.border.default,
            boxShadow: `0 0 0 4px ${tokens.accent.violet}14`,
          }}
        >
          <AvatarImage src={profileAvatarUrl ?? undefined} alt={userFullName || "Your avatar"} />
          <AvatarFallback>{userInitials}</AvatarFallback>
        </Avatar>
        <div>
          <button
            type="button"
            onClick={() => setShowAvatarPicker(!showAvatarPicker)}
            className="btn btn-line btn-sm"
          >
            {showAvatarPicker ? "Close" : "Change avatar"}
          </button>
          <div
            style={{
              font: `400 11.5px/1.4 ${tokens.font.sans}`,
              color: tokens.fg[4],
              marginTop: 6,
            }}
          >
            {settingsCopy.cards.profile.avatarHelp}
          </div>
        </div>
      </div>

      {showAvatarPicker && (
        <div
          style={{
            marginBottom: 16,
            padding: 16,
            background: tokens.bg.subtle,
            borderRadius: 10,
            border: `1px solid ${tokens.border.subtle}`,
          }}
        >
          <div className="grid grid-cols-10 gap-2">
            {avatarOptions.map((url, i) => (
              <button
                key={i}
                onClick={() => {
                  setProfileAvatarUrl(url);
                  setShowAvatarPicker(false);
                }}
                className={cn(
                  "w-10 h-10 rounded-full overflow-hidden border-2 transition-all hover:scale-110",
                  profileAvatarUrl === url
                    ? "border-primary ring-2 ring-primary/30"
                    : "border-border",
                )}
              >
                <img src={url} alt={`Avatar ${i + 1}`} className="w-full h-full" />
              </button>
            ))}
          </div>
          {profileAvatarUrl && (
            <button
              onClick={() => {
                setProfileAvatarUrl(null);
                setShowAvatarPicker(false);
              }}
              className="mt-2 text-xs text-muted-foreground hover:text-foreground"
            >
              Remove avatar (use initials)
            </button>
          )}
        </div>
      )}

      {/* Identity fields: kit form vocabulary (.field/.label/.input) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3" style={{ marginBottom: 14 }}>
        <div className="field">
          <label className="label" htmlFor="profile-first-name">First name</label>
          <input
            id="profile-first-name"
            className="input"
            value={profileFirstName}
            onChange={(e) => setProfileFirstName(e.target.value)}
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="profile-last-name">Last name</label>
          <input
            id="profile-last-name"
            className="input"
            value={profileLastName}
            onChange={(e) => setProfileLastName(e.target.value)}
          />
        </div>
      </div>

      <div className="field" style={{ marginBottom: 14 }}>
        <label className="label" htmlFor="profile-job-title">Job title</label>
        <input
          id="profile-job-title"
          className="input"
          value={profileJobTitle}
          onChange={(e) => setProfileJobTitle(e.target.value)}
          placeholder="Product Manager, Engineering Lead... (optional)"
        />
      </div>

      <div className="field" style={{ marginBottom: 20 }}>
        <label className="label" htmlFor="profile-email">
          Email <Lock size={11} aria-hidden style={{ display: "inline", verticalAlign: "-1px", marginLeft: 4 }} />
        </label>
        <input id="profile-email" className="input" value={userEmail} disabled />
        <p className="caption" style={{ marginTop: 6 }}>{settingsCopy.cards.profile.ssoNote}</p>
      </div>

      {/* Density: personal display preference, moved off the workspace page */}
      <div className="field">
        <label className="label" id="density-label">{settingsCopy.preferences.density.label}</label>
        <div className="seg" role="group" aria-labelledby="density-label" style={{ width: "fit-content" }}>
          {DENSITY_OPTIONS.map((opt) => {
            const selected = (prefs.density ?? "comfortable") === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                className={cn(selected && "sel")}
                aria-pressed={selected}
                onClick={async () => {
                  try {
                    await setUserPref("density", opt.value);
                    posthog.capture("settings:density_changed", { value: opt.value });
                  } catch {
                    /* sonner toast already surfaced from the hook */
                  }
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        <p className="caption" style={{ marginTop: 6 }}>{settingsCopy.preferences.density.help}</p>
      </div>
    </div>
  );

  const renderGeneral = () => (
    <div style={{ maxWidth: 760 }}>
      {/* Page heading */}
      <div className="eyebrow">WORKSPACE · {currentWorkspace?.name ?? ""}</div>
      <h1 style={{ marginTop: 6, marginBottom: 20 }}>{settingsCopy.generalHeadline}</h1>

      {/* Workspace fields, flat under the headline (G2: no card for the page's own content). */}
      <div className="setrow">
        <div>
          <label className="label" htmlFor="workspace-name">Workspace name</label>
          <p className="caption" style={{ marginTop: 4 }}>Shown across Pace, plans, and check-ins.</p>
        </div>
        <input
          id="workspace-name"
          className="input"
          value={profileWorkspaceName}
          onChange={(e) => setProfileWorkspaceName(e.target.value)}
          disabled={!isAdmin}
        />
      </div>

      {/* Pace enable/disable toggle (workspace-level, owner/admin only) */}
      <PaceToggleRow workspaceRole={workspaceRole} />

      <div className="setrow">
        <div className="label" style={{ textTransform: "none", letterSpacing: 0 }}>Your role</div>
        <span className={cn("stamp", (workspaceRole === "owner" || workspaceRole === "admin") ? "stamp-accent" : "stamp-quiet")}>
          {workspaceRole.charAt(0).toUpperCase() + workspaceRole.slice(1)}
        </span>
      </div>

      {isAdmin && (
        <div style={{ marginTop: 18 }}>
          {generalSaveError && (
            <div className="alert-drift" role="alert" style={{ marginBottom: 10 }}>
              {generalSaveError}
            </div>
          )}
          <div className="flex justify-end">
            <button
              type="button"
              className="btn btn-ink btn-sm"
              onClick={handleSaveGeneral}
              disabled={generalSaving}
              aria-busy={generalSaving}
              data-testid="settings-save-general"
            >
              {generalSaving ? "Saving…" : "Save changes"}
            </button>
          </div>
        </div>
      )}

      {/* Card 3: Preferences */}
      <SettingsCard
        icon={<Settings2 size={14} />}
        title={settingsCopy.cards.preferences.title}
        data-testid="settings-card-preferences"
      >
        {/* Theme - read-only */}
        <PreferenceRow
          label={settingsCopy.preferences.theme.label}
          help={settingsCopy.preferences.theme.note}
        >
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "5px 11px",
              borderRadius: 7,
              background: tokens.bg.subtle,
              border: `1px solid ${tokens.border.default}`,
              font: `500 12px/1 ${tokens.font.sans}`,
              color: tokens.fg[3],
            }}
            data-testid="pref-theme-readonly"
          >
            {settingsCopy.preferences.theme.value}
          </span>
        </PreferenceRow>

        {/* Default view */}
        <PreferenceRow
          label={settingsCopy.preferences.defaultView.label}
          help={settingsCopy.preferences.defaultView.help}
        >
          <Select
            value={dashboardDefault ?? "strategy"}
            disabled={updateDashboardPrefs.isPending}
            onValueChange={(val) => {
              updateDashboardPrefs.mutate({
                dashboardDefault: val as "strategy" | "team",
              });
              posthog.capture("settings:default_view_changed", { value: val });
            }}
          >
            <SelectTrigger
              className="h-8 w-[200px] text-xs"
              style={{
                background: tokens.bg.subtle,
                border: `1px solid ${tokens.border.default}`,
                color: tokens.fg[3],
              }}
              aria-label={settingsCopy.preferences.defaultView.label}
              aria-busy={updateDashboardPrefs.isPending}
              data-testid="pref-default-view-trigger"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent style={{ background: tokens.bg.surface, borderColor: tokens.border.default, color: tokens.fg[2] }}>
              <SelectItem value="strategy">
                {settingsCopy.preferences.defaultView.options.strategy}
              </SelectItem>
              <SelectItem value="team">
                {settingsCopy.preferences.defaultView.options.team}
              </SelectItem>
            </SelectContent>
          </Select>
        </PreferenceRow>

        {/* Time zone */}
        <PreferenceRow
          label={settingsCopy.preferences.timezone.label}
          help={settingsCopy.preferences.timezone.help}
        >
          <Select
            value={prefs.timezone ?? "UTC"}
            onValueChange={async (val) => {
              try {
                await setUserPref("timezone", val);
                posthog.capture("settings:timezone_changed", { value: val });
              } catch {
                /* hook handles toast */
              }
            }}
          >
            <SelectTrigger
              className="h-8 w-[220px] text-xs"
              style={{
                background: tokens.bg.subtle,
                border: `1px solid ${tokens.border.default}`,
                color: tokens.fg[3],
              }}
              aria-label={settingsCopy.preferences.timezone.label}
              data-testid="pref-timezone-trigger"
            >
              <SelectValue placeholder={settingsCopy.preferences.timezone.placeholder} />
            </SelectTrigger>
            <SelectContent className="max-h-72" style={{ background: tokens.bg.surface, borderColor: tokens.border.default, color: tokens.fg[2] }}>
              {TIMEZONE_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </PreferenceRow>

        {/* Replay product tour */}
        <PreferenceRow
          label={settingsCopy.preferences.replayTour}
          help={settingsCopy.preferences.replayTourSubtitle}
        >
          <Button
            variant="outline"
            size="sm"
            onClick={handleReplayTour}
            disabled={prefsPending}
            className="h-8 text-xs"
            data-testid="pref-replay-tour"
          >
            {prefsPending ? (
              <>
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                Replaying…
              </>
            ) : (
              "Replay tour"
            )}
          </Button>
        </PreferenceRow>

        {/* Replay surface coachmarks */}
        <PreferenceRow
          label="Replay surface coachmarks"
          help="Reset the per-page coachmarks so they re-appear on your next visit."
        >
          <Button
            variant="outline"
            size="sm"
            type="button"
            data-testid="replay-coachmarks-button"
            onClick={handleReplayCoachmarks}
            disabled={prefsPending}
            className="h-8 text-xs"
          >
            Replay surface coachmarks
          </Button>
        </PreferenceRow>
        {coachmarksReplayError && (
          <p className="text-sm text-(--drift)" role="alert">{coachmarksReplayError}</p>
        )}

        {/* Reset dismissed hints */}
        <PreferenceRow
          label={settingsCopy.preferences.resetHints}
          help={settingsCopy.preferences.resetHintsSubtitle}
        >
          <Button
            variant="outline"
            size="sm"
            onClick={handleResetHints}
            disabled={setFeaturePref.isPending || prefsPending}
            className="h-8 text-xs"
            data-testid="pref-reset-hints"
          >
            {setFeaturePref.isPending ? (
              <>
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                Resetting…
              </>
            ) : (
              settingsCopy.preferences.resetHintsButton
            )}
          </Button>
        </PreferenceRow>

        {tourReplayError && (
          <p
            style={{
              marginTop: 10,
              font: `400 12px/1.4 ${tokens.font.sans}`,
              color: tokens.status.errorLight,
            }}
          >
            {tourReplayError}
          </p>
        )}
      </SettingsCard>

      {/* Card 4: Danger zone */}
      <SettingsCard
        icon={<AlertCircle size={14} />}
        title={settingsCopy.cards.danger.deleteTitle}
        accent="danger"
        data-testid="settings-card-danger"
      >
        <div className="setrow">
          <p className="text-(--ink-2)">{settingsCopy.cards.danger.deleteSubtitle}</p>
          <button
            type="button"
            onClick={() => setShowDeleteConfirm(true)}
            data-testid="settings-delete-account"
            className="btn btn-line btn-sm text-(--drift)"
          >
            <Trash2 size={12} aria-hidden />
            {settingsCopy.cards.danger.deleteCta}
          </button>
        </div>
      </SettingsCard>

      <AlertDialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <AlertDialogContent style={{ background: tokens.bg.surface, borderColor: tokens.border.default, color: tokens.fg[1] }}>
          <AlertDialogHeader>
            <AlertDialogTitle>{settingsCopy.cards.danger.confirmTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {settingsCopy.cards.danger.confirmDescription}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              {settingsCopy.cards.danger.confirmCancel}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                // Stub: deletion is not wired. Show coming-soon toast.
                toast.info(settingsCopy.cards.danger.comingSoon);
                setShowDeleteConfirm(false);
              }}
              className="bg-(--drift) hover:opacity-90"
              data-testid="settings-delete-confirm"
            >
              {settingsCopy.cards.danger.confirmConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );

  const renderTeamMembers = () =>
    workspaceId ? (
      <>
        <TeamMembersPanel workspaceId={workspaceId} isAdmin={isAdmin} />
        {/* Owners and admins only: the agents routes answer anyone else 403. */}
        {isAdmin && <AgentMembersSection workspaceId={workspaceId} />}
      </>
    ) : null;

  const renderTeams = () =>
    workspaceId ? (
      <TeamsPanel workspaceId={workspaceId} isAdmin={isAdmin} maxTeams={currentWorkspace?.maxTeams} />
    ) : null;

  const renderNotifications = () => <NotificationsPanel />;

  const renderBilling = () =>
    BillingSettings ? (
      <div style={{ maxWidth: 760 }}>
        <BillingSettings />
      </div>
    ) : (
      renderGeneral()
    );

  const renderIntegrations = () => (
    <div style={{ maxWidth: 760 }}>
      <div className="eyebrow">WORKSPACE · {currentWorkspace?.name ?? ""}</div>
      <h1 style={{ marginTop: 6, marginBottom: 20 }}>{settingsCopy.sections.integrations}</h1>
      {workspaceId && <IntegrationsConnectionSummary workspaceId={workspaceId} />}
      {workspaceId && <SlackSettings workspaceId={workspaceId} />}
    </div>
  );

  const renderSecurity = () => <SecurityPanel />;

  const renderContent = () => {
    switch (activeSection) {
      case "profile":
        return renderProfile();
      case "general":
        return renderGeneral();
      case "team-members":
        return isAdmin ? renderTeamMembers() : renderGeneral();
      case "teams":
        return renderTeams();
      case "notifications":
        return renderNotifications();
      case "billing":
        return isAdmin ? renderBilling() : renderGeneral();
      case "integrations":
        return isAdmin ? renderIntegrations() : renderGeneral();
      case "security":
        return renderSecurity();
      case "audit-log":
        return isAdmin && workspaceId && AuditLogSettings ? (
          <div style={{ maxWidth: 960 }}>
            <SettingsCard
              icon={<FileClock size={14} />}
              title={settingsCopy.sections.auditLog}
              description="Workspace activity history. Filter by action type and user."
            >
              <AuditLogSettings workspaceId={workspaceId} />
            </SettingsCard>
          </div>
        ) : (
          renderGeneral()
        );
      case "ai-usage":
        return isAdmin && workspaceId ? (
          <div style={{ maxWidth: 960 }}>
            <SettingsCard
              icon={<Brain size={14} />}
              title={settingsCopy.sections.aiUsage}
              description="Token usage, model distribution, and recent AI requests."
            >
              <AIUsageSettings workspaceId={workspaceId} />
            </SettingsCard>
            <SettingsCard
              icon={<KeyRound size={14} />}
              title="Bring your own API key"
              description={
                BillingSettings
                  ? `Run this workspace on your own provider account instead of your ${BRAND.name} token budget.`
                  : "A key for this workspace only, used instead of the server's own."
              }
            >
              <ModelKeySettings workspaceId={workspaceId} />
            </SettingsCard>
          </div>
        ) : (
          renderGeneral()
        );
      case "api-keys":
        return isAdmin && workspaceId ? (
          <div style={{ maxWidth: 760 }}>
            <SettingsCard
              icon={<KeyRound size={14} />}
              title={settingsCopy.sections.apiKeys}
              description={`Issue and revoke API keys for the ${BRAND.name} control plane.`}
            >
              <ApiKeysSettings workspaceId={workspaceId} />
            </SettingsCard>
          </div>
        ) : (
          renderGeneral()
        );
      default:
        return null;
    }
  };

  // Admin-only entries are omitted from both nav variants when the user
  // isn't an admin, so neither the sidebar nor the phone <select> renders
  // unreachable rows.
  const visibleAccountItems = ACCOUNT_ITEMS;
  const visibleWorkspaceItems = WORKSPACE_ITEMS.filter((it) => !it.adminOnly || isAdmin);

  const goToSection = (id: SettingsSection) => setLocation(`/settings?section=${id}`);

  return (
    <>
      <div
        className="flex h-[calc(100vh-2rem)] -m-4 md:-m-8 overflow-hidden flex-col md:flex-row"
        style={{ background: tokens.bg.canvas }}
      >
        {isPhoneNav ? (
          /* Phone section picker (<768px) */
          <div
            className="border-b"
            style={{
              borderColor: tokens.border.subtle,
              background: tokens.bg.surface,
              padding: "12px 16px",
            }}
          >
            <label className="label" htmlFor="settings-section">Section</label>
            <select
              id="settings-section"
              className="input"
              data-testid="settings-mobile-section-select"
              value={activeSection}
              onChange={(e) => goToSection(e.target.value as SettingsSection)}
              style={{ marginTop: 6 }}
            >
              <optgroup label="ACCOUNT">
                {visibleAccountItems.map((item) => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </optgroup>
              <optgroup label="WORKSPACE">
                {visibleWorkspaceItems.map((item) => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </optgroup>
            </select>
          </div>
        ) : (
          /* Desktop sidebar (>=768px) */
          <aside
            style={{
              width: 220,
              flexShrink: 0,
              borderRight: `1px solid ${tokens.border.subtle}`,
              padding: "24px 14px",
              background: tokens.bg.canvas,
            }}
          >
            <nav aria-label="Settings sections" style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <div className="sidegroup">ACCOUNT</div>
              {visibleAccountItems.map((item) => (
                <SettingsNavLink key={item.id} id={item.id} label={item.label} Icon={item.icon} active={activeSection === item.id} />
              ))}
              <div className="sidegroup">WORKSPACE</div>
              {visibleWorkspaceItems.map((item) => (
                <SettingsNavLink key={item.id} id={item.id} label={item.label} Icon={item.icon} active={activeSection === item.id} />
              ))}
            </nav>
            <PlanCard tier={currentWorkspace?.subscriptionTier} />
          </aside>
        )}

        {/* Content */}
        <div
          className="flex-1 overflow-y-auto"
          style={{ background: tokens.bg.canvas }}
        >
          <div
            className="mx-auto"
            style={{
              maxWidth: 1024,
              padding: "28px 32px 32px",
            }}
          >
            {renderContent()}
          </div>
        </div>
      </div>
    </>
  );
}

/** One entry in the Settings sub-nav (ACCOUNT / WORKSPACE groups). */
function SettingsNavLink({
  id,
  label,
  Icon,
  active,
}: {
  id: SettingsSection;
  label: string;
  Icon: typeof User;
  active: boolean;
}) {
  const href = `/settings?section=${id}`;
  return (
    <RouterLink href={href} asChild>
      <a
        href={href}
        data-testid={`settings-nav-${id}`}
        className={cn("navitem", active && "on")}
        aria-current={active ? "page" : undefined}
      >
        <Icon size={15} className="ni" aria-hidden="true" />
        {label}
      </a>
    </RouterLink>
  );
}

// ============================================================================
// PREFERENCE ROW (used inside Preferences card)
// ============================================================================

/**
 * Workspace-level Pace toggle row. Lives inside the Workspace card.
 *
 * Spec (per Phase C-1 plan §Task 7.2):
 * - Title: 14px Inter (per DESIGN.md type role table - 13px isn't documented).
 * - Helper copy in user language, not engineer language.
 * - Disabled state surfaces a mono confirmation pill (`MonoTag`) below the row,
 *   announced by SRs via `role="status"` + `aria-live="polite"`.
 * - Touch target: full row wrapped in `<label>` so a tap anywhere in the row
 *   flips the Switch (44px+ minimum). The shadcn Switch alone is ~24×44.
 * - Non-admins (editor / viewer) see the Switch disabled with a Tooltip.
 */
function PaceToggleRow({ workspaceRole }: { workspaceRole: string }) {
  const paceEnabled = usePaceEnabled();
  const updatePaceEnabled = useUpdatePaceEnabled();
  const canTogglePace = workspaceRole === "owner" || workspaceRole === "admin";

  const switchEl = (
    <ToggleSwitch
      checked={paceEnabled}
      disabled={updatePaceEnabled.isPending || !canTogglePace}
      onCheckedChange={(checked) => updatePaceEnabled.mutate(checked)}
      aria-label="Toggle Pace AI assistant"
      aria-busy={updatePaceEnabled.isPending}
      data-testid="settings-pace-toggle"
    />
  );

  return (
    <label className="setrow" style={{ cursor: "pointer" }} data-testid="settings-pace-row">
      <div className="label" style={{ textTransform: "none", letterSpacing: 0, font: `500 14px/1.2 ${tokens.font.sans}`, color: tokens.fg[2] }}>
        Pace
        <p className="caption" style={{ marginTop: 4 }}>
          Turn off to disable Pace insights, chat, and proactive alerts for everyone in this workspace.
        </p>
        {!paceEnabled && (
          <MonoTag
            role="status"
            aria-live="polite"
            color={tokens.fg[4]}
            data-testid="settings-pace-disabled-pill"
            style={{
              marginTop: 8,
              padding: "6px 10px",
              background: tokens.bg.subtle,
              border: `1px solid ${tokens.border.default}`,
              borderRadius: 8,
              letterSpacing: "0.06em",
              textTransform: "uppercase",
              display: "inline-block",
              font: `500 11px/1.4 ${tokens.font.mono}`,
            }}
          >
            Pace is disabled · workspace-wide
          </MonoTag>
        )}
      </div>
      {canTogglePace ? (
        switchEl
      ) : (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <span style={{ display: "inline-flex" }}>{switchEl}</span>
            </TooltipTrigger>
            <TooltipContent>
              Only workspace owners and admins can toggle Pace.
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
    </label>
  );
}

function PreferenceRow({
  label,
  help,
  children,
}: {
  label: string;
  help?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="setrow">
      <div className="label" style={{ textTransform: "none", letterSpacing: 0, font: `500 13px/1.2 ${tokens.font.sans}`, color: tokens.fg[2] }}>
        {label}
        {help && (
          <p className="caption" style={{ marginTop: 4 }}>
            {help}
          </p>
        )}
      </div>
      <div>{children}</div>
    </div>
  );
}
