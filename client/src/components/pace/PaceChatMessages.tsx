import { cn } from "@/lib/utils";
import { Loader2, CheckCircle2, XCircle, Zap, Clock, Check, Coins } from "lucide-react";
import { composioActionLabel, composioActionSummary, appName } from "@/lib/composio-action-display";
import { tokens } from "@/lib/design-tokens";
import type { PaceChatMessage, ProposedAction } from "@/hooks/use-pace-chat";
import type { RefObject } from "react";
import { useAuth } from "@/context/AuthContext";
import { useTeams, type Team } from "@/hooks/use-api";
import { stripDashes } from "@shared/pace-text";
import { CitationChip } from "@/components/pace/CitationChip";
import { ConnectCard } from "@/components/pace/ConnectCard";
import { VerifierVerdictChip } from "@/components/pace/VerifierVerdictChip";
import {
  mapCitationSourceToEntityType,
} from "@/lib/citation-source-mapping";
import type { StreamCitation } from "@/hooks/use-pace-workflow-stream";

interface PaceChatMessagesProps {
  messages: PaceChatMessage[];
  isTyping: boolean;
  isLoadingHistory: boolean;
  isLoadingMore: boolean;
  hasMore: boolean;
  onLoadMore: () => void;
  onApprove: (messageId: string, actionId: string) => void;
  onReject: (messageId: string, actionId: string) => void;
  messagesEndRef: RefObject<HTMLDivElement | null>;
  messagesContainerRef: RefObject<HTMLDivElement | null>;
  onScroll: (e: React.UIEvent<HTMLDivElement>) => void;
  maxBubbleWidth?: string;
}

// Strip leaked action blocks and UUIDs.
export function cleanMessageForDisplay(content: string): string {
  let cleaned = content.replace(
    /```(?:json|CREATE_\w+|UPDATE_\w+|INVITE_\w+|JIRA_\w+|LINEAR_\w+|CLICKUP_\w+|SLACK_\w+|AUTO_\w+)\s*\n?[\s\S]*?\n?\s*```/g,
    "",
  );
  cleaned = cleaned.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "");
  cleaned = cleaned.replace(/\n{3,}/g, "\n\n").trim();
  return cleaned;
}

/**
 * The chat system prompt tells Pace to "Output markdown only" and to use
 * markdown table syntax. This is the renderer for exactly that subset:
 * headings, pipe tables, bullets, numbered lists, inline code and bold.
 * Anything outside it stays literal, which is the honest failure mode.
 *
 * No dangerouslySetInnerHTML anywhere: every node below is built as JSX, so
 * a model reply can never inject markup.
 */
const TABLE_ROW = /^\s*\|(.+)\|\s*$/;
const TABLE_SEPARATOR = /^\s*\|[\s:|-]+\|\s*$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;
const NUMBERED_ITEM = /^\d+\.\s/;
// A rule line, but only outside a table: "| --- |" is a separator row and is
// matched first by the table branch below.
const HORIZONTAL_RULE = /^\s{0,3}([-*_])\s*(?:\1\s*){2,}$/;
const EMOJI_LEAD = /^(🔴|🟡|🟢|⚠️|🎯|📊|💡)/;

