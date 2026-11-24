import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { humanizeSignalLabel } from "./humanize-signal";

interface Signal {
  id: string;
  source: string;
  signalKey: string;
  value: number | null;
  unit: string | null;
  observedAt: string;
}

/**
 * The endpoint returns one row per ingested day per series (30-day window).
 * A series is identified by source + signalKey (the same pair humanizeSignalLabel
 * keys off); keep only the most recently observed row per series.
 */
export function latestPerSeries(rows: Signal[]): Signal[] {
  const latest = new Map<string, Signal>();
  for (const row of rows) {
    const key = `${row.source}::${row.signalKey}`;
    const current = latest.get(key);
    if (!current || new Date(row.observedAt) > new Date(current.observedAt)) {
      latest.set(key, row);
    }
  }
  return Array.from(latest.values());
}

/**
 * Admin-gated "what Pace sees" read surface for the External Signals Fabric.
 * The server gates the data behind the PACE_SIGNAL_FABRIC_ENABLED flag and
 * answers `enabled: false` when off, so the panel renders nothing. No
 * client-side flag needed. Render it for workspace admins only: the read
 * answers 403 to anyone else.
 */
export function SignalsPanel({ workspaceId }: { workspaceId: string }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["workspace-signals", workspaceId],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/workspaces/${workspaceId}/signals?sinceDays=30`);
      const json = await res.json();
      // The fabric is off on this server: nothing is ingested, so say nothing.
      if (json.enabled === false) return null;
      // tracked_* series belong to TrackedMetricsPanel (labeled, with health) -
      // D1 replace-and-absorb: this diagnostic shows only non-tracked raw signals.
      const untracked = ((json.data ?? []) as Signal[]).filter((s) => !s.signalKey.startsWith("tracked_"));
      // The endpoint returns one row per ingested day; show only the latest per series.
      return latestPerSeries(untracked);
    },
    staleTime: 30_000,
    retry: false,
  });

  if (isLoading) return <div className="text-sm text-muted-foreground">Loading what Pace sees…</div>;
  // Deliberately hides genuine fetch/500 errors too - this is an admin-only
  // diagnostic surface, so on any error we render nothing rather than alarm the
  // admin. `null` is the server saying the fabric is off.
  if (isError || data === null) return null;
  if (!data || data.length === 0)
    return (
      <div className="text-sm text-muted-foreground">
        No signals ingested yet. Pace pulls these daily from your connected tools.
      </div>
    );

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium">What Pace now sees</h3>
      <ul className="space-y-1">
        {data.map((s) => {
          const { source, label } = humanizeSignalLabel(s.source, s.signalKey);
          // "count" is a noise unit on a bare tally - show just the number.
          const unit = s.unit && s.unit !== "count" ? s.unit : "";
          return (
            <li key={s.id} className="flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0 truncate text-muted-foreground">
                {source}
                {label && <> · <span className="text-foreground">{label}</span></>}
              </span>
              <span className="shrink-0 font-mono tabular-nums">
                {s.value ?? "-"}
                {unit && ` ${unit}`}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
