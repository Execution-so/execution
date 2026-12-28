import { useState, useEffect, useCallback, useRef } from "react";
import posthog from "posthog-js";
import { toast } from "sonner";
import { Link, useLocation, useSearch } from "wouter";
import { useHistoryState } from "wouter/use-browser-location";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { momentumCopy } from "@/lib/copy/momentum";
import { memoryDiscussPrefill, useWorkspaceLocked, WhereWereWe } from "@/edition";
import { WHERE_WERE_WE_AFTER_MS } from "@shared/pace-memory";
import { TopbarSlot } from "@/components/shell/TopbarSlot";
import { useAuth } from "@/context/AuthContext";
import { usePaceChat, getPageContext } from "@/hooks/use-pace-chat";
import { usePaceWorkflowStream } from "@/hooks/use-pace-workflow-stream";
import {
  usePaceConversations,
  useCreateConversation,
  useDeleteConversation,
  useRenameConversation,
} from "@/hooks/use-pace-conversations";
import { usePaceEnabled } from "@/hooks/use-pace-enabled";
import { useWorkspaceIntegrations } from "@/hooks/use-integrations";
import { PaceChatMessages } from "@/components/pace/PaceChatMessages";
import { PaceWorkflowChecklist } from "@/components/pace/PaceWorkflowChecklist";
import { PaceStreamError } from "@/components/pace/PaceStreamError";
import { Skeleton } from "@/components/ui/skeleton";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  Plus,
  Send,
  Sparkles,
  Target,
  AlertTriangle,
  TrendingUp,
  Trash2,
  Pencil,
  MoreHorizontal,
  ChevronRight,
} from "lucide-react";
import { formatDistanceToNow, format } from "date-fns";
import { cn } from "@/lib/utils";

function getIcon(iconType: string) {
  switch (iconType) {
    case "target":
      return <Target size={12} />;
    case "alert":
      return <AlertTriangle size={12} />;
    case "trend":
      return <TrendingUp size={12} />;
    case "sparkles":
      return <Sparkles size={12} />;
    default:
      return <Sparkles size={12} />;
  }
}

type ConversationRowData = { id: string; title: string | null; updatedAt: string };

