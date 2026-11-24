import type { ReactNode } from "react";
import { Link } from "wouter";
import posthog from "posthog-js";
import { cn } from "@/lib/utils";

/**
 * Citation chip - a small clickable pill that links to an entity detail page.
 * Used inside Pace narratives to ground the assistant's claims in concrete
 * objects ("12 days stale on KR DAU-Q2") so the user can click straight
 * through to the source.
 *
 * Visual: the kit's `.cite` mono tag (editorial.css); the tone rides on
 * `data-tone` and the kit picks the colour. Tone defaults are mapped by
 * entityType (KR/objective=amber, initiative=violet, drift=red, rest=neutral)
 * but consumers can override via the `tone` prop.
 *
 * Behavior: by default, renders a wouter <Link> to the entity's canonical
 * detail surface. If `onClick` is provided, renders a <button> instead so
 * parents can open slide-overs or trigger custom handlers without leaving
 * the page.
 *
 * ARIA: each chip gets `aria-label="${ENTITY_TYPE} · ${shortLabel}"` so a
 * screen reader announces the citation kind (e.g. "KR · DAU Q2") rather
 * than just the truncated label.
 */

export type CitationEntityType =
  | "kr"
  | "objective"
  | "plan"
  | "initiative"
  | "checkin"
  | "commit"
  | "driftFinding"
  | "team"
  | "jiraIssue"
  | "linearIssue"
  | "clickupTask"
  | "slackChannel"
  | "document";

export type CitationTone = "violet" | "red" | "amber" | "green" | "neutral";

export type CitationChipProps = {
  entityType: CitationEntityType;
  entityId: string;
  shortLabel: string;
  /** Optional override; default is mapped from entityType. */
  tone?: CitationTone;
  /** When provided, renders a <button> instead of a <Link>. */
  onClick?: () => void;
  className?: string;
  /** Source surface for telemetry. */
  surface?: "momentum" | "team";
  /** Workspace id for telemetry. */
  workspaceId?: string;
  /**
   * For external integration types (jiraIssue, linearIssue, clickupTask,
   * slackChannel): the full external URL to open in a new tab.
   * When null/undefined for an external type, renders a text-only span.
   */
  externalUrl?: string | null;
  /**
   * Deep-link hints for kr + checkin types. When the server attaches these
   * (Ch.2 + Ch.5 enrichment, 2026-05-23), KR clicks route to
   * `/plans/<planId>?kr=<id>` and checkin clicks to
   * `/plans/<planId>?kr=<krId>#checkin-<id>` - i.e. PlanDetail with the
   * slide-over open, instead of PlanList which ignores `?kr=`.
   */
  planId?: string;
  krId?: string;
};

const ENTITY_LABEL: Record<CitationEntityType, string> = {
  kr: "KR",
  objective: "OBJ",
  plan: "PLAN",
  initiative: "INIT",
  checkin: "CHECKIN",
  commit: "COMMIT",
  driftFinding: "DRIFT",
  team: "TEAM",
  jiraIssue: "JIRA",
  linearIssue: "LINEAR",
  clickupTask: "CLICKUP",
  slackChannel: "SLACK",
  document: "DOC",
};

export function defaultToneFor(entityType: CitationEntityType): CitationTone {
  if (entityType === "driftFinding") return "red";
  if (entityType === "kr" || entityType === "objective") return "amber";
  if (entityType === "initiative") return "violet";
  // External integration types + all remaining internal types → neutral
  return "neutral";
}

/**
 * Map an entity to its canonical detail route. KR + checkin types accept
 * optional `planId` (and `krId` for checkins) so consumers can deep-link
 * to PlanDetail with the right `?kr=` anchor (which PlanDetail honors via
 * useSearch + scroll-to-KR effect). Without those hints, falls back to
 * `/plans?kr=<id>` (which lands on PlanList - preserves legacy behavior
 * for cached payloads pre-dating the 2026-05-23 enrichment).
 *
 * Returns null for types that are either text-only (commit / audit_logs) or
 * handled via an externalUrl (jiraIssue, linearIssue, clickupTask, slackChannel).
 */
