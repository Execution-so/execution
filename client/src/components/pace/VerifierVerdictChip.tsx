import { useState } from "react";
import { tokens } from "@/lib/design-tokens";

export type VerifierVerdictIssue = {
  type: "ungrounded_claim" | "unwarranted_bridge" | "missing_evidence";
  claim: string;
  reason: string;
};

export type VerifierVerdictChipProps = {
  grounded: boolean;
  issues: VerifierVerdictIssue[];
  confidence: number;
};

export function VerifierVerdictChip({ grounded, issues, confidence }: VerifierVerdictChipProps) {
  const [expanded, setExpanded] = useState(false);
  if (grounded) {
    return (
      <div
        style={{
          display: "inline-flex", alignItems: "center", gap: 4,
          padding: "2px 8px", borderRadius: 999, fontSize: 12,
          color: tokens.status.tonalFg.green,
          background: tokens.status.tonalBg.green,
          border: `1px solid ${tokens.status.tonalBorder.green}`,
        }}
        title={`Grounded · confidence ${(confidence * 100).toFixed(0)}%`}
      >
        ✓ Grounded
      </div>
    );
  }
  return (
    <div style={{ marginTop: 8 }}>
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        aria-label={expanded ? "hide issues" : "show issues"}
        aria-expanded={expanded}
        style={{
          display: "inline-flex", alignItems: "center", gap: 4,
          padding: "2px 8px", borderRadius: 999, fontSize: 12,
          color: tokens.status.tonalFg.amber,
          background: tokens.status.tonalBg.amber,
          border: `1px solid ${tokens.status.tonalBorder.amber}`,
          cursor: "pointer",
        }}
      >
        ⚠ {issues.length} {issues.length === 1 ? "issue" : "issues"}
      </button>
      {expanded && (
        <div role="region" aria-label="Verifier issues"
          style={{
            marginTop: 6, padding: 8, borderRadius: 6,
            border: `1px solid ${tokens.border.default}`,
            background: tokens.bg.elevated,
          }}
        >
          {issues.map((issue, i) => (
            <div key={i} style={{ marginBottom: i < issues.length - 1 ? 8 : 0 }}>
              <div style={{ fontSize: 12, color: tokens.fg[3] }}>{issue.type.replace(/_/g, " ")}</div>
              <div style={{ fontSize: 13, color: tokens.fg[1], marginTop: 2 }}>{issue.claim}</div>
              <div style={{ fontSize: 12, color: tokens.fg[3], marginTop: 2 }}>{issue.reason}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
