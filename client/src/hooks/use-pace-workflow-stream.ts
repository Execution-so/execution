import { useCallback, useEffect, useReducer, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ConnectCardWire } from "@shared/pace-connect-cards";

// Tool names whose successful execution writes a new initiative (directly,
// via create_initiative, or as part of an OKR bundle via create_okr - see
// server/lib/pace/handlers/create-okr-handler.ts's initiativeIds output).
// A completed run of either means the Initiatives list and Roadmap swim
// lanes are stale until invalidated - backlog backlog 26b.
const INITIATIVE_MUTATING_TOOLS = new Set(["create_initiative", "create_okr"]);

export type StreamStatus = "idle" | "thinking" | "streaming" | "awaitingVerdict" | "done" | "error";
type StepStatus = "pending" | "in_progress" | "completed" | "failed" | "skipped";

export interface WorkflowStep {
  id: string;
  label: string;
  tool_hint?: string;
}

export interface WorkflowState {
  goal: string;
  steps: WorkflowStep[];
  statusByStepId: Record<string, StepStatus>;
  reasonByStepId: Record<string, string>;
}

export interface OrphanedAction {
  id: string;
  actionType: string;
  summary: string;
  status: string;
}

// Citation and verdict types - mirrored from server/lib/pace/ch2 verifier
export type StreamCitationSource =
  | "drift_findings"
  | "key_results"
  | "initiatives"
  | "kr_checkins"
  | "plans"
  | "objectives"
  | "audit_logs"
  | "jira_issue"
  | "linear_issue"
  | "clickup_task"
  | "slack_channel";

export interface StreamCitation {
  ref: number;
  row_id: string;
  source: StreamCitationSource;
  external_url: string | null;
}

export interface StreamVerdictIssue {
  type: "ungrounded_claim" | "unwarranted_bridge" | "missing_evidence";
  claim: string;
  reason: string;
}

export interface StreamVerdict {
  grounded: boolean;
  issues: StreamVerdictIssue[];
  confidence: number;
}

export interface StreamProposedAction {
  agentActionId: string;
  summary: string;
  kind: string;
  // Enriched by the server (Task 1). Absent only on the rare null-fallback event.
  actionType?: string;
  actionPayload?: Record<string, unknown>;
  expiresAt?: string;
  linked?: boolean;
}

interface State {
  status: StreamStatus;
  workflow: WorkflowState | null;
  toolEvents: Array<{
    name: string;
    toolUseId: string;
    ok?: boolean;
    durationMs?: number;
  }>;
  proposedActions: StreamProposedAction[];
  finalText: string | null;
  error: { message: string; stage?: string } | null;
  orphanedActions: OrphanedAction[];
  prefersReducedMotion: boolean;
  // Source of truth for the conversation this workflow stream is bound to.
  // On the first turn it's null; populated from the persist response so the
  // widget can pass it back on subsequent turns (single conversation per
  // widget session). Persisted across `reset` so chat continuity survives.
  conversationId: string | null;
  // F3: real message id from the server's assistant_done event.
  // Set in awaitingVerdict state so callers can attach the real DB id to the
  // optimistic message rather than a temp-id. Cleared on reset.
  pendingMessageId: string | null;
  // Citations attached by the server in assistant_done.
  pendingCitations: StreamCitation[];
  // Connect cards attached by the server in assistant_done / non-stream body.
  pendingConnectCards: ConnectCardWire[];
  // Verdict from verifier_verdict - null until arrived (or if verifier skipped).
  pendingVerdict: StreamVerdict | null;
}

const initialState: State = {
  status: "idle",
  workflow: null,
  toolEvents: [],
  proposedActions: [],
  finalText: null,
  error: null,
  orphanedActions: [],
  prefersReducedMotion: false,
  conversationId: null,
  pendingMessageId: null,
  pendingCitations: [],
  pendingConnectCards: [],
  pendingVerdict: null,
};

