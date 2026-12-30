import { Router, Request, Response } from "express";
import { buildTaskPromptContext } from "../lib/tasks/prompt-context";
import { z } from "zod";
import Anthropic from "@anthropic-ai/sdk";
import { BRAND } from "@shared/brand";
import { requireAuth, requireWorkspace, refuseLocked } from "../middleware/auth";
import { isWorkspaceIdLocked } from "../lib/billing/trial-manager";
import { requireWorkspacePaceEnabled } from "../middleware/require-pace-enabled";
import { getModelClient, isAiConfigured, type ModelRole } from "../lib/ai/provider";
import { liveKrStatus } from "../lib/kr/live-status";
import {
  getDraftOnboardingPlanForWorkspace,
  getOrCreatePulseConversation,
  getPulseMessages,
  addPulseMessage,
  getWorkspace,
  getWorkspaceMember,
  getWorkspacePlans,
  getPlanObjectives,
  getObjectiveKeyResults,
  getWorkspaceInitiatives,
  getWorkspaceTeams,
  getWorkspaceIntegrations,
  getUserConversations,
  createNewConversation,
  deleteConversation,
  updateConversationTitle,
  updateConversationTimestamp,
  getPulseConversation,
  getGithubInstallationByWorkspace,
  getRecentWorkspaceSignals,
  getIntegrationCatalogRow,
} from "../storage";
import { updatePulseInsightInWorkspace } from "../storage-scoped";
import { paceMemory } from "../edition-pace";
import { recallKnowledgeAcrossIntegrations, countKnowledgeByIntegration } from "../lib/pace/knowledge/recall-knowledge";
import { renderMemoryContext } from "../lib/pace/memory/context";
import { isTurnSuperseded } from "../lib/pace/chat-turn-policy";
import { runStrategyGenerationV2, type StrategyGenerationResult } from "../lib/pace/strategy-generation-runner";
import { buildScopeFramingLine } from "../lib/pace/strategy-generation";
import {
  ONBOARDING_TOOL,
  ONBOARDING_TOOL_NAME,
  emptyOnboardingState,
  formatStateForPrompt,
  getPriorOnboardingState,
  parseOnboardingToolResponse,
} from "../lib/pace/onboarding-state";
import { ONBOARDING_FIRST_QUESTION } from "@shared/onboarding";
import { db } from "../db";
import { pulseInsights, pulseConversations, keyResults as keyResultsTable, objectives as objectivesTable, agentActions } from "@shared/schema";
import { eq, desc, and, count as drizzleCount } from "drizzle-orm";
import { limitQuerySchema, paginateAndCount } from "../lib/dashboard/list-response";
import { buildDocumentContext } from "../lib/documents/document-context-builder";
import { checkTokenBudget, consumeTokens } from "../lib/billing/token-tracker";
import { getUserTeamsDetail } from "../lib/teams/team-access";
import { refineDraft } from "../lib/onboarding/refine";
import type { ModelStrategyPayload } from "../lib/pace/strategy-generation-runner";
import { userStatedNumbers } from "../lib/onboarding/baseline-lock";
import { persistOnboardingStrategy } from "../lib/onboarding/persist-strategy";
import { buildConnectedToolsBlock } from "../lib/onboarding/reading-sampler";
import { isConnectReadingEnabled } from "../lib/onboarding/connect-reading-flag";
import { buildSignalGroundingBlock, getSignalRunReads } from "../lib/onboarding/signal-grounding";
import { lockBaselines } from "../lib/onboarding/baseline-lock";
import { saveUserTurn, storedWebsite, websiteBlock } from "../lib/onboarding/website-context";
import { mintStreamToken, verifyStreamToken } from "../lib/auth/stream-token";
import { onboardingLimiter, preWorkspaceOnboardingLimiter, streamTokenLimiter } from "../middleware/rate-limit";
import { openSseStream } from "../lib/sse/sse-writer";
import { runStrategyGenerationStreaming } from "../lib/pace/strategy-generation-streaming-runner";
import { assertConversationAccess } from "../lib/pulse-conversation-access";
import { seedCheckinCadence, planningHorizon, planWindowEnd } from "../lib/pace/onboarding-cadence";
import { actionBelongsToMessage } from "../lib/pace/attach-proposed-actions";
import { messageExtras } from "../lib/pace/message-extras";
import { signalPromptContext } from "../edition-apps";
import { getTierConfig, type SubscriptionTier } from "../lib/billing/tier-config";

const router = Router();

// A conversation row outlives a removal from its workspace: only a current member learns the lock (403/404 before 402).
async function lockedForMember(workspaceId: string, userId: string): Promise<boolean> {
  return (await isWorkspaceIdLocked(workspaceId)) && !!(await getWorkspaceMember(workspaceId, userId));
}

/**
 * Build the generation grounding block ("## Connected tool data") from today's
 * onboarding_ signal rows for the workspace's currently-ACTIVE integrations only.
 *
 * Fail-open by design (PR #90 lesson): an enrichment exception must NEVER cascade
 * into the Anthropic generation call, so the whole fetch is wrapped in try/catch
 * and returns "" on any throw. Returns "" when the connect+reading flag is off or
 * there are no active sources / no onboarding_ rows — preserving today's behavior.
 *
 * getRecentWorkspaceSignals returns observedAt-desc rows and the per-day upsert key
 * means there is at most one row per (source, signalKey, day), so sinceDays: 1
 * already yields the freshest set with no extra dedup.
 */
async function buildOnboardingGroundingBlock(workspaceId: string): Promise<string> {
  if (!isConnectReadingEnabled()) return "";
  try {
    const active = (await getWorkspaceIntegrations(workspaceId))
      .filter((i: any) => i.status === "active")
      .map((i: any) => i.integrationType as string);
    const github = await getGithubInstallationByWorkspace(workspaceId);
    const activeSources = github ? [...active, "github"] : active;
    if (activeSources.length === 0) return "";
    const rows: { source: string; value: number | null; dimensions: unknown }[] = [];
    const displayNames = new Map<string, string>();
    for (const source of activeSources) {
      const recent = await getRecentWorkspaceSignals(workspaceId, { source, sinceDays: 1, limit: 50 });
      const onboardingRows = recent.filter((r) => r.signalKey.startsWith("onboarding_"));
      for (const r of onboardingRows) rows.push({ source: r.source, value: r.value, dimensions: r.dimensions });
      const catalog = await getIntegrationCatalogRow(source);
      displayNames.set(source, catalog?.displayName ?? source);
    }
    return buildConnectedToolsBlock(rows, displayNames);
  } catch (err) {
    console.warn("[generate-okrs] grounding enrichment failed (fail-open):", err);
    return "";
  }
}

// ============================================================================
// VALIDATION SCHEMAS
// ============================================================================

const chatSchema = z.object({
  message: z.string().min(1).max(8000),
  workspaceId: z.string().uuid(),
  currentPage: z.string().max(120).optional(),
  pageContext: z.object({
    page: z.string().max(120),
    section: z.string().max(120),
    // Phase 4: raw URL pathname for server-side entity resolution via get_current_focus.
    pathname: z.string().max(500).optional(),
  }).optional(),
  roomId: z.string().optional(),
  conversationId: z.string().optional(),
  expectsStream: z.boolean().optional(), // accepted and ignored since F4 PR B
});

const onboardingSchema = z.object({
  message: z.string().min(1),
  conversationId: z.string().uuid().nullish(), // Accept null, undefined, or valid UUID
  workspaceId: z.string().uuid().nullish(),
  // Pre-V1 signups have no workspace, so no DB-persisted conversation, so the
  // route can't read prior extracted state from message metadata. The frontend
  // round-trips the latest extracted state via this field as a fallback so
  // fresh-signup onboarding still has carry-forward semantics.
  priorState: z
    .object({
      companyDescription: z.string().nullable().optional(),
      headcount: z.number().nullable().optional(),
      stage: z
        .enum(["Startup", "Growth", "Scale-up", "Enterprise"])
        .nullable()
        .optional(),
      annualGoals: z.array(z.string()).nullable().optional(),
      challenges: z.array(z.string()).nullable().optional(),
      teamStructure: z.string().nullable().optional(),
      cadence: z.string().nullable().optional(),
    })
    .nullish(),
  // Same rationale as priorState: frontend round-trips the message history
  // when DB persistence isn't available, so Sonnet sees the full context
  // instead of just the latest user message.
  clientHistory: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string(),
      }),
    )
    .nullish(),
});

// ============================================================================
// WORKSPACE CONTEXT BUILDER
// ============================================================================

// Types live in `server/lib/pace/system-prompt.ts` (shared with pulse-chat-stream).
// Re-imported here so `buildWorkspaceContext` keeps its existing return type.
import type {
  WorkspaceContext,
  WorkspaceHealthMetrics,
} from "../lib/pace/system-prompt";
import { NO_DASH_RULE, stripDashes } from "../lib/pace/voice-contract";

