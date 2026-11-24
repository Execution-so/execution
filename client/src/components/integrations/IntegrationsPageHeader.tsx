import { ReactNode } from "react";
import { Plug } from "lucide-react";
import { tokens } from "@/lib/design-tokens";
import { integrationsCopy } from "@/lib/copy/integrations";

/**
 * v2 Integrations page header (B2 §1).
 *
 * Renders the page icon tile + title + subtitle, with an optional `tabs`
 * slot for the parent's segmented Connections / Agent Action History
 * toggle. Inline-style + tokens to stay on-spec with the v2 design system.
 */

export type IntegrationsPageHeaderProps = {
  tabs?: ReactNode;
  /** Pace proposes nothing in the workspace's tools, so the subtitle does not promise write-back. */
  readOnly?: boolean;
};

export function IntegrationsPageHeader({ tabs, readOnly }: IntegrationsPageHeaderProps) {
  return (
    <div style={{ marginBottom: 18 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          marginBottom: 6,
        }}
      >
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
          <Plug size={18} style={{ color: tokens.accent.violetLight }} />
        </div>
        <div>
          <h1
            style={{
              font: `600 22px/1.2 ${tokens.font.sans}`,
              color: tokens.fg[1],
              margin: 0,
            }}
          >
            {integrationsCopy.header.title}
          </h1>
          <p
            style={{
              font: `400 13px/1.4 ${tokens.font.sans}`,
              color: tokens.fg[4],
              margin: "4px 0 0",
              maxWidth: 720,
            }}
          >
            {readOnly ? integrationsCopy.header.subtitleReadOnly : integrationsCopy.header.subtitle}
          </p>
        </div>
      </div>
      {tabs}
    </div>
  );
}