type Action =
  | { type: "start" }
  | { type: "conversation_persisted"; payload: { conversationId: string } }
  | {
      type: "workflow_planned";
      payload: { workflowId: string; goal: string; steps: WorkflowStep[] };
    }
  | {
      type: "step_updated";
      payload: {
        stepId: string;
        status: Exclude<StepStatus, "pending">;
        reason?: string;
      };
    }
  | {
      type: "tool_event";
      payload: {
        kind: "started" | "completed";
        name: string;
        toolUseId: string;
        ok?: boolean;
        durationMs?: number;
      };
    }
  | {
      type: "proposed_action";
      payload: StreamProposedAction;
    }
  | {
      type: "assistant_done";
      payload: {
        finalText: string;
        hitCap: boolean;
        messageId: string;
        citations: StreamCitation[];
        connectCards: ConnectCardWire[];
      };
    }
  | {
      type: "verifier_verdict";
      payload: { messageId: string; verdict: StreamVerdict };
    }
  | { type: "stream_complete" }
  | { type: "error"; payload: { message: string; stage?: string } }
  | { type: "orphans_fetched"; payload: OrphanedAction[] }
  | { type: "set_reduced_motion"; payload: boolean }
  | { type: "reset" }
  | { type: "set_conversation_id"; payload: { conversationId: string | null } };

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "start":
      // Preserve conversationId across turns so the second send reuses the
      // same conversation. Reset clears it explicitly via the "reset" action.
      return {
        ...initialState,
        status: "thinking",
        prefersReducedMotion: state.prefersReducedMotion,
        conversationId: state.conversationId,
      };
    case "conversation_persisted":
      return { ...state, conversationId: action.payload.conversationId };
    case "workflow_planned": {
      // Ignore second workflow_planned per A4 (server already rejected; defensive ignore)
      if (state.workflow !== null) {
        console.warn("[pace-workflow] ignoring duplicate workflow_planned event");
        return state;
      }
      const statusByStepId = Object.fromEntries(
        action.payload.steps.map((s) => [s.id, "pending" as StepStatus]),
      );
      return {
        ...state,
        status: "streaming",
        workflow: {
          goal: action.payload.goal,
          steps: action.payload.steps,
          statusByStepId,
          reasonByStepId: {},
        },
      };
    }
    case "step_updated": {
      if (!state.workflow) return state;
      const newStatusByStepId = { ...state.workflow.statusByStepId };
      const newReasonByStepId = { ...state.workflow.reasonByStepId };

      // D4 recovery heuristic: if new step starts in_progress, auto-complete any prior in_progress step.
      if (action.payload.status === "in_progress") {
        const newStepIdx = state.workflow.steps.findIndex(
          (s) => s.id === action.payload.stepId,
        );
        for (let i = 0; i < newStepIdx; i++) {
          const priorId = state.workflow.steps[i].id;
          if (newStatusByStepId[priorId] === "in_progress") {
            newStatusByStepId[priorId] = "completed";
          }
        }
      }

      newStatusByStepId[action.payload.stepId] = action.payload.status;
      if (action.payload.reason) {
        newReasonByStepId[action.payload.stepId] = action.payload.reason;
      }
      return {
        ...state,
        workflow: {
          ...state.workflow,
          statusByStepId: newStatusByStepId,
          reasonByStepId: newReasonByStepId,
        },
      };
    }
    case "tool_event":
      return {
        ...state,
        toolEvents: [
          ...state.toolEvents,
          {
            name: action.payload.name,
            toolUseId: action.payload.toolUseId,
            ok: action.payload.ok,
            durationMs: action.payload.durationMs,
          },
        ],
      };
    case "proposed_action":
      return { ...state, proposedActions: [...state.proposedActions, action.payload] };
    case "assistant_done":
      // F4: keep ES open - transition to awaitingVerdict so the verifier_verdict
      // event can arrive before stream_complete closes the connection. Store the
      // server's real messageId + citations for callers to use.
      return {
        ...state,
        status: "awaitingVerdict",
        finalText: action.payload.finalText,
        pendingMessageId: action.payload.messageId,
        pendingCitations: action.payload.citations ?? [],
        pendingConnectCards: action.payload.connectCards ?? [],
      };
    case "verifier_verdict":
      // Verdict arrived - the state stays awaitingVerdict until stream_complete.
      // Callers observe `pendingVerdict` via the exposed state to attach it to
      // the optimistic message. We store it transiently here; `stream_complete`
      // will move status → done.
      if (state.pendingMessageId !== action.payload.messageId) {
        // Stale or mismatched verdict - ignore.
        return state;
      }
      return { ...state, pendingVerdict: action.payload.verdict };
    case "stream_complete":
      // Terminal sentinel - close the loop, transition to done.
      return { ...state, status: "done" };
    case "error":
      return { ...state, status: "error", error: action.payload };
    case "orphans_fetched":
      return { ...state, orphanedActions: action.payload };
    case "set_reduced_motion":
      return { ...state, prefersReducedMotion: action.payload };
    case "reset":
      return { ...initialState, prefersReducedMotion: state.prefersReducedMotion };
    case "set_conversation_id":
      // Switching active conversation (full-page chat sidebar driver). Clears
      // any in-progress workflow display - carrying it over visually would
      // misrepresent the new conversation. prefersReducedMotion is the only
      // pref we keep across the swap.
      return {
        ...initialState,
        prefersReducedMotion: state.prefersReducedMotion,
        conversationId: action.payload.conversationId,
      };
  }
}

