import { GitCommitHorizontal, RefreshCw } from "lucide-react";
import { tokens } from "@/lib/design-tokens";
import { commitMappingsCopy } from "@/lib/copy/commitMappings";

/**
 * Header of the Pull Requests page (once "Commit Mappings") - page chrome
 * only. Title + subtitle + a single Recompute action that re-runs Pace's
 * mapping inference. Mirrors the v2 RoadmapHeader inline-style pattern.
 */

export type CommitMappingsHeaderProps = {
  onRecompute: () => void;
  isRecomputing: boolean;
};

export function CommitMappingsHeader({ onRecompute, isRecomputing }: CommitMappingsHeaderProps) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "space-between",
        gap: 16,
        marginBottom: 18,
        flexWrap: "wrap",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <div
          style={{
            width: 36,
            height: 36,
            borderRadius: 10,
            background: `${tokens.accent.violet}1A`,
            border: `1px solid ${tokens.accent.violet}33`,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <GitCommitHorizontal size={18} style={{ color: tokens.accent.violetLight }} />
        </div>
        <div>
          <h1
            data-testid="commit-mappings-title"
            style={{ font: `600 22px/1.2 ${tokens.font.sans}`, color: tokens.fg[1], margin: 0 }}
          >
            {commitMappingsCopy.header.title}
          </h1>
          <p style={{ font: `400 13px/1.4 ${tokens.font.sans}`, color: tokens.fg[4], margin: "4px 0 0" }}>
            {commitMappingsCopy.header.subtitle}
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={onRecompute}
        disabled={isRecomputing}
        aria-label="Recompute commit mappings"
        data-testid="commit-mappings-recompute"
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 7,
          padding: "8px 12px",
          borderRadius: 8,
          background: tokens.bg.elevated,
          border: `1px solid ${tokens.border.default}`,
          color: tokens.fg[2],
          font: `500 12px/1 ${tokens.font.sans}`,
          cursor: isRecomputing ? "wait" : "pointer",
          opacity: isRecomputing ? 0.6 : 1,
        }}
      >
        <RefreshCw size={12} className={isRecomputing ? "animate-spin" : ""} />
        {commitMappingsCopy.recompute}
      </button>
    </div>
  );
}
