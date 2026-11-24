import { useInitiative } from "@/hooks/use-api";
import { useAuth } from "@/context/AuthContext";
import { useWorkspaceIntegrations } from "@/hooks/use-integrations";
import { useGithubInstallation } from "@/hooks/use-github-app";
import { IntegrationSyncSection } from "@/components/dashboard/IntegrationSyncSection";
import { GitHubMappingPicker } from "./GitHubMappingPicker";
import { ShippingPulseBadge } from "./ShippingPulseBadge";
import { RailLabel } from "@/components/shared/Atoms";
import { tokens } from "@/lib/design-tokens";

interface Props {
  workspaceId: string;
  initiativeId: string;
}

/**
 * "Linked work" rail section.
 *
 * Composes the existing IntegrationSyncSection (Linear + Jira) and
 * GitHubMappingPicker components - same building blocks the pre-v2
 * detail page used. Each child brings its own card chrome, so this
 * component just stacks them and adds an empty-state line when no
 * integrations are connected at workspace level + no GitHub app.
 *
 * Visibility rules mirror the pre-v2 logic:
 *   - showLinear = currently linked to Linear, OR Linear active and not
 *     yet linked to Jira (an initiative can only link to one of them)
 *   - showJira   = mirror image
 *   - showGithub = GitHub app installed at workspace level
 */
export function InitiativeRailLinkedWork({ workspaceId, initiativeId }: Props) {
  const { data } = useInitiative(workspaceId, initiativeId);
  const { currentWorkspace } = useAuth();
  const { data: integrationsData } = useWorkspaceIntegrations(workspaceId);
  const { data: githubInstallation } = useGithubInstallation();

  const initiative = data?.initiative;

  const activeIntegrationTypes = new Set(
    (integrationsData?.data ?? [])
      .filter((i) => i.status === "active")
      .map((i) => i.integrationType),
  );
  const linkedType = initiative?.externalIntegrationType ?? null;
  const showLinear =
    linkedType === "linear" ||
    (activeIntegrationTypes.has("linear") && linkedType !== "jira");
  const showJira =
    linkedType === "jira" ||
    (activeIntegrationTypes.has("jira") && linkedType !== "linear");
  const showGithub = !!githubInstallation;

  const canEdit = currentWorkspace?.role !== "viewer";

  // No integrations connected anywhere → single tiny rail card directing
  // the user to Settings. Same shape as the other rail cards.
  if (!showLinear && !showJira && !showGithub) {
    return (
      <div
        className="rounded-lg p-4"
        style={{
          background: tokens.bg.surface,
          border: `1px solid ${tokens.border.default}`,
        }}
      >
        <RailLabel>LINKED WORK</RailLabel>
        <div className="text-sm" style={{ color: tokens.fg[4] }}>
          Connect Linear, Jira, or GitHub in{" "}
          <a
            href="/settings?section=integrations"
            className="hover:underline"
            style={{ color: tokens.accent.violetLight }}
          >
            Settings → Integrations
          </a>{" "}
          to link work here.
        </div>
      </div>
    );
  }

  // At least one integration is available → mount the sync sections.
  // Each child renders its own card chrome, so they sit as siblings of
  // the other rail cards. The header card keeps the visual rhythm
  // consistent with KR Alignment / People / Settings.
  return (
    <div className="space-y-3">
      <div
        className="rounded-lg p-4"
        style={{
          background: tokens.bg.surface,
          border: `1px solid ${tokens.border.default}`,
        }}
      >
        <RailLabel>LINKED WORK</RailLabel>
        <div className="text-xs" style={{ color: tokens.fg.muted }}>
          {linkedType
            ? "Synced hourly. Manual progress is replaced on next sync."
            : "Link a project to auto-sync progress."}
        </div>
      </div>

      {showLinear && initiative && (
        <IntegrationSyncSection
          initiative={initiative}
          canEdit={canEdit}
          integrationType="linear"
        />
      )}
      {showJira && initiative && (
        <IntegrationSyncSection
          initiative={initiative}
          canEdit={canEdit}
          integrationType="jira"
        />
      )}
      {showGithub && initiative && (
        <>
          <GitHubMappingPicker initiativeId={initiative.id} />
          <div className="flex items-center gap-2 px-1">
            <span
              className="text-[10px] font-bold uppercase tracking-widest"
              style={{ color: tokens.fg.muted }}
            >
              Shipping pulse
            </span>
            <ShippingPulseBadge initiativeId={initiative.id} />
          </div>
        </>
      )}
    </div>
  );
}