/** "| a | b |" -> ["a", "b"] - the outer pipes are structure, not content. */
function splitTableCells(line: string): string[] {
  return line
    .replace(/^\s*\|/, "")
    .replace(/\|\s*$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

/**
 * Inline pass for one line: **bold**, `code`, and [N] citation chips when a
 * map is supplied. Without a map an [N] token stays literal text, which is
 * what the plain formatContent path has always done.
 */
function renderInline(
  text: string,
  keyPrefix: string,
  citationMap?: Map<number, StreamCitation>,
) {
  const segments = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[\d+\])/g);
  return segments.map((segment, i) => {
    const key = `${keyPrefix}-i${i}`;
    if (segment.length > 4 && segment.startsWith("**") && segment.endsWith("**")) {
      return (
        <strong key={key} className="font-semibold text-(--ink-1)">
          {segment.slice(2, -2)}
        </strong>
      );
    }
    if (segment.length > 2 && segment.startsWith("`") && segment.endsWith("`")) {
      return (
        <code key={key} className="mono text-(length:--step--1) px-1 rounded bg-(--surface-in)">
          {segment.slice(1, -1)}
        </code>
      );
    }
    const citationRef = segment.match(/^\[(\d+)\]$/);
    if (citationRef && citationMap) {
      const citation = citationMap.get(parseInt(citationRef[1], 10));
      if (citation) {
        return (
          <CitationChip
            key={key}
            entityType={mapCitationSourceToEntityType(citation.source)}
            entityId={citation.row_id}
            shortLabel={citation.row_id.slice(0, 8)}
            externalUrl={citation.external_url}
          />
        );
      }
      // Unknown ref - render as plain text rather than dropping it.
    }
    return <span key={key}>{segment}</span>;
  });
}

/**
 * Block pass. Walks the reply line by line so a table can consume several
 * lines at once; every other shape is a single line.
 */
