import { useState, useRef, useCallback, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { toast } from "sonner";
import type {
  StreamCitation,
  StreamCitationSource,
  StreamVerdict,
} from "@/hooks/use-pace-workflow-stream";
import type { ConnectCardWire } from "@shared/pace-connect-cards";

// Map routes to human-readable page names + raw pathname (path + query string)
// for server-side entity resolution. `search` is wouter's useSearch() value
// (no leading '?'); we prepend '?' when concatenating so the server's
// extractKrIdFromSearch (URLSearchParams) can parse it.
export const getPageContext = (
  path: string,
  search: string,
): { page: string; section: string; pathname: string } => {
  // Defensively strip a leading '?' if a caller already included one.
  const cleanSearch = search.startsWith("?") ? search.substring(1) : search;
  const pathname = cleanSearch ? `${path}?${cleanSearch}` : path;

  const routeMap: Record<string, { page: string; section: string }> = {
    "/dashboard": { page: "Dashboard", section: "Overview" },
    "/plans": { page: "Plans", section: "OKR Management" },
    "/initiatives": { page: "Initiatives", section: "Execution" },
    "/roadmap": { page: "Roadmaps", section: "Roadmap list" },
    "/blockers": { page: "Blockers", section: "Risk Management" },
    "/settings": { page: "Settings", section: "Configuration" },
    "/pace": { page: "Pace", section: "AI Assistant" },
  };

  if (routeMap[path]) return { ...routeMap[path], pathname };

  const detailPatterns: { pattern: RegExp; context: { page: string; section: string } }[] = [
    { pattern: /^\/plans\/[^/]+$/, context: { page: "Plan Detail", section: "OKR Management" } },
    { pattern: /^\/initiatives\/[^/]+$/, context: { page: "Initiative Detail", section: "Execution" } },
    // The server reads the roadmap's name and grouping from the pathname.
    { pattern: /^\/roadmap\/[^/]+$/, context: { page: "Roadmap", section: "Saved roadmap" } },
  ];

  for (const { pattern, context } of detailPatterns) {
    if (pattern.test(path)) return { ...context, pathname };
  }

  for (const [route, context] of Object.entries(routeMap)) {
    if (path.startsWith(route)) return { ...context, pathname };
  }

  return { page: "Application", section: "General", pathname };
};

export interface ProposedAction {
  id: string;
  actionType: string;
  actionPayload: Record<string, unknown>;
  expiresAt: string;
  status?: "pending" | "approved" | "rejected" | "expired" | "completed" | "failed";
  // False for an action linked to no initiative or Key Result: only an editor or above
  // may approve or reject it (PR 485), so the card hides the buttons from a viewer.
  linked?: boolean;
}

/** Map a raw proposed action to the message `ProposedAction` shape. The streaming
 *  `proposed_action` event uses `agentActionId`; `id` is accepted too for a raw action
 *  read back from storage. Returns null for an incomplete/thin action so the caller can
 *  drop it (the streaming null-fallback event lacks actionType/actionPayload/expiresAt). */
export function toProposedAction(raw: {
  id?: string;
  agentActionId?: string;
  actionType?: string;
  actionPayload?: Record<string, unknown>;
  expiresAt?: string;
  linked?: boolean;
}): ProposedAction | null {
  const id = raw.id ?? raw.agentActionId;
  if (!id || !raw.actionType || !raw.actionPayload || !raw.expiresAt) return null;
  return {
    id,
    actionType: raw.actionType,
    actionPayload: raw.actionPayload,
    expiresAt: raw.expiresAt,
    status: new Date(raw.expiresAt) < new Date() ? "expired" : "pending",
    linked: raw.linked,
  };
}

export interface PaceChatTokenInfo {
  prompt: number;
  completion: number;
  weighted: number;
  model?: string;
}

export interface PaceChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  proposedActions?: ProposedAction[];
  tokens?: PaceChatTokenInfo;
  // F3/F4: citations from ch.2 verifier pipeline - inline [N] chips in the
  // message body, and an optional verdict footer chip.
  citations?: StreamCitation[];
  verdict?: StreamVerdict | null;
  connectCards?: ConnectCardWire[];
}

