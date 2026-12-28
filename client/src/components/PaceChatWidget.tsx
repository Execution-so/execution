import {
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useRef,
  forwardRef,
  useImperativeHandle,
} from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  Send,
  Sparkles,
  Target,
  AlertTriangle,
  TrendingUp,
  Maximize2,
  Minimize2,
  ArrowUpRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAuth } from "@/context/AuthContext";
import { useLocation, useSearch } from "wouter";
import { usePaceChat, getPageContext } from "@/hooks/use-pace-chat";
import { usePaceWorkflowStream } from "@/hooks/use-pace-workflow-stream";
import { PaceChatMessages } from "@/components/pace/PaceChatMessages";
import { PaceWorkflowChecklist } from "@/components/pace/PaceWorkflowChecklist";
import { PaceStreamError } from "@/components/pace/PaceStreamError";
import { tokens } from "@/lib/design-tokens";
import { useWorkspaceLocked } from "@/edition";

export interface PaceChatRef {
  open: (initialMessage?: string) => void;
}

export interface PaceChatWidgetProps {
  /** Hide the floating circular trigger button - used when an external FAB
   *  (PaceFAB) drives openChat() instead. The slide-up panel still renders. */
  hideTrigger?: boolean;
}

export const PaceChatWidget = forwardRef<PaceChatRef, PaceChatWidgetProps>(
  ({ hideTrigger = false }, ref) => {
    const { currentWorkspace } = useAuth();
    const locked = useWorkspaceLocked();
    const [location, setLocation] = useLocation();
    const search = useSearch();
    const [isOpen, setIsOpen] = useState(false);
    const [isExpanded, setIsExpanded] = useState(false);
    const [inputValue, setInputValue] = useState("");
    const [hasNewInsight, setHasNewInsight] = useState(true);
    const [isMobile, setIsMobile] = useState<boolean>(() => {
      if (typeof window === "undefined") return false;
      return window.matchMedia("(max-width: 640px)").matches;
    });

    useEffect(() => {
      if (typeof window === "undefined") return;
      const mq = window.matchMedia("(max-width: 640px)");
      const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches);
      mq.addEventListener("change", handler);
      return () => mq.removeEventListener("change", handler);
    }, []);

    const {
      messages,
      isLoadingHistory,
      historyLoaded,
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
      setHistoryLoaded,
    } = usePaceChat();

    // Bucket 2 v1: live workflow stream surface. The composer, suggestion
    // chips and open() all route through it (F4 PR B, see sendText below).
    const workflowStream = usePaceWorkflowStream();
    const inputRef = useRef<HTMLInputElement | null>(null);
    const checklistWrapperRef = useRef<HTMLDivElement | null>(null);
    const prevWorkflowStatusRef = useRef<typeof workflowStream.status>("idle");

    // R7: while Pace is thinking/streaming/awaitingVerdict, lock the composer
    // so the user can't fire a second turn over the live stream.
    const isWorkflowStreaming =
      workflowStream.status === "streaming" ||
      workflowStream.status === "thinking" ||
      workflowStream.status === "awaitingVerdict";

    // D4: focus management - move focus to the checklist wrapper when the
    // workflow first goes live, then return focus to the input on done/error.
    // Status-edge gated so we don't fight the user if they tab elsewhere.
    // Also appends the final assistant text to `messages` on the streaming→done
    // edge (Bug A fix) so the response renders through PaceChatMessages'
    // markdown helper instead of a raw <div>.
    //
    // F4: `done` now comes from `stream_complete` (via awaitingVerdict), so the
    // transition check includes awaitingVerdict as a valid "active" prior state.
    useEffect(() => {
      const prev = prevWorkflowStatusRef.current;
      const next = workflowStream.status;
      if (prev !== next) {
        const wasActive =
          prev === "streaming" || prev === "thinking" || prev === "awaitingVerdict";
        if (
          (next === "streaming" || next === "thinking") &&
          prev !== "streaming" &&
          prev !== "thinking"
        ) {
          checklistWrapperRef.current?.focus();
        } else if ((next === "done" || next === "error") && wasActive) {
          inputRef.current?.focus();
          // Edge-gated append - guaranteed once per turn since we only fire on
          // the transition INTO done/error. Re-renders that hold status="done"
          // won't re-enter this branch.
          if (next === "done" && workflowStream.finalText) {
            appendAssistantMessage(workflowStream.finalText, {
              messageId: workflowStream.pendingMessageId ?? undefined,
              citations: workflowStream.pendingCitations,
              verdict: workflowStream.pendingVerdict,
              connectCards: workflowStream.pendingConnectCards,
              proposedActions: workflowStream.proposedActions,
            });
          }
        }
        prevWorkflowStatusRef.current = next;
      }
    }, [
      workflowStream.status,
      workflowStream.finalText,
      workflowStream.pendingMessageId,
      workflowStream.pendingCitations,
      workflowStream.pendingConnectCards,
      workflowStream.pendingVerdict,
      workflowStream.proposedActions,
      appendAssistantMessage,
    ]);

    useEffect(() => {
      if (isOpen && !historyLoaded && currentWorkspace) {
        loadHistory();
        setHasNewInsight(false);
      }
    }, [isOpen, historyLoaded, currentWorkspace, loadHistory]);

    // A workspace switch must also drop the workflow stream: otherwise the
    // next send carries the old workspace's conversationId under the new
    // x-workspace-id, and an in-flight EventSource keeps streaming the old
    // workspace's turn (H21, code review 2026-07-07).
    const resetConversation = workflowStream.resetConversation;
    useEffect(() => {
      resetChat();
      resetConversation(null);
    }, [currentWorkspace?.id, resetChat, resetConversation]);

    // A queued briefing belongs to the workspace that requested it.
    const pendingSend = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useLayoutEffect(() => () => clearTimeout(pendingSend.current), [currentWorkspace?.id]);

    useImperativeHandle(ref, () => ({
      open: (initialMessage) => {
        setIsOpen(true);
        setHasNewInsight(false);
        if (initialMessage) {
          setHistoryLoaded(true);
          clearTimeout(pendingSend.current);
          pendingSend.current = setTimeout(() => {
            sendTextRef.current(initialMessage);
          }, 500);
        }
      },
    }));

    const toggleOpen = () => {
      setIsOpen(!isOpen);
      if (!isOpen) {
        setHasNewInsight(false);
      }
      if (isOpen) {
        setIsExpanded(false);
      }
    };

    const toggleExpand = () => {
      setIsExpanded(!isExpanded);
    };

    const openFullPage = () => {
      setIsOpen(false);
      setIsExpanded(false);
      setLocation("/pace");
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
      if (isOpen && !isLoadingMore) {
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [messages, isOpen]);

    // One send path for the composer, the suggestion chips and open() (F4 PR B).
    // F4 (final review): open() calls this straight from a timer with no
    // isWorkflowStreaming check of its own (its callers each check before
    // calling it, but open() doesn't), so a question opened mid-turn used to
    // echo a user bubble the hook then silently dropped. Guarded here so
    // every caller gets it, read through the ref so the timer sees the
    // current value (pitfall #20).
    const sendText = (content: string) => {
      const trimmed = content.trim();
      if (!trimmed || !currentWorkspace || isWorkflowStreaming || locked) return;
      // PR #37: push the user's bubble before the stream starts so it paints now.
      appendOptimisticUserMessage(trimmed);
      workflowStream.startWorkflow({
        message: trimmed,
        conversationId: workflowStream.conversationId,
        workspaceId: currentWorkspace.id,
        // chatSchema requires page and section whenever pageContext is present.
        pageContext: getPageContext(location, search),
      });
    };
    // open() calls this from a timer; read the latest sendText (pitfall #20).
    const sendTextRef = useRef(sendText);
    sendTextRef.current = sendText;

    const handleSendMessage = (e?: React.FormEvent) => {
      e?.preventDefault();
      if (!inputValue.trim() || isWorkflowStreaming) return;
      sendText(inputValue);
      setInputValue("");
    };

    const handleSuggestionClick = (query: string) => {
      if (isWorkflowStreaming) return;
      sendText(query);
    };

    const getIcon = (iconType: string) => {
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
    };

    // Mobile (<640px) → full-screen modal
    // Expanded → 70vw × 80vh centered
    // Default → 400 × 600 bottom-right
    const mobileFullScreen = isMobile && isOpen;

    return (
      <>
        <AnimatePresence>
          {isOpen && (isExpanded || mobileFullScreen) && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="fixed inset-0 z-50"
              style={{ background: `${tokens.fg[1]}73` }}
              onClick={() => {
                if (mobileFullScreen) {
                  toggleOpen();
                } else {
                  toggleExpand();
                }
              }}
            />
          )}
        </AnimatePresence>

        <div
          className={cn(
            "fixed z-50 flex flex-col items-end pointer-events-none",
            isExpanded || mobileFullScreen ? "inset-0" : "bottom-6 right-6",
          )}
        >
          <AnimatePresence>
            {isOpen && (
              <motion.div
                layout
                initial={{ opacity: 0, y: 16, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 16, scale: 0.96 }}
                transition={{ duration: 0.2, layout: { duration: 0.3 } }}
                className={cn(
                  "pointer-events-auto flex flex-col overflow-hidden",
                  mobileFullScreen
                    ? "inset-0 fixed w-full h-full m-0 rounded-none"
                    : isExpanded
                      ? "w-[70vw] max-w-5xl h-[80vh] m-auto rounded-2xl"
                      : "w-[400px] max-h-[calc(100vh-96px)] h-[600px] mb-4 rounded-2xl",
                )}
                style={{
                  background: tokens.bg.surface,
                  border: `1px solid ${tokens.border.default}`,
                  boxShadow: `0 20px 60px -10px ${tokens.fg[1]}99`,
                }}
              >
                {/* Header */}
                <div
                  className="px-4 py-3 flex items-center justify-between"
                  style={{ borderBottom: `1px solid ${tokens.border.subtle}` }}
                >
                  <div className="flex items-center gap-3">
                    <div
                      aria-hidden
                      style={{
                        width: 36,
                        height: 36,
                        borderRadius: 10,
                        background: tokens.gradient.primary,
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        boxShadow: tokens.gradient.primaryShadow,
                      }}
                    >
                      <Sparkles size={18} className="fill-primary-foreground text-primary-foreground" />
                    </div>
                    <div>
                      <h3 style={{ font: "600 14px/1 var(--sans)", color: tokens.fg[1], margin: 0 }}>
                        Pace
                      </h3>
                      <p
                        style={{
                          font: "400 11.5px/1 var(--sans)",
                          color: tokens.fg.muted,
                          margin: "3px 0 0",
                        }}
                      >
                        Your strategy assistant
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={openFullPage}
                      className="rounded-full h-8 w-8"
                      title="Open full page"
                      style={{ color: tokens.fg.muted }}
                    >
                      <ArrowUpRight size={16} />
                    </Button>
                    {!mobileFullScreen && (
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={toggleExpand}
                        className="rounded-full h-8 w-8"
                        title={isExpanded ? "Collapse" : "Expand"}
                        style={{ color: tokens.fg.muted }}
                      >
                        {isExpanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={toggleOpen}
                      className="rounded-full h-8 w-8"
                      style={{ color: tokens.fg.muted }}
                    >
                      <X size={18} />
                    </Button>
                  </div>
                </div>

                {/* Messages */}
                <PaceChatMessages
                  messages={messages}
                  // Bug C fix: bridge workflow-stream "thinking"/"streaming"
                  // status into isTyping so the typing-dots bubble shows
                  // during the persist+token-mint+SSE-handshake window
                  // (~2-3s gap that previously had no visible feedback).
                  // Gate on `!workflow` so the dots fade once the checklist
                  // arrives - the checklist itself is the richer indicator.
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
                  maxBubbleWidth={isExpanded || mobileFullScreen ? "max-w-[75%]" : "max-w-[85%]"}
                />

                {/* Bucket 2 v1: live workflow checklist (rendered only when
                    Pace plans a multi-step workflow). Wrapper is focusable for
                    D4 focus-management; the checklist itself is in DESIGN.md
                    primitives. */}
                {workflowStream.workflow && (
                  <div
                    ref={checklistWrapperRef}
                    data-testid="pace-workflow-checklist-wrapper"
                    tabIndex={-1}
                    style={{ padding: "8px 12px", outline: "none" }}
                  >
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
                )}

                {/* A turn that failed before any workflow started (no AI key,
                    budget, a refused send) has no checklist to carry its
                    error, so it is shown here. No Retry: the composer is right below.
                    superseded stays silent: a later turn holds the question and answers it. */}
                {workflowStream.status === "error" && workflowStream.error && !workflowStream.workflow
                  && workflowStream.error.stage !== "superseded" && (
                  <div style={{ padding: "8px 12px" }}>
                    <PaceStreamError error={workflowStream.error} />
                  </div>
                )}

                {/* finalText is no longer rendered here - Bug A fix routed it
                    through `appendAssistantMessage` so PaceChatMessages renders
                    it with proper markdown formatting (bold, lists, emoji). */}

                {/* Suggestion Chips */}
                <div className="px-4 py-2 flex gap-2 overflow-x-auto no-scrollbar shrink-0">
                  {suggestions.slice(0, 3).map((suggestion, index) => (
                    <button
                      key={index}
                      onClick={() => handleSuggestionClick(suggestion.query)}
                      disabled={isWorkflowStreaming || locked}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        padding: "6px 11px",
                        borderRadius: 999,
                        background: tokens.monoTag.violet.bg,
                        border: `1px solid ${tokens.monoTag.violet.border}`,
                        color: tokens.monoTag.violet.fg,
                        font: "500 12px/1 var(--sans)",
                        whiteSpace: "nowrap",
                        cursor: isWorkflowStreaming || locked ? "not-allowed" : "pointer",
                        opacity: isWorkflowStreaming || locked ? 0.5 : 1,
                      }}
                    >
                      {getIcon(suggestion.icon)} {suggestion.label}
                    </button>
                  ))}
                </div>

                {/* Composer */}
                <div
                  className="p-3 shrink-0"
                  style={{
                    background: tokens.bg.surface,
                    borderTop: `1px solid ${tokens.border.subtle}`,
                  }}
                >
                  {locked && (
                    <p className="text-(length:--step-0) text-(--ink-2)" data-testid="pace-widget-locked" style={{ marginBottom: 8 }}>
                      Pace is off while this workspace's trial has ended. Your conversations stay readable.
                    </p>
                  )}
                  <form onSubmit={handleSendMessage} className="relative">
                    <input
                      ref={inputRef}
                      type="text"
                      value={inputValue}
                      onChange={(e) => setInputValue(e.target.value)}
                      placeholder={
                        locked
                          ? "Pace is off until a plan is picked"
                          : isWorkflowStreaming
                            ? "Pace is working…"
                            : "Ask Pace anything…"
                      }
                      disabled={isWorkflowStreaming || locked}
                      aria-busy={isWorkflowStreaming}
                      style={{
                        width: "100%",
                        background: tokens.bg.elevated,
                        border: `1px solid ${tokens.border.default}`,
                        color: tokens.fg[1],
                        padding: "12px 50px 12px 14px",
                        height: 44,
                        borderRadius: 11,
                        font: '400 14px/1 var(--sans)',
                        outline: "none",
                      }}
                      onFocus={(e) => {
                        e.currentTarget.style.borderColor = tokens.accent.violet;
                        e.currentTarget.style.boxShadow = `0 0 0 3px ${tokens.accent.violet}26`;
                      }}
                      onBlur={(e) => {
                        e.currentTarget.style.borderColor = tokens.border.default;
                        e.currentTarget.style.boxShadow = "none";
                      }}
                    />
                    <button
                      type="submit"
                      disabled={!inputValue.trim() || isWorkflowStreaming || locked}
                      aria-label="Send"
                      style={{
                        position: "absolute",
                        right: 5,
                        top: 5,
                        width: 34,
                        height: 34,
                        borderRadius: 8,
                        background: tokens.gradient.primary,
                        border: `1px solid ${tokens.accent.violet}80`,
                        color: tokens.bg.canvas,
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        cursor:
                          !inputValue.trim() || isWorkflowStreaming
                            ? "not-allowed"
                            : "pointer",
                        opacity:
                          !inputValue.trim() || isWorkflowStreaming
                            ? 0.5
                            : 1,
                        boxShadow:
                          `0 4px 14px -4px ${tokens.accent.violet}80`,
                      }}
                    >
                      <Send size={15} />
                    </button>
                  </form>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {!hideTrigger && !isExpanded && !mobileFullScreen && (
            <motion.button
              onClick={toggleOpen}
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              className="pointer-events-auto relative w-14 h-14 rounded-full flex items-center justify-center text-primary-foreground transition-colors"
              style={{
                background: tokens.gradient.primary,
                boxShadow: tokens.gradient.primaryShadow,
              }}
            >
              {hasNewInsight && !isOpen && (
                <>
                  <span className="absolute inset-0 rounded-full border border-primary animate-[ping_2s_ease-out_infinite] opacity-50 pointer-events-none" />
                  <span className="absolute inset-[-4px] rounded-full border border-primary/30 animate-[ping_2s_ease-out_infinite_0.5s] opacity-30 pointer-events-none" />
                </>
              )}

              {hasNewInsight && !isOpen && (
                <span
                  className="absolute top-0 right-0 w-3 h-3 rounded-full"
                  style={{ background: tokens.status.error, border: `2px solid ${tokens.bg.canvas}` }}
                />
              )}

              <AnimatePresence mode="wait">
                {isOpen ? (
                  <motion.div
                    key="close"
                    initial={{ rotate: -90, opacity: 0 }}
                    animate={{ rotate: 0, opacity: 1 }}
                    exit={{ rotate: 90, opacity: 0 }}
                    transition={{ duration: 0.2 }}
                  >
                    <X size={24} />
                  </motion.div>
                ) : (
                  <motion.div
                    key="chat"
                    initial={{ rotate: 90, opacity: 0 }}
                    animate={{ rotate: 0, opacity: 1 }}
                    exit={{ rotate: -90, opacity: 0 }}
                    transition={{ duration: 0.2 }}
                  >
                    <Sparkles size={24} className="fill-primary-foreground" />
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.button>
          )}
        </div>
      </>
    );
  },
);
PaceChatWidget.displayName = "PaceChatWidget";