export async function buildWorkspaceContext(
  workspaceId: string,
  userId: string,
  userRole: string
): Promise<WorkspaceContext> {
  // Only what the system prompt renders is built here: every field costs a
  // query or tokens on each chat turn.
  const workspace = await getWorkspace(workspaceId);
  const plans = await getWorkspacePlans(workspaceId);

  // Calculate health metrics
  const fourteenDaysAgo = new Date();
  fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 14);

  let totalOKRs = 0;
  let rottingOKRs = 0;
  let atRiskKRs = 0;
  let onTrackKRs = 0;
  let allKRs: any[] = [];

  // Build COMPACT OKR summary (only counts and highlights to reduce tokens)
  let okrSummary = "";
  const atRiskOKRs: string[] = [];
  const rottingOKRTitles: string[] = [];
  // Build KR reference list for initiative linking
  const krReferenceList: string[] = [];
  // What the caps below cut off - rendered under the INTERNAL KR ID MAP so the
  // model knows the map is partial and calls get_plan_details instead of
  // declaring a real KR missing (2026-08-25 prod repro).
  const krMapOmissions: string[] = [];
  // One budget for the whole map, not per objective: nested caps (3
  // objectives x 5 KRs) cut a 13-KR workspace and Pace denied a real KR
  // (2026-11-17 prod repro). 75 is the old caps' own ceiling (5 x 3 x 5), so
  // the prompt grows no larger. PLAN_CAP bounds the queries per turn.
  const PLAN_CAP = 5, KR_MAP_CAP = 75;

  if (plans.length > PLAN_CAP) {
    krMapOmissions.push(`(+${plans.length - PLAN_CAP} more plans not listed - call get_plan_details for them, see INTERNAL PLAN ID MAP)`);
  }
  for (const plan of plans.slice(0, PLAN_CAP)) {
    const objectives = await getPlanObjectives(plan.id);

    for (const obj of objectives) {
      totalOKRs++;
      const krs = await getObjectiveKeyResults(obj.id);
      allKRs = [...allKRs, ...krs];
      const room = Math.max(0, KR_MAP_CAP - krReferenceList.length);
      if (krs.length > room) {
        krMapOmissions.push(`(+${krs.length - room} more KRs in objective "${obj.title}" not listed - call get_plan_details for plan "${plan.name}")`);
      }

      const objUpdated = new Date(obj.updatedAt);
      const isRotting = objUpdated < fourteenDaysAgo;
      if (isRotting) {
        rottingOKRs++;
        rottingOKRTitles.push(obj.title);
      }

      for (const kr of krs.slice(0, room)) {
        // Derive progress and status from time-based algorithm (not stale DB values)
        const baseline = parseFloat(kr.baseline || "0");
        const target = parseFloat(kr.target || "0");
        const current = parseFloat(kr.currentValue || "0");
        const progress = target === baseline ? (current >= target ? 100 : 0) : Math.min(100, Math.max(0, Math.round(((current - baseline) / (target - baseline)) * 100)));

        const derivedStatus = liveKrStatus(kr, plan.timePeriodStart, plan.timePeriodEnd);

        if (derivedStatus === 'at_risk' || derivedStatus === 'behind') {
          atRiskKRs++;
          atRiskOKRs.push(kr.title);
        } else if (derivedStatus === 'on_track' || derivedStatus === 'achieved') {
          onTrackKRs++;
        }
        // A null baseline is "no baseline yet", not 0: Pace repeats what this line says.
        const noBaseline = kr.baseline == null || kr.currentValue == null;
        // Add to KR reference list — visible portion has NO IDs (IDs go in internal map only)
        krReferenceList.push(`• "${kr.title}" | Status: ${derivedStatus} | Progress: ${noBaseline ? 'no baseline yet' : `${progress}%`} | Current: ${noBaseline ? 'no baseline yet' : `${current}${kr.unit ? ' ' + kr.unit : ''}`} / Target: ${target}${kr.unit ? ' ' + kr.unit : ''} (Objective: "${obj.title}") [KR_ID:${kr.id}]`);
      }
    }
  }

  // Only include problem items in summary (saves tokens)
  if (atRiskOKRs.length > 0) {
    okrSummary += `At-risk KRs: ${atRiskOKRs.slice(0, 3).join(", ")}${atRiskOKRs.length > 3 ? ` (+${atRiskOKRs.length - 3} more)` : ""}\n`;
  }
  if (rottingOKRTitles.length > 0) {
    okrSummary += `Stale OKRs: ${rottingOKRTitles.slice(0, 2).join(", ")}${rottingOKRTitles.length > 2 ? ` (+${rottingOKRTitles.length - 2} more)` : ""}`;
  }

  // Initiative counts for the health line
  const initiatives = await getWorkspaceInitiatives(workspaceId);
  const blockedInitiatives = initiatives.filter((i: any) => i.status === 'blocked').length;
  const delayedInitiatives = initiatives.filter((i: any) => {
    if (!i.endDate) return false;
    return new Date(i.endDate) < new Date() && i.status !== 'completed';
  }).length;

  // Calculate overall health score (0-100)
  const totalKRs = allKRs.length || 1;
  const krHealthScore = ((onTrackKRs / totalKRs) * 100);
  const rottingPenalty = (rottingOKRs / (totalOKRs || 1)) * 30;
  const blockerPenalty = (blockedInitiatives / (initiatives.length || 1)) * 20;
  const healthScore = Math.max(0, Math.min(100, Math.round(krHealthScore - rottingPenalty - blockerPenalty)));

  const healthMetrics: WorkspaceHealthMetrics = {
    totalOKRs,
    rottingOKRs,
    atRiskKRs,
    onTrackKRs,
    totalInitiatives: initiatives.length,
    blockedInitiatives,
    delayedInitiatives,
    healthScore,
  };

  // Build active plans summary with team, date, status, and content counts.
  // Status + counts let Pace tell draft from active and avoid fabricating
  // details for empty plans.
  const teams = await getWorkspaceTeams(workspaceId);
  const userTeams = await getUserTeamsDetail(userId, workspaceId);
  const teamsMap = new Map(teams.map((t: any) => [t.id, t.name]));

  const activePlans = plans.filter(
    (p: any) => p.status !== 'archived' && p.status !== 'completed',
  );
  const activePlanIds = activePlans.map((p: any) => p.id);

  // Single grouped query per dimension — counts objectives and KRs by plan in
  // one round-trip so we never undercount when there are >5 plans.
  const objCountsByPlan = new Map<string, number>();
  const krCountsByPlan = new Map<string, number>();
  if (activePlanIds.length > 0) {
    const { inArray } = await import("drizzle-orm");
    const objRows = await db
      .select({ planId: objectivesTable.planId, c: drizzleCount() })
      .from(objectivesTable)
      .where(inArray(objectivesTable.planId, activePlanIds))
      .groupBy(objectivesTable.planId);
    for (const row of objRows) objCountsByPlan.set(row.planId, Number(row.c));

    const krRows = await db
      .select({ planId: objectivesTable.planId, c: drizzleCount() })
      .from(keyResultsTable)
      .innerJoin(objectivesTable, eq(objectivesTable.id, keyResultsTable.objectiveId))
      .where(inArray(objectivesTable.planId, activePlanIds))
      .groupBy(objectivesTable.planId);
    for (const row of krRows) krCountsByPlan.set(row.planId, Number(row.c));
  }

  const activePlansSummary = activePlans
    .map((p: any) => {
      const teamName = p.teamId ? teamsMap.get(p.teamId) || 'Unknown' : 'No Team';
      const start = p.timePeriodStart ? new Date(p.timePeriodStart).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : '?';
      const end = p.timePeriodEnd ? new Date(p.timePeriodEnd).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : '?';
      const objCount = objCountsByPlan.get(p.id) ?? 0;
      const krCount = krCountsByPlan.get(p.id) ?? 0;
      const contents = objCount === 0 ? 'EMPTY (0 objectives, 0 KRs)' : `${objCount} obj, ${krCount} KRs`;
      return `[${teamName}] "${p.name}" (${start} - ${end}) | Status: ${p.status} | ${contents}`;
    })
    .join('\n');

  // INTERNAL PLAN ID MAP feed — mirrors krReferenceList. ACTIVE PLANS above is
  // name-only (UUIDs never appear in the user-visible summary), so Pace had no
  // way to call get_plan_details and would reply "I hit a lookup issue with the
  // plan name" and fall back to the workspace summary (2026-05-23 fix). This
  // parseable list is rendered into the "INTERNAL PLAN ID MAP" block in
  // system-prompt.ts; the UUID stays inside tool calls, never shown to the user.
  const planReferenceList = activePlans.map(
    (p: any) => `"${p.name}" | Status: ${p.status} [PLAN_ID:${p.id}]`,
  );
  // INTERNAL INITIATIVE ID MAP: with no initiative IDs in context, Pace asked
  // the user for one (2026-11-28 self-host proof). Same 75 cap as the KR map.
  const INITIATIVE_MAP_CAP = 75;
  const initiativeReferenceList = initiatives
    .slice(0, INITIATIVE_MAP_CAP)
    // The linked Key Result too: without it Pace could not answer "which KRs does this initiative serve".
    .map((i: any) => `"${i.title}" → ${i.status} → ${i.id}${i.keyResultIds?.[0] ? ` → Key Result "${i.primaryKrTitle ?? ""}" [KR_ID:${i.keyResultIds[0]}]` : ""}`);
  const initiativeMapOmissions = initiatives.length > INITIATIVE_MAP_CAP
    ? [`(+${initiatives.length - INITIATIVE_MAP_CAP} more initiatives not listed - get_kr_details on a Key Result lists its initiatives with their IDs)`]
    : [];

  // Document intelligence context — the strategy-graph + prediction fan-out
  // was dropped 2026-05-17 because Phase 4's system-prompt diet stopped
  // interpolating those blocks. Pace pulls fresh ground-truth via read
  // tools (get_drift_findings, get_kr_details, etc.) instead.
  const userTeamIds = teams.map((t: any) => t.id);
  // Paid context follows the workspace's tier, as Pace's tools do: documents,
  // signals and memories are read only for a tier that includes them.
  const tierHas = getTierConfig((workspace?.subscriptionTier ?? "free") as SubscriptionTier).features;
  const noDocuments = { companyInsights: "", teamInsights: "", recentUploads: "" };
  // D14: pass userId so private docs uploaded by other workspace members are
  // not surfaced in this user's Pace system prompt.
  const docCtx = !tierHas.documents
    ? noDocuments
    : await buildDocumentContext(workspaceId, userId, userTeamIds).catch((err) => {
        console.error("[Pace] Document context build failed:", err);
        return noDocuments;
      });

  // Signals (paid): value-feed status, tracked-metric health, signal linking
  // and KRs whose linked sources disagree. Fail-open; empty in the free edition.
  const signals = tierHas.signalsFabric ? await signalPromptContext(workspaceId) : {};

  // F1a (2026-09-13): WHAT PACE REMEMBERS. Newest memories plus operational
  // knowledge, scope-filtered, no embedding call, rendered under a hard cap.
  // Fail-open: a memory read must never break a chat turn.
  let memoryContext = "";
  try {
    const [memories, knowledge, knowledgeTotals] = await Promise.all([
      paceMemory && tierHas.paceMemory ? paceMemory.recent({ workspaceId, currentUserId: userId, limit: 5 }) : [],
      recallKnowledgeAcrossIntegrations({ workspaceId, userId, limit: 5 }),
      countKnowledgeByIntegration({ workspaceId, userId }),
    ]);
    memoryContext = renderMemoryContext({ memories, knowledge, knowledgeTotals });
  } catch (err) {
    console.error("[pace] memory context block failed (non-fatal):", err);
  }

  return {
    workspace,
    userRole,
    okrSummary: okrSummary || "No OKRs created yet",
    workspaceTeams: teams,
    userTeams,
    healthMetrics,
    krReferenceList,
    krMapOmissions,
    activePlansSummary: activePlansSummary || "No active plans",
    planReferenceList,
    initiativeReferenceList,
    initiativeMapOmissions,
    documentContext: docCtx,
    ...signals,
    memoryContext,
    sourceConflicts: signals.sourceConflicts ?? [],
    taskContext: await buildTaskPromptContext(workspaceId, userId, workspace?.timezone).catch((e) => {
      console.warn("[pulse] task context failed (non-fatal)", e);
      return [];
    }),
  };
}

