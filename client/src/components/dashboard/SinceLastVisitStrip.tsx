import { X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { useUserPrefs } from "@/hooks/use-user-prefs";
import { usePace } from "@/layouts/AppLayout";
import { tokens } from "@/lib/design-tokens";
import { momentumCopy } from "@/lib/copy/momentum";
import {
  formatEventCounts,
  formatSinceRelative,
  shouldShowStrip,
} from "@/lib/momentum-strip";
import { apiRequest } from "@/lib/queryClient";

type SinceLastVisitResponse = {
  success: boolean;
  data: {
    clamped: boolean;
    since: string;
    counts: Record<string, number>;
  };
};

/**
 * Monday-morning ritual layer (D8). Above the AttentionStrip on Momentum,
 * a Pace-voiced one-liner summarizing what changed while the user was gone.
 *
 * Visibility (see `shouldShowStrip`):
 *   - user.lastLoginAt > 24h ago, AND
 *   - prefs.lastVisitDismissedAt is null OR pre-dates the current session
 *
 * Failure mode: API errors return 200 with empty counts (handled server-
 * side); if all counts are zero the strip renders null silently - by
 * design, no error UI on the dashboard golden path.
 *
 * Dismissal sets `lastVisitDismissedAt = now` via useUserPrefs (optimistic
 * write + rollback on 500), so the strip disappears the same tick.
 */
export function SinceLastVisitStrip() {
  const { user, currentWorkspace } = useAuth();
  const { prefs, setPref } = useUserPrefs();
  const { openChat } = usePace();

  const isVisible = shouldShowStrip({
    lastLoginAt: user?.lastLoginAt ?? null,
    lastVisitDismissedAt: prefs.lastVisitDismissedAt,
  });

  const wsId = currentWorkspace?.id;
  const sinceParam = user?.lastLoginAt ?? null;

  const { data } = useQuery<SinceLastVisitResponse>({
    queryKey: ["momentum-since-last-visit", wsId, sinceParam],
    enabled: Boolean(isVisible && wsId && sinceParam),
    staleTime: 60_000,
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        `/api/workspaces/${wsId}/momentum/since-last-visit?since=${encodeURIComponent(sinceParam!)}`,
      );
      return res.json();
    },
  });

  if (!isVisible) return null;

  const payload = data?.data;
  const parts = payload ? formatEventCounts(payload.counts) : [];
  if (!payload || parts.length === 0) return null;

  const relative = formatSinceRelative(payload.since);
  const body = momentumCopy.sinceLastVisit.composeBody(parts, relative, payload.clamped);

  return (
    <div
      data-testid="since-last-visit-strip"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "10px 14px",
        marginBottom: 16,
        background: tokens.bg.subtle,
        border: `1px solid ${tokens.border.default}`,
        borderRadius: 10,
      }}
    >
      <span
        aria-hidden
        style={{
          width: 6,
          height: 6,
          borderRadius: 999,
          background: tokens.accent.violetLight,
          boxShadow: `0 0 8px ${tokens.accent.violetLight}`,
          flexShrink: 0,
        }}
      />
      <span
        style={{
          flex: 1,
          font: '500 13px/1.4 Inter, system-ui, sans-serif',
          color: tokens.fg[3],
        }}
      >
        {body}
      </span>
      <button
        type="button"
        data-testid="since-last-visit-cta"
        onClick={() => openChat(momentumCopy.sinceLastVisit.paceCtaPrefill)}
        style={{
          background: "transparent",
          border: `1px solid ${tokens.accent.violet}`,
          color: tokens.accent.violetLight,
          padding: "6px 12px",
          borderRadius: 8,
          fontSize: 12,
          fontWeight: 600,
          cursor: "pointer",
        }}
      >
        {momentumCopy.sinceLastVisit.cta}
      </button>
      <button
        type="button"
        data-testid="since-last-visit-dismiss"
        aria-label="Dismiss"
        onClick={() => {
          // Best-effort: optimistic write inside useUserPrefs hides the strip
          // immediately; if the server rejects, the toast surfaces the error
          // and the strip reappears on next render.
          void setPref("lastVisitDismissedAt", new Date().toISOString());
        }}
        style={{
          background: "transparent",
          border: "none",
          color: tokens.fg.muted,
          cursor: "pointer",
          padding: 4,
          lineHeight: 0,
        }}
      >
        <X size={14} />
      </button>
    </div>
  );
}
