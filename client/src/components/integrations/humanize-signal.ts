/**
 * Turns a raw signal `{source, signalKey}` into display-ready text for the
 * admin "What Pace now sees" panel. Signal keys are snake_case and often carry
 * a redundant source prefix (e.g. `notion_pages_sampled`) or an onboarding
 * namespace (`onboarding_notion_notion_pages_sampled`).
 */
export function humanizeSignalLabel(source: string, signalKey: string): { source: string; label: string } {
  // Underscores → spaces, then capitalize, so a multi-word slug (e.g. google_drive)
  // reads consistently with the humanized label below.
  const prettySource = source
    ? source.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())
    : source;

  let key = signalKey;
  let onboarding = false;
  if (key.startsWith("onboarding_")) {
    onboarding = true;
    key = key.slice("onboarding_".length);
  }
  // Strip the source prefix repeatedly (handles the doubled `notion_notion_…`).
  const src = source.toLowerCase();
  while (src && key.toLowerCase().startsWith(`${src}_`)) {
    key = key.slice(src.length + 1);
  }

  let label = key.replace(/_/g, " ").trim();
  if (label) label = label.charAt(0).toUpperCase() + label.slice(1);
  if (onboarding && label) label += " (onboarding)";

  return { source: prettySource, label };
}
