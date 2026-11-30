import { useCallback, useState } from "react";
import type { RoadmapGroupBy } from "@shared/roadmaps";

function read(key: string): Set<string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

/** Collapsed rows, remembered per user in local storage by roadmap and grouping (D13). */
export function useCollapsedRows(
  roadmapId: string,
  groupBy: RoadmapGroupBy,
): [Set<string>, (rowKey: string) => void] {
  const key = `roadmap-collapsed:${roadmapId}:${groupBy}`;
  const [state, setState] = useState(() => ({ key, rows: read(key) }));
  // Another roadmap or grouping: load its own set during this render.
  if (state.key !== key) setState({ key, rows: read(key) });

  const toggle = useCallback((rowKey: string) => {
    setState((prev) => {
      const rows = new Set(prev.rows);
      if (rows.has(rowKey)) rows.delete(rowKey);
      else rows.add(rowKey);
      localStorage.setItem(prev.key, JSON.stringify(Array.from(rows)));
      return { key: prev.key, rows };
    });
  }, []);

  return [state.rows, toggle];
}
