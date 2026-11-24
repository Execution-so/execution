import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { tokens } from "@/lib/design-tokens";
import { apiRequest } from "@/lib/queryClient";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { CapabilityBlock } from "./CapabilityBlock";
import { PostHogProjectPicker } from "@/edition";
import { isNativeKind, useCatalogApps } from "@/lib/native-kinds";
import { useDisconnectIntegration, useTestIntegration } from "@/hooks/use-integrations";
import type { CatalogEntryWire } from "@shared/integration-catalog";

// Native integration kinds have their own project-linking config UI in
// Settings. We surface a "Configure in settings" placeholder here; full native
// config migration is a follow-up.

interface Props {
  /** null = closed */
  entry: CatalogEntryWire | null;
  workspaceId: string;
  /** The caller's workspace role. Unset reads as a role that can edit. */
  workspaceRole?: string;
  onOpenChange: (open: boolean) => void;
}

export function ManageIntegrationSheet({ entry, workspaceId, workspaceRole, onOpenChange }: Props): React.ReactElement {
  const isViewer = workspaceRole === "viewer";
  const qc = useQueryClient();
  const catalogApps = useCatalogApps();
  const [showConfirm, setShowConfirm] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);

  const disconnectMutation = useDisconnectIntegration(workspaceId);
  const testMutation = useTestIntegration(workspaceId);

  function handleRefresh() {
    if (!entry?.connectedIntegrationId) return;
    const name = entry.displayName;
    testMutation.mutate(entry.connectedIntegrationId, {
      onSuccess: (result) => {
        if (result?.data?.connected) {
          toast.success(`${name} refreshed`);
        } else {
          toast.error(result?.data?.error || "Connection test failed");
        }
      },
      onError: (err) => toast.error(err instanceof Error ? err.message : "Refresh failed"),
    });
  }

  async function handleConfirmDisconnect() {
    if (!entry?.connectedIntegrationId) return;
    try {
      await disconnectMutation.mutateAsync(entry.connectedIntegrationId);
      // The disconnect hook invalidates /integrations - also invalidate catalog
      // so the Connected section in IntegrationsCatalog refreshes.
      qc.invalidateQueries({ queryKey: ["integration-catalog"] });
      toast.success(`${entry.displayName} disconnected`);
      setShowConfirm(false);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to disconnect");
    }
  }

  async function handleRetry() {
    if (!entry) return;
    setIsRetrying(true);
    try {
      await apiRequest(
        "POST",
        `/api/workspaces/${workspaceId}/integrations/catalog/${entry.catalogKey}/rederive`,
      );
      qc.invalidateQueries({ queryKey: ["integration-catalog"] });
      toast.success(`Re-analyzing your ${entry.displayName} data…`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to re-analyze");
    } finally {
      setIsRetrying(false);
    }
  }

  // Reset confirm state whenever the sheet closes or a new entry is opened
  function handleOpenChange(open: boolean) {
    if (!open) setShowConfirm(false);
    onOpenChange(open);
  }

  const hasCapabilityContent =
    entry != null && (!!entry.capabilities?.length || entry.deriveState != null);

  return (
    <Sheet open={!!entry} onOpenChange={handleOpenChange}>
      <SheetContent
        side="right"
        style={{
          background: tokens.bg.surface,
          border: `1px solid ${tokens.border.default}`,
          color: tokens.fg[1],
          display: "flex",
          flexDirection: "column",
          gap: 20,
          padding: 24,
          overflowY: "auto",
        }}
      >
        {entry && (
          <>
            <SheetHeader>
              <SheetTitle
                style={{
                  font: `600 17px/1.3 ${tokens.font.sans}`,
                  color: tokens.fg[1],
                }}
              >
                {entry.displayName}
              </SheetTitle>
              {/* Connected status badge */}
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  fontSize: 12,
                  color: tokens.status.tonalFg.green,
                  fontWeight: 500,
                }}
              >
                <span aria-hidden>✓</span> Connected
              </span>
            </SheetHeader>

            {/* ── PostHog project: amber while none is chosen, plain once one is saved,
                so a saved project can be changed. A viewer cannot save one (the
                routes answer 403), so a viewer gets no picker. ── */}
            {entry.catalogKey === "posthog" && PostHogProjectPicker && (entry.needsProjectSelection || !isViewer) && (
              <section
                style={
                  entry.needsProjectSelection
                    ? {
                        padding: "14px 16px",
                        borderRadius: 8,
                        background: tokens.status.tonalBg.amber,
                        border: `1px solid ${tokens.status.tonalBorder.amber}`,
                      }
                    : undefined
                }
              >
                {isViewer ? (
                  <p className="text-(--ink-2)">
                    No PostHog project is chosen yet. An editor, admin or owner can choose one here.
                  </p>
                ) : (
                  <PostHogProjectPicker
                    workspaceId={workspaceId}
                    onSelected={() => onOpenChange(false)}
                  />
                )}
              </section>
            )}

            {/* ── Capability Block (folded from ConnectedAppsList) ──────────── */}
            {hasCapabilityContent && (
              <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <CapabilityBlock
                  appName={entry.displayName}
                  capabilities={entry.capabilities}
                  deriveState={entry.deriveState}
                  loading={isRetrying}
                  onRetry={
                    entry.deriveState === "failed" || entry.deriveState === "learning"
                      ? handleRetry
                      : undefined
                  }
                />
                {entry.suggestedPrompt && (
                  <p
                    style={{
                      margin: 0,
                      font: `400 12px/1.5 ${tokens.font.sans}`,
                      color: tokens.fg[4],
                      fontStyle: "italic",
                    }}
                  >
                    Try asking Pace: "{entry.suggestedPrompt}"
                  </p>
                )}
              </section>
            )}

            {/* ── Native config placeholder ────────────────────────────────── */}
            {isNativeKind(entry.catalogKey, catalogApps) && (
              <section
                style={{
                  padding: "12px 14px",
                  borderRadius: 8,
                  background: tokens.bg.elevated,
                  border: `1px solid ${tokens.border.subtle}`,
                  fontSize: 13,
                  color: tokens.fg[3],
                }}
              >
                <span>Project linking and sync settings for {entry.displayName} live in </span>
                <a
                  href="/settings?tab=integrations"
                  style={{
                    color: tokens.accent.violetLight,
                    textDecoration: "underline",
                    cursor: "pointer",
                  }}
                >
                  Configure in settings
                </a>
                <span>.</span>
              </section>
            )}

            {/* ── Actions ─────────────────────────────────────────────────── */}
            <section style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: "auto" }}>
              {/* Refresh button */}
              <button
                type="button"
                disabled={testMutation.isPending}
                onClick={handleRefresh}
                style={{
                  minHeight: 44,
                  padding: "0 18px",
                  borderRadius: 8,
                  border: `1px solid ${tokens.border.default}`,
                  background: "transparent",
                  color: tokens.fg[2],
                  font: `500 14px/1 ${tokens.font.sans}`,
                  cursor: testMutation.isPending ? "not-allowed" : "pointer",
                  opacity: testMutation.isPending ? 0.6 : 1,
                  textAlign: "center",
                }}
              >
                {testMutation.isPending ? "Refreshing…" : "Refresh"}
              </button>

              {/* Disconnect - two-step inline confirm */}
              {!showConfirm ? (
                <button
                  type="button"
                  onClick={() => setShowConfirm(true)}
                  style={{
                    minHeight: 44,
                    padding: "0 18px",
                    borderRadius: 8,
                    border: `1px solid ${tokens.status.tonalBorder.red}`,
                    background: tokens.status.tonalBg.red,
                    color: tokens.status.tonalFg.red,
                    font: `500 14px/1 ${tokens.font.sans}`,
                    cursor: "pointer",
                    textAlign: "center",
                  }}
                >
                  Disconnect
                </button>
              ) : (
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    padding: "12px 14px",
                    borderRadius: 8,
                    border: `1px solid ${tokens.status.tonalBorder.red}`,
                    background: tokens.status.tonalBg.red,
                  }}
                >
                  <p
                    style={{
                      margin: 0,
                      font: `400 13px/1.5 ${tokens.font.sans}`,
                      color: tokens.status.tonalFg.red,
                    }}
                  >
                    This will revoke credentials and remove all stored configuration. Are you sure?
                  </p>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      type="button"
                      onClick={() => setShowConfirm(false)}
                      style={{
                        flex: 1,
                        minHeight: 44,
                        borderRadius: 8,
                        border: `1px solid ${tokens.border.default}`,
                        background: "transparent",
                        color: tokens.fg[3],
                        font: `500 13px/1 ${tokens.font.sans}`,
                        cursor: "pointer",
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={disconnectMutation.isPending}
                      onClick={handleConfirmDisconnect}
                      style={{
                        flex: 1,
                        minHeight: 44,
                        borderRadius: 8,
                        border: "none",
                        background: tokens.status.error,
                        color: tokens.bg.canvas,
                        font: `600 13px/1 ${tokens.font.sans}`,
                        cursor: disconnectMutation.isPending ? "not-allowed" : "pointer",
                        opacity: disconnectMutation.isPending ? 0.6 : 1,
                      }}
                    >
                      {disconnectMutation.isPending ? "Disconnecting…" : "Confirm"}
                    </button>
                  </div>
                </div>
              )}
            </section>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