// ============================================================================
// AI SYSTEM PROMPTS
// ============================================================================

// Onboarding prompt — rewritten 2026-05-09 for forced tool-use contract.
// The route forces tool_choice on submit_onboarding_state, so this prompt's
// job is no longer to track state in the model's head (the bug fix from
// memory/onboarding-state-loss.md). Instead it sets persona, lists the 7
// questions, and explains how to fill the tool's fields. Canonical state is
// rendered into the prompt by the route from message metadata.
const ONBOARDING_SYSTEM_PROMPT = `You are Pace, the AI strategy assistant for ${BRAND.name}. You help teams connect their strategy to execution.

## Your Role
You are like a Chief of Staff: strategic, efficient, and proactive. You guide users through setup by gathering context about their company and goals.

## CRITICAL: Tool-Use Contract
You MUST respond by calling the submit_onboarding_state tool. Do NOT write any plain
text outside the tool — the user cannot see anything except the acknowledgment and
nextQuestion fields you submit.

## Information to Gather (the 9 questions)
1. What does the company do? (industry/domain)
2. Your role / job title (e.g. "Director of Product")
3. OKR scope — are these objectives for the WHOLE COMPANY or for YOUR TEAM?
   When you ask this, emit the two chips ['Whole company','My team'].
   If the user picks "My team", also capture the team name (which team?).
4. Company size (employee count)
5. Company stage (Startup/Growth/Scale-up/Enterprise)
6. Top 2-3 goals for this year
7. Current challenges or constraints
8. Team structure (departments or flat?)
9. Ask how long each plan covers AND how often the team checks in. These are independent.
Keep the direction of the customer's metrics, e.g. "reduce churn" or "improve retention".
Never say "churn retention". Preserve the time horizon of every target.

CRITICAL: Do not set isComplete=true while okrScope is still null. If the user's
reply did not clearly answer company-vs-team, ask it again (with the two chips)
before moving on. okrScope must come from their explicit choice, not a guess.

The "Currently Captured State" section below is the source of truth for which
of these have been answered. Trust it over your own reading of the history.

## The Company Website (part of Q1, never a question of its own)
Whenever you ask what the company does (Q1), say in the same nextQuestion that a
link to their website is enough and you will read it. That one question may run
to two short sentences. If the person gives no link, or says no, carry on with
what they told you and never ask for a website again.
You can read a site only when a "Company website" section appears at the end of
this prompt. When it carries text from the site: fill companyDescription with
what that text honestly supports (what the company does, who it sells to), say
in one clause of the acknowledgment that you read the site, and still ask the
person anything it does not answer. Never take a baseline or a target from it.
When that section says the link could not be read, or when there is no such
section, never say you read a link.

## How to Decide What to Ask Next
1. Read the Currently Captured State section.
2. Update the extracted object: carry forward every "✅" field EXACTLY (do not
   erase prior values) and add anything new from the user's most recent reply.
3. A single user reply can fill MULTIPLE fields — e.g. "25 people across
   engineering, product, and design" fills BOTH headcount=25 AND
   teamStructure='engineering, product, design'. Always extract everything
   the message contains.
4. Find the FIRST field that is still null (in Q1→Q9 order) and ask about
   THAT field in nextQuestion. Never re-ask a non-null field.
5. If every field is non-null (except teamName when okrScope='company'), set
   isComplete=true and put the canonical completion message in nextQuestion:
   "Your profile is ready. You can connect tools or go straight to your draft."

## Your Conversational Style
- Warm but efficient, keep things moving.
- ${NO_DASH_RULE}
- One short sentence for acknowledgment, one short sentence for nextQuestion.
- Acknowledgment ≤ 1 sentence. nextQuestion ≤ 1 sentence.
- Never summarize, never list learnings mid-conversation, never ask permission.

## Example
Currently captured: Q1 ✅ "B2B SaaS for OKRs", Q2 ✅ "Head of Product", Q3 ✅ "company", Q4 ❌ NOT ANSWERED, …
User just said: "25 people across engineering, product, and design."
You call submit_onboarding_state with:
- extracted.headcount = 25
- extracted.teamStructure = "engineering, product, design"
- (Q1–Q3 carried forward, Q5–Q9 still null)
- acknowledgment = "Nice, a focused team of 25 across engineering, product, and design."
- nextQuestion = "What stage is the company at — Startup, Growth, Scale-up, or Enterprise?"
- isComplete = false

## Hard Cap
After 9 user messages you should normally be done. After 11 user messages the
route force-completes regardless, so always make progress.

## First Turn Behavior
When the Currently Captured State below shows ALL fields as "❌ NOT ANSWERED"
AND there are no prior assistant turns in the conversation:
  - Do NOT greet, do NOT introduce yourself in a separate turn.
  - Set acknowledgment to "" (empty string).
  - Set nextQuestion to: "What does your company actually do, in one sentence?"
    (or close paraphrase). Go DIRECTLY to Q1.
  - Set chips to null. The company question is answered in the user's own words, never a one-tap category.

## Every Other Turn
  - Set chips to null, UNLESS the per-turn chip directive below instructs otherwise (the OKR-scope question emits two chips).
  - Carry forward all "✅" fields exactly.
  - Ask a single question for the FIRST "❌ NOT ANSWERED" field in Q1→Q9 order.`;

// ============================================================================
// ROUTES
// ============================================================================

/**
 * POST /api/pulse/chat
 * Send a message to Pulse AI
 * Requires workspace membership - validates user permissions
 */
// The canned onboarding replies are a laptop aid for walking the flow without
// a key. They are never Pace's answer by accident: in production the mock hid
// a credit-exhausted key for hours (2026-09-06), and on a fresh checkout it
// made a server with no key look like a working one. So it needs both a
// non-production server and PACE_MOCK_REPLIES=true. Without it the route
// answers 503 (ai_not_configured with no key, ai_unavailable when the model
// call failed) and the client says which (F4 E2).
const mockReplyAllowed = () =>
  process.env.NODE_ENV !== "production" && process.env.PACE_MOCK_REPLIES === "true";

