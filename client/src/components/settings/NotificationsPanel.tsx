import { useEffect, useMemo, useRef, useState } from "react";
import { BellOff } from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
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
import { SkeletonCard } from "@/components/ui/skeleton-screens";
import { toast } from "sonner";
import { tokens } from "@/lib/design-tokens";
import { useUserPrefs } from "@/hooks/use-user-prefs";
import { useAuth } from "@/context/AuthContext";
import { CheckinCadenceControl } from "./CheckinCadenceControl";
import { settingsCopy } from "@/lib/copy/settings";
import { PaceSays } from "@/components/pace/PaceSays";
import { BillingSettings, openUpgrade } from "@/edition";

/**
 * NotificationsPanel - v2 deep-form for the Notifications settings tab.
 *
 * Lifted from the inline `NotificationPreferencesPanel` in
 * `pages/dashboard/Settings.tsx` (~115 LoC). Restyled to v2 tokens, and adds:
 *
 *   - Master "Mute all email" / "Mute all in-app" AlertDialog buttons that fan
 *     out PATCHes via Promise.allSettled in batches of CHUNK_SIZE - caps server
 *     concurrency (eng-review finding 2A).
 *   - isMountedRef cleanup that skips setState after unmount during the
 *     long-running mute-all flow (eng-review finding 2B).
 *   - Inline per-row failure dot + Retry link when a mute-all batch partially
 *     fails.
 *   - Persistent PaceSays nudge - dismissal stored in user pref
 *     `notificationsNudgeDismissedAt` so it doesn't re-appear every visit
 *     (Pass 7 issue 7A).
 *   - SkeletonCard × 4 instead of Loader2 spinner (no spinners).
 *   - aria-label on every Switch + Frequency Select for screen readers.
 *
 * Density tokens are applied via `cardPad` (category bodies) and `rowPadY`
 * (per-row vertical padding).
 */

// Lifted verbatim from Settings.tsx ~line 2198.
const NOTIFICATION_CATEGORIES: Array<{
  label: string;
  /** The plan feature this category's emails need. Without it the server sends none (alert-digests.ts, friday-digest.ts). */
  emailFeature?: "driftRadarAlerts" | "fridayDigest";
  /** Shown under the heading while the plan lacks that feature. */
  offNote?: string;
  /**
   * Mail only: there is nothing in the app to switch. With no preference
   * saved it is on for owners and admins and off for everyone else, the same
   * rule the server sends by (friday-digest.ts ON_BY_DEFAULT).
   */
  emailOnly?: true;
  /** Shown under the heading: what this mail is. */
  note?: string;
  /** Nothing in the free edition sends these (self-hosted meters tokens without billing): Cloud only. */
  cloudOnly?: true;
  types: Array<{ type: string; label: string; hasFrequency: boolean }>;
}> = [
  {
    label: "Invitations",
    types: [
      { type: "invitation", label: "Workspace invitations", hasFrequency: false },
    ],
  },
  {
    label: "Check-in Reminders",
    types: [
      { type: "checkin_reminder", label: "Check-in reminders", hasFrequency: false },
    ],
  },
  {
    label: "Risk & Blocker Alerts",
    emailFeature: "driftRadarAlerts",
    offNote: settingsCopy.cards.notifications.alertEmailsOff,
    types: [
      { type: "kr_at_risk", label: "Key results at risk", hasFrequency: true },
      { type: "initiative_overdue", label: "Overdue initiatives", hasFrequency: true },
      { type: "initiative_blocked", label: "Blocked initiatives", hasFrequency: true },
    ],
  },
  {
    label: "Friday digest",
    emailFeature: "fridayDigest",
    offNote: settingsCopy.cards.notifications.digestOff,
    emailOnly: true,
    note: settingsCopy.cards.notifications.digest,
    types: [{ type: "friday_digest", label: "The week's digest", hasFrequency: false }],
  },
  {
    label: "Mentions & Comments",
    types: [
      { type: "mention", label: "Mentions", hasFrequency: false },
      { type: "comment", label: "Comments on your items", hasFrequency: false },
      { type: "assignment", label: "New assignments", hasFrequency: false },
    ],
  },
  {
    label: "Pace AI Insights",
    types: [
      { type: "pulse_insight", label: "Strategic insights from Pace", hasFrequency: true },
      { type: "pulse_urgent", label: "Urgent alerts from Pace", hasFrequency: false },
    ],
  },
  {
    label: "Agent Actions",
    cloudOnly: true,
    types: [
      // Only a proposal is announced (notifications/action-proposed.ts); a
      // finished or failed action shows on the Activity page.
      { type: "agent_action_proposed", label: "New action proposed", hasFrequency: false },
    ],
  },
  {
    label: "Watches",
    cloudOnly: true,
    types: [{ type: "watch_rule_fired", label: "A watch fired", hasFrequency: false }],
  },
  {
    label: "Billing & Usage",
    cloudOnly: true,
    types: [
      // No "billing" row until something sends one (Stripe is not wired).
      { type: "token_budget_warning", label: "Token budget warning (80%+)", hasFrequency: false },
      { type: "token_budget_exhausted", label: "Token budget exhausted", hasFrequency: false },
    ],
  },
];

