// server/lib/onboarding/metric-routing.ts
export const METRIC_FAMILY_CATEGORIES: Record<string, string[]> = {
  wau: ["analytics", "warehouse"], dau: ["analytics", "warehouse"], mau: ["analytics", "warehouse"],
  churn: ["finance", "analytics", "warehouse"], ltv: ["finance", "crm", "warehouse"],
  mrr: ["finance", "warehouse"], arr: ["finance", "warehouse"],
};
// Allowlist of read actions the resolver may invoke per tool (extend as tools are vetted).
export const READ_ACTION_ALLOWLIST: Record<string, string[]> = {
  amplitude: ["AMPLITUDE_GET_ACTIVE_USERS"],
  // posthog handled by the deterministic recipe; warehouse/crm entries added as vetted.
};

export function routeMetric(metricKey: string, connectedTools: Array<{ catalogKey: string; category: string; hasRecipe: boolean }>): string[] {
  const cats = METRIC_FAMILY_CATEGORIES[metricKey];
  const uncovered = connectedTools.filter((t) => !t.hasRecipe);
  const ranked = cats
    ? uncovered.filter((t) => cats.includes(t.category)).sort((a, b) => cats.indexOf(a.category) - cats.indexOf(b.category))
    : [];
  const picks = (ranked.length ? ranked : uncovered.filter((t) => READ_ACTION_ALLOWLIST[t.catalogKey]?.length))
    .map((t) => t.catalogKey);
  return picks.slice(0, 2);
}

export function candidateActionsFor(tool: string, supportedActions: Array<{ name: string; requiresApproval?: boolean; paramsSchema?: unknown }>) {
  const allow = new Set(READ_ACTION_ALLOWLIST[tool] ?? []);
  return supportedActions.filter((a) => a.requiresApproval !== true && allow.has(a.name)).map((a) => ({ name: a.name, paramsSchema: a.paramsSchema }));
}
