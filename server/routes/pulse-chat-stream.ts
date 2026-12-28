/**
 * GET /api/pulse/chat/stream — live workflow execution SSE endpoint.
 *
 * Pace Bucket 2 v1 Task 10. The "big one" that connects everything:
 *
 *   - Stream-token verify (single-use JWT in `?token=` query string, since
 *     EventSource has no Authorization header support).
 *   - Codex X1: workspace pace_enabled re-check at stream open (not just from
 *     cached middleware on the token-mint route).
 *   - Codex X3: workspace membership re-check at stream open + a periodic 60s
 *     re-check while the stream is live (aborts the loop if the user was
 *     removed mid-conversation).
 *   - Codex X4: conversation access via `assertConversationAccess` — handles
 *     solo (creator-only) and strategy-room (workspace-membership) ownership
 *     uniformly.
 *   - Codex X18: `lastMessageId` cross-check against the latest message in the
 *     conversation — 409 if the user sent another message after token mint
 *     (e.g. from another tab). A room clash cannot use a status code (the
 *     client is an EventSource), so it gets an SSE error event with
 *     stage "superseded" instead, followed by stream_complete.
 *   - Codex X11: AbortController wired to `req.on("close")` and threaded into
 *     ToolContext.abortSignal so in-flight Anthropic API calls cancel when the
 *     client disconnects.
 *   - Codex X8: ProposedAction events come from inside `runToolLoop` (via
 *     `ctx.events.onProposedAction`), NOT from a post-loop helper. The bus's
 *     write closure routes them to SSE.
 *   - Codex X2: assistant message persisted via `addPulseMessage` BEFORE
 *     emitting `assistant_done` — order matters for client reconciliation.
 *   - Codex X12: `trackAIUsage` wrapped in try/catch. If the first call fails
 *     because the `total_duration_ms` column doesn't exist (deploy-before-
 *     migration race), retry without `totalDurationMs`. This is the BELT to
 *     Task 0's SUSPENDERS (prod ALTER ordering).
 *   - Codex X13: token must carry `purpose: "pace-chat-stream"` — rejects
 *     tokens minted for other SSE endpoints (e.g. dashboard narrative).
 */
import { Router, type Request, type Response } from "express";
import Anthropic from "@anthropic-ai/sdk";
import { verifyStreamToken } from "../lib/auth/stream-token";
import { isWorkspaceIdLocked } from "../lib/billing/trial-manager";
import { refuseLocked } from "../middleware/auth";
import {
  getPulseMessages,
  getWorkspaceMember,
  getWorkspace,
  addPulseMessage,
  getWorkspaceIntegrations,
  getStrategyRoom,
  getRoomParticipants,
  getUser,
  setAgentActionsMessageId,
} from "../storage";
import { openSseStream } from "../lib/sse/sse-writer";
import { assertConversationAccess } from "../lib/pulse-conversation-access";
import { runToolLoop } from "../lib/pace/tool-loop";
import { createWorkflowEventBus } from "../lib/pace/workflow-event-bus";
import { lockedToolNames, paceTools, paceToolSchemas } from "../lib/pace/tools";
import { getTierConfig, type SubscriptionTier } from "../lib/billing/tier-config";
import { getModelClient, isAiConfigured, type ModelRole } from "../lib/ai/provider";
import {
  pickChatModelRole,
  isTurnSuperseded,
  privateTurnHistory,
  roomTurnHistory,
  isRoomSilence,
  TURN_READ_ROWS,
} from "../lib/pace/chat-turn-policy";
import { assembleSystemPrompt, type RoomContext } from "../lib/pace/system-prompt";
import { buildWorkspaceContext } from "./pulse";
import { checkTokenBudget, consumeTokens } from "../lib/billing/token-tracker";
import { extractCitationsFromFinalText } from "../lib/pace/citation-parser";
import { extractCitationEvidenceFromToolCalls } from "../lib/pace/citation-evidence-extractor";
import { validateCitations, type ValidatedCitation } from "../lib/pace/citation-validator";
import { shouldRunVerifier } from "../lib/pace/should-run-verifier";
import { dispatchSynthesisVerifier } from "../lib/pace/sub-agents/synthesis-verifier";
import { summarizeEvidence } from "../lib/pace/sub-agents/summarize-evidence";
import { pulseMessageCitations } from "@shared/schema";
import { db } from "../db";
import { getWorkspaceSkills, isLazySkillsForWorkspace } from "../lib/pace/skills/registry";
import { collectProposedActionIds } from "../lib/pace/tools/types";
import { composioChatTools, signalChatTools } from "../edition-apps";
import { buildConnectCards } from "../lib/pace/connect-cards/build";
import type { ConnectCardWire } from "@shared/pace-connect-cards";
import { clientIp } from "../middleware/rate-limit";