export interface StartWorkflowParams {
  message: string;
  /**
   * Conversation to attach this turn to. Null/undefined on the first turn -
   * the server creates a new conversation and returns its ID, which the hook
   * stores in state so the caller can read `workflowStream.conversationId`
   * for subsequent turns.
   */
  conversationId?: string | null;
  workspaceId: string;
  // Server chatSchema requires `page` and `section` whenever pageContext is
  // present. Callers pass the full object from `getPageContext(...)`.
  pageContext: { page: string; section: string; pathname: string };
  /**
   * Strategy Room id. The server's persist step finds or creates the room's
   * conversation and returns its id (F4 PR B).
   */
  roomId?: string;
}

export function usePaceWorkflowStream() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const queryClient = useQueryClient();
  const evtSourceRef = useRef<EventSource | null>(null);
  const turnStartAtRef = useRef<number>(0);
  // One send at a time (F4 PR B, Codex 3). A ref, not state: two clicks in
  // one render tick must both see it. Cleared wherever a turn ends.
  const inFlightRef = useRef(false);
  // F4: track current status synchronously in a ref so onerror can read it
  // without stale-closure issues (dispatch is queued, state isn't updated yet
  // when onerror fires synchronously after an error-event listener).
  const statusRef = useRef<StreamStatus>(initialState.status);
  useEffect(() => {
    statusRef.current = state.status;
  }, [state.status]);

  // D4: detect prefers-reduced-motion once on mount + subscribe to changes
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    dispatch({ type: "set_reduced_motion", payload: mq.matches });
    const handler = (e: MediaQueryListEvent) =>
      dispatch({ type: "set_reduced_motion", payload: e.matches });
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  // After a dropped stream, list this conversation's still-proposed actions
  // so their approval cards can be shown. The list route is mounted only at
  // the workspace-scoped path and answers { success, data: { items, count } }
  // with { action, initiatedBy } rows (H20, code review 2026-07-07). It has
  // no `since` filter; actions proposed before this turn already had their
  // cards, so they are dropped here by createdAt.
  const fetchOrphans = useCallback(
    async (conversationId: string, workspaceId: string, since: number) => {
      try {
        const token = localStorage.getItem("accessToken"); // prior learning: accessToken not auth_token
        const res = await fetch(
          `/api/workspaces/${encodeURIComponent(workspaceId)}/agent-actions?conversationId=${encodeURIComponent(
            conversationId,
          )}&status=proposed`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (res.ok) {
          const data = await res.json();
          const items: Array<{ action: OrphanedAction & { createdAt?: string } }> =
            data?.data?.items ?? [];
          const orphans = items
            .map((i) => i.action)
            .filter((a) => !a.createdAt || Date.parse(a.createdAt) >= since);
          dispatch({ type: "orphans_fetched", payload: orphans });
        }
      } catch (err) {
        console.warn("[pace-workflow] orphan-fetch failed", err);
      }
    },
    [],
  );

  const startWorkflow = useCallback(
    async (params: StartWorkflowParams) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      dispatch({ type: "start" });
      turnStartAtRef.current = Date.now();

      try {
        const token = localStorage.getItem("accessToken");
        const headers = {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "x-workspace-id": params.workspaceId,
        };

        // Step 1: persist user message via POST /chat with expectsStream:true.
        // The server creates a conversation if `params.conversationId` is empty
        // (first turn) and ALWAYS returns the canonical id in the response.
        // F2 (final review): a network error here means the message was never
        // saved, so it's tagged "send" (not the default "init") so the caller
        // can put the typed text back in the box instead of just toasting.
        let persistRes: Response;
        try {
          persistRes = await fetch("/api/pulse/chat", {
            method: "POST",
            headers,
            body: JSON.stringify({
              message: params.message,
              workspaceId: params.workspaceId,
              ...(params.conversationId
                ? { conversationId: params.conversationId }
                : {}),
              ...(params.roomId ? { roomId: params.roomId } : {}),
              pageContext: params.pageContext,
              expectsStream: true,
            }),
          });
        } catch (networkErr) {
          const err = new Error(
            networkErr instanceof Error ? networkErr.message : "persist request failed",
          ) as Error & { stage?: string };
          err.stage = "send";
          throw err;
        }
        if (!persistRes.ok) {
          // 429 = workspace AI token budget exhausted (server: checkTokenBudget
          // in server/routes/pulse.ts). Tag the error so the caller can render
          // the budget-specific copy + Upgrade link instead of a generic
          // "lost the connection" message. This branch used to be silently
          // swallowed because `workflow` stays null (workflow_planned never
          // fires), so PaceChat's checklist-gated error UI never mounted.
          // Any other non-ok status means the message itself was never saved,
          // so it's tagged "send" (not "init") for the same reason as the
          // network-throw branch above.
          const isBudget = persistRes.status === 429;
          const err = new Error(
            isBudget
              ? "Pace is out of budget for this month."
              : `persist failed: ${persistRes.status}`,
          ) as Error & { stage?: string };
          err.stage = isBudget ? "budget" : "send";
          throw err;
        }
        const { messageId, conversationId: persistedConvId } = (await persistRes.json()).data;
        const effectiveConvId: string =
          persistedConvId ?? params.conversationId ?? "";
        if (!effectiveConvId) {
          throw new Error("persist response missing conversationId");
        }
        dispatch({
          type: "conversation_persisted",
          payload: { conversationId: effectiveConvId },
        });

        // Step 2: mint stream token using the canonical conversationId
        // Bucket 2 v1.1: include pageContext in the token mint body so the
        // SSE handler can populate the NAVIGATION line in the system prompt.
        // Without this, Haiku skips plan_workflow because it can't anchor
        // "this plan/KR" to a specific entity.
        const tokenRes = await fetch("/api/pulse/chat/stream/token", {
          method: "POST",
          headers,
          body: JSON.stringify({
            conversationId: effectiveConvId,
            workspaceId: params.workspaceId,
            lastMessageId: messageId,
            pageContext: params.pageContext,
          }),
        });
        if (!tokenRes.ok) {
          const err = new Error(`token mint failed: ${tokenRes.status}`) as Error & { stage?: string };
          // 409 = a newer message took this turn's place (F4 PR B).
          err.stage = tokenRes.status === 409 ? "superseded" : "init";
          throw err;
        }
        const { streamToken } = (await tokenRes.json()).data;

        // Step 3: open EventSource
        const url = `/api/pulse/chat/stream?token=${encodeURIComponent(streamToken)}`;
        const es = new EventSource(url);
        evtSourceRef.current = es;

        es.addEventListener("workflow_planned", (e: MessageEvent) => {
          dispatch({ type: "workflow_planned", payload: JSON.parse(e.data) });
        });
        es.addEventListener("step_updated", (e: MessageEvent) => {
          dispatch({ type: "step_updated", payload: JSON.parse(e.data) });
        });
        es.addEventListener("tool_started", (e: MessageEvent) => {
          const data = JSON.parse(e.data);
          dispatch({ type: "tool_event", payload: { kind: "started", ...data } });
        });
        es.addEventListener("tool_completed", (e: MessageEvent) => {
          const data = JSON.parse(e.data);
          dispatch({ type: "tool_event", payload: { kind: "completed", ...data } });
          // Backlog backlog 26b: create_initiative/create_okr write directly to the
          // DB mid-stream (system-prompt.ts: "Executes IMMEDIATELY") with no
          // approve/reject card, so nothing else invalidates the Initiatives
          // list or Roadmap query - refetch them so the new row appears
          // without a manual page refresh. Same keys useCreateInitiative's
          // onSuccess uses (client/src/hooks/use-api.ts).
          if (data.ok === true && INITIATIVE_MUTATING_TOOLS.has(data.name)) {
            queryClient.invalidateQueries({
              queryKey: [`/api/workspaces/${params.workspaceId}/initiatives`],
            });
            queryClient.invalidateQueries({
              queryKey: [`/api/workspaces/${params.workspaceId}/initiatives/roadmap-data`],
            });
          }
        });
        es.addEventListener("proposed_action", (e: MessageEvent) => {
          dispatch({ type: "proposed_action", payload: JSON.parse(e.data) });
        });
        es.addEventListener("assistant_done", (e: MessageEvent) => {
          const data = JSON.parse(e.data);
          // F4: do NOT close ES here - keep it open until stream_complete so the
          // verifier_verdict event can arrive. Transition to awaitingVerdict.
          dispatch({
            type: "assistant_done",
            payload: {
              finalText: data.finalText,
              hitCap: !!data.hitCap,
              messageId: data.messageId ?? "",
              citations: data.citations ?? [],
              connectCards: data.connect_cards ?? [], // server emits snake_case connect_cards; client re-keys to camelCase
            },
          });
        });
        es.addEventListener("verifier_verdict", (e: MessageEvent) => {
          const data = JSON.parse(e.data);
          dispatch({
            type: "verifier_verdict",
            payload: { messageId: data.messageId, verdict: data.verdict },
          });
        });
        es.addEventListener("stream_complete", () => {
          // Terminal sentinel - close the EventSource and move to done.
          inFlightRef.current = false;
          dispatch({ type: "stream_complete" });
          es.close();
        });
        // Track whether the named SSE "error" event was already handled in this
        // turn so onerror doesn't double-dispatch. The named listener fires
        // synchronously before onerror on the same event (see MockEventSource).
        let sseErrorHandled = false;

        es.addEventListener("error", (e: Event) => {
          // H19 (code review 2026-07-07): browsers dispatch a transport error
          // to "error" listeners too, as a plain Event with no `data`. Only a
          // server-sent `event: error` is a MessageEvent; leave the rest to
          // onerror so its clean-EOF branch can run.
          if (!(e instanceof MessageEvent)) return;
          sseErrorHandled = true;
          const parsed = (() => {
            try {
              return JSON.parse(e.data ?? "{}") as { message?: string; stage?: string };
            } catch {
              return {} as { message?: string; stage?: string };
            }
          })();
          inFlightRef.current = false;
          dispatch({
            type: "error",
            payload: { message: parsed.message ?? "Pace lost the connection", stage: parsed.stage },
          });
          es.close();
          // codex X9 orphan recovery
          void fetchOrphans(effectiveConvId, params.workspaceId, turnStartAtRef.current);
        });
        es.onerror = () => {
          // If the named "error" SSE listener already handled this event, skip.
          if (sseErrorHandled) return;

          // F4: the connection dropped after assistant_done (the server closed
          // without stream_complete, or a proxy cut an idle stream). The reply
          // is already here, so finish the turn instead of reporting a lost
          // connection. readyState is CONNECTING while the browser retries and
          // CLOSED after a fatal response; both mean the same thing here, and
          // the one-shot stream token cannot be reused, so close for good.
          if (statusRef.current === "awaitingVerdict") {
            inFlightRef.current = false;
            es.close();
            dispatch({ type: "stream_complete" });
            return;
          }
          inFlightRef.current = false;
          dispatch({
            type: "error",
            payload: { message: "Pace lost the connection - try again." },
          });
          es.close();
          void fetchOrphans(effectiveConvId, params.workspaceId, turnStartAtRef.current);
        };
      } catch (err) {
        inFlightRef.current = false;
        const message = err instanceof Error ? err.message : String(err);
        const stage = (err as { stage?: string } | null)?.stage ?? "init";
        dispatch({ type: "error", payload: { message, stage } });
      }
    },
    [fetchOrphans],
  );

  const reset = useCallback(() => {
    inFlightRef.current = false;
    evtSourceRef.current?.close();
    evtSourceRef.current = null;
    dispatch({ type: "reset" });
  }, []);

  // Used by the full-page chat (`/pace-chat`) when the sidebar switches active
  // conversation, and by the widget with `null` on a workspace switch (H21).
  // Closes any open SSE, then clears workflow state and rebinds the hook's
  // conversationId to `newId`.
  const resetConversation = useCallback((newId: string | null) => {
    inFlightRef.current = false;
    evtSourceRef.current?.close();
    evtSourceRef.current = null;
    dispatch({ type: "set_conversation_id", payload: { conversationId: newId } });
  }, []);

  return {
    status: state.status,
    workflow: state.workflow,
    toolEvents: state.toolEvents,
    proposedActions: state.proposedActions,
    finalText: state.finalText,
    error: state.error,
    orphanedActions: state.orphanedActions,
    prefersReducedMotion: state.prefersReducedMotion,
    conversationId: state.conversationId,
    // F3/F4: pendingMessageId + pendingCitations arrive on assistant_done;
    // pendingVerdict arrives on verifier_verdict. Callers read these when
    // status becomes "done" (after stream_complete) to attach them to the
    // persisted message.
    pendingMessageId: state.pendingMessageId,
    pendingCitations: state.pendingCitations,
    pendingConnectCards: state.pendingConnectCards,
    pendingVerdict: state.pendingVerdict,
    startWorkflow,
    reset,
    resetConversation,
  };
}