export function routeFor(
  entityType: CitationEntityType,
  entityId: string,
  hints?: { planId?: string; krId?: string },
): string | null {
  switch (entityType) {
    case "kr":
      // Ch.2/Ch.5 enrichment attaches planId. With it, route to PlanDetail
      // where ?kr= actually opens the slide-over. Without, fall back.
      return hints?.planId
        ? `/plans/${hints.planId}?kr=${entityId}`
        : `/plans?kr=${entityId}`;
    case "objective":
      return `/plans?objective=${entityId}`;
    case "plan":
      return `/plans/${entityId}`;
    case "initiative":
      // Initiatives have their own detail page - never route them to /plans/
      // even if a stray planId leaks through.
      return `/initiatives/${entityId}`;
    case "driftFinding":
      return `/drift-radar?finding=${entityId}`;
    case "team":
      return `/dashboard/team?team=${entityId}`;
    case "checkin":
      // Checkin needs BOTH planId + krId to deep-link to PlanDetail with the
      // KR slide-over open + the specific checkin row anchor. Partial hints
      // (planId without krId, or vice versa) fall back to the legacy path.
      if (hints?.planId && hints?.krId) {
        return `/plans/${hints.planId}?kr=${hints.krId}#checkin-${entityId}`;
      }
      return `/initiatives?checkin=${entityId}`;
    // commit (audit_logs) has no detail page - text-only
    case "commit":
      return null;
    // R2 (2026-05-23): documents have no detail page yet (/documents is the
    // list view only). Render as text-only chip - same pattern as commit.
    // Detail-view + click navigation deferred to a follow-up UX PR.
    case "document":
      return null;
    // External integration types use externalUrl instead of internal routing
    case "jiraIssue":
    case "linearIssue":
    case "clickupTask":
    case "slackChannel":
      return null;
  }
}

/** Entity types that are routed via externalUrl, not internal wouter routes. */
const EXTERNAL_TYPES = new Set<CitationEntityType>([
  "jiraIssue",
  "linearIssue",
  "clickupTask",
  "slackChannel",
]);

export function CitationChip({
  entityType,
  entityId,
  shortLabel,
  tone,
  onClick,
  className,
  surface,
  workspaceId,
  externalUrl,
  planId,
  krId,
}: CitationChipProps) {
  const resolvedTone = tone ?? defaultToneFor(entityType);
  const chipClass = cn("cite", className);
  const ariaLabel = `${ENTITY_LABEL[entityType]} · ${shortLabel}`;

  const emitClick = () => {
    posthog.capture("dashboard_citation_click", {
      entityType,
      entityId,
      surface,
      workspaceId,
    });
  };

  // Visual content shared between <a>, <button>, and <span> renderings.
  const inner: ReactNode = <span>{shortLabel}</span>;

  // Branch 1: explicit onClick → always a <button>
  if (onClick) {
    return (
      <button
        type="button"
        aria-label={ariaLabel}
        onClick={() => {
          emitClick();
          onClick();
        }}
        className={chipClass}
        data-tone={resolvedTone}
        data-testid="citation-chip"
        data-entity-type={entityType}
        data-entity-id={entityId}
      >
        {inner}
      </button>
    );
  }

  // Branch 2: external integration type WITH a valid externalUrl → <a> opening new tab
  if (EXTERNAL_TYPES.has(entityType) && externalUrl) {
    return (
      <a
        href={externalUrl}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={ariaLabel}
        className={chipClass}
        data-tone={resolvedTone}
        data-testid="citation-chip"
        data-entity-type={entityType}
        data-entity-id={entityId}
        onClick={emitClick}
      >
        {inner}
      </a>
    );
  }

  // Branch 3: commit (audit_logs) OR external type without externalUrl → text-only <span>
  if (entityType === "commit" || EXTERNAL_TYPES.has(entityType)) {
    return (
      <span
        aria-label={ariaLabel}
        className={chipClass}
        data-tone={resolvedTone}
        data-testid="citation-chip"
        data-entity-type={entityType}
        data-entity-id={entityId}
      >
        {inner}
      </span>
    );
  }

  // Branch 4: internal entity types → wouter <Link>
  const route = routeFor(entityType, entityId, { planId, krId });
  return (
    <Link
      href={route ?? "/"}
      aria-label={ariaLabel}
      className={chipClass}
      data-tone={resolvedTone}
      data-testid="citation-chip"
      data-entity-type={entityType}
      data-entity-id={entityId}
      onClick={emitClick}
    >
      {inner}
    </Link>
  );
}