interface PrefState {
  emailEnabled: boolean;
  inAppEnabled: boolean;
  frequency: string;
}

// Code-review M3: local chunking - promote to client/src/lib/utils.ts when a 3rd consumer appears.
const CHUNK_SIZE = 5;

function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

const EMAIL_ONLY_TYPES = new Set(
  NOTIFICATION_CATEGORIES.filter((c) => c.emailOnly).flatMap((c) => c.types.map((t) => t.type)),
);

export function NotificationsPanel() {
  const { prefs, setPref } = useUserPrefs();
  const { accessToken, currentWorkspace, refreshUser } = useAuth();
  const canEditCadence = ["owner", "admin"].includes(currentWorkspace?.role ?? "");
  // Some emails start at Team. Below it the server sends none, so those
  // switches read off: Cloud opens the upgrade prompt from one, an edition
  // with nothing to sell disables it.
  const emailOff = (cat: (typeof NOTIFICATION_CATEGORIES)[number]) =>
    cat.emailFeature !== undefined && currentWorkspace?.features?.[cat.emailFeature] === false;
  // A mail the plan cannot send, with no in-app half and no plan to offer,
  // leaves nothing to show: the row is not listed.
  // BillingSettings is set only in Cloud, the edition that sends cloudOnly rows.
  const categories = NOTIFICATION_CATEGORIES.filter(
    (cat) => !(cat.emailOnly && emailOff(cat) && !openUpgrade) && !(cat.cloudOnly && !BillingSettings),
  );
  // What each "Mute all" reaches: the rows on screen that have that switch.
  const typesOf = (cats: typeof categories) => cats.flatMap((c) => c.types.map((t) => t.type));
  const mutable = { email: typesOf(categories), inApp: typesOf(categories.filter((c) => !c.emailOnly)) };

  const queryClient = useQueryClient();
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const [failedRows, setFailedRows] = useState<Set<string>>(new Set());

  const { data, isLoading } = useQuery<{ preferences: Array<PrefState & { notificationType: string }> }>({
    queryKey: ["notification-preferences-all"],
    queryFn: async () => {
      const res = await fetch("/api/notifications/preferences/all", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) throw new Error("Failed to fetch preferences");
      return (await res.json()).data;
    },
    enabled: !!accessToken,
  });

  const prefsByType: Record<string, PrefState> = useMemo(() => {
    const out: Record<string, PrefState> = {};
    if (data?.preferences) {
      for (const p of data.preferences) {
        out[p.notificationType] = {
          emailEnabled: p.emailEnabled ?? true,
          inAppEnabled: p.inAppEnabled ?? true,
          frequency: p.frequency ?? "realtime",
        };
      }
    }
    return out;
  }, [data]);

  const getPref = (type: string): PrefState =>
    prefsByType[type] ?? {
      emailEnabled: !EMAIL_ONLY_TYPES.has(type) || canEditCadence,
      inAppEnabled: true,
      frequency: "realtime",
    };

  const updateMutation = useMutation({
    mutationFn: async ({
      type,
      updates,
    }: {
      type: string;
      updates: Partial<PrefState>;
    }) => {
      const res = await fetch(`/api/notifications/preferences/${type}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(updates),
      });
      if (!res.ok) throw new Error("Failed to update preference");
      return (await res.json()).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["notification-preferences-all"] });
    },
    // Code-review I1: per-row toggle failure was previously silent. Toast the
    // user AND record a Retry dot for the field+type so the inline recovery
    // affordance shows up next to the row that failed (matches the mute-all
    // partial-fail UX).
    onError: (_err, vars, _ctx) => {
      const fieldKey = vars.updates.emailEnabled !== undefined
        ? "email"
        : vars.updates.inAppEnabled !== undefined
          ? "inApp"
          : null;
      if (fieldKey) {
        setFailedRows((prev) => {
          const key = `${fieldKey}:${vars.type}`;
          if (prev.has(key)) return prev;
          const next = new Set(prev);
          next.add(key);
          return next;
        });
      }
      toast.error("Couldn't save notification preference - try again");
      // Refetch so the cached toggle position snaps back to server-truth.
      queryClient.invalidateQueries({ queryKey: ["notification-preferences-all"] });
    },
  });

  const handleToggle = (
    type: string,
    field: "emailEnabled" | "inAppEnabled",
    value: boolean,
  ) => {
    updateMutation.mutate({ type, updates: { [field]: value } });
    // Clear any previous failure for this type+field - user is interacting,
    // assume they want a fresh attempt. (We don't proactively clear on success
    // because the per-row mutation flow already swaps the visible state.)
    setFailedRows((prev) => {
      const key = `${field === "emailEnabled" ? "email" : "inApp"}:${type}`;
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  };

  const handleFrequency = (type: string, frequency: string) => {
    updateMutation.mutate({ type, updates: { frequency } });
  };

  const muteAll = async (kind: "email" | "inApp") => {
    const field = kind === "email" ? "emailEnabled" : "inAppEnabled";
    const label = kind === "email" ? "email" : "in-app";

    const types = mutable[kind];
    const failed: string[] = [];
    for (const batch of chunk(types, CHUNK_SIZE)) {
      const results = await Promise.allSettled(
        batch.map((type) =>
          updateMutation.mutateAsync({ type, updates: { [field]: false } }),
        ),
      );
      results.forEach((r, i) => {
        if (r.status === "rejected") failed.push(batch[i]);
      });
    }

    if (!isMountedRef.current) return;
    setFailedRows((prev) => {
      const next = new Set(prev);
      for (const t of failed) next.add(`${kind}:${t}`);
      return next;
    });
    if (failed.length === 0) {
      toast.success(`All ${label} notifications muted`);
    } else {
      toast.error(
        `Muted ${types.length - failed.length} of ${types.length}; ${failed.length} failed - retry below`,
      );
    }
  };

  // C-1b backlog: state-aware mute-all copy. Count how many of the user's prefs
  // for each kind (email / in-app) are already muted, so the dialog can:
  //   - say "Mute the remaining N …" when partially muted
  //   - disable the button when everything is already muted
  // Defaults (emailEnabled / inAppEnabled = true when no row exists) mean a fresh
  // user counts as 0-muted - the dialog says "Mute all" verbatim.
  const muteCounts = {
    email: mutable.email.filter((t) => !getPref(t).emailEnabled).length,
    inApp: mutable.inApp.filter((t) => !getPref(t).inAppEnabled).length,
  };

  const handleRetry = (kind: "email" | "inApp", type: string) => {
    const field = kind === "email" ? "emailEnabled" : "inAppEnabled";
    updateMutation.mutate(
      { type, updates: { [field]: false } },
      {
        onSuccess: () => {
          if (!isMountedRef.current) return;
          setFailedRows((prev) => {
            const key = `${kind}:${type}`;
            if (!prev.has(key)) return prev;
            const next = new Set(prev);
            next.delete(key);
            return next;
          });
        },
      },
    );
  };

  return (
    <div style={{ maxWidth: 760 }}>
      <div className="eyebrow">WORKSPACE · {currentWorkspace?.name ?? ""}</div>
      <h1 style={{ marginTop: 6 }}>{settingsCopy.sections.notifications}</h1>
      <p className="text-(--ink-2)" style={{ marginTop: 6 }}>
        {settingsCopy.cards.notifications.subtitle}
      </p>

      {/* Persistent PaceSays nudge */}
      {!prefs.notificationsNudgeDismissedAt && (
        <div style={{ marginTop: 16 }}>
          <PaceSays
            dismissible
            onDismiss={() => {
              void setPref("notificationsNudgeDismissedAt", new Date().toISOString());
            }}
          >
            {settingsCopy.cards.notifications.paceSays}
          </PaceSays>
        </div>
      )}

      <div className="rulehead">
        <h2>{settingsCopy.howPaceBehaves}</h2>
        <div className="actions">
          <MuteAllButton
            kind="email"
            onConfirm={() => muteAll("email")}
            totalCount={mutable.email.length}
            alreadyMutedCount={muteCounts.email}
          />
          <MuteAllButton
            kind="inApp"
            onConfirm={() => muteAll("inApp")}
            totalCount={mutable.inApp.length}
            alreadyMutedCount={muteCounts.inApp}
          />
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-4" style={{ marginTop: 4 }}>
          {Array.from({ length: 4 }).map((_, i) => (
            <SkeletonCard key={i} />
          ))}
        </div>
      ) : (
        categories.map((cat) => (
          <section key={cat.label} aria-label={cat.label} style={{ marginTop: 20 }}>
            <h3 style={{ marginBottom: 4 }}>{cat.label}</h3>
            {cat.note && <p className="caption">{cat.note}</p>}
            {emailOff(cat) && (
              <p className="caption" data-testid={cat.emailOnly ? "friday-digest-off" : "alert-emails-off"}>
                {cat.offNote}
              </p>
            )}
            {cat.types.map((nt) => {
              const pref = getPref(nt.type);
              const emailLocked = emailOff(cat);
              const emailFailed = failedRows.has(`email:${nt.type}`);
              const inAppFailed = failedRows.has(`inApp:${nt.type}`);
              return (
                <div className="setrow" key={nt.type} data-testid={`notification-row-${nt.type}`}>
                  <div className="label" style={{ textTransform: "none", letterSpacing: 0, font: `400 13.5px/1.4 ${tokens.font.sans}`, color: tokens.fg[2] }}>
                    {nt.label}
                  </div>
                  <div className="flex items-center gap-6 flex-wrap">
                    {/* Email */}
                    <div className="flex items-center gap-2">
                      <span className="caption" style={{ width: 40, textAlign: "right" }}>
                        Email
                      </span>
                      <Switch
                        data-testid="email-switch"
                        checked={!emailLocked && pref.emailEnabled}
                        disabled={emailLocked && !openUpgrade}
                        onCheckedChange={(v) =>
                          emailLocked ? openUpgrade?.(cat.emailFeature!) : handleToggle(nt.type, "emailEnabled", v)
                        }
                        aria-label={`Email notifications for ${nt.label}`}
                      />
                      {emailFailed && (
                        <>
                          <span aria-hidden className="dot" style={{ background: tokens.status.errorLight }} />
                          <button
                            type="button"
                            onClick={() => handleRetry("email", nt.type)}
                            className="btn-line btn-sm"
                            style={{ border: "none", padding: 0, color: tokens.accent.violetLight }}
                          >
                            Retry
                          </button>
                        </>
                      )}
                    </div>
                    {/* In-app */}
                    {!cat.emailOnly && <div className="flex items-center gap-2">
                      <span className="caption" style={{ width: 40, textAlign: "right" }}>
                        In-app
                      </span>
                      <Switch
                        data-testid="inapp-switch"
                        checked={pref.inAppEnabled}
                        onCheckedChange={(v) => handleToggle(nt.type, "inAppEnabled", v)}
                        aria-label={`In-app notifications for ${nt.label}`}
                      />
                      {inAppFailed && (
                        <>
                          <span aria-hidden className="dot" style={{ background: tokens.status.errorLight }} />
                          <button
                            type="button"
                            onClick={() => handleRetry("inApp", nt.type)}
                            className="btn-line btn-sm"
                            style={{ border: "none", padding: 0, color: tokens.accent.violetLight }}
                          >
                            Retry
                          </button>
                        </>
                      )}
                    </div>}
                    {/* Frequency */}
                    {nt.hasFrequency && (
                      <Select
                        value={pref.frequency}
                        onValueChange={(v) => handleFrequency(nt.type, v)}
                      >
                        <SelectTrigger
                          className="h-8 w-28 text-xs"
                          aria-label={`Frequency for ${nt.label}`}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="realtime">Realtime</SelectItem>
                          <SelectItem value="daily">Daily</SelectItem>
                          <SelectItem value="weekly">Weekly</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                </div>
              );
            })}
            {cat.label === "Check-in Reminders" && currentWorkspace && (
              <div className="setrow">
                <div className="label" style={{ textTransform: "none", letterSpacing: 0, font: `400 13.5px/1.4 ${tokens.font.sans}`, color: tokens.fg[2] }}>
                  Reminder frequency
                  <p className="caption" style={{ marginTop: 2 }}>
                    Workspace-wide: how often Pace reminds the team to check in
                  </p>
                </div>
                <CheckinCadenceControl
                  workspaceId={currentWorkspace.id}
                  cadence={currentWorkspace.defaultCheckinCadence ?? "weekly"}
                  canEdit={canEditCadence}
                  onSaved={() => { void refreshUser(); }}
                />
              </div>
            )}
          </section>
        ))
      )}
    </div>
  );
}

function MuteAllButton({
  kind,
  onConfirm,
  totalCount,
  alreadyMutedCount,
}: {
  kind: "email" | "inApp";
  onConfirm: () => void;
  totalCount: number;
  alreadyMutedCount: number;
}) {
  const label = kind === "email" ? "email" : "in-app";
  const remaining = totalCount - alreadyMutedCount;

  // Already-everything-muted: render a disabled affordance instead of an
  // open-dialog-that-does-nothing. Users can re-enable individual rows below.
  if (remaining === 0 && totalCount > 0) {
    return (
      <Button
        variant="ghost"
        size="sm"
        className="gap-2"
        disabled
        style={{
          color: tokens.fg[4],
          border: `1px solid ${tokens.border.default}`,
        }}
        aria-label={`All ${label} notifications are already muted`}
      >
        <BellOff size={12} aria-hidden /> All {label} muted
      </Button>
    );
  }

  const isPartial = alreadyMutedCount > 0 && remaining > 0;
  const title = isPartial
    ? `Mute the remaining ${remaining} ${label} ${remaining === 1 ? "notification" : "notifications"}?`
    : `Mute all ${label} notifications?`;
  const description = isPartial
    ? `${alreadyMutedCount} ${alreadyMutedCount === 1 ? "is" : "are"} already muted. You can re-enable individual types below at any time.`
    : "You can re-enable individual types below at any time.";
  const actionLabel = isPartial ? "Yes, mute the rest" : "Yes, mute";

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="gap-2"
          style={{
            color: tokens.fg[3],
            border: `1px solid ${tokens.border.default}`,
          }}
        >
          <BellOff size={12} aria-hidden /> Mute all {label}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>{actionLabel}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
