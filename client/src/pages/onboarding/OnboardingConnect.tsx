import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useIntegrationCatalog, useConnectFlow } from "@/hooks/use-integration-catalog";
import { ONBOARDING_ROSTER, ONBOARDING_ROSTER_KEYS, type RosterGroup } from "@shared/onboarding-reading";
import { nextScreenAfterConnect, STEP_PILL_COPY, CONNECT_SKIP_LINK_COPY } from "./stepper";
import { OnboardingToolCard, type ToolCardState } from "./OnboardingToolCard";
import { StepStrip } from "./parts/StepStrip";
import { PostHogProjectPicker } from "@/edition";
import { BrandMark } from "@/components/public/BrandMark";
import { firstTierWith, tierName } from "@shared/tiers";
import type { CatalogEntryWire } from "@shared/integration-catalog";

const GROUPS: RosterGroup[] = ["EXECUTION & DELIVERY", "REVENUE & GROWTH", "COMMS & DOCS"];

interface Props {
  workspaceId: string;
  composioConnectEnabled: boolean;
  onAdvance: (next: "reading" | "processing") => void;
  onConnectGithub: (redirectUrl: string) => void;
}

export function OnboardingConnect({ workspaceId, composioConnectEnabled, onAdvance, onConnectGithub }: Props) {
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  // Cards whose last connect attempt threw (a real error, not a voluntary
  // popup close/cancel, see the outcome branches in handleConnect). Local
  // and ephemeral: cleared the moment a fresh attempt starts. No new endpoint
  // reports "failed" today, so this is reachable via a thrown connect() error.
  const [failedKeys, setFailedKeys] = useState<Set<string>>(new Set());
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  // Roster resolve in one request via keys=.
  const roster = useIntegrationCatalog(workspaceId, { keys: ONBOARDING_ROSTER_KEYS.split(","), limit: 60 });
  // Search results (only when searching).
  const searchResults = useIntegrationCatalog(workspaceId, { search: search || undefined, limit: 60 });
  // GitHub installation (separate table - not in catalog).
  const githubInstall = useQuery({
    queryKey: ["github-installation", workspaceId],
    queryFn: async () => {
      const r = await apiRequest("GET", `/api/workspaces/${workspaceId}/github/installation`);
      return (await r.json()).data;
    },
  });

  // ALL connected catalog integrations - NOT just connected roster entries. A tool
  // connected via SEARCH (outside the roster's keys=) must still count toward N.
  // connectedOnly is the 3rd-arg OPTION (use-integration-catalog.ts), not a query field.
  // Finding 6: getIntegrationCatalogCount ignores connectedOnly, so data.total is the FULL
  // catalog size here too - N MUST come from entries.length, never data.total.
  const connectedCatalog = useIntegrationCatalog(workspaceId, {}, { connectedOnly: true });

  const total = roster.data?.total ?? searchResults.data?.total ?? 0;
  const { connect, connectingKey } = useConnectFlow(workspaceId);

  // N CONNECTED = count of ALL connected catalog integrations (entries.length, NOT data.total)
  // + 1 if the GitHub installation query is non-null.
  const rosterEntries = roster.data?.entries ?? [];
  const connectedCatalogCount = connectedCatalog.data?.entries.length ?? 0;
  const githubConnected = Boolean(githubInstall.data);
  const connectedCount = connectedCatalogCount + (githubConnected ? 1 : 0);

  function stateFor(entry: CatalogEntryWire): ToolCardState {
    if (entry.connected) return "connected";
    if (connectingKey === entry.catalogKey) return "connecting";
    if (failedKeys.has(entry.catalogKey)) return "failed";
    return "idle";
  }

  async function handleConnect(entry: CatalogEntryWire) {
    setFailedKeys((prev) => {
      if (!prev.has(entry.catalogKey)) return prev;
      const next = new Set(prev);
      next.delete(entry.catalogKey);
      return next;
    });
    try {
      const result = await connect(entry);
      if (result.outcome === "needs-redirect" && result.redirectUrl) onConnectGithub(result.redirectUrl);
      // connected/cancelled: useConnectFlow already invalidated the catalog query on success.
    } catch {
      setFailedKeys((prev) => new Set(prev).add(entry.catalogKey));
    }
  }

  // Resolve roster entries against live catalog state, preserving group + blurb.
  const grouped = useMemo(() => {
    const byKey = new Map(rosterEntries.map((e) => [e.catalogKey, e]));
    return GROUPS.map((group) => ({
      group,
      items: ONBOARDING_ROSTER.filter((r) => r.group === group)
        .map((r) => ({ roster: r, entry: byKey.get(r.catalogKey) }))
        // Drop unresolved keys (no dead tiles) and tools the workspace's plan
        // does not connect: first run offers only what works today.
        .filter((x) => x.entry && !x.entry.lockedBy),
    })).filter((g) => g.items.length > 0);
  }, [rosterEntries]);

  // nextScreenAfterConnect returns "reading" | "processing" directly (stepper.ts:35-37),
  // though its declared return type is the wider Screen union - narrow it here.
  const advance = () => onAdvance(nextScreenAfterConnect(connectedCount) as "reading" | "processing");

  const isSearching = search.length > 0;
  const searchEntries = searchResults.data?.entries ?? [];

  return (
    <div className="min-h-dvh bg-(--paper) flex flex-col">
      {/* HEADER: mark + wordmark, mono step pill, ghost Skip-for-now. */}
      <header className="topbar">
        <BrandMark withWordmark />
        <span className="stamp stamp-accent ml-auto">{STEP_PILL_COPY.connect}</span>
        <a
          href="#"
          role="link"
          className="navlink utility-link"
          onClick={(e) => {
            e.preventDefault();
            advance();
          }}
        >
          {CONNECT_SKIP_LINK_COPY}
        </a>
      </header>

      <StepStrip screen="connect" />

      {/* SCROLL BODY */}
      <main className="flex-1 overflow-y-auto pb-[72px]">
        <div className="max-w-(--wide) mx-auto px-6 py-8">
          <p className="eyebrow">Setup</p>
          <h1 className="display mt-2" style={{ fontSize: "var(--step-4)" }}>
            Give Pace the tools it <em>works with</em>.
          </h1>
          {/* Pace's own words, first thing after the interview hands over: why this
              step is here, what a connected tool changes in the draft, and that
              skipping still drafts. */}
          <div className="pacecard mt-4 max-w-(--measure)">
            <p className="eyebrow">Pace</p>
            <p className="mt-1.5">
              I have what I need for a first draft. Connect a tool and I read a sample of what is in it
              today, so the Key Results I draft are grounded in what is actually happening, not in
              assumptions. Skipping is fine: the draft happens either way, and you can add tools anytime
              from settings.
            </p>
          </div>

          <label className="label mt-6" htmlFor="setup-search">Search integrations</label>
          <input id="setup-search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={`Search ${total} integrations…`}
            aria-label="Search integrations"
            className="input mt-1"
          />

          {/* BODY: search → flat grid; else → curated roster, one column per group. */}
          {isSearching ? (
            <div className="mt-6">
              {searchEntries.length === 0 ? (
                <p className="caption py-5">
                  {searchResults.isLoading ? "Searching…" : `No integrations match "${search}".`}
                </p>
              ) : (
                <div className="grid gap-3 md:grid-cols-3">
                  {searchEntries.map((e) => e.lockedBy ? (
                    <div key={e.catalogKey} className="rounded-lg border border-(--rule) p-4">
                      <strong>{e.displayName}</strong><p className="caption">Available on {tierName(firstTierWith(e.lockedBy))}</p>
                    </div>
                  ) : (
                    <OnboardingToolCard
                      key={e.catalogKey}
                      tool={e}
                      composioConnectEnabled={composioConnectEnabled}
                      state={stateFor(e)}
                      onConnect={() => handleConnect(e)}
                      onRetry={() => handleConnect(e)}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : roster.isLoading ? (
            <p className="caption py-7">Loading integrations…</p>
          ) : (
            <div className="grid gap-4 md:grid-cols-3 mt-6">
              {grouped.map(({ group, items }) => (
                <section key={group}>
                  <h2 className="eyebrow mb-3">{group}</h2>
                  <div className="flex flex-col gap-3">
                    {items.map(({ roster: r, entry }) => (
                      <div key={entry!.catalogKey}>
                        <OnboardingToolCard
                          tool={entry!}
                          composioConnectEnabled={composioConnectEnabled}
                          blurb={r.blurb}
                          state={stateFor(entry!)}
                          onConnect={() => handleConnect(entry!)}
                          onRetry={() => handleConnect(entry!)}
                        />
                        {entry!.needsProjectSelection && (
                          <div className="card p-3 mt-2">
                            <p className="text-(length:--step--1) text-(--ink-2) mb-2">
                              Pick which PostHog project Pace tracks
                            </p>
                            {PostHogProjectPicker && (
                              <PostHogProjectPicker
                                workspaceId={workspaceId}
                                onSelected={() => {
                                  // The catalog query invalidation in PostHogProjectPicker
                                  // clears needsProjectSelection on the next refetch.
                                  // No restart() needed here - the reading screen will
                                  // mount after onAdvance and auto-POST /signals/start
                                  // with the fresh run key (Task 7 fold → cache miss).
                                }}
                              />
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      </main>

      {/* STICKY FOOTER: N CONNECTED stamp + helper + Skip + primary (hidden when N=0). */}
      <footer className="fixed inset-x-0 bottom-0 border-t border-(--rule) bg-(--paper-2) px-6 py-4 flex flex-wrap items-center gap-3">
        {/* Count stamp is shown only once at least one tool is connected. At N=0 it
            would collide with the card "+ Connect" affordance under a /Connect/i
            match - and an empty "0 CONNECTED" badge is noise before any progress. */}
        {connectedCount > 0 && <span className="stamp stamp-steady">{connectedCount} CONNECTED</span>}
        <span className="caption">The more Pace sees, the sharper your first strategy.</span>
        <div className="ml-auto flex items-center gap-3">
          <button type="button" className="btn btn-line" onClick={advance}>
            Skip
          </button>
          {connectedCount > 0 && (
            <button type="button" className="btn btn-ink" onClick={advance}>
              Continue with {connectedCount} {connectedCount === 1 ? "tool" : "tools"}
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