function PaceChatInner() {
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [inputValue, setInputValue] = useState("");
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [editingConvId, setEditingConvId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [convoSearch, setConvoSearch] = useState("");

  const loadedConvIdRef = useRef<string | null>(null);
  // The last-submitted turn, kept so the Retry action on a dropped stream can
  // resend the exact same message/conversation without asking the user to
  // retype it.
  const lastTurnRef = useRef<{ content: string; conversationId: string } | null>(null);

  const { currentWorkspace } = useAuth();
  const [location] = useLocation();
  const search = useSearch();

  const { data: conversations, isLoading: isLoadingConversations } = usePaceConversations();
  const createConversation = useCreateConversation();
  const deleteConversationMut = useDeleteConversation();
  const renameConversation = useRenameConversation();
  const paceEnabled = usePaceEnabled();
  // Trial ended unpaid: history stays readable, nothing new is asked (decision 0016).
  const locked = useWorkspaceLocked();
  const canAsk = paceEnabled && !locked;

  // SOURCES LIVE stamp: reuses the same workspace-integrations query every
  // other screen already fetches through, no new endpoint.
  const { data: integrationsResp } = useWorkspaceIntegrations(currentWorkspace?.id ?? null);
  const sourcesLive = (integrationsResp?.data ?? []).some((i) => i.status === "active");

  const {
    messages,
    isLoadingHistory,
    hasMore,
    isLoadingMore,
    suggestions,
    messagesEndRef,
    messagesContainerRef,
    loadHistory,
    loadOlderMessages,
    appendOptimisticUserMessage,
    appendAssistantMessage,
    handleApproveAction,
    handleRejectAction,
    resetChat,
  } = usePaceChat({ conversationId: activeConversationId });

  // Bucket 2 v1: live workflow stream surface for the full-page chat. The
  // page owns conversation switching, so we explicitly rebind the hook's
  // internal conversationId on activeConversationId changes via
  // resetConversation (Option B from the brief). F4 PR B: suggestion chips
  // route through the same stream as the composer, see sendText below.
  const workflowStream = usePaceWorkflowStream();

  // R7: lock the composer while a workflow is mid-flight so the user can't
  // fire a second turn over the live stream. Mirrors the widget.
  // F4: awaitingVerdict is still in-flight (verifier running), keep locked.
  const isWorkflowStreaming =
    workflowStream.status === "streaming" ||
    workflowStream.status === "thinking" ||
    workflowStream.status === "awaitingVerdict";

  // Seed the composer from a ?prefill= target (nudges, overnight cards). Each
  // new prefill applies once, also when /pace is already mounted, and starts a
  // fresh thread rather than the resumed one (F3 8A).
  // Never auto-send, Pitfall #9 (no auto-execute); the user reviews + presses send.
  // A morning card's Discuss passes only ?aboutAction=<id>: the observation is
  // read here (owner-only, 404 otherwise) so no workspace text rides in the URL,
  // which PostHog records on every pageview. A 404 seeds nothing. The Memory
  // page's Discuss passes ?aboutMemory=<id> the same way (F5 eng D4): the row
  // is read through the window's visibility rule, 404 otherwise.
  const searchParams = new URLSearchParams(search);
  const aboutAction = searchParams.get("aboutAction");
  const aboutMemory = searchParams.get("aboutMemory");
  const { data: aboutPrefill } = useQuery({
    queryKey: ["about-prefill", currentWorkspace?.id, aboutAction, aboutMemory],
    enabled: !!(aboutAction || aboutMemory) && !!currentWorkspace,
    retry: false,
    staleTime: Infinity,
    queryFn: async () => {
      const ws = currentWorkspace!.id;
      if (aboutMemory) return memoryDiscussPrefill ? memoryDiscussPrefill(ws, aboutMemory) : null;
      const res = await apiRequest("GET", `/api/workspaces/${ws}/agent-actions/${aboutAction}`);
      const payload = (await res.json())?.data?.actionPayload;
      return payload?.source === "nightly_cycle" && typeof payload.observation === "string"
        ? momentumCopy.overnight.prefill(payload.observation)
        : null;
    },
  });
  // A sidebar nudge hands its text over in the history entry (nudgeState), for
  // the same reason: the text names Key Results and numbers. ?prefill= is left
  // to text that names nothing of the workspace's (the Integrations page's
  // "ask Pace about this app" line, built from the catalog).
  const historyState = useHistoryState<{ prefill?: unknown } | null>();
  const statePrefill = typeof historyState?.prefill === "string" ? historyState.prefill : null;
  const prefill = searchParams.get("prefill") ?? statePrefill ?? aboutPrefill ?? null;
  const appliedPrefillRef = useRef<string | null>(null);
  useEffect(() => {
    if (!prefill || prefill === appliedPrefillRef.current) return;
    appliedPrefillRef.current = prefill;
    setInputValue(prefill);
    setActiveConversationId(null);
    loadedConvIdRef.current = null;
    resetChat();
  }, [prefill, resetChat]);

  // Resume the latest conversation only while it is fresh; a stale one would
  // swallow a new question (or a suggestion chip) into an old thread. With no
  // active id the first send creates a conversation (sendText).
  useEffect(() => {
    if (
      !prefill &&
      conversations &&
      conversations.length > 0 &&
      !activeConversationId &&
      Date.now() - new Date(conversations[0].updatedAt).getTime() < WHERE_WERE_WE_AFTER_MS
    ) {
      setActiveConversationId(conversations[0].id);
    }
  }, [conversations, activeConversationId]);

  const resetWorkflowConversation = workflowStream.resetConversation;
  useEffect(() => {
    if (!activeConversationId) return;
    if (loadedConvIdRef.current === activeConversationId) return;
    loadedConvIdRef.current = activeConversationId;
    resetChat();
    loadHistory(activeConversationId);
    // Bucket 2 v1: rebind the workflow stream's internal conversationId so a
    // second turn POSTs to the right conversation. This also wipes any
    // in-progress workflow display from the previous conversation.
    resetWorkflowConversation(activeConversationId);
  }, [activeConversationId, resetChat, loadHistory, resetWorkflowConversation]);

  // Bug D fix: when workflowStream finishes, append the final text to the
  // messages list so PaceChatMessages renders it through formatContent (with
  // markdown for bold/lists/emoji), the same channel every assistant message
  // renders through. Previously rendered in a separate <div> in the bottom
  // flex region, which made the response look like a suggestion banner.
  // Status-edge gated to fire exactly once per turn.
  const prevWorkflowStatusRef = useRef<typeof workflowStream.status>("idle");
  useEffect(() => {
    const prev = prevWorkflowStatusRef.current;
    const next = workflowStream.status;
    const wasActive =
      prev === "streaming" || prev === "thinking" || prev === "awaitingVerdict";
    if (prev !== next && next === "done" && wasActive && workflowStream.finalText) {
      appendAssistantMessage(workflowStream.finalText, {
        messageId: workflowStream.pendingMessageId ?? undefined,
        citations: workflowStream.pendingCitations,
        verdict: workflowStream.pendingVerdict,
        connectCards: workflowStream.pendingConnectCards,
        proposedActions: workflowStream.proposedActions,
      });
    }
    prevWorkflowStatusRef.current = next;
  }, [
    workflowStream.status,
    workflowStream.finalText,
    workflowStream.pendingMessageId,
    workflowStream.pendingCitations,
    workflowStream.pendingVerdict,
    workflowStream.pendingConnectCards,
    workflowStream.proposedActions,
    appendAssistantMessage,
  ]);

  useEffect(() => {
    if (
      conversations &&
      conversations.length === 0 &&
      !activeConversationId &&
      loadedConvIdRef.current !== "none"
    ) {
      loadedConvIdRef.current = "none";
      loadHistory();
    }
  }, [conversations, activeConversationId, loadHistory]);

  const handleNewChat = async () => {
    try {
      const conv = await createConversation.mutateAsync(undefined);
      posthog.capture("pace_conversation_created");
      loadedConvIdRef.current = conv.id;
      resetChat();
      setActiveConversationId(conv.id);
      setMobileSidebarOpen(false);
      loadHistory(conv.id);
    } catch {
      toast.error("Pace couldn’t start a conversation. Try again.");
    }
  };

  const handleDeleteConversation = async (id: string) => {
    try {
      await deleteConversationMut.mutateAsync(id);
      if (activeConversationId === id) {
        setActiveConversationId(null);
        loadedConvIdRef.current = null;
        resetChat();
      }
      setDeleteConfirmId(null);
    } catch (err) {
      console.error("Failed to delete conversation:", err);
    }
  };

  const startRename = (conv: { id: string; title: string | null }) => {
    setEditingConvId(conv.id);
    setEditTitle(conv.title || "New conversation");
  };

  const commitRename = (convId: string, originalTitle: string | null) => {
    const trimmed = editTitle.trim();
    setEditingConvId(null);
    if (!trimmed || trimmed === (originalTitle || "New conversation")) return;
    renameConversation.mutate({ id: convId, title: trimmed });
  };

  const cancelRename = () => {
    setEditingConvId(null);
  };

  const handleSelectConversation = (id: string) => {
    if (id === activeConversationId) return;
    loadedConvIdRef.current = null;
    setActiveConversationId(id);
    setMobileSidebarOpen(false);
  };

  const handleMessagesScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const target = e.currentTarget;
      if (target.scrollTop < 50 && hasMore && !isLoadingMore) {
        loadOlderMessages();
      }
    },
    [hasMore, isLoadingMore, loadOlderMessages],
  );

  useEffect(() => {
    if (!isLoadingMore) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages]);

  // One send path for the composer and the suggestion chips (F4 PR B). The
  // hook ignores a second call while a turn runs.
  const sendText = async (content: string) => {
    if (!content || !currentWorkspace || !canAsk || isWorkflowStreaming || createConversation.isPending) return false;
    const pageCtx = getPageContext(location, search);

    if (!activeConversationId) {
      try {
        const conv = await createConversation.mutateAsync(undefined);
        loadedConvIdRef.current = conv.id;
        setActiveConversationId(conv.id);
        appendOptimisticUserMessage(content);
        lastTurnRef.current = { content, conversationId: conv.id };
        workflowStream.startWorkflow({
          message: content,
          conversationId: conv.id,
          workspaceId: currentWorkspace.id,
          pageContext: pageCtx,
        });
      } catch {
        toast.error("Pace couldn’t start a conversation. Your message wasn’t sent.");
        return false;
      }
      return true;
    }

    appendOptimisticUserMessage(content);
    lastTurnRef.current = { content, conversationId: activeConversationId };
    workflowStream.startWorkflow({
      message: content,
      conversationId: activeConversationId,
      workspaceId: currentWorkspace.id,
      pageContext: pageCtx,
    });
    return true;
  };

  // While New conversation is still being created, activeConversationId is the old one (or
  // none), so a send would land in the wrong conversation. The text stays in the box.
  const creatingConversation = createConversation.isPending;

  const handleSendMessage = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const content = inputValue.trim();
    if (!content || creatingConversation) return;
    // A failed first request must leave the draft available. Keep edits made
    // while the conversation was being created, even on success.
    if (await sendText(content)) setInputValue(current => current === inputValue ? "" : current);
  };

  const handleSuggestionClick = (query: string) => {
    if (isWorkflowStreaming || creatingConversation || locked) return;
    void sendText(query);
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (canAsk) handleSendMessage();
    }
  };

  // Re-sends the last turn after a dropped stream (the ".alert-drift" Retry
  // action). Does not re-append the user bubble, it's already on screen
  // from the first attempt.
  const handleRetry = () => {
    const last = lastTurnRef.current;
    if (!last || !currentWorkspace) return;
    workflowStream.startWorkflow({
      message: last.content,
      conversationId: last.conversationId,
      workspaceId: currentWorkspace.id,
      pageContext: getPageContext(location, search),
    });
  };

  const activeConv = conversations?.find((c) => c.id === activeConversationId) ?? null;
  const noConversations = conversations && conversations.length === 0 && messages.length === 0;
  const filteredConversations = (conversations ?? []).filter((c) =>
    (c.title || "New conversation").toLowerCase().includes(convoSearch.trim().toLowerCase()),
  );

  // G12: exactly one h1 on the page. When a conversation is active it's the
  // real (data-backed) conversation title; the empty-workspace slogan is
  // explicitly allowed as empty-state copy (E5/G12).
  const heroTitle = activeConv
    ? activeConv.title || "New conversation"
    : "Ask Pace anything about the quarter.";
  const contextLine = activeConv
    ? `${activeConv.messageCount ?? messages.length} messages · updated ${formatDistanceToNow(new Date(activeConv.updatedAt), { addSuffix: true })}`
    : "Start a new conversation to begin.";

  const conversationsPane = (
    <div className="flex flex-col h-full">
      <div className="p-4 border-b border-(--rule) space-y-3">
        <span className="eyebrow">Conversations</span>
        <button
          type="button"
          onClick={handleNewChat}
          disabled={createConversation.isPending}
          data-testid="pace-new-conversation"
          className="btn btn-ink btn-block"
        >
          <Plus size={14} />
          New conversation
        </button>
        <div className="field">
          <label className="label" htmlFor="convo-search">
            Search conversations
          </label>
          <input
            id="convo-search"
            className="input"
            placeholder="Try a conversation title"
            value={convoSearch}
            onChange={(e) => setConvoSearch(e.target.value)}
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto custom-scrollbar">
        {isLoadingConversations && (
          <div className="p-3 space-y-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="px-3 py-3 space-y-2">
                <Skeleton className="h-3 w-3/4" />
                <Skeleton className="h-2 w-1/3" />
              </div>
            ))}
          </div>
        )}
        {conversations && conversations.length === 0 && (
          <p className="caption p-4">No conversations yet.</p>
        )}
        {conversations && conversations.length > 0 && filteredConversations.length === 0 && (
          <p className="caption p-4">No conversations match "{convoSearch}".</p>
        )}
        {filteredConversations.map((conv) => (
          <ConversationRow
            key={conv.id}
            conv={conv}
            isActive={activeConversationId === conv.id}
            isEditing={editingConvId === conv.id}
            editTitle={editTitle}
            isConfirmingDelete={deleteConfirmId === conv.id}
            onSelect={() => handleSelectConversation(conv.id)}
            onStartRename={() => startRename(conv)}
            onEditTitleChange={setEditTitle}
            onCommitRename={() => commitRename(conv.id, conv.title)}
            onCancelRename={cancelRename}
            onRequestDelete={() => setDeleteConfirmId(conv.id)}
            onConfirmDelete={() => handleDeleteConversation(conv.id)}
            onCancelDelete={() => setDeleteConfirmId(null)}
          />
        ))}
      </div>

      <div className="p-4 border-t border-(--rule)">
        <p className="text-(length:--step-0) text-(--ink-2)">
          Pace remembers every conversation in this workspace.
        </p>
      </div>
    </div>
  );

  return (
    <div className="grid md:grid-cols-[272px_1fr] h-[calc(100vh-3.5rem-4rem)] -mx-4 md:-mx-8 -mb-4 md:-mb-8 bg-(--paper)">
      <TopbarSlot>
        <div className="flex items-center gap-2 w-full">
          <Link href="/dashboard" asChild>
            <a href="/dashboard" className="crumb">
              Home
            </a>
          </Link>
          <ChevronRight size={14} className="crumb" aria-hidden="true" />
          <span aria-current="page" className="crumb" style={{ fontWeight: 500 }}>
            Pace
          </span>
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(true)}
            className="btn btn-line btn-sm md:hidden ml-auto"
            data-testid="pace-mobile-conv-toggle"
          >
            Conversations
          </button>
        </div>
      </TopbarSlot>

      {/* Desktop conversations pane */}
      <aside className="hidden md:flex md:flex-col bg-(--paper-2) border-r border-(--rule) overflow-hidden">
        {conversationsPane}
      </aside>

      {/* Mobile conversations pane, opened from the "Conversations" crumb button */}
      <Sheet open={mobileSidebarOpen} onOpenChange={setMobileSidebarOpen}>
        <SheetContent side="left" className="p-0 w-[85%] sm:max-w-sm bg-(--paper-2)">
          <SheetHeader className="sr-only">
            <SheetTitle>Conversations</SheetTitle>
          </SheetHeader>
          {conversationsPane}
        </SheetContent>
      </Sheet>

      {/* Thread column */}
      <div className="flex flex-col min-w-0 bg-(--paper) overflow-hidden">
        {!paceEnabled && (
          <div
            role="status"
            aria-labelledby="pace-disabled-heading"
            data-testid="pace-disabled-banner"
            className="m-4 p-4 bg-(--paper-2) border border-(--rule) rounded-(--r-lg)"
          >
            <p id="pace-disabled-heading" className="eyebrow" style={{ marginBottom: 8 }}>
              Pace disabled
            </p>
            <p className="text-(length:--step-0) text-(--ink-2)">
              Pace is currently disabled for this workspace. History below is read-only.{" "}
              <Link href="/settings#workspace" asChild>
                <a href="/settings#workspace">Re-enable in Settings</a>
              </Link>
            </p>
          </div>
        )}

        {/* Header */}
        <div className="px-4 md:px-6 py-3 flex items-center gap-3 shrink-0 border-b border-(--rule) bg-(--surface)">
          <div
            aria-hidden="true"
            className="w-9 h-9 rounded-(--r-md) bg-(--ed-accent) flex items-center justify-center shrink-0"
          >
            <Sparkles size={16} style={{ color: "var(--ink-on)" }} />
          </div>
          <div className="min-w-0 flex-1">
            <span className="eyebrow">Pace</span>
            <h1 className="truncate" style={{ margin: "2px 0 0" }} data-testid="pace-thread-title">
              {heroTitle}
            </h1>
            <p className="caption truncate">{contextLine}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {sourcesLive && <span className="stamp stamp-steady">SOURCES LIVE</span>}
            <button
              type="button"
              className="iconbtn"
              aria-label="Conversation options"
              onClick={() => activeConv && startRename(activeConv)}
              disabled={!activeConv}
            >
              <MoreHorizontal size={14} />
            </button>
          </div>
        </div>

        {noConversations ? (
          <div className="flex-1 flex items-center justify-center p-8">
            <p className="text-(length:--step-0) text-(--ink-2) text-center max-w-sm">
              Try one of the prompts below, or start typing to begin.
            </p>
          </div>
        ) : (
          <>
            <div className="rulehead px-4 md:px-6">
              <h2>TODAY · {format(new Date(), "MMM d, yyyy")}</h2>
            </div>
            {/* Where we left off: only on an empty thread nothing seeded, and
                never while a conversation's history is loading. */}
            {paceEnabled &&
              !prefill &&
              !aboutAction &&
              !aboutMemory &&
              !isLoadingHistory &&
              messages.every((m) => m.id === "greeting") && (
                <WhereWereWe onResume={handleSelectConversation} />
              )}
            <PaceChatMessages
              messages={messages}
              // Bug C fix: bridge workflow-stream "thinking"/"streaming" status
              // into isTyping so the typing-dots bubble shows during the
              // persist+token-mint+SSE-handshake window (~2-3s gap that
              // previously had no visible feedback). Gate on `!workflow` so
              // the dots fade once the checklist arrives.
              isTyping={isWorkflowStreaming && !workflowStream.workflow}
              isLoadingHistory={isLoadingHistory}
              isLoadingMore={isLoadingMore}
              hasMore={hasMore}
              onLoadMore={loadOlderMessages}
              onApprove={handleApproveAction}
              onReject={handleRejectAction}
              messagesEndRef={messagesEndRef}
              messagesContainerRef={messagesContainerRef}
              onScroll={handleMessagesScroll}
              maxBubbleWidth="max-w-3xl"
            />
          </>
        )}

        {/* Bucket 2 v1: live workflow checklist + streamed final text. Mirrors
            PaceChatWidget. Only renders when status leaves idle. */}
        {workflowStream.workflow && (
          <div
            data-testid="pace-workflow-checklist-wrapper"
            tabIndex={-1}
            className="px-4 md:px-6 py-2 shrink-0"
            style={{ outline: "none" }}
          >
            <div className="max-w-3xl mx-auto">
              <PaceWorkflowChecklist
                workflow={workflowStream.workflow}
                error={
                  workflowStream.error
                    ? { message: workflowStream.error.message }
                    : undefined
                }
                prefersReducedMotion={workflowStream.prefersReducedMotion}
                workflowStatus={
                  workflowStream.status === "done"
                    ? "done"
                    : workflowStream.status === "error"
                      ? "error"
                      : workflowStream.status === "thinking"
                        ? "thinking"
                        : "streaming"
                }
              />
            </div>
          </div>
        )}

        {/* A turn can fail before workflow_planned ever fires (e.g. the
            persist POST itself 429s or drops), `workflow` stays null, so the
            checklist above never mounts and this failure would otherwise be
            silent. 429 (workspace AI budget exhausted) gets its own copy +
            an Upgrade link; every other persist/init failure keeps its
            original message and offers Retry. */}
        {workflowStream.status === "error" && workflowStream.error && !workflowStream.workflow && (
          <div className="px-4 md:px-6 py-2 shrink-0">
            <div className="max-w-3xl mx-auto">
              <PaceStreamError error={workflowStream.error} onRetry={handleRetry} />
            </div>
          </div>
        )}

        {/* Suggestion chips, shown over the composer in every state,
            including empty (no conversations yet). */}
        <div className="px-4 md:px-6 py-2 flex gap-2 overflow-x-auto no-scrollbar shrink-0 border-t border-(--rule) bg-(--paper)">
          {suggestions.slice(0, 4).map((suggestion, index) => (
            <button
              key={index}
              type="button"
              onClick={() => handleSuggestionClick(suggestion.query)}
              disabled={isWorkflowStreaming || locked}
              className="stamp stamp-quiet"
              style={{ cursor: isWorkflowStreaming ? "not-allowed" : "pointer" }}
            >
              {getIcon(suggestion.icon)} {suggestion.label}
            </button>
          ))}
        </div>

        {/* Composer */}
        <div className="p-3 md:p-4 shrink-0 border-t border-(--rule) bg-(--surface)">
          <form
            onSubmit={canAsk ? handleSendMessage : (e) => e.preventDefault()}
            className="max-w-3xl mx-auto"
          >
            <div className="field">
              <label className="label" htmlFor="pace-input">
                Ask Pace
              </label>
              {locked && (
                <p className="text-(length:--step-0) text-(--ink-2)" data-testid="pace-composer-locked" style={{ marginBottom: 8 }}>
                  Pace is off while this workspace's trial has ended. Your conversations stay readable.
                </p>
              )}
              <div className="relative">
                <textarea
                  id="pace-input"
                  data-testid="pace-composer"
                  className="input pr-14"
                  rows={2}
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  onKeyDown={handleComposerKeyDown}
                  placeholder={
                    locked
                      ? "Pace is off until a plan is picked"
                      : !paceEnabled
                      ? "Pace is disabled"
                      : isWorkflowStreaming
                        ? "Pace is working…"
                        : "Ask Pace about the quarter"
                  }
                  disabled={isWorkflowStreaming || !canAsk}
                  aria-busy={isWorkflowStreaming}
                />
                <button
                  type="submit"
                  disabled={!inputValue.trim() || isWorkflowStreaming || !canAsk || creatingConversation}
                  aria-label="Send"
                  className="btn btn-ink absolute"
                  style={{ right: 8, bottom: 8, padding: "8px 10px" }}
                >
                  <Send size={16} />
                </button>
              </div>
            </div>
            <p className="text-(length:--step-0) text-(--ink-2)" style={{ marginTop: 8 }}>
              Pace can make mistakes. Check citations before acting on its answers.
            </p>
          </form>
        </div>
      </div>
    </div>
  );
}

