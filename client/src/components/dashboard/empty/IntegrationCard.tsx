/**
 * IntegrationCard - empty-state integration tile for the welcome dashboard.
 *
 * Used in `PageMomentumEmpty` integrations grid: each tile shows an
 * integration logo, its name + sub-label (repo / workspace name), a "why this
 * matters" explanation, and a tier-aware CTA depending on connection state.
 *
 * Design source: `get-velocity-v2-newdashboardscreens/project/app-pages/PageMomentumEmpty.jsx`
 * lines 131-199 (IntegrationCard composite), re-themed on the editorial kit
 * (DESIGN.md 0.5): `.toolcard` (+ `.on` when connected, same as
 * `OnboardingToolCard`), `.stamp-steady` LIVE, `.btn` CTAs. No inline style.
 *
 * Three visual states:
 *   - connected     -> LIVE stamp + "Configure" button
 *   - pending       -> ink "Finish setup" CTA
 *   - not_connected -> outlined "Connect" CTA
 *
 * The embedded SVG logo map is inlined per the design file rather than
 * pulled from lucide-react, because each provider has its own brand mark
 * with specific colors.
 */
import { ReactNode } from "react";
import { Clock, ExternalLink } from "lucide-react";
import { cn } from "@/lib/utils";

export type IntegrationStatus = "connected" | "pending" | "not_connected";

export type IntegrationId =
  | "github"
  | "slack"
  | "linear"
  | "jira"
  | "notion"
  | "google";

export interface IntegrationCardProps {
  id: IntegrationId;
  name: string;
  sub: string;
  status: IntegrationStatus;
  why: string;
  /** Footer label in the "connected" state. No caller wires a real sync time yet, so the default is a plain "Connected" rather than a made-up "2 min ago". */
  syncedLabel?: string;
  onConnectClick?: () => void;
  onConfigureClick?: () => void;
}

const INTEGRATION_LOGOS: Record<IntegrationId, ReactNode> = {
  github: (
    <svg width="20" height="20" viewBox="0 0 24 24" className="fill-(--ink-2)" aria-hidden>
      <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z" />
    </svg>
  ),
  slack: (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden>
      <path
        fill="#E01E5A"
        d="M5.042 15.165a2.528 2.528 0 11-5.057 0 2.528 2.528 0 012.528-2.528h2.529v2.528z"
      />
      <path
        fill="#E01E5A"
        d="M6.313 15.165a2.528 2.528 0 015.057 0v6.323a2.528 2.528 0 11-5.057 0v-6.323z"
      />
      <path
        fill="#36C5F0"
        d="M8.842 5.042a2.528 2.528 0 110-5.057 2.528 2.528 0 012.528 2.528v2.529H8.842z"
      />
      <path
        fill="#36C5F0"
        d="M8.842 6.313a2.528 2.528 0 010 5.057H2.521a2.528 2.528 0 110-5.057h6.321z"
      />
      <path
        fill="#2EB67D"
        d="M18.956 8.842a2.528 2.528 0 115.057 0 2.528 2.528 0 01-2.528 2.528h-2.529V8.842z"
      />
      <path
        fill="#2EB67D"
        d="M17.685 8.842a2.528 2.528 0 01-5.057 0V2.521a2.528 2.528 0 115.057 0v6.321z"
      />
      <path
        fill="#ECB22E"
        d="M15.165 18.956a2.528 2.528 0 110 5.057 2.528 2.528 0 01-2.528-2.528v-2.529h2.528z"
      />
      <path
        fill="#ECB22E"
        d="M15.165 17.685a2.528 2.528 0 010-5.057h6.323a2.528 2.528 0 110 5.057h-6.323z"
      />
    </svg>
  ),
  linear: (
    <svg width="20" height="20" viewBox="0 0 100 100" aria-hidden>
      <defs>
        <linearGradient id="ic-linear-grad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#5E6AD2" />
          <stop offset="100%" stopColor="#9DA0F1" />
        </linearGradient>
      </defs>
      <path
        fill="url(#ic-linear-grad)"
        d="M1.22 60.42c-.56-2.64.6-5.36 2.71-7.07L46.93 11.6c2.7-2.18 6.7-2 9.21.41L88.4 43.3c2.51 2.4 2.7 6.4.42 9.1L46.45 95.4c-1.71 2.1-4.43 3.27-7.07 2.7C19.36 93.84 4.9 79.4 1.22 60.42z"
      />
    </svg>
  ),
  jira: (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden>
      <path
        fill="#2684FF"
        d="M11.571 11.513H0a5.218 5.218 0 005.232 5.215h2.13v2.057A5.215 5.215 0 0012.575 24V12.518a1.005 1.005 0 00-1.005-1.005zm5.723-5.756H5.736a5.215 5.215 0 005.215 5.214h2.129v2.058a5.218 5.218 0 005.215 5.214V6.762a1.005 1.005 0 00-1.001-1.005zM23.013 0H11.456a5.215 5.215 0 005.215 5.215h2.129v2.057A5.215 5.215 0 0024 12.483V1.005A1.005 1.005 0 0023.013 0z"
      />
    </svg>
  ),
  notion: (
    <svg width="20" height="20" viewBox="0 0 24 24" className="fill-(--ink-2)" aria-hidden>
      <path d="M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.968c-.42-.326-.981-.7-2.055-.607L3.01 2.295c-.466.046-.56.28-.374.466zm.793 3.08v13.904c0 .747.373 1.027 1.214.98l14.523-.84c.841-.046.935-.56.935-1.167V6.354c0-.606-.233-.933-.748-.887l-15.177.887c-.56.047-.747.327-.747.933zm14.337.745c.093.42 0 .84-.42.888l-.7.14v10.264c-.608.327-1.168.514-1.635.514-.748 0-.935-.234-1.495-.933l-4.577-7.186v6.952L12.21 19s0 .84-1.168.84l-3.222.186c-.093-.186 0-.653.327-.746l.84-.233V9.854L7.822 9.76c-.094-.42.14-1.026.793-1.073l3.456-.233 4.764 7.279v-6.44l-1.215-.139c-.093-.514.28-.887.747-.933z" />
    </svg>
  ),
  google: (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden>
      <rect x="3" y="4" width="18" height="17" rx="2" fill="#4285F4" />
      <rect x="3" y="4" width="18" height="4" fill="#1A73E8" />
      <text
        x="12"
        y="17"
        fontSize="9"
        fontWeight="700"
        fontFamily="var(--sans)"
        fill="#fff"
        textAnchor="middle"
      >
        10
      </text>
      <rect x="7" y="2" width="2" height="4" rx="1" fill="#1A73E8" />
      <rect x="15" y="2" width="2" height="4" rx="1" fill="#1A73E8" />
    </svg>
  ),
};