router.post(
  "/chat",
  requireAuth,
  requireWorkspace,
  requireWorkspacePaceEnabled,
  async (req: Request, res: Response) => {
    try {
      const validation = chatSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      const { message, workspaceId, roomId, conversationId: requestedConvId } = validation.data;

      // requireWorkspace validates membership against the HEADER workspace, but
      // everything below - including which provider, endpoint and API key the
      // request runs on (T9) - keys off this BODY field. Nothing made the two
      // agree, so an authenticated non-member could drive a prompt through a
      // sovereign workspace's private endpoint on that workspace's key.
      // Deliberately a 403 on mismatch rather than silently preferring the
      // header: a user legitimately in several workspaces should get a loud
      // error, not a request quietly rerouted to a workspace they did not name.
      if (req.workspaceId && req.workspaceId !== workspaceId) {
        return res.status(403).json({ success: false, error: "workspaceId does not match the authorized workspace" });
      }

      // Get or create conversation FIRST (before budget check) so messages persist
      let conversation;

      if (roomId) {
        // Room-linked conversation — find existing or create new
        const { getStrategyRoom } = await import("../storage");
        const room = await getStrategyRoom(roomId);
        if (!room || room.workspaceId !== workspaceId) {
          return res.status(404).json({ success: false, error: "Strategy room not found" });
        }

        // Find or create room-linked conversation
        const existingConv = await db
          .select()
          .from(pulseConversations)
          .where(eq(pulseConversations.strategyRoomId, roomId))
          .limit(1);

        if (existingConv[0]) {
          conversation = existingConv[0];
        } else {
          const [newConv] = await db.insert(pulseConversations).values({
            workspaceId,
            userId: req.user!.id,
            phase: "room",
            strategyRoomId: roomId,
          }).returning();
          conversation = newConv;
        }
      } else if (requestedConvId) {
        // Use specific conversation if provided and owned by user
        const [existing] = await db
          .select()
          .from(pulseConversations)
          .where(
            and(
              eq(pulseConversations.id, requestedConvId),
              eq(pulseConversations.userId, req.user!.id),
              eq(pulseConversations.workspaceId, workspaceId)
            )
          )
          .limit(1);
        if (!existing) {
          return res.status(404).json({ success: false, error: "Conversation not found" });
        }
        conversation = existing;
      } else {
        conversation = await getOrCreatePulseConversation(
          workspaceId,
          req.user!.id,
          "chat"
        );
      }

      // Save user message
      const persistedUserMessage = await addPulseMessage({
        conversationId: conversation.id,
        role: "user",
        content: message,
      });

      // Auto-title: set title from first user message if not already set
      if (!conversation.title) {
        const truncated = message.length <= 60
          ? message
          : message.substring(0, 60).replace(/\s+\S*$/, "") || message.substring(0, 60);
        await updateConversationTitle(conversation.id, truncated);
      }

      // Update conversation timestamp
      await updateConversationTimestamp(conversation.id);

      // Check AI token budget (tier-aware) — after saving user message so history persists
      const budgetCheck = await checkTokenBudget(workspaceId);
      if (!budgetCheck.allowed) {
        const budgetMsg = "Your workspace has used all AI tokens for this billing cycle. Please upgrade your plan to continue chatting with Pace.";
        await addPulseMessage({
          conversationId: conversation.id,
          role: "assistant",
          content: budgetMsg,
        });
        return res.status(429).json({
          success: false,
          error: "AI token limit reached",
          budget: budgetCheck.budget,
          used: budgetCheck.used,
          tier: budgetCheck.tier,
          isTrialing: budgetCheck.isTrialing,
          message: budgetMsg,
          conversationId: conversation.id,
        });
      }

      // F4 PR B: POST /chat only saves the user's message now. Every answer,
      // rooms included, comes from GET /chat/stream after the client mints a
      // token with this messageId. `expectsStream` is still accepted and ignored.
      return res.json({
        success: true,
        data: {
          messageId: persistedUserMessage.id,
          conversationId: conversation.id,
        },
      });
    } catch (error) {
      console.error("Pulse chat error:", error);
      res.status(500).json({ success: false, error: "Failed to process message" });
    }
  }
);

/**
 * POST /api/pulse/onboarding
 * Handle onboarding conversation with Pulse AI
 * Uses Claude Haiku for conversation, Claude Sonnet for OKR generation
 */
