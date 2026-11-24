import { useEffect, useState, type CSSProperties } from "react";
import { Lock } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { ActionChip } from "@/components/pace/ActionChip";
import { tokens } from "@/lib/design-tokens";
import { useWorkspaceIntegrations } from "@/hooks/use-integrations";
import { useGithubInstallation } from "@/hooks/use-github-app";
import { INTEGRATION_LOGO_URLS } from "@/assets/integrations";
import type {
  ConnectCardWire,
  ConnectCardIntegrationType,
} from "@shared/pace-connect-cards";

type WorkspaceRole = "owner" | "admin" | "editor" | "viewer";

export interface ConnectCardProps {
  card: ConnectCardWire;
  workspaceId: string;
  workspaceRole: WorkspaceRole;
}

const COLLAPSE_DELAY_MS = 5000;

function monogramFor(type: ConnectCardIntegrationType): string {
  return type.charAt(0).toUpperCase();
}

/**
 * Phase 2A in-chat connect card. Composes ActionChip + inline design-tokens
 * (per design-review D-D4; tokens.* per DESIGN.md section 1).
 *
 * State machine:
 *  1. Initial: integration disconnected (server build helper already vetted this).
 *  2. Connect → window.open('/integrations#<type>', '_blank').
 *  3. Return to tab → visibilitychange invalidates the workspace integrations
 *     query → refetch.
 *  4. Integration now active → "Connected ✓" → collapses after 5s.
 *
 * GitHub is the App, not an integrations row: its card reads (and on return
 * refetches) the workspace's installation instead.
 */
export function ConnectCard({ card, workspaceId, workspaceRole }: ConnectCardProps) {
  const queryClient = useQueryClient();
  const { data: integrations } = useWorkspaceIntegrations(workspaceId);
  const isGithub = card.integrationType === "github";
  const { data: githubInstallation } = useGithubInstallation(isGithub);

  useEffect(() => {
    const handler = () => {
      if (document.visibilityState === "visible") {
        queryClient.invalidateQueries({
          queryKey: [`/api/workspaces/${workspaceId}/${isGithub ? "github/installation" : "integrations"}`],
        });
      }
    };
    document.addEventListener("visibilitychange", handler);
    return () => document.removeEventListener("visibilitychange", handler);
  }, [queryClient, workspaceId, isGithub]);

  const isConnected = isGithub
    ? !!githubInstallation
    : (integrations?.data ?? []).some(
        (i) => i.integrationType === card.integrationType && i.status === "active"
      );

  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    if (!isConnected) return;
    const t = setTimeout(() => setCollapsed(true), COLLAPSE_DELAY_MS);
    return () => clearTimeout(t);
  }, [isConnected]);

  if (collapsed) return null;

  const logoUrl = card.logoUrl ?? INTEGRATION_LOGO_URLS[card.integrationType] ?? null;
  const canConnect = workspaceRole === "owner" || workspaceRole === "admin";

  const handleConnect = () => {
    window.open(`/integrations#${card.integrationType}`, "_blank");
  };

  const cardStyle: CSSProperties = {
    background: tokens.bg.elevated,
    border: `1px solid ${tokens.border.default}`,
    borderRadius: 8,
    padding: "12px 14px",
    display: "flex",
    alignItems: "center",
    gap: 12,
  };
  const titleStyle: CSSProperties = {
    font: "500 14px/1.3 Inter, sans-serif",
    color: tokens.fg[1],
  };
  const blurbStyle: CSSProperties = {
    font: "400 12px/1.4 Inter, sans-serif",
    color: tokens.fg[4],
    marginTop: 2,
  };
  const monogramStyle: CSSProperties = {
    width: 32,
    height: 32,
    borderRadius: 6,
    background: tokens.accent.violetLight,
    color: tokens.bg.canvas,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    font: "600 14px/1 Inter, sans-serif",
    flexShrink: 0,
  };

  return (
    <div data-testid={`connect-card-${card.integrationType}`} style={cardStyle}>
      {logoUrl ? (
        <img
          src={logoUrl}
          alt={`${card.displayName} logo`}
          width={32}
          height={32}
          style={{ flexShrink: 0, borderRadius: 4 }}
        />
      ) : (
        <div style={monogramStyle} aria-hidden="true">
          {monogramFor(card.integrationType)}
        </div>
      )}

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={titleStyle}>{card.displayName}</div>
        <div style={blurbStyle}>{card.capabilityBlurb}</div>
      </div>

      <div aria-live="polite" style={{ flexShrink: 0 }}>
        {isConnected ? (
          <ActionChip
            variant="secondary"
            verb={`Connected ${card.displayName}`}
            onAction={() => {}}
            disabled
          />
        ) : canConnect ? (
          <ActionChip
            variant="primary"
            verb="Connect"
            onAction={handleConnect}
            surface="momentum"
            workspaceId={workspaceId}
          />
        ) : (
          // Non-admins can't connect (POST connect is admin-only), so show
          // non-clickable info text - NOT a button that does nothing on click.
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              maxWidth: 180,
              color: tokens.fg[4],
              font: "400 12px/1.3 Inter, sans-serif",
            }}
          >
            <Lock size={12} aria-hidden="true" style={{ flexShrink: 0 }} />
            <span>Ask a workspace admin to connect {card.displayName}</span>
          </div>
        )}
      </div>
    </div>
  );
}
