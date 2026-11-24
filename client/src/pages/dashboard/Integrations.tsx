import { useEffect } from "react";
import { Link, useLocation } from "wouter";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { githubReturnError, useGithubAppStatus, useGithubReturn } from "@/hooks/use-github-app";
import { GithubAppSetup } from "@/components/github/GithubAppSetup";
import { IntegrationsCatalog } from "@/components/integrations/IntegrationsCatalog";
import { SignalsPanel } from "@/components/integrations/SignalsPanel";
import { TrackedMetricsPanel, PendingSignalSuggestions, editionNav } from "@/edition";
import { IntegrationsPageHeader } from "@/components/integrations/IntegrationsPageHeader";
import { PaceSays } from "@/components/pace/PaceSays";
import { tokens } from "@/lib/design-tokens";
import { integrationsCopy } from "@/lib/copy/integrations";

const agentActivityLinkStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  font: `500 13px/1 ${tokens.font.sans}`,
  color: tokens.accent.violetLight,
  textDecoration: "none",
};

export default function Integrations() {
  const { currentWorkspace } = useAuth();
  const [, setLocation] = useLocation();
  // Cloud Free and self-host: Pace reads the tools and writes to none of them.
  const readOnly = currentWorkspace?.features?.agentActions === false;

  // The GitHub tile sends the browser to GitHub, and GitHub sends it back here
  // with the answer in the address. Nothing used to read it, so a refused
  // install came back looking like a page nobody had touched.
  const githubReturn = useGithubReturn();
  // An app GitHub could not set up is said on the page, not in a toast: the
  // line names something to clean up on GitHub, and a toast is gone in seconds.
  const appFailed =
    githubReturn?.reason === "app_registration_failed" ? integrationsCopy.githubReturn.appFailed : null;
  useEffect(() => {
    if (!githubReturn || appFailed) return;
    if (githubReturn.outcome === "installed") toast.success(integrationsCopy.githubReturn.installed);
    else toast.error(githubReturnError(githubReturn));
  }, [githubReturn, appFailed]);

  // A self-hosted server with no GitHub App: an admin of its first workspace
  // can have GitHub create one from here. Everywhere else this says no.
  const githubApp = useGithubAppStatus();

  return (
    <>
      <IntegrationsPageHeader readOnly={readOnly} />

      <div style={{ marginBottom: 24 }}>
        <PaceSays dismissible>{readOnly ? integrationsCopy.paceSaysReadOnly : integrationsCopy.paceSays}</PaceSays>
      </div>

      {/* The agent action log used to live in a tab here; it now has its own
          route (paid). Keep it discoverable from where it used to be. */}
      {!readOnly && editionNav.some((item) => item.href === "/pace/activity") && (
        <div style={{ marginBottom: 24 }}>
          <Link href="/pace/activity" style={agentActivityLinkStyle}>
            Agent activity →
          </Link>
        </div>
      )}

      {githubApp.data?.canRegister ? (
        <section aria-labelledby="github-app-setup" className="mb-6">
          <div className="rulehead">
            <h2 id="github-app-setup">{integrationsCopy.githubApp.heading}</h2>
          </div>
          <GithubAppSetup status={githubApp.data} returnTo="/integrations" returnError={appFailed} />
        </section>
      ) : (
        // No button to say it beside (someone else made the app meanwhile, or
        // the role changed): the line stands alone, once the answer is in.
        appFailed &&
        !githubApp.isPending && (
          <div className="alert-drift mb-6 max-w-(--measure)" role="alert">
            {appFailed}
          </div>
        )
      )}

      {/* Catalog - Browse & Connect (Task 4). Renders the full Composio
          catalog with search + category chips + Manage slide-over. */}
      {currentWorkspace ? (
        <IntegrationsCatalog
          workspaceId={currentWorkspace.id}
          workspaceRole={currentWorkspace.role ?? "viewer"}
          readOnly={readOnly}
        />
      ) : null}

      {/* Tracked Metrics panel - the member-facing trust surface for
          "Pace moves my numbers" (D1 replace-and-absorb: labeled tracked
          metrics live here; SignalsPanel below shows only non-tracked raw
          signals). Self-hides on 404 (flag off). Pending pill navigates to
          the relocated agent activity log. */}
      {currentWorkspace?.id && TrackedMetricsPanel ? (
        <div style={{ marginTop: 24 }}>
          <TrackedMetricsPanel
            workspaceId={currentWorkspace.id}
            onNavigateToAgentActions={() => setLocation("/pace/activity")}
          />
        </div>
      ) : null}

      {/* External Signals Fabric - admin-gated "what Pace sees" read surface.
          Renders nothing unless the server flag is on. The read answers 403 to
          a member, so members are not asked. */}
      {currentWorkspace?.id && ["owner", "admin"].includes(currentWorkspace.role ?? "") ? (
        <div style={{ marginTop: 24 }}>
          <SignalsPanel workspaceId={currentWorkspace.id} />
        </div>
      ) : null}

      {/* Onboarding surface - workspace-wide pending signal→KR suggestions.
          Heading lives inside PendingSignalSuggestions so when the flag is off
          (404 → null) the heading disappears too (no orphaned UI). */}
      {currentWorkspace?.id && PendingSignalSuggestions ? (
        <div style={{ marginTop: 24 }}>
          <PendingSignalSuggestions workspaceId={currentWorkspace.id} />
        </div>
      ) : null}
    </>
  );
}