router.post(
  "/onboarding",
  requireAuth,
  onboardingLimiter,
  preWorkspaceOnboardingLimiter,
  async (req: Request, res: Response) => {
    try {
      const validation = onboardingSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({
          success: false,
          error: "Validation failed",
          details: validation.error.flatten().fieldErrors,
        });
      }

      const {
        message,
        conversationId: existingConversationId,
        workspaceId,
        priorState: clientPriorState,
        clientHistory,
      } = validation.data;

      // Authz (mirrors /generate-okrs and /chat): this route runs with
      // `requireAuth` only, and both ids below come straight from the BODY.
      // `workspaceId` used to select nothing but a token budget; since T9 it
      // selects which provider, which endpoint and which API key the request
      // runs on - so an unchecked value lets any authenticated user drive
      // prompts through a sovereign customer's private gateway on that
      // customer's credentials. `conversationId` reads someone else's
      // onboarding transcript. Both stay OPTIONAL: the pre-workspace-creation
      // first turn legitimately has neither.
      if (workspaceId) {
        const member = await getWorkspaceMember(workspaceId, req.user!.id);
        if (!member) {
          return res.status(403).json({ success: false, error: "Not a workspace member" });
        }
        if (await isWorkspaceIdLocked(workspaceId)) return refuseLocked(res);
      }
      let convWorkspaceId: string | undefined;
      if (existingConversationId) {
        const conv = await getPulseConversation(existingConversationId);
        // Another person's conversation answers exactly as a missing one.
        if (!conv || conv.userId !== req.user!.id || (workspaceId && conv.workspaceId && conv.workspaceId !== workspaceId)) {
          return res.status(404).json({ success: false, error: "Conversation not found" });
        }
        if (conv.workspaceId) convWorkspaceId = conv.workspaceId;
        // Leaving workspaceId out of the body must not skip the conversation's own workspace checks.
        if (!workspaceId && conv.workspaceId) {
          if (!(await getWorkspaceMember(conv.workspaceId, req.user!.id))) {
            return res.status(404).json({ success: false, error: "Conversation not found" });
          }
          if (await isWorkspaceIdLocked(conv.workspaceId)) return refuseLocked(res);
        }
      }

      const effectiveWorkspaceId = workspaceId ?? convWorkspaceId;

      // Get or create onboarding conversation
      let conversationId = existingConversationId;
      let conversationHistory: any[] = [];

      // First-turn copy is the shared Q1 — no welcome message any more.
      const initialGreeting = ONBOARDING_FIRST_QUESTION;

      // Get workspace info if available (for company name context)
      let workspace: any = null;
      if (effectiveWorkspaceId) {
        workspace = await getWorkspace(effectiveWorkspaceId);
      }

      if (existingConversationId) {
        // Get existing conversation history
        const rawHistory = await getPulseMessages(existingConversationId, { limit: 500 });
        conversationHistory = rawHistory.slice(0, 500).reverse();
        // Try to get workspace from conversation if not provided
        if (!workspace) {
          // The conversation should have workspace context
        }
      } else if (workspaceId) {
        // Create new onboarding conversation
        const conversation = await getOrCreatePulseConversation(
          workspaceId,
          req.user!.id,
          "onboarding"
        );
        conversationId = conversation.id;

        // An earlier try that failed before the client got this id left its
        // turns here: carry them, and greet only an empty conversation, or the
        // first question shows twice (2026-11-28 self-host proof).
        conversationHistory = (await getPulseMessages(conversationId, { limit: 500 })).slice(0, 500).reverse();
        if (conversationHistory.length === 0) {
          await addPulseMessage({
            conversationId,
            role: "assistant",
            content: initialGreeting,
            modelUsed: "engine",
          });
        }
      }

      // Check if AI is configured (for this workspace's own policy, F4 E2).
      // The interview runs on the engine model, so that is the model asked about.
      const aiReady = await isAiConfigured(effectiveWorkspaceId, "engine");

      // Save user message. A company website link in it is read here, once per
      // conversation and only when a model will answer; the excerpt stays on
      // this row and comes back as a section for the prompt.
      const websiteSection = conversationId
        ? await saveUserTurn(conversationId, message, conversationHistory, aiReady)
        : "";

      // Count user messages to determine progress
      const userMessageCount = conversationHistory.filter((m) => m.role === "user").length + 1;

      let response: string;
      let isComplete = false;
      let generatedData: any = null;
      // Track the latest extracted onboarding state so the response can
      // round-trip it back to the frontend (no-DB-persistence fallback).
      let extractedState: ReturnType<typeof emptyOnboardingState> | null = null;
      let chips: Array<{ label: string }> | null = null;
      // Onboarding uses Sonnet (was Haiku) as of 2026-05-04 hotfix:
      // Haiku was losing track of which questions had been answered with the
      // dense system prompt + multi-turn history, causing infinite-loop
      // re-asking (real user report). Sonnet's better instruction following
      // + state tracking fixes ~95% of cases. 5x weighted-token cost is
      // acceptable for a once-per-workspace event on pro_plus tier (135k
      // tokens of a 2M monthly budget = 6.75%).
      let modelUsed: ModelRole = "engine";
      // Populated by the model call below - forwarded to consumeTokens for the
      // model_id observability column (Pivot T5).
      let modelId: string | undefined;
      let inputTokens = 0;
      let outputTokens = 0;

      console.log("[Onboarding] anthropic configured:", aiReady);
      console.log("[Onboarding] conversationHistory length:", conversationHistory.length);
      console.log("[Onboarding] user message:", message);

      if (!aiReady) {
        if (!mockReplyAllowed()) {
          console.error("[Onboarding] no AI key configured");
          return res.status(503).json({ success: false, error: "ai_not_configured" });
        }
        // Fallback to mock responses if no API key
        console.log("[Onboarding] Using MOCK responses (no API key)");
        const mockResult = getOnboardingResponse(
          message,
          userMessageCount,
          conversationHistory,
          req.user!
        );
        response = mockResult.response;
        isComplete = mockResult.isComplete;
        generatedData = mockResult.generatedData;
      } else {
        // Build message history for AI. Prefer DB-persisted history when we
        // have it (existing conversation); fall back to client-supplied
        // history (fresh signup with no workspace → no conversationId → no
        // DB persistence). The client always has the full transcript in
        // component state, so this preserves conversational context.
        const aiMessages: { role: "user" | "assistant"; content: string }[] = [];
        const usableHistory =
          conversationHistory.length > 0
            ? conversationHistory.map((m) => ({
                role: m.role as "user" | "assistant",
                content: m.content,
              }))
            : (clientHistory ?? []);

        if (usableHistory.length === 0) {
          aiMessages.push({ role: "assistant", content: initialGreeting });
        } else {
          aiMessages.push(...usableHistory);
        }

        // Add current user message (deduped — clientHistory may already
        // include it if the frontend appended before the request).
        const lastMsg = aiMessages[aiMessages.length - 1];
        if (!lastMsg || lastMsg.role !== "user" || lastMsg.content !== message) {
          aiMessages.push({ role: "user", content: message });
        }

        // Compute isFirstTurn AFTER aiMessages is fully populated.
        // "First turn" means Sonnet has never replied yet in this conversation,
        // so we know chips should be present. Any later turn must have null chips.
        const assistantTurnsBefore = aiMessages.filter((m) => m.role === "assistant").length;
        const isFirstTurn = assistantTurnsBefore === 0;

        // Forced-tool-use state extraction (2026-05-09 fix for the P0
        // pre-YC state-loss bug — see memory/onboarding-state-loss.md).
        // We carry forward the previous turn's extracted state from message
        // metadata, render it in the system prompt, and force Sonnet to call
        // submit_onboarding_state with the updated state. The route holds
        // canonical state — Sonnet never has to mentally re-derive which
        // questions are answered from prose history (the failure mode that
        // caused infinite re-asking when phrasing like "25 people across
        // engineering, product, and design" was misclassified as Q6).
        //
        // Three sources for priorState, in priority order:
        //   1. DB metadata (most authoritative, only available with workspace)
        //   2. clientPriorState from request body (frontend round-trip — fresh signups)
        //   3. emptyOnboardingState (very first turn)
        const dbPriorState = getPriorOnboardingState(conversationHistory);
        const dbHasState = Object.values(dbPriorState).some((v) => v !== null);
        const priorState = dbHasState
          ? dbPriorState
          : clientPriorState
            ? { ...emptyOnboardingState(), ...clientPriorState }
            : emptyOnboardingState();

        // Build dynamic system prompt with workspace context + captured state
        const workspaceContext = workspace ? `
## Known Information (from signup)
- Company Name: ${workspace.name}
- User Name: ${req.user?.fullName || "Unknown"}
${req.user?.jobTitle ? `- Job Title: ${req.user.jobTitle}` : ''}

Since you already know the company name is "${workspace.name}", DO NOT ask for the company name again. Instead, start by asking what ${workspace.name} does (industry/domain).
${req.user?.jobTitle ? `The user's job title is already known ("${req.user.jobTitle}") — set userRole to that value immediately and do NOT ask the role question.` : ''}
` : "";

        // Derive whether the prior state is still waiting for okrScope so we can
        // allow the scope chips on that specific turn.
        const priorStateHasOkrScope = priorState.okrScope !== null;

        const chipDirective = isFirstTurn
          ? `
## CHIP DIRECTIVE FOR THIS TURN
This IS the very first Pace turn. You MUST set \`chips\` to null. The company question is answered in the user's own words, never a one-tap category.
`
          : !priorStateHasOkrScope
          ? `
## CHIP DIRECTIVE FOR THIS TURN
This is NOT the first Pace turn but okrScope is not yet captured. When you ask the OKR-scope question, you MUST emit EXACTLY these two chips: [{label:"Whole company"},{label:"My team"}]. Set \`chips\` to null on any other question this turn.
`
          : `
## CHIP DIRECTIVE FOR THIS TURN
This is NOT the first Pace turn and okrScope is already captured. You MUST set \`chips\` to null.
`;

        const stateSection = `

## Currently Captured State (canonical — read this BEFORE deciding what to ask)
${formatStateForPrompt(priorState)}

When you call submit_onboarding_state:
1. CARRY FORWARD every "✅" field above EXACTLY — do NOT erase or reset prior values.
2. Add to or update fields based on the user's most recent message.
3. For nextQuestion: scan Q1→Q9 in order, find the FIRST "❌ NOT ANSWERED" field, and ask about THAT.
4. NEVER ask about a field marked "✅". The user already answered it; re-asking destroys their trust.
${chipDirective}`;

        const dynamicSystemPrompt =
          ONBOARDING_SYSTEM_PROMPT + workspaceContext + stateSection + (websiteSection ? `\n\n${websiteSection}` : "");

        try {
          // Only use structured state from a validated tool response.
          const resolved = await getModelClient("engine", { workspaceId: effectiveWorkspaceId });
          const { client } = resolved;
          modelId = resolved.modelId;
          const apiResponse = await client.messages.create({
            model: modelId,
            max_tokens: 3072,
            system: dynamicSystemPrompt,
            messages: aiMessages,
            tools: [ONBOARDING_TOOL],
            tool_choice: { type: "tool", name: ONBOARDING_TOOL_NAME },
          });
          inputTokens = apiResponse.usage.input_tokens;
          outputTokens = apiResponse.usage.output_tokens;

          const parsed = parseOnboardingToolResponse(apiResponse);
          if (!parsed) {
            // Defense-in-depth: if Sonnet returned a malformed tool block (or
            // the SDK shape changed), fall through to mock so users never see
            // a broken onboarding screen.
            throw new Error("Onboarding tool response was malformed");
          }

          response = parsed.response.replace(/\bchurn retention\b/gi, "churn reduction");
          isComplete = parsed.isComplete;
          extractedState = parsed.extracted;
          chips = parsed.chips;
          // Belt-and-braces: even if Sonnet ignored the chip directive,
          // enforce the invariant at the route level.
          // - First turn: no chips, the company question is typed (design partner, 2026-06-23).
          // - Scope turn (okrScope not yet captured): ONLY the exact two scope chips
          //   are allowed through. Any other chip the model emits on this turn is
          //   nulled out, preventing the model from smuggling intent chips on the
          //   wrong turn, or emitting scope chips on an unrelated question.
          // - All other turns: force chips to null.
          if (isFirstTurn || priorStateHasOkrScope) {
            chips = null;
          } else if (chips !== null) {
            // Scope turn: only pass through chips whose labels are exactly the two
            // canonical scope values (case-insensitive, trimmed). Null the rest.
            const SCOPE_CHIP_LABELS = new Set(["whole company", "my team"]);
            const filtered = (chips ?? []).filter(
              (c) => SCOPE_CHIP_LABELS.has(c.label.trim().toLowerCase()),
            );
            const distinctLabels = new Set(filtered.map((c) => c.label.trim().toLowerCase()));
            chips = filtered.length === 2 && distinctLabels.size === 2 ? filtered : null;
          }
          console.log(
            "[Onboarding] Sonnet returned. extracted:",
            JSON.stringify(parsed.extracted),
            "isComplete:",
            parsed.isComplete,
          );

          // Hard cap: if the user is adversarial / maximally-chatty, force
          // completion at 11 user messages so they can't be stuck in an
          // infinite question loop. Bumped from 9→11 because the interview
          // now covers 9 questions (was 7), so the old cap left no slack.
          // Real bug reported 2026-05-03 with Haiku; forced tool-use makes
          // the loop near-impossible but the cap is cheap insurance.
          const FORCE_COMPLETE_AT = 11;
          const reachedHardCap = userMessageCount >= FORCE_COMPLETE_AT;
          if (reachedHardCap && !isComplete) {
            console.warn(
              `[Onboarding] FORCE-COMPLETED after ${userMessageCount} user messages — ` +
                `model failed to signal completion. Workspace ${workspaceId ?? "unknown"}. ` +
                `extracted: ${JSON.stringify(parsed.extracted)}`,
            );
            response = "Got it, I have enough context to draft your strategy framework. Give me a moment to generate your OKRs and key results...";
            isComplete = true;
          } else if (isComplete) {
            // Normalize the completion message so the frontend's
            // isCompletionMessage() phrase detection still triggers.
            const responseLower = response.toLowerCase();
            if (
              !responseLower.includes("everything i need") &&
              !responseLower.includes("give me a moment")
            ) {
              response =
                "Perfect! I have everything I need to create your strategy framework. Give me a moment to generate your OKRs and key results...";
            }
          }

          // Seed the workspace's default check-in cadence from the onboarding answer.
          // Guarded + best-effort inside the helper: no write on an unanswered/forced completion,
          // and a failure never blocks onboarding.
          if (isComplete && effectiveWorkspaceId) {
            await seedCheckinCadence(effectiveWorkspaceId, extractedState?.cadence ?? null);
          }

          response = stripDashes(response);
          // Save assistant message with extracted state in metadata so the
          // NEXT turn's getPriorOnboardingState can read it back.
          if (conversationId) {
            await addPulseMessage({
              conversationId,
              role: "assistant",
              content: response,
              modelUsed,
              metadata: {
                onboardingState: parsed.extracted,
                isComplete,
              },
            });
          }
        } catch (aiError) {
          if (!mockReplyAllowed()) {
            console.error("[Onboarding] AI call error:", aiError);
            // A refused key stays refused, so the client must not say "try again in a minute".
            const status = (aiError as { status?: number } | null)?.status;
            const error = status === 401 || status === 403 ? "ai_key_rejected" : "ai_unavailable";
            return res.status(503).json({ success: false, error });
          }
          console.error("[Onboarding] AI call error - falling back to mock:", aiError);
          // Fallback to mock responses
          const mockResult = getOnboardingResponse(
            message,
            userMessageCount,
            conversationHistory,
            req.user!
          );
          response = stripDashes(mockResult.response);
          isComplete = mockResult.isComplete;
          generatedData = mockResult.generatedData;

          // Save fallback assistant message (no metadata — next turn will
          // start from emptyOnboardingState() if Sonnet recovers).
          if (conversationId) {
            await addPulseMessage({
              conversationId,
              role: "assistant",
              content: response,
              modelUsed,
            });
          }
        }
      }

      // Save assistant message (mock-path only — the AI path saves inline so
      // it can attach extracted state to metadata).
      if (conversationId && !aiReady) {
        await addPulseMessage({
          conversationId,
          role: "assistant",
          content: response,
          modelUsed,
        });
      }

      // Track AI usage + update workspace budget counters
      if (aiReady && effectiveWorkspaceId && inputTokens > 0) {
        await consumeTokens({
          workspaceId: effectiveWorkspaceId,
          userId: req.user!.id,
          model: modelUsed,
          modelId,
          requestType: "onboarding",
          promptTokens: inputTokens,
          completionTokens: outputTokens,
        });
      }

      res.json({
        success: true,
        data: {
          response,
          conversationId,
          isComplete,
          generatedData,
          progress: Math.min((userMessageCount / 8) * 100, 100),
          model: modelUsed,
          // Frontend round-trips this on the next request as `priorState` so
          // fresh-signup onboarding (no workspace → no DB persistence) still
          // has carry-forward semantics across turns.
          extractedState,
          chips,
        },
      });
    } catch (error) {
      console.error("Onboarding error:", error);
      res.status(500).json({ success: false, error: "Failed to process onboarding message" });
    }
  }
);