/**
 * A saved message, as the history routes return it, in the shape the chat
 * renders. The chat history and the Strategy Room page both read it, so an
 * answer keeps its chips and cards across reloads in either place. The server
 * returns citations in Drizzle camelCase (rowId/externalUrl); they leave in the
 * stream's snake_case, which is what PaceChatMessages draws.
 */
export function fromStoredMessage(m: Record<string, unknown>): PaceChatMessage {
  const verdict = m.verdict as Record<string, unknown> | null | undefined;
  return {
    id: m.id as string,
    role: m.role as "user" | "assistant",
    content: m.content as string,
    timestamp: new Date(m.createdAt as string).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    proposedActions: (m.proposedActions as Array<Record<string, unknown>> | undefined)?.map((a) => ({
      id: a.id as string,
      actionType: a.actionType as string,
      actionPayload: a.actionPayload as Record<string, unknown>,
      expiresAt: a.expiresAt as string,
      linked: a.linked as boolean | undefined,
      status: a.status === "proposed"
        ? (new Date(a.expiresAt as string) < new Date() ? "expired" as const : "pending" as const)
        : (a.status === "approved" ? "approved" as const
          : a.status === "rejected" ? "rejected" as const
          : a.status === "expired" ? "expired" as const
          : a.status === "completed" ? "completed" as const
          : a.status === "failed" ? "failed" as const
          : a.status === "executing" ? "approved" as const
          : "pending" as const),
    })),
    citations: (m.citations as Array<Record<string, unknown>> | undefined)?.map((c) => ({
      ref: c.ref as number,
      row_id: c.rowId as string,
      source: c.source as StreamCitationSource,
      external_url: (c.externalUrl as string | null) ?? null,
    })),
    verdict: verdict
      ? {
          grounded: verdict.grounded as boolean,
          issues: (verdict.issues as StreamVerdict["issues"]) ?? [],
          confidence: Number(verdict.confidence),
        }
      : null,
  };
}

export interface SuggestionChip {
  label: string;
  icon: "target" | "alert" | "trend" | "sparkles";
  query: string;
}

const DEFAULT_SUGGESTIONS: SuggestionChip[] = [
  { label: "What's at risk?", icon: "alert", query: "What OKRs or initiatives are at risk this week?" },
  { label: "My priorities", icon: "target", query: "What should I prioritize this week?" },
  { label: "Show progress", icon: "trend", query: "How is our overall OKR progress?" },
  { label: "Suggest improvements", icon: "sparkles", query: "What improvements would you suggest for our strategy?" },
];

interface UsePaceChatOptions {
  conversationId?: string | null;
}

