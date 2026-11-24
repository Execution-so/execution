import { statusIsConnectable, type CatalogEntryWire } from "@shared/integration-catalog";
import { cn } from "@/lib/utils";
import { isNativeKind, useCatalogApps } from "@/lib/native-kinds";

// Native kinds connect via popup / GitHub redirect; everything else is a Composio card.

// Canonical brand casing for known catalogKeys - catalog displayNames are not
// always brand-correct (e.g. "Github"). The wire displayName is the fallback.
const BRAND_DISPLAY_NAMES: Record<string, string> = {
  github: "GitHub",
  clickup: "ClickUp",
  hubspot: "HubSpot",
  posthog: "PostHog",
  googledrive: "Google Drive",
};

export type ToolCardState = "idle" | "connecting" | "connected" | "failed";

interface Props {
  tool: CatalogEntryWire;
  /** Defaults to false: only the roster grid (which always knows the flag) passes it explicitly. */
  composioConnectEnabled?: boolean;
  /** curated roster blurb; falls back to tool.capabilityBlurb (search). */
  blurb?: string;
  state: ToolCardState;
  onConnect: () => void;
  onRetry: () => void;
}

export function OnboardingToolCard({
  tool,
  composioConnectEnabled = false,
  blurb,
  state,
  onConnect,
  onRetry,
}: Props) {
  const catalogApps = useCatalogApps();
  const isComposioCard = tool.catalogKey !== "github" && !isNativeKind(tool.catalogKey, catalogApps);
  // A Composio card with connections disabled shows neutral "Coming soon" (never a dead button).
  const comingSoon = (isComposioCard && !composioConnectEnabled) || !statusIsConnectable(tool.status);
  const description = blurb ?? tool.capabilityBlurb ?? "";
  const displayName = BRAND_DISPLAY_NAMES[tool.catalogKey] ?? tool.displayName;

  return (
    <div
      data-testid={`onboarding-tool-${tool.catalogKey}`}
      className={cn("toolcard", state === "connected" && "on")}
    >
      <div className="flex items-center gap-3.5 min-w-0">
        {/* Logo or initial-block fallback (CatalogTile pattern). */}
        {tool.logoUrl ? (
          <img
            src={tool.logoUrl}
            alt=""
            width={36}
            height={36}
            className="rounded-(--r-md) shrink-0"
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).style.display = "none";
            }}
          />
        ) : (
          <div
            aria-hidden="true"
            className="w-9 h-9 rounded-(--r-md) shrink-0 bg-(--paper-2) border border-(--rule) flex items-center justify-center font-bold text-(--ink-3) text-(length:--step-0)"
          >
            {displayName.charAt(0)}
          </div>
        )}

        {/* Name + blurb */}
        <div className="flex-1 min-w-0">
          <div className="font-semibold text-(length:--step--1) text-(--ink-1) truncate">{displayName}</div>
          <div className="text-(length:--step--1) text-(--ink-3) truncate mt-0.5">{description}</div>
        </div>
      </div>

      {/* Action slot - exactly one of: failed / connected / connecting / coming-soon / connect. */}
      {state === "failed" ? (
        <div>
          <p role="alert" className="alert-drift">
            Could not connect. Try again.
          </p>
          <button type="button" className="btn btn-line btn-sm btn-block mt-2" onClick={onRetry}>
            Try again
          </button>
        </div>
      ) : state === "connected" ? (
        <span data-testid="tool-connected" className="stamp stamp-steady">
          CONNECTED
        </span>
      ) : state === "connecting" ? (
        <span className="stamp stamp-accent" aria-busy="true">
          CONNECTING...
        </span>
      ) : comingSoon ? (
        <span className="stamp stamp-quiet">Coming soon</span>
      ) : (
        <button type="button" className="btn btn-line btn-block" onClick={onConnect}>
          + Connect
        </button>
      )}
    </div>
  );
}