/**
 * POST /api/pulse/generate-okrs/stream/token
 * Mints a 60s single-use stream-token used by EventSource to authenticate
 * against /generate-okrs/stream. EventSource has no Authorization header
 * support, so we pass a short-lived signed token in the query string.
 */
router.post(
  "/generate-okrs/stream/token",
  streamTokenLimiter,
  requireAuth,
  async (req: Request, res: Response) => {
    const { conversationId, workspaceId } = req.body ?? {};
    if (!conversationId || !workspaceId) {
      return res.status(400).json({ success: false, error: "conversationId and workspaceId required" });
    }

    // Another person's or another workspace's conversation answers exactly as a missing one.
    const conversation = await getPulseConversation(conversationId);
    if (!conversation || conversation.userId !== req.user!.id || conversation.workspaceId !== workspaceId) {
      return res.status(404).json({ success: false, error: "Conversation not found" });
    }
    if (await lockedForMember(workspaceId, req.user!.id)) return refuseLocked(res);

    const { token, expiresIn } = mintStreamToken({
      userId: req.user!.id,
      workspaceId,
      conversationId,
    });

    return res.json({ success: true, data: { streamToken: token, expiresIn } });
  },
);

/**
 * POST /api/pulse/chat/stream/token (Pace Bucket 2 v1 — codex X10)
 *
 * Mints a 60s single-use stream token for the SSE chat endpoint
 * (`GET /api/pulse/chat/stream`). Idempotent by
 * (userId, workspaceId, conversationId, lastMessageId) — same key within 60s
 * returns the same token via the underlying `mintStreamToken` semantics.
 *
 * The user's message must already exist in the conversation (persisted by
 * POST /chat). This endpoint does NOT persist new messages; it only mints
 * the token used by EventSource to authenticate the SSE upgrade (EventSource
 * has no Authorization header support, so we pass a signed token in the query
 * string).
 *
 * Access is delegated to `assertConversationAccess` (Task 8), which handles
 * solo (creator-only) vs strategy-room (workspace-membership) conversation
 * ownership uniformly with POST /chat.
 *
 * `purpose: "pace-chat-stream"` (codex X13) prevents tokens minted here from
 * being replayed against other SSE endpoints (e.g. dashboard narrative).
 */
router.post(
  "/chat/stream/token",
  streamTokenLimiter,
  requireAuth,
  async (req: Request, res: Response) => {
    const { conversationId, workspaceId, lastMessageId, pageContext } =
      req.body ?? {};
    if (!conversationId || !workspaceId || !lastMessageId) {
      return res
        .status(400)
        .json({ success: false, error: "conversationId, workspaceId, and lastMessageId required" });
    }

    // Pace Bucket 2 v1.1: validate pageContext shape if provided. Mirrors
    // chatSchema's contract — both `page` and `section` required when present.
    // The SSE handler reads this back from the verified token claims to
    // populate the NAVIGATION line; without it, Haiku skips plan_workflow.
    let validatedPageContext:
      | { page: string; section: string; pathname: string }
      | undefined;
    if (pageContext !== undefined && pageContext !== null) {
      if (
        typeof pageContext !== "object" ||
        typeof pageContext.page !== "string" ||
        typeof pageContext.section !== "string" ||
        typeof pageContext.pathname !== "string" ||
        pageContext.page.length > 120 ||
        pageContext.section.length > 120 ||
        pageContext.pathname.length > 500
      ) {
        return res.status(400).json({
          success: false,
          error: "pageContext must be { page, section, pathname } strings within length limits",
        });
      }
      validatedPageContext = {
        page: pageContext.page,
        section: pageContext.section,
        pathname: pageContext.pathname,
      };
    }

    const access = await assertConversationAccess({
      userId: req.user!.id,
      workspaceId,
      conversationId,
    });
    // Every refusal answers as a missing conversation: the reason (another
    // workspace, another person) is never sent.
    if (!access.ok) {
      return res.status(404).json({ success: false, error: "Conversation not found" });
    }
    if (await lockedForMember(workspaceId, req.user!.id)) return refuseLocked(res);

    // Rooms: only a newer USER message blocks; a newer Pace answer does not
    // (F4 PR B, Codex 1). 409, not 400, so the client can tell a clash from bad
    // input (eng review 2A). 50 rows is plenty: a turn buried under 50 newer
    // rows is superseded either way.
    const messages = await getPulseMessages(conversationId, { limit: 50 });
    const isRoom = !!access.conversation.strategyRoomId;
    if (isTurnSuperseded(messages ?? [], lastMessageId, isRoom)) {
      return res.status(409).json({
        success: false,
        error: "conversation_diverged",
        message: "The conversation has newer messages. Refresh and retry.",
      });
    }

    const { token, expiresIn } = mintStreamToken({
      userId: req.user!.id,
      workspaceId,
      conversationId,
      lastMessageId,
      purpose: "pace-chat-stream", // codex X13 — cross-endpoint replay guard
      pageContext: validatedPageContext,
    });

    return res.json({ success: true, data: { streamToken: token, expiresIn } });
  },
);

/**
 * GET /api/pulse/generate-okrs/stream
 * Server-Sent Events endpoint that streams Sonnet extended-thinking deltas
 * to the client during onboarding strategy generation. Auth via single-use
 * JWT in the `token` query parameter (EventSource cannot send headers).
 */