function ConversationRow({
  conv,
  isActive,
  isEditing,
  editTitle,
  isConfirmingDelete,
  onSelect,
  onStartRename,
  onEditTitleChange,
  onCommitRename,
  onCancelRename,
  onRequestDelete,
  onConfirmDelete,
  onCancelDelete,
}: {
  conv: ConversationRowData;
  isActive: boolean;
  isEditing: boolean;
  editTitle: string;
  isConfirmingDelete: boolean;
  onSelect: () => void;
  onStartRename: () => void;
  onEditTitleChange: (value: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onRequestDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
}) {
  return (
    // Stretched-button: the row's whole surface is clickable via the
    // invisible absolutely-positioned real <button> below (z-index 1) above
    // the plain (z-index auto) title/timestamp, while the rename input and
    // action buttons carve out their own z-index 2 islands so they keep
    // receiving clicks, a <button> can't validly contain another <button>
    // or an <input>, so the row itself can't be the clickable element.
    // The active-row accent border comes from the kit's `.convo[data-on="1"]`
    // rule (editorial.css), never a border-l utility.
    <div className={cn("convo relative group", isActive && "sel")} data-on={isActive ? "1" : undefined} aria-current={isActive ? "true" : undefined}>
      <button
        type="button"
        aria-label={`Open conversation: ${conv.title || "New conversation"}`}
        onClick={onSelect}
        onDoubleClick={onStartRename}
        data-testid="pace-conversation-row"
        className="absolute inset-0"
        style={{ background: "none", border: "none", padding: 0, cursor: "pointer", zIndex: 1 }}
      />
      <div className="flex items-start justify-between gap-2" style={{ position: "relative", zIndex: 0 }}>
        <div className="min-w-0 flex-1">
          {isEditing ? (
            <input
              autoFocus
              value={editTitle}
              onChange={(e) => onEditTitleChange(e.target.value)}
              onBlur={onCommitRename}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") onCancelRename();
              }}
              onFocus={(e) => e.target.select()}
              className="input"
              style={{ position: "relative", zIndex: 2, padding: "4px 6px" }}
            />
          ) : (
            <p className="truncate text-(--ink-1)">{conv.title || "New conversation"}</p>
          )}
          <p className="caption mt-1">
            {formatDistanceToNow(new Date(conv.updatedAt), { addSuffix: true })}
          </p>
        </div>
        {isConfirmingDelete ? (
          <div className="flex gap-1" style={{ position: "relative", zIndex: 2 }}>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onConfirmDelete();
              }}
              className="btn btn-line btn-sm"
              style={{ color: "var(--drift)", borderColor: "var(--drift-rule)" }}
            >
              Delete
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onCancelDelete();
              }}
              className="btn btn-line btn-sm"
            >
              Cancel
            </button>
          </div>
        ) : (
          <div
            className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity"
            style={{ position: "relative", zIndex: 2 }}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onStartRename();
              }}
              aria-label="Rename"
              className="iconbtn"
            >
              <Pencil size={13} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRequestDelete();
              }}
              aria-label="Delete"
              className="iconbtn"
            >
              <Trash2 size={13} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default function PaceChat() {
  return <PaceChatInner />;
}
