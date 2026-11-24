/**
 * Activity heatmap aggregator for the v3 Momentum dashboard.
 *
 * Produces a fixed 4-row × N-day grid (default 14 days) of intensity values
 * (0..4) used by `ActivityCard`. Each row is a different dimension:
 *   - Strategy:      plan-level audit_logs entries (entity_type='plan').
 *   - OKR check-ins: rows in kr_checkins (joined through key_results →
 *                    objectives → plans for workspace scoping, since
 *                    krCheckins has no workspaceId column of its own).
 *   - PR merges:     audit_logs entries with entity_type='commit' AND
 *                    action='merged'. NOTE: as of 2026-05-11 nothing in the
 *                    codebase writes these rows; this dimension is structurally
 *                    correct but will render all-zero until the GitHub App
 *                    handlers start emitting them.
 *   - Decisions:     rows in strategic_decisions.
 *
 * Date binning uses UTC consistently — both the JS window calculation and the
 * SQL `to_char` conversion explicitly use UTC so the binning matches regardless
 * of where the Postgres server or the caller's machine sits.
 *
 * Intensity ladder (per cell):
 *   0 events       → 0
 *   1 event        → 1
 *   2–3 events     → 2
 *   4–6 events     → 3
 *   7+ events      → 4
 */
import { db } from "../../db";
import { sql } from "drizzle-orm";

export interface HeatmapRow {
  name: "Strategy" | "OKR check-ins" | "PR merges" | "Decisions";
  cells: number[]; // length = days; intensity 0..4
  total: number; // events in the window, the count the bins came from
}

export interface HeatmapResult {
  rows: HeatmapRow[];
  windowStart: Date;
  windowEnd: Date;
}

/**
 * Pure helper: maps a per-day count map to a length-N intensity array.
 * Exported for direct unit testing of the binning ladder.
 */
export function binDailyToIntensity(
  counts: Map<string, number>,
  dayKeys: string[]
): number[] {
  return dayKeys.map((k) => {
    const n = counts.get(k) ?? 0;
    if (n === 0) return 0;
    if (n === 1) return 1;
    if (n <= 3) return 2;
    if (n <= 6) return 3;
    return 4;
  });
}

/** YYYY-MM-DD in UTC. */
function dayKeyUTC(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export async function getWorkspaceActivityHeatmap(
  workspaceId: string,
  days = 14
): Promise<HeatmapResult> {
  // Build a UTC window: [windowStart 00:00:00 UTC, windowEnd 23:59:59.999 UTC]
  // anchored to "now" in UTC. We use setUTC* so day boundaries match the
  // SQL `to_char(... AT TIME ZONE 'UTC', 'YYYY-MM-DD')` binning below.
  const windowEnd = new Date();
  windowEnd.setUTCHours(23, 59, 59, 999);
  const windowStart = new Date(windowEnd);
  windowStart.setUTCDate(windowStart.getUTCDate() - (days - 1));
  windowStart.setUTCHours(0, 0, 0, 0);

  // Pre-compute the ordered list of UTC day keys so empty days stay 0.
  const dayKeys: string[] = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(windowStart);
    d.setUTCDate(d.getUTCDate() + i);
    dayKeys.push(dayKeyUTC(d));
  }

  const startIso = windowStart.toISOString();

  // 4 independent queries — run in parallel. Each returns rows of {day, c}
  // where day is a UTC-binned YYYY-MM-DD string and c is the per-day count.
  const [strategyRows, checkinRows, prRows, decisionRows] = await Promise.all([
    db.execute(sql`
      SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
             count(*)::int AS c
      FROM audit_logs
      WHERE workspace_id = ${workspaceId}
        AND entity_type = 'plan'
        AND created_at >= ${startIso}
      GROUP BY 1
    `),
    // kr_checkins has no workspace_id column — scope via key_results →
    // objectives → plans which DO have workspace_id.
    db.execute(sql`
      SELECT to_char(kc.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
             count(*)::int AS c
      FROM kr_checkins kc
      INNER JOIN key_results kr ON kr.id = kc.key_result_id
      INNER JOIN objectives o   ON o.id = kr.objective_id
      INNER JOIN plans p        ON p.id = o.plan_id
      WHERE p.workspace_id = ${workspaceId}
        AND kc.created_at >= ${startIso}
      GROUP BY 1
    `),
    // PR merges — currently no codepath writes these rows; the query is
    // structurally correct so the dimension lights up automatically once
    // GitHub App handlers start emitting them.
    db.execute(sql`
      SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
             count(*)::int AS c
      FROM audit_logs
      WHERE workspace_id = ${workspaceId}
        AND entity_type = 'commit'
        AND action = 'merged'
        AND created_at >= ${startIso}
      GROUP BY 1
    `),
    db.execute(sql`
      SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
             count(*)::int AS c
      FROM strategic_decisions
      WHERE workspace_id = ${workspaceId}
        AND created_at >= ${startIso}
      GROUP BY 1
    `),
  ]);

  // node-postgres returns { rows: [...] }; some drivers return arrays
  // directly. Handle both shapes.
  const toMap = (res: any): Map<string, number> => {
    const m = new Map<string, number>();
    const rows: any[] = res?.rows ?? (Array.isArray(res) ? res : []);
    for (const r of rows) {
      if (r && typeof r.day === "string") {
        m.set(r.day, Number(r.c));
      }
    }
    return m;
  };

  const row = (name: HeatmapRow["name"], res: unknown): HeatmapRow => {
    const counts = toMap(res);
    const total = dayKeys.reduce((sum, k) => sum + (counts.get(k) ?? 0), 0);
    return { name, cells: binDailyToIntensity(counts, dayKeys), total };
  };

  return {
    rows: [
      row("Strategy", strategyRows),
      row("OKR check-ins", checkinRows),
      row("PR merges", prRows),
      row("Decisions", decisionRows),
    ],
    windowStart,
    windowEnd,
  };
}