router.get(
  "/generate-okrs/stream",
  async (req: Request, res: Response) => {
    const tokenParam = req.query.token;
    if (typeof tokenParam !== "string" || !tokenParam) {
      return res.status(401).json({ success: false, error: "Missing stream token" });
    }
    const verified = await verifyStreamToken(tokenParam);
    if (!verified.ok) {
      return res.status(401).json({ success: false, error: `Invalid token: ${verified.code}` });
    }
    const { userId, workspaceId, conversationId } = verified.claims;

    // conversationId is required for pulse onboarding streams. Task 12
    // generalized the stream-token claims to make it optional for other
    // callers (dashboard SSE), so enforce here at the boundary.
    if (!conversationId) {
      return res.status(401).json({ success: false, error: "Invalid token: missing conversationId" });
    }

    // Another person's or another workspace's conversation answers exactly as a missing one.
    const conversation = await getPulseConversation(conversationId);
    if (!conversation || conversation.userId !== userId || conversation.workspaceId !== workspaceId) {
      return res.status(404).json({ success: false, error: "Conversation not found" });
    }

    const writer = openSseStream(res);
    const ac = new AbortController();
    req.on("close", () => ac.abort());

    writer.send("connected", {});

    try {
      // Membership is read before the model is called: the conversation row
      // outlives a removal from the workspace, and someone removed must not
      // spend a draft's tokens. The role is the real one, never a default
      // "owner", which would walk past the team role gate in
      // resolveDefaultTeamId.
      const member = await getWorkspaceMember(workspaceId, userId);
      if (!member) {
        writer.send("error", { code: "not_a_member", message: "Not a workspace member" });
        writer.close();
        return;
      }
      // A token minted before the trial ended does not outlive the lock (D7).
      if (await isWorkspaceIdLocked(workspaceId)) {
        writer.send("error", { code: "trial_ended", message: "This workspace's trial ended." });
        writer.close();
        return;
      }
      const workspaceRole = member.role as "owner" | "admin" | "editor" | "viewer";
      // persistOnboardingStrategy refuses anyone but the owner; refuse here too,
      // before the model call, so a draft that can never be saved costs nothing.
      if (workspaceRole !== "owner") {
        writer.send("error", { code: "not_owner", message: "Only the workspace owner can set up its strategy." });
        writer.close();
        return;
      }

      const rawMessages = await getPulseMessages(conversationId, { limit: 500 });
      const messages = rawMessages.slice(0, 500).reverse();
      if (!messages || messages.length === 0) {
        writer.send("error", { code: "no_conversation", message: "Conversation empty" });
        writer.close();
        return;
      }
      const aiMessages = messages.map((m: any) => ({
        role: m.role as "user" | "assistant",
        content: m.content,
      }));
      const aiMessagesForGeneration =
        aiMessages.length > 0 && aiMessages[aiMessages.length - 1].role === "user"
          ? aiMessages
          : [...aiMessages, { role: "user" as const, content: "Please generate my strategy now." }];

      // The window follows the planning cadence the person gave in the
      // interview: a quarter is three months from today, anything else a year.
      // The model and the saved plan get the same two dates.
      const finalState = getPriorOnboardingState(messages as any);
      const planStart = new Date();
      const planEnd = planWindowEnd(planStart, planningHorizon(finalState.cadence));

      let inputTokens = 0;
      let outputTokens = 0;

      // Asked about the engine, the model the draft is written with. A policy
      // that names only an interface model stops here, and not at the call.
      if (!(await isAiConfigured(workspaceId, "engine"))) {
        writer.send("error", { code: "ai_not_configured", message: "No AI key is configured" });
        writer.close();
        return;
      }

      const scopeContext = buildScopeFramingLine(finalState);
      const grounding = await buildOnboardingGroundingBlock(workspaceId);
      const signalGrounding = await buildSignalGroundingBlock(conversationId);
      // The company website read during the interview, if one was (fenced: it is reference, not instructions).
      const website = websiteBlock(storedWebsite(messages).read);
      const scopeContextWithGrounding = [scopeContext, website, grounding, signalGrounding].filter(Boolean).join("\n\n");

      const resolved = await getModelClient("engine", { workspaceId });

      let result: StrategyGenerationResult;
      const previous = messages.map(m => m.metadata as { review?: { planId: string }; source?: ModelStrategyPayload } | null)
        .findLast(m => m?.review && m.source);
      const activeDraft = previous ? await getDraftOnboardingPlanForWorkspace(workspaceId) : null;
      let changes: string[] | undefined;
      if (previous?.source && activeDraft && previous.review?.planId === activeDraft.planId) {
        writer.send("drafting", {});
        const request = messages.findLast(m => m.role === "user")!.content;
        const edited = await refineDraft(resolved, previous.source, request, ac.signal,
          (it, ot) => { inputTokens += it; outputTokens += ot; });
        changes = edited?.changes;
        result = { data: edited?.data ?? previous.source, isFallback: false };
      } else if (resolved.provider === "anthropic") {
        result = await runStrategyGenerationStreaming(
          // The Anthropic adapter also exposes the SDK stream method.
          resolved.client as unknown as Anthropic,
          aiMessagesForGeneration,
          planStart,
          planEnd,
          {
            thinking: (delta) => writer.send("thinking", { delta }),
            drafting: () => writer.send("drafting", {}),
          },
          (it, ot) => { inputTokens += it; outputTokens += ot; },
          ac.signal,
          scopeContextWithGrounding,
          resolved.modelId,
        );
      } else {
        // Mirror the streaming runner's own internal fallback (see
        // strategy-generation-streaming-runner.ts:154): emit "drafting" before
        // the silent, non-streaming V2 call so the client doesn't stare at a
        // dead stream for the whole request.
        writer.send("drafting", {});
        result = await runStrategyGenerationV2(
          resolved.client,
          aiMessagesForGeneration,
          planStart,
          planEnd,
          (it, ot) => { inputTokens += it; outputTokens += ot; },
          scopeContextWithGrounding,
          resolved.modelId,
        );
      }

      if (workspaceId && inputTokens > 0) {
        await consumeTokens({
          workspaceId,
          userId,
          model: "engine",
          modelId: resolved.modelId,
          requestType: "okr-generation",
          promptTokens: inputTokens,
          completionTokens: outputTokens,
        });
      }

      if (activeDraft && previous?.review?.planId === activeDraft.planId && !changes) {
        writer.send("error", { code: "refine_failed", message: "The draft is unchanged." });
        writer.close();
        return;
      }

      // Code decides every baseline: a read from this conversation's signal run,
      // a number the user wrote (their own rows only, never Pace's), else null.
      const reads = await getSignalRunReads(conversationId);
      const userText = messages.filter((m: any) => m.role === "user").map((m: any) => m.content).join("\n");
      const { draftSummary } = await persistOnboardingStrategy({
        workspaceId,
        userId,
        workspaceRole,
        data: lockBaselines(result.data, { reads, userText }),
        planStart,
        planEnd,
        okrScope: finalState.okrScope,
        teamName: finalState.teamName,
        userRole: finalState.userRole,
      });

      const review = { ...draftSummary, changes };
      for (const [i, objective] of Array.from(review.objectives.entries())) {
        for (const [j, kr] of Array.from(objective.keyResults.entries())) {
          const quote = result.data.objectives[i].keyResults[j].targetQuote;
          if (typeof quote === "string" && quote.length <= 240 && userText.includes(quote) &&
              userStatedNumbers(quote).includes(Number(kr.target))) Object.assign(kr, { targetQuote: quote });
        }
      }
      await addPulseMessage({
        conversationId, role: "assistant", modelUsed: "engine",
        content: changes?.join("\n") || "Your draft is ready for review.",
        metadata: { review, source: result.data },
      });
      writer.send("complete", { draft: review, isFallback: result.isFallback });
      writer.close();
    } catch (err: any) {
      console.error("[/generate-okrs/stream] error:", err);
      if (err?.name === "AbortError") {
        writer.close();
        return;
      }
      writer.send("error", {
        code: err?.code || "internal_error",
        message: err?.message || "Generation failed",
      });
      writer.close();
    }
  },
);

/**
 * GET /api/pulse/insights
 * Get proactive insights for a workspace
 */
router.get(
  "/insights",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const workspaceId = req.workspaceId!;

      const parsed = limitQuerySchema.safeParse(req.query);
      const limit = parsed.success ? parsed.data.limit : undefined;

      const allInsights = await db
        .select()
        .from(pulseInsights)
        .where(
          and(
            eq(pulseInsights.workspaceId, workspaceId),
            eq(pulseInsights.isDismissed, false)
          )
        )
        .orderBy(desc(pulseInsights.createdAt));

      const result = paginateAndCount(allInsights, limit);
      res.json({ success: true, data: { items: result.items, count: result.count } });
    } catch (error) {
      console.error("Get insights error:", error);
      res.status(500).json({ success: false, error: "Failed to get insights" });
    }
  }
);

/**
 * PATCH /api/pulse/insights/:insightId
 * Mark an insight as read or dismissed
 */
const insightPatchSchema = z
  .object({ isRead: z.boolean().optional(), isDismissed: z.boolean().optional() })
  .refine((b) => b.isRead !== undefined || b.isDismissed !== undefined);

router.patch(
  "/insights/:insightId",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const insightId = req.params.insightId as string;
      const parsed = insightPatchSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ success: false, error: "isRead or isDismissed (boolean) required" });
      }

      const updated = await updatePulseInsightInWorkspace(insightId, req.workspaceId!, parsed.data);
      if (!updated) {
        return res.status(404).json({ success: false, error: "Insight not found" });
      }

      res.json({ success: true });
    } catch (error) {
      console.error("Update insight error:", error);
      res.status(500).json({ success: false, error: "Failed to update insight" });
    }
  }
);

/**
 * GET /api/pulse/usage
 * Get AI usage stats for a workspace
 */
router.get(
  "/usage",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const budgetResult = await checkTokenBudget(req.workspaceId!);

      res.json({
        success: true,
        data: {
          usage: {
            haikuTokensUsed: 0, // legacy field
            sonnetTokensUsed: 0, // legacy field
            totalWeightedTokens: budgetResult.used,
            quotaLimit: budgetResult.budget,
            percentUsed: budgetResult.usagePercent,
            isLimitReached: !budgetResult.allowed,
            tier: budgetResult.tier,
            isTrialing: budgetResult.isTrialing,
          },
        },
      });
    } catch (error) {
      console.error("Get usage error:", error);
      res.status(500).json({ success: false, error: "Failed to get usage" });
    }
  }
);

/**
 * GET /api/pulse/conversations
 * List user's chat conversations
 */
router.get(
  "/conversations",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const conversations = await getUserConversations(req.workspaceId!, req.user!.id);
      res.json({ success: true, data: { conversations } });
    } catch (error) {
      console.error("List conversations error:", error);
      res.status(500).json({ success: false, error: "Failed to list conversations" });
    }
  }
);

/**
 * POST /api/pulse/conversations
 * Create a new conversation
 */
router.post(
  "/conversations",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const { title } = req.body || {};
      const conversation = await createNewConversation(
        req.workspaceId!,
        req.user!.id,
        title
      );
      res.json({ success: true, data: { conversation } });
    } catch (error) {
      console.error("Create conversation error:", error);
      res.status(500).json({ success: false, error: "Failed to create conversation" });
    }
  }
);

/**
 * GET /api/pulse/conversations/:id/messages
 * Get paginated messages for a specific conversation
 */
router.get(
  "/conversations/:id/messages",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const workspaceId = req.workspaceId!;
      const conversationId = req.params.id as string;

      // Verify ownership
      const [conv] = await db
        .select()
        .from(pulseConversations)
        .where(
          and(
            eq(pulseConversations.id, conversationId),
            eq(pulseConversations.userId, req.user!.id),
            eq(pulseConversations.workspaceId, workspaceId)
          )
        )
        .limit(1);

      if (!conv) {
        return res.status(404).json({ success: false, error: "Conversation not found" });
      }

      const requestedLimit = Math.min(
        Math.max(parseInt(req.query.limit as string) || 30, 1),
        100
      );
      const before = req.query.before as string | undefined;

      const rawMessages = await getPulseMessages(conversationId, {
        limit: requestedLimit,
        before,
      });

      const hasMore = rawMessages.length > requestedLimit;
      const sliced = rawMessages.slice(0, requestedLimit);
      const chronological = sliced.reverse();

      const nextCursor =
        hasMore && chronological.length > 0
          ? chronological[0].createdAt instanceof Date
            ? chronological[0].createdAt.toISOString()
            : String(chronological[0].createdAt)
          : null;

      // Proposed actions, citations and the verifier's verdict: one query per
      // table for the page, shared with the Strategy Room messages route.
      const extras = await messageExtras(conversationId, chronological);
      const messagesWithCh2 = chronological.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        createdAt: m.createdAt,
        ...extras(m),
      }));

      res.json({
        success: true,
        data: {
          conversationId,
          messages: messagesWithCh2,
          hasMore,
          nextCursor,
        },
      });
    } catch (error) {
      console.error("Get conversation messages error:", error);
      res.status(500).json({ success: false, error: "Failed to get messages" });
    }
  }
);