function renderBlocks(cleaned: string, citationMap?: Map<number, StreamCitation>) {
  const lines = cleaned.split("\n");
  const out: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // A pipe row is only a table when the next line is the separator row.
    // Without that guard a sentence like "use a | here" would become one.
    if (TABLE_ROW.test(line) && i + 1 < lines.length && TABLE_SEPARATOR.test(lines[i + 1])) {
      const headerCells = splitTableCells(line);
      const bodyRows: string[][] = [];
      let j = i + 2;
      while (j < lines.length && TABLE_ROW.test(lines[j]) && !TABLE_SEPARATOR.test(lines[j])) {
        bodyRows.push(splitTableCells(lines[j]));
        j++;
      }
      out.push(
        <span key={`tbl-${i}`} className="block card tbl my-2">
          <table className="w-full">
            <thead>
              <tr>
                {headerCells.map((cell, c) => (
                  <th key={c} className="th text-left">
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-(--rule)">
              {bodyRows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, c) => (
                    <td key={c} className="px-4 py-2 align-top">
                      {renderInline(cell, `tbl-${i}-${r}-${c}`, citationMap)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </span>,
      );
      i = j;
      continue;
    }

    if (HORIZONTAL_RULE.test(line)) {
      out.push(<hr key={`hr-${i}`} className="my-3 border-0 border-t border-(--rule)" />);
      i++;
      continue;
    }

    const heading = line.match(HEADING);
    if (heading) {
      out.push(
        <h4 key={`h-${i}`} className="mt-3 mb-1 first:mt-0">
          {renderInline(heading[2], `h-${i}`, citationMap)}
        </h4>,
      );
      i++;
      continue;
    }

    // A blank line is the paragraph gap the model wrote; keep it as space.
    if (line.trim() === "") {
      out.push(<span key={`gap-${i}`} aria-hidden className="block h-2" />);
      i++;
      continue;
    }

    const isListItem =
      line.startsWith("- ") || line.startsWith("• ") || NUMBERED_ITEM.test(line);
    out.push(
      <span
        key={`l-${i}`}
        className={cn("block", isListItem && "ml-2", EMOJI_LEAD.test(line) && "mt-1")}
      >
        {renderInline(line, `l-${i}`, citationMap)}
      </span>,
    );
    i++;
  }

  return out;
}

export function formatContent(content: string) {
  return renderBlocks(cleanMessageForDisplay(content));
}

/**
 * Renders message content with inline citation chips substituted for [N] tokens.
 * When citations is empty or undefined, falls through to the plain formatContent helper.
 */
export function formatContentWithCitations(
  content: string,
  citations?: StreamCitation[],
) {
  if (!citations || citations.length === 0) {
    return formatContent(content);
  }

  const citationMap = new Map<number, StreamCitation>();
  for (const c of citations) {
    // Server should prevent duplicate refs, but defensively first-wins +
    // warn so the bug surfaces in dev console if it ever happens.
    if (citationMap.has(c.ref)) {
      console.warn(`[pace-citations] duplicate ref ${c.ref}; ignoring later`);
      continue;
    }
    citationMap.set(c.ref, c);
  }

  return renderBlocks(cleanMessageForDisplay(content), citationMap);
}

/**
 * The assistant path. Pace's own replies get the deterministic dash strip
 * before rendering; a dash the user typed is theirs and stays put, so the
 * bubble render site picks this only for role === "assistant".
 */
export function formatAssistantContent(content: string, citations?: StreamCitation[]) {
  return formatContentWithCitations(stripDashes(content), citations);
}

function getActionLabel(actionType: string, payload: Record<string, unknown>): string {
  switch (actionType) {
    case "jira_create_issues":
      return `Create ${(payload.issues as unknown[])?.length || 0} Jira issue(s) in ${(payload.projectKey as string) || "project"}`;
    case "linear_create_issues":
      return `Create ${(payload.issues as unknown[])?.length || 0} Linear issue(s)`;
    case "clickup_create_tasks":
      return `Create ${(payload.tasks as unknown[])?.length || 0} ClickUp task(s)`;
    case "slack_send_message":
      return `Send message to ${(payload.channel as string) || "channel"}`;
    case "slack_send_dm":
      return `Send DM`;
    case "auto_checkin":
      return `Update KR check-in to ${payload.currentValue}`;
    case "create_initiative": {
      const init = payload.initiative as Record<string, unknown> | undefined;
      return init?.title ? `Create initiative: "${init.title}"` : "Create initiative";
    }
    case "composio_execute":
      return composioActionSummary(payload as any);
    default:
      return actionType;
  }
}

function getActionTypeBadge(actionType: string): string {
  if (actionType.startsWith("jira")) return "Jira";
  if (actionType.startsWith("linear")) return "Linear";
  if (actionType.startsWith("clickup")) return "ClickUp";
  if (actionType.startsWith("slack")) return "Slack";
  if (actionType === "auto_checkin") return "Check-in";
  if (actionType === "create_initiative") return "Initiative";
  return actionType;
}

export const VIEW_ONLY_APPROVAL = "Waiting for an editor or admin to approve.";

export function ActionCard({
  action,
  messageId,
  onApprove,
  onReject,
  teams,
}: {
  action: ProposedAction;
  messageId: string;
  onApprove: (messageId: string, actionId: string) => void;
  onReject: (messageId: string, actionId: string) => void;
  teams?: Team[];
}) {
  // An action linked to nothing takes an editor or above to approve (PR 485).
  const viewOnly = useAuth().currentWorkspace?.role === "viewer" && action.linked === false;
  const isCreateInitiative = action.actionType === "create_initiative";
  const initPayload = isCreateInitiative
    ? (action.actionPayload.initiative as Record<string, unknown> | undefined)
    : undefined;

  // Three-cell strip (spec 6.7): Orb (type glyph + badge) / Body (label +
  // evidence rows) / Actions (Approve+Reject as kit buttons, or the
  // terminal-status line). Kept as plain markup rather than routing through
  // the shared ActionChip atom, which is used by
  // several already-shipped screens (DriftRadar) and unmigrated dashboard
  // surfaces; re-theming their shared defaults is out of scope for a
  // single-screen restyle with no visual QA available. See task-15-report.md.
  return (
    <div
      className="grid grid-cols-3 divide-x divide-(--rule) border border-(--rule) rounded-(--r-md) overflow-hidden bg-(--surface)"
      data-testid="pace-action-card"
    >
      <div className="p-3 flex flex-col items-start gap-2">
        <div
          aria-hidden="true"
          className="w-8 h-8 rounded-(--r-sm) bg-(--ed-accent-tint) flex items-center justify-center"
        >
          <Zap size={14} style={{ color: "var(--ed-accent)" }} />
        </div>
        <span className="eyebrow">
          {action.actionType === "composio_execute"
            ? appName((action.actionPayload as any)?.catalogKey)
            : getActionTypeBadge(action.actionType)}
        </span>
        {action.status === "expired" && <span className="caption">Expired</span>}
      </div>

      <div className="p-3 text-(length:--step--1) text-(--ink-2) space-y-2 min-w-0">
        <p style={{ margin: 0 }}>{getActionLabel(action.actionType, action.actionPayload)}</p>

        {isCreateInitiative && initPayload && (
          <div className="space-y-1.5 pt-2 border-t border-(--rule)">
            {!!initPayload.title && (
              <div className="flex items-start gap-2">
                <span className="caption" style={{ width: 44, flexShrink: 0 }}>Title</span>
                <span>{initPayload.title as string}</span>
              </div>
            )}
            {!!(initPayload.startDate || initPayload.endDate) && (
              <div className="flex items-start gap-2">
                <span className="caption" style={{ width: 44, flexShrink: 0 }}>Dates</span>
                <span>
                  {[
                    initPayload.startDate as string | undefined,
                    initPayload.endDate as string | undefined,
                  ]
                    .filter(Boolean)
                    .join(" → ")}
                </span>
              </div>
            )}
            <div className="flex items-start gap-2">
              <span className="caption" style={{ width: 44, flexShrink: 0 }}>Team</span>
              {initPayload.teamId ? (
                <span>{teams?.find((t) => t.id === (initPayload.teamId as string))?.name ?? "Unknown team"}</span>
              ) : (
                <span className="caption" style={{ fontStyle: "italic" }}>(your team)</span>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="p-3 flex flex-col justify-center gap-2">
        {action.status === "completed" ? (
          <div className="flex items-center gap-1.5 caption" style={{ color: "var(--steady)" }}>
            <CheckCircle2 size={14} />
            <span>Completed successfully</span>
          </div>
        ) : action.status === "failed" ? (
          <div className="flex items-center gap-1.5 caption" style={{ color: "var(--drift)" }}>
            <XCircle size={14} />
            <span>Failed</span>
          </div>
        ) : action.status === "approved" ? (
          <div className="flex items-center gap-1.5 caption" style={{ color: "var(--steady)" }}>
            <Check size={14} />
            <span>Approved &amp; executing</span>
          </div>
        ) : action.status === "rejected" ? (
          <div className="flex items-center gap-1.5 caption">
            <XCircle size={14} />
            <span>Rejected</span>
          </div>
        ) : action.status === "expired" ? (
          <div className="flex items-center gap-1.5 caption">
            <Clock size={14} />
            <span>Expired</span>
          </div>
        ) : viewOnly ? (
          <span className="caption" data-testid="action-card-view-only">
            {VIEW_ONLY_APPROVAL}
          </span>
        ) : (
          <>
            <button
              type="button"
              onClick={() => onApprove(messageId, action.id)}
              className="btn btn-ink btn-sm btn-block"
            >
              <CheckCircle2 size={13} />
              Approve
            </button>
            <button
              type="button"
              onClick={() => onReject(messageId, action.id)}
              className="btn btn-line btn-sm btn-block"
            >
              <XCircle size={13} />
              Reject
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export function PaceChatMessages({
  messages,
  isTyping,
  isLoadingHistory,
  isLoadingMore,
  hasMore,
  onLoadMore,
  onApprove,
  onReject,
  messagesEndRef,
  messagesContainerRef,
  onScroll,
  maxBubbleWidth = "max-w-[85%]",
}: PaceChatMessagesProps) {
  const { currentWorkspace } = useAuth();
  const { data: teamsData } = useTeams(currentWorkspace?.id ?? null);
  const teams = teamsData?.teams;

  return (
    <div
      ref={messagesContainerRef}
      onScroll={onScroll}
      className="flex-1 overflow-y-auto p-4 space-y-4 custom-scrollbar"
    >
      {isLoadingMore && (
        <div className="flex items-center justify-center py-2">
          <Loader2 size={16} className="animate-spin" style={{ color: tokens.accent.violetLight }} />
          <span className="ml-2 text-xs" style={{ color: tokens.fg[4] }}>
            Loading older messages…
          </span>
        </div>
      )}
      {hasMore && !isLoadingMore && !isLoadingHistory && (
        <button
          onClick={onLoadMore}
          className="w-full text-center py-2 text-xs transition-colors"
          style={{ color: tokens.fg.muted }}
        >
          Load older messages
        </button>
      )}

      {isLoadingHistory && (
        <div className="flex items-center justify-center py-8">
          <Loader2 size={24} className="animate-spin" style={{ color: tokens.accent.violetLight }} />
          <span className="ml-2 text-sm" style={{ color: tokens.fg[4] }}>
            Loading conversation…
          </span>
        </div>
      )}

      {!isLoadingHistory &&
        messages.map((msg) => {
          const isAssistant = msg.role === "assistant";
          return (
            <div key={msg.id} className={cn(isAssistant ? "" : "flex flex-col items-end")}>
              <div
                className={cn("bub", isAssistant ? "bub-pace" : "bub-me", maxBubbleWidth)}
                data-testid={isAssistant ? "pace-msg-assistant" : "pace-msg-user"}
              >
                {isAssistant && (
                  <span className="eyebrow" style={{ display: "block", marginBottom: 6 }}>
                    Pace
                  </span>
                )}
                <div className="whitespace-pre-wrap">
                  {isAssistant
                    ? formatAssistantContent(msg.content, msg.citations)
                    : formatContentWithCitations(msg.content, msg.citations)}
                </div>
                {isAssistant && msg.verdict != null && (
                  <div className="mt-2">
                    <VerifierVerdictChip
                      grounded={msg.verdict.grounded}
                      issues={msg.verdict.issues}
                      confidence={msg.verdict.confidence}
                    />
                  </div>
                )}
                <div className="flex items-center gap-2 mt-2 caption">
                  <span>{msg.timestamp}</span>
                  {isAssistant && msg.tokens && (
                    <span className="inline-flex items-center gap-1">
                      <Coins size={10} />
                      {msg.tokens.weighted.toLocaleString()} tokens
                      {msg.tokens.model && (
                        <span>
                          ({msg.tokens.model === "claude-sonnet" || msg.tokens.model === "engine" ? "Advanced" : "Basic"})
                        </span>
                      )}
                    </span>
                  )}
                </div>
              </div>

              {msg.proposedActions && msg.proposedActions.length > 0 && (
                <div className={cn("mt-2 space-y-2", maxBubbleWidth)}>
                  {msg.proposedActions.map((action) => (
                    <ActionCard
                      key={action.id}
                      action={action}
                      messageId={msg.id}
                      onApprove={onApprove}
                      onReject={onReject}
                      teams={teams}
                    />
                  ))}
                </div>
              )}

              {msg.connectCards && msg.connectCards.length > 0 && currentWorkspace?.id && currentWorkspace?.role && (
                <div className={cn("mt-2 space-y-2", maxBubbleWidth)}>
                  {msg.connectCards.map((card) => (
                    <ConnectCard
                      key={card.integrationType}
                      card={card}
                      workspaceId={currentWorkspace.id}
                      workspaceRole={currentWorkspace.role as "owner" | "admin" | "editor" | "viewer"}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}

      {isTyping && !isLoadingHistory && (
        <div className={cn("bub bub-pace", maxBubbleWidth)} data-testid="pace-typing-indicator">
          <div className="flex items-center gap-2">
            <Loader2 size={14} className="animate-spin" style={{ color: "var(--ed-accent)" }} />
            <span className="text-(length:--step-0)">Pace is thinking…</span>
          </div>
        </div>
      )}

      <div ref={messagesEndRef} />
    </div>
  );
}
