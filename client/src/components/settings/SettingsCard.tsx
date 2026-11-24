import type { ReactNode } from "react";
import { tokens } from "@/lib/design-tokens";

/**
 * SettingsCard: ruled-section chrome for a settings page body (G2: rules,
 * not boxes, for secondary sections; spec 6.11).
 *
 * Renders a `.rulehead` (mono-uppercase `<h2>` + a hairline that fills the
 * rest of the row) instead of a bordered/backgrounded card. The API is
 * unchanged from the earlier card version, only the skin moved, so every
 * existing caller (`Settings.tsx`, `NotificationsPanel`, `SecurityPanel`,
 * `TeamsPanel`, `TeamMembersPanel`) keeps working without a call-site edit.
 *
 * Two icon-tile styles carried over from the card version:
 *
 *   `gradient`:     the one gradient surface allowed per page.
 *   `flat-outline`: a small bordered glyph tile. The default.
 *
 * `accent="danger"` marks Danger Zone sections: the section gets a `--drift`
 * top rule instead of no rule, and the heading + icon pick up the drift
 * colour. No background fill, no left border (only `.pacecard` gets a left
 * border per the app-wide rule).
 */
export interface SettingsCardProps {
  icon: ReactNode;
  title: string;
  children: ReactNode;
  iconStyle?: "gradient" | "flat-outline";
  /** Optional description rendered under the heading rule. */
  description?: string;
  /** Optional action(s) rendered at the end of the heading row. */
  action?: ReactNode;
  /**
   * Optional accent: "danger" swaps the top rule and heading colour to
   * `--drift` for Danger Zone sections.
   */
  accent?: "default" | "danger";
  /** data-testid passthrough for tests. */
  "data-testid"?: string;
}

export function SettingsCard({
  icon,
  title,
  children,
  iconStyle = "flat-outline",
  description,
  action,
  accent = "default",
  ...rest
}: SettingsCardProps) {
  const isDanger = accent === "danger";

  return (
    <section
      data-testid={rest["data-testid"] ?? "settings-card"}
      style={{
        marginTop: 28,
        borderTopWidth: isDanger ? 2 : 0,
        borderTopStyle: isDanger ? "solid" : "none",
        borderColor: isDanger ? tokens.status.error : "transparent",
        paddingTop: isDanger ? 12 : 0,
      }}
    >
      <div className="rulehead">
        {iconStyle === "gradient" ? (
          <span
            data-testid="settings-card-icon-gradient"
            style={{
              width: 20,
              height: 20,
              borderRadius: 6,
              background: tokens.gradient.primary,
              boxShadow: tokens.gradient.primaryShadow,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              color: tokens.bg.canvas,
            }}
          >
            {icon}
          </span>
        ) : (
          <span
            data-testid="settings-card-icon-flat"
            style={{
              width: 20,
              height: 20,
              borderRadius: 4,
              border: `1px solid ${isDanger ? tokens.status.tonalBorder.red : tokens.border.default}`,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              color: isDanger ? tokens.status.errorLight : tokens.fg[4],
            }}
          >
            {icon}
          </span>
        )}

        <h2 style={isDanger ? { color: tokens.status.errorLight } : undefined}>
          {title}
        </h2>

        {action && <div className="actions">{action}</div>}
      </div>

      {description && (
        <p className="text-(--ink-2)" style={{ margin: "-4px 0 14px" }}>
          {description}
        </p>
      )}

      {children}
    </section>
  );
}
