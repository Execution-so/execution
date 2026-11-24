/** Format an agentic metric value for display by unit. No new dependency. */
export function formatMetricValue(value: number, unit: string): string {
  if (unit === "usd") {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 0,
    }).format(value);
  }
  if (unit === "percent") {
    return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(value)}%`;
  }
  // default: count
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value);
}
