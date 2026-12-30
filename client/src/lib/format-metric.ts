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

const CURRENCY_PREFIX: Record<string, string> = { $: "$", usd: "$", "€": "€", eur: "€", "£": "£", gbp: "£" };

/** Whether a Key Result unit is written on each number ("$5", "5%") rather than once after the last one. */
export function unitOnEachNumber(unit?: string | null): boolean {
  const u = unit?.trim().toLowerCase() ?? "";
  return u in CURRENCY_PREFIX || u === "%";
}

/** A Key Result amount for display: digits grouped, a currency sign in front, "%" attached, any other unit after a space. */
export function formatKrAmount(value: string | number | null | undefined, unit?: string | null): string {
  const n = Number(value);
  const num =
    value == null || value === "" || Number.isNaN(n)
      ? String(value ?? "")
      : new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(n);
  const u = unit?.trim() ?? "";
  const prefix = CURRENCY_PREFIX[u.toLowerCase()];
  if (prefix) return `${prefix}${num}`;
  if (u === "%") return `${num}%`;
  if (n === 1 && /^(days|weeks|months|years|hours|minutes|seconds|users|customers|tickets|jobs)$/i.test(u)) return num + " " + u.slice(0, -1);
  return u ? `${num} ${u}` : num;
}
