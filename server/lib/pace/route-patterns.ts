/**
 * Hardcoded route-pattern -> entity-kind table for `get_current_focus`.
 *
 * KR is intentionally absent — KRs are addressed via the `?kr=<uuid>` query
 * convention on a plan detail page (PR #19 convention). The resolver handles
 * KR detection inline by inspecting the search string after a plan match.
 */
export type FocusKind = "plan" | "initiative" | "room" | "roadmap";

export interface RoutePatternEntry {
  pattern: RegExp;
  kind: FocusKind;
  idGroup: number;
}

export const ROUTE_PATTERNS: ReadonlyArray<RoutePatternEntry> = [
  { pattern: /^\/plans\/([^/?#]+)$/, kind: "plan", idGroup: 1 },
  { pattern: /^\/initiatives\/([^/?#]+)$/, kind: "initiative", idGroup: 1 },
  { pattern: /^\/roadmap\/([^/?#]+)$/, kind: "roadmap", idGroup: 1 },
  { pattern: /^\/strategy-rooms\/([^/?#]+)$/, kind: "room", idGroup: 1 },
];

export function matchRoutePattern(pathname: string): { kind: FocusKind; id: string } | null {
  const path = pathname.split("?")[0].split("#")[0];
  for (const entry of ROUTE_PATTERNS) {
    const m = entry.pattern.exec(path);
    if (m && m[entry.idGroup]) {
      return { kind: entry.kind, id: m[entry.idGroup] };
    }
  }
  return null;
}

export function extractKrIdFromSearch(pathname: string): string | null {
  const queryIndex = pathname.indexOf("?");
  if (queryIndex === -1) return null;
  const params = new URLSearchParams(pathname.substring(queryIndex + 1));
  return params.get("kr");
}
