/**
 * IntegrationsConnectionSummary: "Connected sources" rows at the top of
 * Settings -> Integrations (spec 6.11: rows, not a summary card).
 *
 * One row per active integration: a coloured glyph tile, the source name,
 * a "synced <ago>" caption, and a Revoke action (`.btn-line`, `--drift`
 * text) that confirms before calling `useDisconnectIntegration`. Empty
 * state: "No sources yet. Pace reads more with each one." Either way, a
 * "Manage sources" link to the full /integrations page sits under the list
 * (E12: that page stays the place for connecting new sources).
 *
 * No per-source item count exists anywhere in the API response today (grepped
 * `IntegrationItem` and the server route). Rather than invent a number, the
 * row only shows the sync recency, which is real data.
 */

import { Fragment, useState } from "react";
import { Link } from "wouter";
import { formatDistanceToNow } from "date-fns";
import { toast } from "sonner";
import {
  useWorkspaceIntegrations,
  useDisconnectIntegration,
  type IntegrationItem,
} from "@/hooks/use-integrations";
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
import { settingsCopy } from "@/lib/copy/settings";

const TYPE_NAMES: Record<string, string> = {
  jira: "Jira",
  linear: "Linear",
  clickup: "ClickUp",
  slack: "Slack",
};

// The kit's mono-tag hues, one per source type, so each glyph tile reads as
// a distinct flat colour instead of a brand logo.
const TYPE_GLYPH: Record<string, string> = {
  jira: "var(--ed-accent)",
  linear: "var(--ink-2)",
  clickup: "var(--caution)",
  slack: "var(--steady)",
};

export function IntegrationsConnectionSummary({ workspaceId }: { workspaceId: string }) {
  const { data, isLoading } = useWorkspaceIntegrations(workspaceId);
  const disconnect = useDisconnectIntegration(workspaceId);
  const [revokeTarget, setRevokeTarget] = useState<IntegrationItem | null>(null);
  const [revokeError, setRevokeError] = useState<{ id: string; message: string } | null>(null);
  const connected = (data?.data ?? []).filter((i) => i.status === "active");

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    const target = revokeTarget;
    const name = TYPE_NAMES[target.integrationType] || target.integrationType;
    try {
      await disconnect.mutateAsync(target.id);
      toast.success(`${name} revoked`);
      setRevokeTarget(null);
      setRevokeError(null);
    } catch (err) {
      setRevokeTarget(null);
      setRevokeError({
        id: target.id,
        message: err instanceof Error ? err.message : `Couldn't revoke ${name}`,
      });
    }
  };

  if (isLoading) {
    return <p className="caption">Loading…</p>;
  }

  return (
    <div>
      {connected.length === 0 ? (
        <p className="text-(--ink-2)" data-testid="no-sources-yet">
          {settingsCopy.cards.integrations.noSourcesYet}
        </p>
      ) : (
        <div>
          {connected.map((integration) => {
            const name = TYPE_NAMES[integration.integrationType] || integration.integrationType;
            return (
              <Fragment key={integration.id}>
                <div className="setrow" data-testid={`source-row-${integration.id}`}>
                  <div className="flex items-center gap-3">
                    <span
                      className="glyph"
                      aria-hidden
                      style={{ background: TYPE_GLYPH[integration.integrationType] || "var(--ink-3)" }}
                    />
                    <div>
                      <div className="label" style={{ textTransform: "none", letterSpacing: 0 }}>
                        {integration.integrationName || name}
                      </div>
                      <p className="caption" style={{ marginTop: 2 }}>
                        {integration.lastSyncedAt
                          ? `Synced ${formatDistanceToNow(new Date(integration.lastSyncedAt), { addSuffix: true })}`
                          : "Not synced yet"}
                      </p>
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      className="btn btn-line btn-sm rowaction text-(--drift)"
                      onClick={() => setRevokeTarget(integration)}
                      data-testid={`revoke-${integration.id}`}
                    >
                      Revoke
                    </button>
                  </div>
                </div>
                {revokeError?.id === integration.id && (
                  <div className="alert-drift" role="alert" style={{ marginTop: -6, marginBottom: 8 }}>
                    {revokeError.message}
                  </div>
                )}
              </Fragment>
            );
          })}
        </div>
      )}

      <div className="flex justify-end" style={{ marginTop: 14 }}>
        <Link href="/integrations" asChild>
          <a href="/integrations" className="btn btn-line btn-sm">
            {settingsCopy.cards.integrations.manageSources}
          </a>
        </Link>
      </div>

      <AlertDialog open={!!revokeTarget} onOpenChange={(open) => !open && setRevokeTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{settingsCopy.cards.integrations.revokeConfirm.title}</AlertDialogTitle>
            <AlertDialogDescription>
              {settingsCopy.cards.integrations.revokeConfirm.description}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{settingsCopy.cards.integrations.revokeConfirm.cancel}</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleRevoke}
              disabled={disconnect.isPending}
              className="bg-(--drift) hover:opacity-90"
            >
              {disconnect.isPending ? "Revoking…" : settingsCopy.cards.integrations.revokeConfirm.confirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
