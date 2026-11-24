// server/lib/onboarding/metric-guard.ts
export interface MetricReadContract { metricKey: string; metricPhrase: string; expectedUnit: "count" | "usd" | "percent"; expectedAggregation?: "current" | "rolling" | "sum" | "avg"; expectedWindow?: string; }
export interface PointerReport { responsePath: string; measuresMetric: boolean; unit?: string; aggregation?: string; window?: string; }

export function extractScalarAtPath(response: unknown, path: string): number | null {
  const parts = path.replace(/\[(\d+)\]/g, ".$1").split(".").filter(Boolean);
  let cur: any = response;
  for (const p of parts) { if (cur == null || typeof cur !== "object") return null; cur = cur[p]; }
  return typeof cur === "number" && Number.isFinite(cur) ? cur : null;
}

export function validateContract(value: number, report: PointerReport, contract: MetricReadContract): "validated" | "provisional" | { gap: "low_confidence" | "wrong_value" } {
  if (!report.measuresMetric) return { gap: "low_confidence" };
  if (report.unit && report.unit !== contract.expectedUnit) return { gap: "wrong_value" };
  const unitOk = report.unit === contract.expectedUnit;
  const aggOk = !contract.expectedAggregation || report.aggregation === contract.expectedAggregation;
  const winOk = !contract.expectedWindow || report.window === contract.expectedWindow;
  // aggConfirmed/winConfirmed were redundant with aggOk/winOk: expectedAggregation and
  // expectedWindow are always truthy when set, so aggOk (report field === that truthy
  // value) already implies the field is present; when aggOk is false the AND below is
  // false regardless of confirmed, so the extra checks never changed the outcome.
  if (unitOk && aggOk && winOk) return "validated";
  return "provisional";
}
