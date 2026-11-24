const APP_NAMES: Record<string, string> = { hubspot: "HubSpot", notion: "Notion" };
const VERBS: Record<string, string> = {
  createRecord: "Create", updateRecord: "Update", sendMessage: "Send",
  appendNote: "Add note", searchRecords: "Search", getRecord: "Get", listCategories: "List",
};

interface ComposioPayload {
  catalogKey?: string; template?: string; params?: { fields?: Record<string, unknown> } & Record<string, unknown>; displayLabel?: string;
}

export function appName(catalogKey?: string): string {
  if (!catalogKey) return "App";
  return APP_NAMES[catalogKey] ?? catalogKey.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/** App-aware history/card label, e.g. "HubSpot · Create". Trusted data only. */
export function composioActionLabel(payload: ComposioPayload): string {
  return `${appName(payload.catalogKey)} · ${VERBS[payload.template ?? ""] ?? "Action"}`;
}

/** Readable param rows (trusted), falling back to the model's displayLabel hint. */
export function composioActionSummary(payload: ComposioPayload): string {
  const fields = payload.params?.fields ?? (typeof payload.params?.query === "string" ? { query: payload.params.query } : {});
  // Phase 1 fields are scalar (string/number). Nested objects would render as
  // "[object Object]" via String(v) - acceptable until Phase 2 broadens writes.
  const rows = Object.entries(fields).slice(0, 4).map(([k, v]) => `${k}: ${String(v)}`);
  if (rows.length === 0) return payload.displayLabel ?? composioActionLabel(payload);
  return rows.join(", ");
}
