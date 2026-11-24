// Human labels for agentic metric keys. MetricRecipe carries no label and keys
// can be terse codes (wau/mrr), so this is the single source of display text.
// Known short codes get an explicit label; everything else humanizes the key.
// NOTE: the agentic path keys on `intent.metricKey` (parseGoalIntents). If new
// canonical keys are added there, add them here too — the humanize fallback keeps
// unknowns readable in the meantime.
const KNOWN: Record<string, string> = {
  wau: "Weekly active users",
  dau: "Daily active users",
  mau: "Monthly active users",
  mrr: "Monthly recurring revenue",
  arr: "Annual recurring revenue",
};

export function agenticMetricLabel(key: string): string {
  if (KNOWN[key]) return KNOWN[key];
  return key
    .replace(/[_-]+/g, " ")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
