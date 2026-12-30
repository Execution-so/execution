import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { statusIsConnectable, type IntegrationCategory, type CatalogEntryWire, type IntegrationCatalogStatus } from "@shared/integration-catalog";
import {
  useIntegrationCatalog,
  useConnectFlow,
} from "@/hooks/use-integration-catalog";
import { tokens } from "@/lib/design-tokens";
import { SectionLabel } from "@/components/shared/Atoms";
import { CatalogTile } from "./CatalogTile";
import { ConnectModal } from "./ConnectModal";
import { CapabilityRevealPanel } from "./CapabilityRevealPanel";
import { ManageIntegrationSheet } from "./ManageIntegrationSheet";
import { groupByCategory, partitionCatalog } from "./integrations-partition";

const CATEGORIES: (IntegrationCategory | "all")[] = [
  "all",
  "productivity",
  "communication",
  "crm",
  "engineering",
  "analytics",
  "design",
  "finance",
  "hr",
  "other",
];

interface Props {
  workspaceId: string;
  workspaceRole: string;
  /** Pace writes to no tool in this workspace, so tiles and the connect dialog promise reads only. */
  readOnly?: boolean;
}

export function IntegrationsCatalog({ workspaceId, workspaceRole, readOnly }: Props) {
  const [manageEntry, setManageEntry] = useState<CatalogEntryWire | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<IntegrationCategory | "all">("all");
  const [modalEntry, setModalEntry] = useState<CatalogEntryWire | null>(null);
  const { connect, cancelConnect, isConnecting, connectingKey } = useConnectFlow(workspaceId);
  // State for the post-connect capability reveal panel (Surface A).
  // null = not showing; non-null = show panel for the just-connected app.
  const [revealApp, setRevealApp] = useState<{
    catalogKey: string;
    displayName: string;
    status: IntegrationCatalogStatus;
  } | null>(null);
  // aria-live: announces successful connection to screen readers. liveMessageId
  // forces a fresh DOM node per announcement (see the span key below) so a
  // second connect of the same app in one session - identical text - still
  // mutates the region and gets re-announced, rather than React bailing out
  // on an unchanged string.
  const [liveMessage, setLiveMessage] = useState("");
  const [liveMessageId, setLiveMessageId] = useState(0);

  // Debounce search input → committed search
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const filtering = search.length > 0 || category !== "all";

  const { data, isLoading, isError, refetch } = useIntegrationCatalog(workspaceId, {
    search: search || undefined,
    category: category === "all" ? undefined : category,
    // When not filtering, scope to connectable rows only (excludes ~900 request_access long tail).
    connectable: !filtering ? true : undefined,
    limit: 60,
  });

  // Connected apps come from a DEDICATED connectedOnly query, NOT from partitioning
  // the paginated browse page above. A connected surface_integration (e.g. Google
  // Drive) sorts alphabetically past the limit-60 page and would otherwise vanish
  // from CONNECTED even though it's active. Request the server MAX_LIMIT (200) so
  // we don't re-introduce the same drop at the default-100 cap for an unlimited-tier
  // workspace with many connections. Stable query key (no search/category) → cached
  // across filtering.
  const { data: connectedData, isLoading: connectedLoading } = useIntegrationCatalog(workspaceId, { limit: 200 }, { connectedOnly: true });
  const connectedEntries = (connectedData?.entries ?? []).filter((e) => e.connected);

  const entries = data?.entries ?? [];
  const total = data?.total ?? 0;

  // knownTotal: remembers the last non-zero total so the empty-state copy ("Pace's catalog
  // covers X tools") shows the real catalog size instead of 0 when filters yield no results.
  const [knownTotal, setKnownTotal] = useState(0);
  useEffect(() => { const t = data?.total ?? 0; if (t > 0) setKnownTotal(t); }, [data?.total]);
  const canConnect = ["owner", "admin"].includes(workspaceRole);

  // Partition the browse page into Recommended / Browse. (Connected comes from the
  // dedicated connectedEntries query above - the page's own `connected` bucket is
  // a strict subset and would miss off-page connected apps.)
  const { recommended, browse } = useMemo(() => {
    const groups = partitionCatalog(entries);
    return { ...groups, recommended: [...groups.recommended].sort((a, b) => Number(!!a.lockedBy) - Number(!!b.lockedBy)) };
  }, [entries]);

  // D10: only open the connect modal for connectable tiles.
  function openModal(e: CatalogEntryWire) {
    if (!statusIsConnectable(e.status)) return;
    // A tool the plan does not connect skips the connect dialog: connect()
    // answers with the upgrade prompt.
    if (e.lockedBy) void connect(e);
    else setModalEntry(e);
  }

  function clearSearch() {
    setSearchInput("");
    setSearch("");
  }

  function clearFilters() {
    setSearchInput("");
    setSearch("");
    setCategory("all");
  }

  async function handleConfirmConnect() {
    if (!modalEntry) return;
    const entry = modalEntry;
    const result = await connect(entry);
    if (result.outcome === "needs-redirect" && result.redirectUrl) {
      setModalEntry(null);
      window.location.assign(result.redirectUrl);
      return;
    }
    if (result.outcome === "connected") {
      setRevealApp({ catalogKey: entry.catalogKey, displayName: entry.displayName, status: entry.status });
      setLiveMessage(`${entry.displayName} connected`);
      setLiveMessageId((id) => id + 1);
    }
    setModalEntry(null);
  }

  const gridStyle: React.CSSProperties = {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
    gap: 12,
  };

  // SR-only style for aria-live region - matches the established pattern in
  // PaceWorkflowChecklist.tsx (visually hidden, still read by screen readers).
  const srOnlyStyle: CSSProperties = {
    position: "absolute",
    width: 1,
    height: 1,
    padding: 0,
    margin: -1,
    overflow: "hidden",
    clip: "rect(0,0,0,0)",
    whiteSpace: "nowrap",
    border: 0,
  };

  return (
    <div>
      {/* aria-live polite region - announces successful connections to screen readers.
          The span's key changes per announcement so a repeat of the same
          message still forces a DOM mutation (backlog line 377). */}
      <div aria-live="polite" style={srOnlyStyle}><span key={liveMessageId} data-announce-seq={liveMessageId}>{liveMessage}</span></div>

      {/* Search input */}
      <input
        aria-label="Search integrations"
        placeholder={`Search ${total.toLocaleString()} integrations`}
        value={searchInput}
        onChange={(e) => setSearchInput(e.target.value)}
        style={{
          width: "100%",
          padding: "10px 14px",
          borderRadius: 10,
          marginBottom: 12,
          background: tokens.bg.surface,
          border: `1px solid ${tokens.border.default}`,
          color: tokens.fg[1],
          fontSize: 14,
          boxSizing: "border-box",
        }}
      />

      {/* Category chips, only when there is more to find than the page shows
          (total counts the whole catalog; a self-hosted one is often all on
          screen, three apps under nine chips). */}
      {(filtering || total > entries.length) && (
      <div
        role="tablist"
        aria-label="Filter by category"
        style={{ display: "flex", gap: 8, overflowX: "auto", whiteSpace: "nowrap", marginBottom: 18, paddingBottom: 4 }}
      >
        {CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={category === c}
            onClick={() => setCategory(c)}
            style={{
              flex: "0 0 auto",
              minHeight: 44,
              fontSize: 12,
              padding: "4px 12px",
              borderRadius: 999,
              border: "none",
              cursor: "pointer",
              background: category === c ? tokens.accent.violet : tokens.bg.elevated,
              color: category === c ? tokens.bg.canvas : tokens.fg.muted,
              fontWeight: category === c ? 600 : 400,
              transition: "background 0.15s, color 0.15s",
            }}
          >
            {c === "all" ? "All" : c.charAt(0).toUpperCase() + c.slice(1)}
          </button>
        ))}
      </div>
      )}

      {/* Loading: skeleton grid (8 placeholder tiles), never a bare "Loading…". */}
      {isLoading ? (
        <div style={gridStyle}>
          {Array.from({ length: 8 }).map((_, i) => (
            <SkeletonTile key={i} />
          ))}
        </div>
      ) : isError ? (
        /* Error state - Pace-quiet copy + Retry wired to the query refetch. */
        <div style={{ textAlign: "center", padding: "48px 16px" }}>
          <p style={{ color: tokens.fg[2], margin: "0 0 14px", fontSize: 14 }}>
            Couldn't load integrations.
          </p>
          <button
            type="button"
            onClick={() => refetch()}
            style={{
              fontSize: 13,
              minHeight: 44,
              padding: "8px 18px",
              borderRadius: 8,
              border: "none",
              cursor: "pointer",
              background: tokens.accent.violet,
              color: tokens.bg.canvas,
              fontWeight: 500,
            }}
          >
            Retry
          </button>
        </div>
      ) : entries.length === 0 ? (
        /* Empty state - Pace-voiced.
           Category-only filter (no search text): different message + "Clear filters" resets both.
           Search text present: locked copy + "Clear search" resets search only. */
        <div style={{ textAlign: "center", padding: "48px 16px" }}>
          {search.length === 0 && category !== "all" ? (
            <>
              <p style={{ color: tokens.fg[2], margin: "0 0 14px", fontSize: 14, lineHeight: 1.5 }}>
                Nothing in the catalog matches the selected category. Pace's catalog covers{" "}
                {knownTotal.toLocaleString()} tools - try the product's exact name.
              </p>
              <button
                type="button"
                onClick={clearFilters}
                style={{
                  fontSize: 13,
                  minHeight: 44,
                  padding: "8px 18px",
                  borderRadius: 8,
                  cursor: "pointer",
                  background: "transparent",
                  border: `1px solid ${tokens.border.default}`,
                  color: tokens.fg[2],
                  fontWeight: 500,
                }}
              >
                Clear filters
              </button>
            </>
          ) : (
            <>
              <p style={{ color: tokens.fg[2], margin: "0 0 14px", fontSize: 14, lineHeight: 1.5 }}>
                Nothing in the catalog matches "{search}". Pace's catalog covers{" "}
                {knownTotal.toLocaleString()} tools - try the product's exact name.
              </p>
              <button
                type="button"
                onClick={clearSearch}
                style={{
                  fontSize: 13,
                  minHeight: 44,
                  padding: "8px 18px",
                  borderRadius: 8,
                  cursor: "pointer",
                  background: "transparent",
                  border: `1px solid ${tokens.border.default}`,
                  color: tokens.fg[2],
                  fontWeight: 500,
                }}
              >
                Clear search
              </button>
            </>
          )}
        </div>
      ) : filtering ? (
        /* Filtering mode: flat grid - CatalogTile renders Connect vs Coming-soon honestly */
        <div style={gridStyle}>
          {entries.map((e) => (
            <CatalogTile
              key={e.catalogKey}
              entry={e}
              canConnect={canConnect}
              readOnly={readOnly}
              isConnecting={connectingKey === e.catalogKey}
              onConnect={() => openModal(e)}
            />
          ))}
        </div>
      ) : (
        /* Default view: Connected → Recommended → Browse sections */
        <>
          {/* CONNECTED section - only when there are connected apps */}
          {connectedEntries.length > 0 && (
            <section style={{ marginBottom: 28 }}>
              {/* uppercase literal required: SectionLabel uppercases via CSS only (textTransform),
                  so DOM textContent - what tests query via getByText / within - must already be uppercase */}
              <SectionLabel>CONNECTED</SectionLabel>
              <div style={gridStyle}>
                {connectedEntries.map((e) => (
                  <CatalogTile
                    key={e.catalogKey}
                    entry={e}
                    canConnect={canConnect}
                    readOnly={readOnly}
                    isConnecting={connectingKey === e.catalogKey}
                    onConnect={() => openModal(e)}
                    onManage={setManageEntry}
                  />
                ))}
              </div>
            </section>
          )}

          {/* First-time-empty Pace intro - shown when no apps are connected yet.
              Gated on the connected query settling so connected users never flash
              this before their CONNECTED section loads. */}
          {!connectedLoading && connectedEntries.length === 0 && (
            <p
              style={{
                fontFamily: "var(--sans)",
                fontSize: 13,
                color: tokens.fg[4],
                margin: "0 0 18px",
                lineHeight: 1.5,
              }}
            >
              Connect your tools and Pace grounds every plan in what's actually happening.
            </p>
          )}

          {/* RECOMMENDED section - supported_now, not connected */}
          {recommended.length > 0 && (
            <section style={{ marginBottom: 28 }}>
              <SectionLabel>RECOMMENDED</SectionLabel>
              <div style={gridStyle}>
                {recommended.map((e) => (
                  <CatalogTile
                    key={e.catalogKey}
                    entry={e}
                    canConnect={canConnect}
                    readOnly={readOnly}
                    isConnecting={connectingKey === e.catalogKey}
                    onConnect={() => openModal(e)}
                  />
                ))}
              </div>
            </section>
          )}

          {/* BROWSE section - surface_integration tier, under one header per
              category that holds an app here. */}
          {browse.length > 0 && (
            <section style={{ marginBottom: 28 }}>
              <SectionLabel>BROWSE</SectionLabel>
              {groupByCategory(browse).map(([cat, apps], i) => (
                <div key={cat}>
                  <div className={i === 0 ? "rulehead mt-0" : "rulehead"}>
                    <h2>{cat}</h2>
                  </div>
                  <div style={gridStyle}>
                    {apps.map((e) => (
                      <CatalogTile
                        key={e.catalogKey}
                        entry={e}
                        canConnect={canConnect}
                        readOnly={readOnly}
                        isConnecting={connectingKey === e.catalogKey}
                        onConnect={() => openModal(e)}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </section>
          )}
        </>
      )}

      {/* Capability reveal panel - shown after a successful connection.
          Renders null when PACE_CAPABILITY_SURFACE_ENABLED is OFF (deriveState absent)
          so the toast above remains the only feedback in that case. */}
      {revealApp && (
        <CapabilityRevealPanel
          appName={revealApp.displayName}
          catalogKey={revealApp.catalogKey}
          workspaceId={workspaceId}
          status={revealApp.status}
          onClose={() => setRevealApp(null)}
        />
      )}

      {/* Connect modal */}
      {modalEntry && (
        <ConnectModal
          entry={modalEntry}
          readOnly={readOnly}
          open
          isConnecting={isConnecting}
          onClose={() => setModalEntry(null)}
          onConfirm={handleConfirmConnect}
          onCancel={() => { cancelConnect(); setModalEntry(null); }}
        />
      )}

      {/* Manage slide-over - opens when a connected tile's Manage button is clicked */}
      <ManageIntegrationSheet
        entry={manageEntry}
        workspaceId={workspaceId}
        workspaceRole={workspaceRole}
        onOpenChange={(o) => !o && setManageEntry(null)}
      />
    </div>
  );
}

/**
 * Loading placeholder mirroring the real CatalogTile: a 28px rounded logo block,
 * two text bars, and a button bar. tokens.bg.elevated blocks on a surface card.
 */
function SkeletonTile() {
  const block = (w: number | string, h: number, radius = 6): React.CSSProperties => ({
    width: w,
    height: h,
    borderRadius: radius,
    background: tokens.bg.elevated,
  });
  return (
    <div
      data-testid="catalog-skeleton-tile"
      aria-hidden
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 10,
        padding: 16,
        borderRadius: 12,
        border: `1px solid ${tokens.border.default}`,
        background: tokens.bg.surface,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <div style={block(28, 28)} />
        <div style={block(120, 14)} />
      </div>
      <div style={block("100%", 10)} />
      <div style={block("70%", 10)} />
      <div style={block(96, 36, 8)} />
    </div>
  );
}