const router = Router();

const MEMBERSHIP_RECHECK_INTERVAL_MS = 60_000;

router.get("/chat/stream", async (req: Request, res: Response) => {
  // ---- Step 1: token verification (single-use JWT in ?token=) ----
  const tokenParam = req.query.token;
  if (typeof tokenParam !== "string" || !tokenParam) {
    return res.status(401).json({ success: false, error: "Missing stream token" });
  }
  const verified = await verifyStreamToken(tokenParam);
  if (!verified.ok) {
    return res.status(401).json({ success: false, error: `Invalid token: ${verified.code}` });
  }
  // Codex X13: purpose discriminator prevents cross-endpoint replay.
  if (verified.claims.purpose !== "pace-chat-stream") {
    return res.status(401).json({ success: false, error: "Invalid token: wrong purpose" });
  }
  const { userId, workspaceId, conversationId, lastMessageId, pageContext } = verified.claims;
  if (!conversationId || !lastMessageId) {
    return res
      .status(401)
      .json({ success: false, error: "Invalid token: missing conversationId or lastMessageId" });
  }

  // ---- Step 2: Codex X1 — workspace pace_enabled re-check at stream open ----
  const workspace = await getWorkspace(workspaceId);
  if (!workspace) {
    return res.status(404).json({ success: false, error: "Workspace not found" });
  }
  if (!(workspace as { paceEnabled?: boolean }).paceEnabled) {
    return res
      .status(403)
      .json({ success: false, error: "Pace is not enabled for this workspace", code: "PACE_DISABLED" });
  }

  // ---- Step 3: Codex X3 — membership re-check ----
  const member = await getWorkspaceMember(workspaceId, userId);
  if (!member) {
    return res.status(403).json({ success: false, error: "Not a workspace member" });
  }
  // A token minted just before the trial ended still runs nothing (D7).
  if (await isWorkspaceIdLocked(workspaceId)) return refuseLocked(res);

  // ---- Step 4: Codex X4 — conversation access (handles solo + room) ----
  const access = await assertConversationAccess({
    userId,
    workspaceId,
    conversationId,
  });
  // Every refusal answers as a missing conversation; the reason is never sent.
  if (!access.ok) {
    return res.status(404).json({ success: false, error: "Conversation not found" });
  }

  // ---- Step 5: Codex X18 — lastMessageId divergence check ----
  // `getPulseMessages` returns DESC order (newest first), so [0] is latest.
  const isRoom = !!access.conversation.strategyRoomId;
  const latestMessages = (await getPulseMessages(conversationId, { limit: TURN_READ_ROWS })) ?? [];
  if (isTurnSuperseded(latestMessages, lastMessageId, isRoom)) {
    if (isRoom) {
      // EventSource cannot read an HTTP status, so a room clash is told over
      // SSE; the later turn holds this question in its history (F4 PR B, Codex 2).
      const clash = openSseStream(res);
      clash.send("error", { message: "A newer message in this room is being answered.", stage: "superseded" });
      clash.send("stream_complete", { messageId: null });
      clash.close();
      return;
    }
    return res.status(409).json({
      success: false,
      error: "conversation_diverged",
      message:
        "The conversation has newer messages than this stream was authorized for. Refresh and retry.",
    });
  }

  // The question this turn answers. For private chat it is latestMessages[0];
  // in a room a newer Pace answer may sit above it (F4 PR B, Codex 1).
  const questionRow =
    latestMessages.find((m: { id: string }) => m.id === lastMessageId) ?? latestMessages[0];

  // ---- Step 6: open SSE stream + abort controller ----
  const writer = openSseStream(res);
  const controller = new AbortController();
  // Codex X11: thread req.on("close") into the abort signal so in-flight
  // Anthropic API calls inside runToolLoop cancel when the client tab closes.
  req.on("close", () => {
    // A room answer belongs to everyone in the room, so a closed tab does not
    // stop it; writes after close are no-ops in sse-writer (F4 PR B, eng 1A).
    // The membership re-check below still aborts a removed sender.
    if (isRoom) return;
    if (!controller.signal.aborted) controller.abort();
  });

  // ---- Step 7: wire the workflow event bus to the SSE writer ----
  const bus = createWorkflowEventBus((eventName, data) => {
    writer.send(eventName, data);
  });

  // ---- Step 8 moved below: the membership re-check interval starts right
  // before the try/finally that clears it (H12, code review 2026-07-07). ----

  // ---- Step 9: build initial messages (chronological) + ToolContext ----
  // getPulseMessages returns DESC; reverse for Anthropic message ordering.
  // Rooms keep the legacy bound: the question plus 8 earlier rows, ending on
  // the question (F4 PR B, Codex 5). Private chat sends its newest rows up to
  // a row and a size bound, so a long conversation costs the same each turn.
  const chronological = isRoom
    ? roomTurnHistory(latestMessages, lastMessageId)
    : privateTurnHistory(latestMessages);
  const initialMessages: Anthropic.MessageParam[] = chronological.map((m: any) => ({
    role: m.role === "assistant" ? "assistant" : "user",
    content: m.content,
  }));

  // Build the same fully-contextualized prompt every Pace surface uses
  // (buildWorkspaceContext + assembleSystemPrompt). This route is the only
  // one that talks to Anthropic now, POST /chat only persists the message.
  // Without parity here the live canary would get a skeleton prompt and
  // respond with a generic answer, the original SSE route used
  // `buildBaselineSystemPrompt`, which left Pace blind to workspace plans,
  // KR titles, integrations, room context, etc.
  const userRole = ((member as { role?: string }).role ?? "viewer") as string;
  const [user, workspaceCtx, integrations, budgetCheck, workspaceSkills] = await Promise.all([
    getUser(userId),
    buildWorkspaceContext(workspaceId, userId, userRole),
    getWorkspaceIntegrations(workspaceId),
    checkTokenBudget(workspaceId),
    // R1: resolve the lazy-loading skill registry concurrently; undefined = legacy mode.
    // Lazy is mandatory with Composio tools, and per policy for openai-compat (F4 PR C).
    isLazySkillsForWorkspace(workspaceId).then((lazy) => (lazy ? getWorkspaceSkills(workspaceId) : undefined)),
  ]);

  // What Pace is offered follows the workspace's tier. A tool the tier does not
  // include is in neither the registry, the skills nor the prompt, so Pace
  // cannot offer it and a call to it finds nothing to run.
  const features = getTierConfig((workspace.subscriptionTier ?? "free") as SubscriptionTier).features;
  const locked = lockedToolNames(features);
  const staticTools = locked.size ? paceTools.filter((t) => !locked.has(t.name)) : paceTools;
  const dynamicComposioTools = features.composioApps ? await composioChatTools(workspaceId) : [];
  // track_metric, the tracked-metric tools and watch_signal, each behind its flag.
  const signalTools = features.signalsFabric ? signalChatTools() : [];
  const extraTools = [...signalTools, ...dynamicComposioTools];
  const toolRegistry = extraTools.length ? [...staticTools, ...extraTools] : staticTools;
  // A skill lists only tools the registry holds; one left with none is dropped.
  const offered = new Set(toolRegistry.map((t) => t.name));
  const skillRegistry = workspaceSkills
    ?.map((skill) => ({ ...skill, toolNames: skill.toolNames.filter((name) => offered.has(name)) }))
    .filter((skill) => skill.toolNames.length > 0);

  let roomContext: RoomContext | null = null;
  if (access.conversation.strategyRoomId) {
    try {
      const [room, participants] = await Promise.all([
        getStrategyRoom(access.conversation.strategyRoomId),
        getRoomParticipants(access.conversation.strategyRoomId),
      ]);
      if (room) {
        roomContext = {
          title: room.title,
          roomType: room.roomType,
          description: room.description ?? null,
          participants: participants.map(
            (p) => `${p.userName || p.userEmail} (${p.role})`,
          ),
        };
      }
    } catch (err) {
      console.warn("[pulse-chat-stream] room-context fetch failed:", err);
    }
  }

  const system = assembleSystemPrompt(
    {
      workspaceContext: workspaceCtx,
      integrations,
      budgetCheck: {
        used: budgetCheck.used,
        budget: budgetCheck.budget,
        // T6 6A: an own-key workspace is not spending our budget, so it must not
        // get the ">=80% nearly exhausted" warning injected into its prompt.
        usagePercent: budgetCheck.meterMode === "observe" ? 0 : budgetCheck.usagePercent,
        tier: budgetCheck.tier,
        isTrialing: budgetCheck.isTrialing,
      },
      user: {
        fullName: user?.fullName ?? null,
        jobTitle: user?.jobTitle ?? null,
      },
      userRole,
      // Pace Bucket 2 v1.1: pageContext is carried in the stream token claims
      // (minted by POST /chat/stream/token from the widget's getPageContext
      // result). Without this, Haiku can't anchor "this plan/KR" to a specific
      // entity and skips plan_workflow — confirmed empirically by the
      // 2026-05-17 canary on Acme. `null` falls through to the
      // assembleSystemPrompt default (no NAVIGATION line) for callers that
      // don't pass pageContext (e.g. tokens minted before this fix shipped).
      pageContext: pageContext ?? null,
      roomContext,
      skillRegistry,
      features,
    },
    { streamMode: true, question: questionRow?.content },
  );

  // F4 PR B: engine routing moved here from the legacy POST /chat loop.
  // billingModel records the role that actually ran (see the fallback below).
  let billingModel: ModelRole = pickChatModelRole(questionRow?.content ?? "", budgetCheck);

  // ---- Step 8: periodic membership re-check (codex X3 long-running case) ----
  // Started here, immediately before the try whose finally clears it. When it
  // lived above the setup awaits (context build, dynamic tools, room fetch), a
  // rejection there escaped after the headers were flushed and the interval
  // polled getWorkspaceMember every 60 s for the process lifetime, one more
  // per failed stream (H12, code review 2026-07-07).
  const recheckTimer = setInterval(async () => {
    try {
      const stillMember = await getWorkspaceMember(workspaceId, userId);
      if (!stillMember) {
        // Best-effort signal: abort the loop. The next iteration boundary will
        // surface the abort to the client; assistant_done is skipped because
        // controller.signal.aborted is checked before persisting.
        if (!controller.signal.aborted) controller.abort();
      }
    } catch {
      // Swallow — periodic recheck failures should not crash the stream.
    }
  }, MEMBERSHIP_RECHECK_INTERVAL_MS);

  try {
    if (!(await isAiConfigured(workspaceId))) {
      // No key on the server and none on the workspace. Its own stage, so the
      // client says where a key goes and offers no Retry: asking again cannot work.
      writer.send("error", {
        message: "No AI key is configured",
        stage: "not_configured",
      });
      return;
    }

    let modelClient: Awaited<ReturnType<typeof getModelClient>>;
    try {
      modelClient = await getModelClient(billingModel, { workspaceId });
    } catch (err) {
      // A workspace policy can lack an engine model (legacy BYOK). Answer on
      // the interface model rather than fail the turn.
      if (billingModel !== "engine") throw err;
      console.warn("[pulse-chat-stream] engine client unavailable, using interface:", err);
      billingModel = "interface";
      modelClient = await getModelClient("interface", { workspaceId });
    }
    const { client, modelId } = modelClient;

    const result = await runToolLoop({
      client,
      model: modelId,
      system,
      initialMessages,
      // Legacy mode forwards `tools` verbatim → append the flag-gated value-feed
      // schemas here ([] when flag off → byte-parity). Lazy/composio mode ignores
      // this and derives schemas from the registry by name (alwaysOnToolNames below).
      tools: [
        ...paceToolSchemas(staticTools),
        ...signalTools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema })),
      ],
      toolRegistry,
      // Lazy/composio mode only offers tools whose name is in the active set; the
      // tracked-metric and watch-signal tools belong to NO skill, so seed their names as always-on.
      alwaysOnToolNames: signalTools.map((t) => t.name),
      // Codex X11: pass abortSignal explicitly so the loop forwards it into
      // every callWithAbort. Belt + suspenders: ctx.abortSignal also wired.
      abortSignal: controller.signal,
      ctx: {
        workspaceId,
        userId,
        userRole,
        conversationId,
        auditActor: {
          userId,
          ip: clientIp(req),
          userAgent: req.get("user-agent") ?? undefined,
        },
        roomId: access.conversation.strategyRoomId ?? undefined,
        events: bus,
        abortSignal: controller.signal,
        // Bucket 2 v1.2: pass pathname through so get_current_focus can
        // resolve "this plan/KR/initiative" via route-patterns.ts. Without
        // this, the tool returns {kind:"none"} on plan-detail pages, and the
        // model asks "which plan?" and never reaches plan_workflow.
        pageContext: pageContext?.pathname
          ? { pathname: pageContext.pathname }
          : undefined,
        skillRegistry,
      },
    });

    // ch.2 T9: Parse citations from the final text. Always strips footer block
    // from the stored + sent text regardless of whether citations are valid.
    const { cleanedText, parsedCitations } = extractCitationsFromFinalText(result.finalText ?? "");

    // One place that charges the workspace for this turn, used by every exit.
    const chargeTurn = async () => {
      try {
        await consumeTokens({
          workspaceId,
          userId,
          model: billingModel,
          modelId,
          requestType: "chat-stream",
          promptTokens: result.inputTokens,
          completionTokens: result.outputTokens,
          iterations: result.iterations,
          // Keep decision text and search topics out of the billing ledger.
          toolCalls: result.toolCallsExecuted.map(call =>
            call.name === "search_decisions" || call.name === "capture_decision"
              ? { name: call.name, durationMs: call.durationMs, ok: !call.error }
              : call),
          totalDurationMs: result.totalDurationMs,
        });
      } catch (usageErr) {
        console.error("[pulse-chat-stream] consumeTokens failed (non-fatal):", usageErr);
      }
    };

    // Room silence: Pace answered "[PACE_SKIP]" because people are talking to
    // each other. Save nothing, still charge, tell the client (F4 PR B).
    if (isRoom && isRoomSilence(result.finalText ?? "")) {
      await chargeTurn();
      writer.send("assistant_done", {
        messageId: null,
        finalText: "",
        citations: [],
        skipped: true,
        iterations: result.iterations,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        stopReason: result.stopReason,
        hitCap: result.hitIterationCap,
        timedOut: result.timedOut,
        total_duration_ms: result.totalDurationMs,
        warning: result.warning,
        connect_cards: [],
      });
      writer.send("stream_complete", { messageId: null });
      return;
    }

    // Codex X2 + F3: persist assistant message BEFORE assistant_done, and
    // capture the returned id for citation linkage and verifier dispatch.
    // Skip when aborted so we don't write a partial reply the user can't see.
    let persistedMessageId: string | null = null;
    if (!controller.signal.aborted && cleanedText) {
      try {
        const persisted = await addPulseMessage({
          conversationId,
          role: "assistant",
          content: cleanedText, // CLEANED text — footer stripped
          modelUsed: billingModel,
          metadata: {
            iterations: result.iterations,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            stopReason: result.stopReason,
            hitCap: result.hitIterationCap,
            totalDurationMs: result.totalDurationMs,
          },
        });
        persistedMessageId = persisted.id;
      } catch (persistErr) {
        // Persistence failure is logged but does not block assistant_done —
        // the client still gets the final text via SSE, just not in history.
        console.error("[pulse-chat-stream] addPulseMessage failed:", persistErr);
        if (isRoom) {
          // The room page only shows saved messages, so an unsaved answer
          // would vanish. Report it instead (F4 PR B, Codex 4).
          await chargeTurn();
          writer.send("error", { message: "Pace could not save its answer. Ask again.", stage: "persist" });
          return;
        }
      }
    }

    // ch.2 T9: Validate and insert citations into pulseMessageCitations table.
    // Cast to any: ToolCallRecord.output is typed as unknown (tool-loop doesn't
    // constraint the shape), but the citation helpers do runtime checks internally.
    //
    // F4 guarantee (T9 code review): the citation insert is wrapped in its own
    // try/catch so a DB failure here can NOT escape to the outer catch and
    // suppress the terminal `stream_complete` event. Citations are best-effort;
    // a failed insert means the user sees the answer without footnote chips
    // (degraded UI) instead of seeing a broken stream.
    let validatedCitations: ValidatedCitation[] = [];
    if (persistedMessageId && parsedCitations.length > 0) {
      try {
        const evidence = extractCitationEvidenceFromToolCalls(result.toolCallsExecuted as any ?? []);
        const { validated, dropped } = await validateCitations(parsedCitations, evidence, workspaceId);
        validatedCitations = validated;
        if (dropped.length > 0) {
          console.warn("[pulse-chat-stream] dropped citations:", dropped);
        }
        if (validated.length > 0) {
          await db.insert(pulseMessageCitations).values(
            validated.map((c) => ({
              messageId: persistedMessageId!,
              ref: c.ref,
              source: c.source,
              rowId: c.row_id,
              externalUrl: c.external_url,
            })),
          );
        }
      } catch (citationErr) {
        console.error("[pulse-chat-stream] citation insert failed (non-fatal):", citationErr);
        // Keep validatedCitations as whatever was built before the throw — the
        // verifier still gets the right shape.
      }
    }

    // Card-bridge tail (a): link this turn's proposed actions to the persisted
    // assistant message so their approval card re-renders on reload. Best-effort
    // (own try/catch) — a rejected UPDATE must NOT escape to the outer catch and
    // suppress assistant_done/stream_complete. Discrete pooled UPDATE that runs
    // AFTER addPulseMessage + the tool handlers resolved (no connection held
    // across the model/Composio call, no transaction; PR #105 IRON RULE).
    if (persistedMessageId) {
      try {
        const proposedIds = collectProposedActionIds(result.toolCallsExecuted ?? []);
        if (proposedIds.length > 0) {
          await setAgentActionsMessageId(proposedIds, persistedMessageId);
        }
      } catch (linkErr) {
        console.error("[pulse-chat-stream] setAgentActionsMessageId failed (non-fatal):", linkErr);
      }
    }

    // F5: Replace Codex X12 double-try trackAIUsage pattern with a single
    // consumeTokens call. consumeTokens calls trackAIUsage internally AND
    // atomically updates workspace.monthlyTokensUsed — making it the only
    // function that actually charges the workspace budget. The old direct
    // trackAIUsage call only wrote to aiRequestLogs, not to the budget counter.
    await chargeTurn();

    // === Phase 2A connect_cards ===
    // Build the wire payload from this turn's tool results. MUST run INSIDE the
    // main try block, BEFORE writer.send("assistant_done", ...) — the writer
    // closes in finally at the bottom of this handler, so post-finally additions
    // would be dropped silently. Per [pulse-chat-stream-writer-close-in-finally].
    // Tool results carry their return value in ToolCallRecord.output (not .result).
    let connectCards: ConnectCardWire[] = [];
    try {
      connectCards = await buildConnectCards({
        workspaceId,
        toolResults: (result.toolCallsExecuted ?? []).map((tc) => ({
          name: tc.name,
          result: tc.output,
        })),
      });
    } catch (cardErr) {
      console.error("[pulse-chat-stream] buildConnectCards failed (non-fatal):", cardErr);
      connectCards = [];
    }

    // F3: emit assistant_done with messageId (captured from addPulseMessage return).
    // Send cleanedText — footer stripped — so the client doesn't display the
    // raw <pace-citations> block.
    writer.send("assistant_done", {
      messageId: persistedMessageId,
      finalText: cleanedText,
      // Final-review C1 fix: include validated citations so the live-stream
      // path renders inline citation chips. Without this the client always
      // got `[]` for live turns and only the hydration path showed chips.
      citations: validatedCitations.map((c) => ({
        ref: c.ref,
        row_id: c.row_id,
        source: c.source,
        external_url: c.external_url,
      })),
      iterations: result.iterations,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      stopReason: result.stopReason,
      hitCap: result.hitIterationCap,
      timedOut: result.timedOut,
      total_duration_ms: result.totalDurationMs,
      warning: result.warning,
      connect_cards: connectCards,
    });

    // ch.2 T9: Verifier dispatch — tier-gated (not free) + shouldRunVerifier-gated.
    // userAsk: questionRow is the message this turn answers (see the X18
    // block above, latestMessages[0] only for private chat, a room may have
    // a newer Pace answer above it). The GET handler has no req.body, so
    // this is the best proxy for what the user asked. Falls back to "" if
    // questionRow is unset.
    // `workspace.subscriptionTier` is a non-null pgEnum column on the workspaces
    // table — the original cast was unnecessary and would have hidden a future
    // rename. Fall back to "free" defensively only.
    const workspaceTier = workspace.subscriptionTier ?? "free";
    if (
      persistedMessageId &&
      workspaceTier !== "free" &&
      shouldRunVerifier(result.toolCallsExecuted as any ?? [])
    ) {
      const evidence = extractCitationEvidenceFromToolCalls(result.toolCallsExecuted as any ?? []);
      const evidenceSummary = summarizeEvidence(evidence, result.toolCallsExecuted as any ?? []);

      // T0 spike fallback: pre-compute raw envelope so the dispatcher can use it
      // when evidenceSummary collapses (all tool calls returned not_found / empty).
      const rawEvidenceFallback = JSON.stringify(
        (result.toolCallsExecuted ?? []).map((c: any) => ({
          name: c.name,
          output: c.output,
          error: c.error,
        })),
      );

      // userAsk: the question this turn answers, see questionRow above.
      const userAsk = questionRow?.content ?? "";

      const verdictPromise = dispatchSynthesisVerifier({
        userAsk,
        evidenceSummary,
        rawEvidenceFallback,
        draftSynthesis: cleanedText,
        citations: validatedCitations,
        parentMessageId: persistedMessageId,
        workspaceId,
        userId,
      }).catch((err) => {
        console.error("[pulse-chat-stream] verifier dispatch failed:", err);
        return null;
      });

      // Capture the timeout handle so we can clear it when the verdict wins
      // the race. Without this, every non-free verifier-firing turn leaks a
      // 3s timer until it fires harmlessly — orphaned timers retain refs in
      // Node's event loop and surface in --detectOpenHandles output.
      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      const verdict = await Promise.race([
        verdictPromise.then((v) => ({ kind: "ok" as const, v })),
        new Promise<{ kind: "timeout" }>((r) => {
          timeoutHandle = setTimeout(() => r({ kind: "timeout" as const }), 3000);
        }),
      ]);
      if (timeoutHandle) clearTimeout(timeoutHandle);

      if (verdict.kind === "ok" && verdict.v) {
        // Final-review C2 fix: nest verdict fields under a `verdict` key so
        // the client (use-pace-workflow-stream.ts reads `data.verdict`) can
        // parse it. Flat payload was a server-client contract mismatch that
        // caused VerifierVerdictChip to never render on live turns.
        writer.send("verifier_verdict", {
          messageId: persistedMessageId,
          verdict: {
            grounded: verdict.v.grounded,
            issues: verdict.v.issues,
            confidence: verdict.v.confidence,
          },
          latency_ms: verdict.v.latency_ms,
        });
      }
      // Timeout: emit nothing; the detached verdictPromise chain still inserts
      // the verdict to DB via dispatchSynthesisVerifier's internal db.insert.
    }

    // F4: terminal sentinel — always fires so the client EventSource can
    // distinguish a clean EOF from a network drop. Fires even on verifier timeout.
    writer.send("stream_complete", { messageId: persistedMessageId });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[pulse-chat-stream] loop error:", err);
    writer.send("error", { message, stage: "anthropic" });
  } finally {
    clearInterval(recheckTimer);
    writer.close();
  }
});

export default router;