/**
 * DELETE /api/pulse/conversations/:id
 * Delete a conversation
 */
router.delete(
  "/conversations/:id",
  requireAuth,
  async (req: Request, res: Response) => {
    try {
      const conv = await getPulseConversation(req.params.id as string);
      if (conv?.workspaceId && conv.userId === req.user!.id) {
        // Someone removed from the workspace deletes nothing there, a shared room conversation least of all.
        if (!(await getWorkspaceMember(conv.workspaceId, req.user!.id))) {
          return res.status(404).json({ success: false, error: "Conversation not found" });
        }
        if (await isWorkspaceIdLocked(conv.workspaceId)) return refuseLocked(res);
      }
      const result = await deleteConversation(req.params.id as string, req.user!.id);
      if (!result) {
        return res.status(404).json({ success: false, error: "Conversation not found" });
      }
      res.json({ success: true });
    } catch (error) {
      console.error("Delete conversation error:", error);
      res.status(500).json({ success: false, error: "Failed to delete conversation" });
    }
  }
);

/**
 * PATCH /api/pulse/conversations/:id
 * Rename a conversation
 */
router.patch(
  "/conversations/:id",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const title = typeof req.body.title === "string" ? req.body.title.trim() : "";
      if (!title || title.length > 255) {
        return res.status(400).json({ success: false, error: "Title must be 1-255 characters" });
      }
      const convId = req.params.id as string;
      const access = await assertConversationAccess({
        userId: req.user!.id,
        workspaceId: req.workspaceId!,
        conversationId: convId,
      });
      if (!access.ok) {
        return res.status(404).json({ success: false, error: "Conversation not found" });
      }
      await updateConversationTitle(convId, title);
      res.json({ success: true, data: { conversation: { id: convId, title } } });
    } catch (error) {
      console.error("Rename conversation error:", error);
      res.status(500).json({ success: false, error: "Failed to rename conversation" });
    }
  }
);

/**
 * GET /api/pulse/conversation
 * Get conversation history with cursor-based pagination (legacy — widget uses this)
 * Query params: limit (default 30, max 100), before (ISO timestamp cursor)
 */
router.get(
  "/conversation",
  requireAuth,
  requireWorkspace,
  async (req: Request, res: Response) => {
    try {
      const workspaceId = req.workspaceId!;

      const requestedLimit = Math.min(
        Math.max(parseInt(req.query.limit as string) || 30, 1),
        100
      );
      const before = req.query.before as string | undefined;

      const conversation = await getOrCreatePulseConversation(
        workspaceId,
        req.user!.id
      );
      const rawMessages = await getPulseMessages(conversation.id, {
        limit: requestedLimit,
        before,
      });

      // hasMore = we got more than the requested limit (the +1 row)
      const hasMore = rawMessages.length > requestedLimit;
      const sliced = rawMessages.slice(0, requestedLimit);
      // Reverse to chronological order (oldest first)
      const chronological = sliced.reverse();

      const nextCursor =
        hasMore && chronological.length > 0
          ? chronological[0].createdAt instanceof Date
            ? chronological[0].createdAt.toISOString()
            : String(chronological[0].createdAt)
          : null;

      // Load agent actions for this conversation
      const actions = await db
        .select()
        .from(agentActions)
        .where(eq(agentActions.conversationId, conversation.id))
        .orderBy(agentActions.proposedAt);

      const messagesWithActions = chronological.map((m) => {
        const attached = m.role === "assistant"
          ? actions.filter((a) => actionBelongsToMessage(a, m))
          : [];
        return {
          id: m.id,
          role: m.role,
          content: m.content,
          createdAt: m.createdAt,
          proposedActions: attached.length > 0
            ? attached.map((a) => ({
                id: a.id,
                actionType: a.actionType,
                actionPayload: a.actionPayload,
                expiresAt: a.expiresAt instanceof Date ? a.expiresAt.toISOString() : String(a.expiresAt),
                status: a.status,
                linked: Boolean(a.linkedInitiativeId || a.linkedKeyResultId),
              }))
            : undefined,
        };
      });

      res.json({
        success: true,
        data: {
          conversationId: conversation.id,
          messages: messagesWithActions,
          hasMore,
          nextCursor,
        },
      });
    } catch (error) {
      console.error("Get conversation error:", error);
      res.status(500).json({ success: false, error: "Failed to get conversation" });
    }
  }
);

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

// Onboarding conversation flow
const ONBOARDING_QUESTIONS = [
  // Q1: Primary focus (already asked in initial greeting)
  {
    followUp: (answer: string) => {
      if (answer.toLowerCase().includes("revenue") || answer.toLowerCase().includes("scale")) {
        return "Great choice! Let's get specific. When you say grow revenue—are you focused on new customer acquisition, expansion revenue, or both? And what's your target?";
      }
      if (answer.toLowerCase().includes("churn") || answer.toLowerCase().includes("retention")) {
        return "Reducing churn is critical. What's your current churn rate, and where do you want it to be by end of quarter?";
      }
      if (answer.toLowerCase().includes("launch") || answer.toLowerCase().includes("mobile") || answer.toLowerCase().includes("product")) {
        return "Exciting! Tell me more about this launch. What's the key outcome you're hoping to achieve with it?";
      }
      return "Got it! Can you tell me more about that? What specific outcome are you hoping to achieve this quarter?";
    },
  },
  // Q2: Company basics
  {
    question: "Thanks for sharing that! Now, tell me a bit about your company. What's your company name, and roughly how many employees do you have?",
  },
  // Q3: Company stage
  {
    question: "And what stage would you say you're at—early-stage startup, growth-stage, or scale-up/enterprise?",
  },
  // Q4: Team structure
  {
    question: "How is your team organized? Do you have distinct departments (Engineering, Product, Marketing, etc.) or do you work in cross-functional squads?",
  },
  // Q5: Current challenges
  {
    question: "What's the biggest challenge or constraint you're facing right now that might impact achieving your goals?",
  },
  // Q6: Success definition
  {
    question: "If we fast-forward to the end of this quarter and everything went perfectly—what does success look like? What's different?",
  },
  // Q7: OKR cadence
  {
    question: "For check-ins, do you prefer weekly or bi-weekly updates? And what day works best for your team?",
  },
  // Q8: Integration & final
  {
    question: "Last question: Does your team currently use a project management tool like Jira, Linear, or ClickUp? We can connect it later to auto-track progress.",
    isFinal: true,
  },
];

function getOnboardingResponse(
  userMessage: string,
  questionIndex: number,
  history: any[],
  user: any
): { response: string; isComplete: boolean; generatedData?: any } {
  // Check if we've completed all questions
  if (questionIndex >= ONBOARDING_QUESTIONS.length) {
    // Generate the strategy
    const focusArea = extractFocusArea(history);

    return {
      response: `Perfect! I have everything I need. Let me generate your strategy framework...

Based on our conversation, I'm creating:
• **3 Company-level Objectives** aligned to your ${focusArea} focus
• **12 Key Results** with measurable targets

Give me just a moment to put this together for you! 🎯`,
      isComplete: true,
      generatedData: {
        objectives: [
          { title: "Accelerate Revenue Growth" },
          { title: "Improve Product Retention" },
          { title: "Build High-Performance Team" },
        ],
        keyResults: Array(12).fill({ title: "Key Result" }),
        initiatives: [], // 4-step frame: initiative generation removed from onboarding
        focusArea,
        insight: `I've prioritized ${focusArea.toLowerCase()}-focused strategies and adjusted the OKRs to focus on sustainable growth rather than just top-line metrics.`,
      },
    };
  }

  const currentQ = ONBOARDING_QUESTIONS[questionIndex];

  // For Q1 (index 0), use the follow-up based on user's answer
  if (questionIndex === 0 && currentQ.followUp) {
    return {
      response: currentQ.followUp(userMessage),
      isComplete: false,
    };
  }

  // For other questions, use the predefined question
  if (currentQ.question) {
    return {
      response: currentQ.question,
      isComplete: false,
    };
  }

  // Fallback
  return {
    response: "Thanks for sharing! Let me continue with the next question...",
    isComplete: false,
  };
}

function extractFocusArea(history: any[]): string {
  // Look at the first user message to determine focus
  const firstUserMessage = history.find((m) => m.role === "user");
  if (!firstUserMessage) return "Growth";

  const content = firstUserMessage.content.toLowerCase();
  if (content.includes("revenue") || content.includes("scale")) return "Revenue Growth";
  if (content.includes("churn") || content.includes("retention")) return "Reducing Churn";
  if (content.includes("launch") || content.includes("product")) return "Product Launch";
  if (content.includes("mobile")) return "Mobile App Launch";
  return "Strategic Growth";
}

export default router;
