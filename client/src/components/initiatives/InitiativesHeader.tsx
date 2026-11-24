import { ChevronRight, ExternalLink, Plus } from "lucide-react";
import { Link } from "wouter";
import { tokens } from "@/lib/design-tokens";
import { initiativesCopy } from "@/lib/copy/initiatives";

/**
 * v2 header for the Initiatives page (B3). Title + subtitle + a "23
 * initiatives · 1 drifting · 2 blocked" violet count line + Export +
 * gradient "New initiative" CTA. The gradient CTA is the page's single
 * gradient surface (visual budget §5-1 per screen).
 */

export type InitiativesHeaderProps = {
  total: number;
  drifting: number;
  blocked: number;
  onExport: () => void;
  onNewInitiative: () => void;
  newInitiativeDisabled?: boolean;
};

export function InitiativesHeader({
  total,
  drifting,
  blocked,
  onExport,
  onNewInitiative,
  newInitiativeDisabled,
}: InitiativesHeaderProps) {
  return (
    <div className="mb-5">
      {/* Breadcrumb */}
      <div
        className="flex items-center gap-2 mb-3"
        style={{ font: '500 12px/1 Inter, system-ui, sans-serif' }}
      >
        <Link href="/dashboard">
          <span className="cursor-pointer" style={{ color: tokens.fg[4] }}>
            Home
          </span>
        </Link>
        <ChevronRight size={12} style={{ color: tokens.fg.muted }} />
        <span style={{ color: tokens.fg[1] }}>{initiativesCopy.title}</span>
      </div>

      <div className="flex items-start justify-between gap-4 flex-wrap" data-coachmark-anchor="initiatives-header">
        <div>
          <h1
            style={{
              font: '700 30px/1.1 Inter, system-ui, sans-serif',
              letterSpacing: "-0.025em",
              color: tokens.fg[1],
              margin: 0,
            }}
          >
            {initiativesCopy.title}
          </h1>
          <p
            style={{
              font: '400 13.5px/1.5 Inter, system-ui, sans-serif',
              color: tokens.fg[4],
              margin: "6px 0 0",
              maxWidth: 720,
            }}
          >
            {initiativesCopy.subtitle}{" "}
            <span style={{ color: tokens.accent.violetLight }}>
              {initiativesCopy.countLine(total, drifting, blocked)}
            </span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="initiatives-export"
            onClick={onExport}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
              padding: "8px 14px",
              borderRadius: 8,
              background: tokens.bg.surface,
              border: `1px solid ${tokens.border.default}`,
              font: '500 12.5px/1 Inter, system-ui, sans-serif',
              color: tokens.fg[3],
              cursor: "pointer",
            }}
          >
            <ExternalLink size={11} color={tokens.fg.muted} />
            {initiativesCopy.actions.export}
          </button>
          <button
            type="button"
            data-testid="initiatives-new"
            onClick={onNewInitiative}
            disabled={newInitiativeDisabled}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
              padding: "8px 14px",
              borderRadius: 8,
              background: tokens.gradient.primary,
              border: `1px solid ${tokens.accent.violet}80`,
              font: '600 12.5px/1 Inter, system-ui, sans-serif',
              color: tokens.bg.canvas,
              cursor: newInitiativeDisabled ? "not-allowed" : "pointer",
              boxShadow: tokens.gradient.primaryShadow,
              opacity: newInitiativeDisabled ? 0.55 : 1,
            }}
          >
            <Plus size={11} color={tokens.bg.canvas} />
            {initiativesCopy.actions.newInitiative}
          </button>
        </div>
      </div>
    </div>
  );
}
