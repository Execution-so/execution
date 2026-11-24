import { useEffect, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { useIntegrationCatalog } from "@/hooks/use-integration-catalog";
import type {
  CatalogListResponse,
  IntegrationCatalogStatus,
} from "@shared/integration-catalog";
import { apiRequest } from "@/lib/queryClient";
import { tokens } from "@/lib/design-tokens";
import { CapabilityBlock } from "./CapabilityBlock";

/** How long to poll before giving up and showing the fallback. */
export const MAX_POLL_MS = 40_000;

/** Poll interval while deriveState === "learning". */
const POLL_INTERVAL_MS = 3_000;

interface Props {
  appName: string;
  catalogKey: string;
  workspaceId: string;
  /**
   * Catalog status of the just-connected app (D11). For supported_now apps the
   * panel leads with the verified copy and skips the exploring/learning flow;
   * surface apps keep the existing derive-state flow. Passed from
   * IntegrationsCatalog (modalEntry.status) rather than refetched.
   */
  status: IntegrationCatalogStatus;
  onClose: () => void;
}

/**
 * Connect-time capability reveal panel (Surface A).
 *
 * Shown right after a user connects an app. It polls the connected-catalog
 * endpoint until deriveState is "ready" (or "failed"), then reveals chips +
 * one "Ask Pace…" nudge. After MAX_POLL_MS it gives up gracefully.
 *
 * Flag-OFF behaviour: if the catalog entry lacks `deriveState` the panel
 * renders null so the existing IntegrationsCatalog toast remains the only feedback.
 */
export function CapabilityRevealPanel({
  appName,
  catalogKey,
  workspaceId,
  status,
  onClose,
}: Props) {
  const qc = useQueryClient();
  const [timedOut, setTimedOut] = useState(false);

  // ── 40-second timeout ──────────────────────────────────────────────────────
  useEffect(() => {
    const id = setTimeout(() => setTimedOut(true), MAX_POLL_MS);
    return () => clearTimeout(id);
  }, []);

  // ── Catalog query for connected entry ──────────────────────────────────────
  // We fetch the full connected catalog and find the matching entry.
  // refetchInterval uses the callback form so React Query re-evaluates it after
  // every fetch against the freshest data: returns false as soon as the entry
  // leaves "learning" (ready/failed) OR once timedOut, whichever comes first.
  const { data } = useIntegrationCatalog(
    workspaceId,
    {},
    {
      connectedOnly: true,
      refetchInterval: (query) => {
        if (timedOut) return false;
        const e = (query.state.data as CatalogListResponse | undefined)
          ?.entries?.find((x) => x.catalogKey === catalogKey);
        return e?.deriveState === "learning" ? POLL_INTERVAL_MS : false;
      },
    },
  );

  const entry = data?.entries.find((e) => e.catalogKey === catalogKey);

  // ── Retry handler for failed state ────────────────────────────────────────
  async function handleRetry() {
    try {
      await apiRequest(
        "POST",
        `/api/workspaces/${workspaceId}/integrations/catalog/${catalogKey}/rederive`,
      );
      await qc.invalidateQueries({ queryKey: ["integration-catalog"] });
    } catch {
      toast.error("Couldn't restart the mapping - please try again later.");
    }
  }

  // ── Rendering ──────────────────────────────────────────────────────────────

  // No entry yet (initial load) - render nothing while the first fetch lands.
  // Also render nothing if the flag is OFF (entry exists but no deriveState).
  if (!entry || entry.deriveState === undefined) return null;

  // Verified branch (D11): supported_now apps lead with the verified copy and
  // skip the exploring/learning flow entirely - the toolkit is hand-tested and
  // ready immediately, so derive-state polling is irrelevant.
  if (status === "supported_now") {
    return (
      <PanelShell>
        <p style={{ margin: 0, color: tokens.fg[2], fontSize: 13 }}>
          <strong>{appName}</strong> connected. Pace's verified toolkit is ready.
        </p>
        <CloseButton onClose={onClose} />
      </PanelShell>
    );
  }

  // Quiet fallback: poll timed out and we still haven't resolved.
  if (timedOut && entry.deriveState === "learning") {
    return (
      <PanelShell>
        <p style={{ margin: 0, color: tokens.fg[2], fontSize: 13 }}>
          Pace is still learning what it can read - it'll show up on your{" "}
          <strong>Integrations page</strong> shortly.
        </p>
        <CloseButton onClose={onClose} />
      </PanelShell>
    );
  }

  // Still polling - show "exploring" message with an inline spinner.
  if (entry.deriveState === "learning") {
    return (
      <PanelShell>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Spinner />
          <p style={{ margin: 0, color: tokens.fg[2], fontSize: 13 }}>
            Pace is exploring your <strong>{appName}</strong>…
          </p>
        </div>
      </PanelShell>
    );
  }

  // Failed derive state.
  if (entry.deriveState === "failed") {
    return (
      <PanelShell>
        <CapabilityBlock
          appName={appName}
          capabilities={[]}
          deriveState="failed"
          onRetry={handleRetry}
        />
        <CloseButton onClose={onClose} />
      </PanelShell>
    );
  }

  // Ready - show chips + optional nudge.
  if (entry.deriveState === "ready") {
    return (
      <PanelShell>
        <CapabilityBlock
          appName={appName}
          capabilities={entry.capabilities}
          deriveState="ready"
        />
        {entry.suggestedPrompt && (
          <div style={{ marginTop: 10 }}>
            <Link
              href={`/pace?prefill=${encodeURIComponent(entry.suggestedPrompt)}`}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "6px 14px",
                borderRadius: 8,
                background: tokens.bg.paceCard,
                border: `1px solid ${tokens.border.default}`,
                color: tokens.accent.violetLight,
                fontSize: 13,
                fontWeight: 500,
                textDecoration: "none",
                cursor: "pointer",
              }}
            >
              Ask Pace →
            </Link>
          </div>
        )}
        <CloseButton onClose={onClose} />
      </PanelShell>
    );
  }

  // Exhaustive guard - should never reach here.
  return null;
}

// ── Sub-components ─────────────────────────────────────────────────────────────

function PanelShell({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        marginTop: 12,
        padding: "14px 16px",
        borderRadius: 10,
        background: tokens.bg.elevated,
        border: `1px solid ${tokens.border.default}`,
        display: "flex",
        flexDirection: "column",
        gap: 10,
      }}
    >
      {children}
    </div>
  );
}

function CloseButton({ onClose }: { onClose: () => void }) {
  return (
    <button
      type="button"
      onClick={onClose}
      aria-label="Close"
      style={{
        alignSelf: "flex-end",
        background: "transparent",
        border: "none",
        color: tokens.fg.muted,
        cursor: "pointer",
        fontSize: 12,
        padding: "2px 6px",
      }}
    >
      Done
    </button>
  );
}

/** Border-ring spinner. Motion comes from Tailwind's built-in `animate-spin`
 *  utility (already used by every other loading spinner in this folder, e.g.
 *  AgentActionHistory.tsx), which keeps the rule live in
 *  Tailwind 4's tree-shaken output. */
function Spinner() {
  return (
    <span
      role="status"
      aria-label="Loading"
      className="animate-spin"
      style={{
        width: 12,
        height: 12,
        borderRadius: "50%",
        border: `2px solid ${tokens.border.strong}`,
        borderTopColor: tokens.accent.violetLight,
        display: "inline-block",
        flexShrink: 0,
      }}
    />
  );
}
