import { tokens } from "@/lib/design-tokens";
import { initiativesCopy } from "@/lib/copy/initiatives";
import { InitiativeRowDesktop } from "./InitiativeRowDesktop";
import { InitiativeCardMobile } from "./InitiativeCardMobile";
import type { Initiative } from "@/hooks/use-api";

/**
 * Initiatives table for the v2 page (B3). Renders desktop table chrome with
 * a JetBrains Mono uppercase header strip + the row component below it. On
 * mobile (<768px) it falls back to a stacked card list.
 *
 * Virtualization (LANE SPEC §6): TODO. `react-window` is not in the
 * dependency tree yet, so we ship without virtualization. Acceptable through
 * ~few hundred rows; revisit when a workspace hits 50+ active initiatives
 * in a single view.
 */

export type InitiativeTableProps = {
  initiatives: Initiative[];
  teamById: Map<string, { name: string; color: string | null }>;
  /** The drifting initiatives, by id, each with the claim its row gives as the reason. */
  drifts: Map<string, string>;
  onRowClick: (id: string) => void;
};

export function InitiativeTable({
  initiatives,
  teamById,
  drifts,
  onRowClick,
}: InitiativeTableProps) {
  return (
    <>
      {/* Desktop table - shown md+ */}
      <div
        data-testid="initiative-table-desktop"
        className="hidden md:block"
        style={{
          background: tokens.bg.surface,
          border: `1px solid ${tokens.border.default}`,
          borderRadius: 12,
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "30px 1fr 140px 110px 200px 32px",
            gap: 14,
            alignItems: "center",
            padding: "10px 18px",
            background: tokens.bg.subtle,
            borderBottom: `1px solid ${tokens.border.subtle}`,
            font: '600 10.5px/1 "JetBrains Mono", ui-monospace, monospace',
            letterSpacing: "0.1em",
            color: tokens.fg.muted,
            textTransform: "uppercase",
          }}
        >
          <div />
          <div>{initiativesCopy.columns.name}</div>
          <div>{initiativesCopy.columns.target}</div>
          <div>{initiativesCopy.columns.status}</div>
          <div>{initiativesCopy.columns.progress}</div>
          <div />
        </div>
        {initiatives.map((init) => (
          <InitiativeRowDesktop
            key={init.id}
            initiative={init}
            team={init.teamId ? teamById.get(init.teamId) : undefined}
            drift={drifts.get(init.id)}
            onClick={() => onRowClick(init.id)}
          />
        ))}
      </div>

      {/* Mobile card list - shown <md */}
      <div data-testid="initiative-table-mobile" className="md:hidden">
        {initiatives.map((init) => (
          <InitiativeCardMobile
            key={init.id}
            initiative={init}
            team={init.teamId ? teamById.get(init.teamId) : undefined}
            drift={drifts.get(init.id)}
            onClick={() => onRowClick(init.id)}
          />
        ))}
      </div>
    </>
  );
}