export function IntegrationCard({
  id,
  name,
  sub,
  status,
  why,
  syncedLabel = "Connected",
  onConnectClick,
  onConfigureClick,
}: IntegrationCardProps) {
  const isConnected = status === "connected";
  const isPending = status === "pending";

  return (
    <div
      data-testid={`integration-card-${id}`}
      data-status={status}
      className={cn("toolcard", isConnected && "on")}
    >
      <div className="flex items-center gap-2.5">
        <div
          aria-hidden="true"
          className="w-9 h-9 rounded-(--r-md) shrink-0 bg-(--surface) border border-(--rule) flex items-center justify-center"
        >
          {INTEGRATION_LOGOS[id]}
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="truncate">{name}</h3>
          <p className="caption truncate">{sub}</p>
        </div>
        {isConnected && (
          <span
            data-testid={`integration-card-${id}-live`}
            className="stamp stamp-steady"
          >
            <span className="dot bg-(--steady)" />
            LIVE
          </span>
        )}
      </div>
      <p className="caption min-h-8">{why}</p>
      {isConnected ? (
        <div className="flex items-center justify-between gap-2">
          <span className="caption">{syncedLabel}</span>
          <button
            type="button"
            onClick={onConfigureClick}
            data-testid={`integration-card-${id}-configure`}
            className="btn btn-line btn-sm"
          >
            Configure
          </button>
        </div>
      ) : isPending ? (
        <button
          type="button"
          onClick={onConnectClick}
          data-testid={`integration-card-${id}-finish-setup`}
          className="btn btn-ink btn-sm btn-block"
        >
          <Clock size={12} />
          Finish setup
        </button>
      ) : (
        <button
          type="button"
          onClick={onConnectClick}
          data-testid={`integration-card-${id}-connect`}
          className="btn btn-line btn-sm btn-block"
        >
          <ExternalLink size={12} />
          Connect
        </button>
      )}
    </div>
  );
}

// Re-export the logos in case other surfaces need them
export { INTEGRATION_LOGOS };