export function usePaceChat(options: UsePaceChatOptions = {}) {
  const { conversationId } = options;
  const { user, currentWorkspace } = useAuth();
  const queryClient = useQueryClient();
  const [messages, setMessages] = useState<PaceChatMessage[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [suggestions, setSuggestions] = useState<SuggestionChip[]>(DEFAULT_SUGGESTIONS);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);

  // Keep a ref for the workspace needed in handleApproveAction/handleRejectAction
  // to avoid stale closures.
  const workspaceRef = useRef(currentWorkspace);

  useEffect(() => { workspaceRef.current = currentWorkspace; }, [currentWorkspace]);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, []);

  const loadHistory = useCallback(async (convId?: string) => {
    if (!currentWorkspace) return;

    setIsLoadingHistory(true);
    try {
      const url = convId
        ? `/api/pulse/conversations/${convId}/messages?limit=30`
        : `/api/pulse/conversation?limit=30`;

      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${localStorage.getItem("accessToken")}`,
          "x-workspace-id": currentWorkspace.id,
        },
      });

      if (response.ok) {
        const { data } = await response.json();
        if (data.messages && data.messages.length > 0) {
          const loadedMessages: PaceChatMessage[] = data.messages.map(fromStoredMessage);
          setMessages(loadedMessages);
          setHasMore(data.hasMore ?? false);
          setNextCursor(data.nextCursor ?? null);
          setHistoryLoaded(true);
          return;
        }
      }
    } catch (error) {
      console.error("Failed to load conversation history:", error);
    } finally {
      setIsLoadingHistory(false);
    }

    // If no history, show greeting
    const firstName = user?.fullName?.split(" ")[0] || "";
    const greeting = `Hey${firstName ? ` ${firstName}` : ""}! I'm Pace, your strategy assistant for ${currentWorkspace.name}. I can help you track OKR progress, identify blockers, and prioritize your work. What would you like to know?`;

    setMessages([{
      id: "greeting",
      role: "assistant",
      content: greeting,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    }]);
    setHistoryLoaded(true);
  }, [currentWorkspace, user?.fullName]);

  const loadOlderMessages = useCallback(async () => {
    if (!currentWorkspace || !hasMore || isLoadingMore || !nextCursor) return;

    setIsLoadingMore(true);
    try {
      const baseUrl = conversationId
        ? `/api/pulse/conversations/${conversationId}/messages`
        : `/api/pulse/conversation`;

      const response = await fetch(
        `${baseUrl}?limit=30&before=${encodeURIComponent(nextCursor)}`,
        {
          headers: {
            Authorization: `Bearer ${localStorage.getItem("accessToken")}`,
            "x-workspace-id": currentWorkspace.id,
          },
        }
      );

      if (response.ok) {
        const { data } = await response.json();
        if (data.messages && data.messages.length > 0) {
          const olderMessages: PaceChatMessage[] = data.messages.map(fromStoredMessage);

          const container = messagesContainerRef.current;
          const previousScrollHeight = container?.scrollHeight ?? 0;

          setMessages(prev => [...olderMessages, ...prev]);
          setHasMore(data.hasMore ?? false);
          setNextCursor(data.nextCursor ?? null);

          requestAnimationFrame(() => {
            if (container) {
              const newScrollHeight = container.scrollHeight;
              container.scrollTop = newScrollHeight - previousScrollHeight;
            }
          });
        } else {
          setHasMore(false);
          setNextCursor(null);
        }
      }
    } catch (error) {
      console.error("Failed to load older messages:", error);
    } finally {
      setIsLoadingMore(false);
    }
  }, [currentWorkspace, hasMore, isLoadingMore, nextCursor, conversationId]);

  const handleApproveAction = async (messageId: string, actionId: string) => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    try {
      const response = await fetch(`/api/workspaces/${workspace.id}/agent-actions/${actionId}/approve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("accessToken")}`,
          "x-workspace-id": workspace.id,
        },
      });

      if (response.ok) {
        setMessages(prev => prev.map(msg => {
          if (msg.id !== messageId) return msg;
          return {
            ...msg,
            proposedActions: msg.proposedActions?.map(a =>
              a.id === actionId ? { ...a, status: "completed" as const } : a
            ),
          };
        }));
        toast.success("Action completed successfully");
      } else {
        const data = await response.json().catch(() => ({ error: "Failed to approve action" }));
        const errorMsg = data.error || "Failed to approve action";
        setMessages(prev => prev.map(msg => {
          if (msg.id !== messageId) return msg;
          return {
            ...msg,
            proposedActions: msg.proposedActions?.map(a =>
              a.id === actionId ? { ...a, status: "failed" as const } : a
            ),
          };
        }));
        toast.error(errorMsg);
      }
    } catch (err) {
      console.error("Failed to approve action:", err);
      toast.error("Failed to approve action");
    }
  };

  const handleRejectAction = async (messageId: string, actionId: string) => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    try {
      const response = await fetch(`/api/workspaces/${workspace.id}/agent-actions/${actionId}/reject`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("accessToken")}`,
          "x-workspace-id": workspace.id,
        },
        body: JSON.stringify({ reason: "Rejected by user" }),
      });

      if (response.ok) {
        setMessages(prev => prev.map(msg => {
          if (msg.id !== messageId) return msg;
          return {
            ...msg,
            proposedActions: msg.proposedActions?.map(a =>
              a.id === actionId ? { ...a, status: "rejected" as const } : a
            ),
          };
        }));
      } else {
        const data = await response.json().catch(() => ({ error: "Failed to reject action" }));
        toast.error(data.error || "Failed to reject action");
      }
    } catch (err) {
      console.error("Failed to reject action:", err);
      toast.error("Failed to reject action");
    }
  };

  const resetChat = useCallback(() => {
    setMessages([]);
    setHistoryLoaded(false);
    setHasMore(false);
    setNextCursor(null);
    setSuggestions(DEFAULT_SUGGESTIONS);
  }, []);

  // PR #37 (Bucket 2 v1) rewired the widget composer to drive the SSE
  // workflow via startWorkflow instead of the sendMessage path that used to
  // push the user bubble into `messages` (that path is gone; the composer
  // is now the only send surface). This helper restores the optimistic
  // local echo so the typed message renders immediately while
  // the workflow stream is still in flight. The server-persisted canonical
  // message resolves on the next history reload; intentional dupe-on-reload
  // is acceptable per the bug-fix scope. PR #44 reuses this on the
  // full-page /pace-chat surface; both callers can discard the returned id.
  const appendOptimisticUserMessage = useCallback((content: string): string => {
    const tempId = `optimistic-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
    const userMessage: PaceChatMessage = {
      id: tempId,
      role: "user",
      content,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };
    setMessages((prev) => [...prev, userMessage]);
    return tempId;
  }, []);

  // PR-follow-up to #37/#42/#44: when usePaceWorkflowStream completes a turn,
  // its finalText was being rendered as a plain <div> (no markdown parsing,
  // wrong DOM location on /pace-chat). Pushing the text into the `messages`
  // array instead routes it through PaceChatMessages' formatContent helper,
  // which already handles **bold**, lists, and emoji prefixes. Caller should
  // invoke on the streaming to done status edge so we don't double-append on
  // re-renders.
  // Same dedup-on-history-reload trade-off as appendOptimisticUserMessage.
  //
  // F3: when called from the streaming path, callers SHOULD pass `messageId`
  // (the server's real DB id from assistant_done) so the message is identifiable
  // for history-dedup. When `messageId` is omitted, a stable temp-id is still
  // generated. `citations` and `verdict` are also propagated from the ch.2
  // verifier pipeline when available.
  const appendAssistantMessage = useCallback(
    (
      content: string,
      opts?: {
        messageId?: string;
        citations?: StreamCitation[];
        verdict?: StreamVerdict | null;
        connectCards?: ConnectCardWire[];
        proposedActions?: Array<{
          agentActionId?: string;
          id?: string;
          actionType?: string;
          actionPayload?: Record<string, unknown>;
          expiresAt?: string;
          linked?: boolean;
        }>;
      },
    ): string => {
      const id =
        opts?.messageId ??
        `optimistic-assistant-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
      const mappedActions = (opts?.proposedActions ?? [])
        .map((a) => toProposedAction(a))
        .filter((a): a is ProposedAction => a !== null);
      const assistantMessage: PaceChatMessage = {
        id,
        role: "assistant",
        content,
        timestamp: new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        }),
        citations: opts?.citations,
        verdict: opts?.verdict ?? null,
        connectCards: opts?.connectCards,
        proposedActions: mappedActions.length ? mappedActions : undefined,
      };
      setMessages((prev) => [...prev, assistantMessage]);
      // The header's message count and title come from the conversation list,
      // which the server has just changed (the first reply also sets the title).
      queryClient.invalidateQueries({ queryKey: ["pace-conversations", workspaceRef.current?.id] });
      return id;
    },
    [queryClient],
  );

  // F4: attach a verifier verdict to an already-appended assistant message.
  // Called when `verifier_verdict` arrives after `assistant_done` - i.e. the
  // message was already appended but the verdict was still in-flight. Finds
  // the message by id and patches in the verdict (no full re-mount needed).
  const attachVerdict = useCallback(
    (messageId: string, verdict: StreamVerdict): void => {
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, verdict } : m)),
      );
    },
    [],
  );

  return {
    messages,
    isLoadingHistory,
    historyLoaded,
    setHistoryLoaded,
    hasMore,
    isLoadingMore,
    suggestions,
    messagesEndRef,
    messagesContainerRef,
    scrollToBottom,
    loadHistory,
    loadOlderMessages,
    appendOptimisticUserMessage,
    appendAssistantMessage,
    attachVerdict,
    handleApproveAction,
    handleRejectAction,
    resetChat,
  };
}
