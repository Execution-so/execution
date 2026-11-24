import type { CitationEvidence } from "../citation-evidence-extractor";

type ToolCall = { name: string; input: unknown; output: { status: string; data: unknown } };

export function summarizeEvidence(evidence: CitationEvidence, toolCallsExecuted: ToolCall[]): string {
  const rowFields = new Map<string, Record<string, unknown>>();

  for (const call of toolCallsExecuted) {
    if (call.output?.status !== "ok") continue;
    const data = call.output.data as Record<string, unknown> | null;
    if (!data) continue;

    switch (call.name) {
      case "search_jira_issues": {
        const issues = (data.issues ?? []) as Array<{ key?: string; summary?: string; status?: string }>;
        for (const issue of issues) {
          if (issue.key) rowFields.set(issue.key, { summary: issue.summary, status: issue.status });
        }
        break;
      }
      case "search_linear_issues": {
        const issues = (data.issues ?? []) as Array<{ id?: string; title?: string; state?: string }>;
        for (const issue of issues) {
          if (issue.id) rowFields.set(issue.id, { title: issue.title, state: issue.state });
        }
        break;
      }
      case "get_drift_findings": {
        // Handler returns {status, data: DriftFindingRow[]} — `data` IS the bare
        // array (not {findings:[...]}). Second instance of codex C10 stale-shape bug
        // (first fix: citation-evidence-extractor.ts, commit a6ecadc).
        // Also surface keyResultId so the verifier can cross-reference the KR anchor.
        const rawData = call.output.data as unknown;
        const findings = (Array.isArray(rawData) ? rawData : []) as Array<{
          id?: string;
          claim?: string;
          severity?: string;
          keyResultId?: string | null;
        }>;
        for (const f of findings) {
          if (f.id) rowFields.set(f.id, { claim: f.claim, severity: f.severity, krId: f.keyResultId ?? undefined });
        }
        break;
      }
      case "get_kr_details": {
        if (typeof data.id === "string") {
          rowFields.set(data.id, { title: data.title, current: data.currentValue, target: data.target });
        }
        const checkins = (data.recentCheckins ?? []) as Array<{ id?: string; value?: number; date?: string }>;
        for (const ci of checkins) {
          if (ci.id) rowFields.set(ci.id, { value: ci.value, date: ci.date });
        }
        break;
      }
      case "get_plan_details": {
        if (typeof data.id === "string") rowFields.set(data.id, { title: data.title });
        const objectives = (data.objectives ?? []) as Array<{ id?: string; title?: string; keyResults?: Array<{ id?: string; title?: string }> }>;
        for (const obj of objectives) {
          if (obj.id) rowFields.set(obj.id, { title: obj.title });
          for (const kr of obj.keyResults ?? []) {
            if (kr.id) rowFields.set(kr.id, { title: kr.title });
          }
        }
        break;
      }
      case "get_document_insights": {
        if (typeof data.id === "string") {
          rowFields.set(data.id, {
            title: data.title,
            type: data.documentType,
            summary: typeof data.summary === "string" ? data.summary.slice(0, 140) : null,
          });
        }
        break;
      }
      case "get_recent_checkins": {
        // T0 spike fix (2026-05-18): include keyResultId + keyResultTitle so the verifier can
        // cross-reference kr_checkins lines back to KR titles when validating synthesis claims
        // like "the X KR's last check-in was on date Y." Without this, Q3-shaped questions
        // (drift × KR × check-in cross-domain synthesis) get over-flagged as ungrounded.
        const checkins = (data.checkins ?? data ?? []) as Array<{
          id?: string; value?: number; newValue?: number; previousValue?: number; delta?: number;
          date?: string; createdAt?: string; keyResultId?: string; keyResultTitle?: string;
        }>;
        const arr = Array.isArray(checkins) ? checkins : [];
        for (const ci of arr) {
          if (ci.id) rowFields.set(ci.id, {
            value: ci.value ?? ci.newValue,
            prev: ci.previousValue,
            delta: ci.delta,
            date: ci.createdAt ?? ci.date,
            krId: ci.keyResultId,
            krTitle: ci.keyResultTitle,
          });
        }
        break;
      }
    }
  }

  const bySource = new Map<string, string[]>();
  for (const [rowId, entry] of Array.from(evidence.entries())) {
    const fields = rowFields.get(rowId) ?? {};
    const line = `${rowId}:${JSON.stringify(fields)}`;
    if (!bySource.has(entry.source)) bySource.set(entry.source, []);
    bySource.get(entry.source)!.push(line);
  }

  const lines: string[] = [];
  for (const [source, rows] of Array.from(bySource.entries())) {
    lines.push(`[${source}] ${rows.join(" | ")}`);
  }
  let out = lines.join("\n");
  if (out.length > 2048) {
    out = out.slice(0, 2000) + "\n... (truncated)";
  }
  return out;
}
