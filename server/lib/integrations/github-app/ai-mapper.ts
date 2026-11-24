/**
 * AI commit mapper.
 *
 * For each unmapped commit/PR (where entityType ∈ {github_commit, github_pr})
 * we ask Haiku to guess which initiative it belongs to. Result becomes a row
 * in initiative_github_mappings with status='proposed'. Users review them in
 * the Pace Suggestions inbox and accept/reject.
 *
 * Per doc Open Question #3: we use PR titles + commit messages only — NOT PR
 * bodies. PR bodies are noisy and the marginal accuracy gain doesn't justify
 * the token cost at v0.
 */

import { db } from "../../../db";
import {
  strategyEvents,
  initiatives,
  initiativeGithubMappings,
} from "@shared/schema";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { consumeTokens } from "../../billing/token-tracker";
import { stripFence } from "../../ai/strip-fence";
import { checkTokenBudget } from "../../billing/token-tracker";
import { isTierFeatureEnabled, type SubscriptionTier } from "../../billing/tier-config";
import { workspaces } from "@shared/schema";
import { getGithubInstallationByWorkspace, createMapping, listActiveMappingsForWorkspace } from "../../../storage";
import { getModelClient } from "../../ai/provider";

const BATCH_SIZE = 25;
const MAX_BATCHES_PER_RUN = 8;
const LOOKBACK_DAYS = 14;
const MIN_BUDGET_REMAINING_PCT = 10;

interface UnmappedEvent {
  eventId: string;
  type: "commit" | "pr";
  repo: string;
  branch: string | null;
  title: string;
  sha?: string;
}

interface ProposedMapping {
  initiativeId: string;
  repoFullName: string;
  branchPattern: string | null;
  confidence: number;
  sampleEvidence: Array<{ eventId: string; title: string }>;
}

/**
 * Find unmapped commit/PR events in the last LOOKBACK_DAYS for the workspace
 * and generate proposed mappings for them. Idempotent — proposals already in
 * the table are not duplicated.
 */
export async function proposeMappingsForUnmappedCommits(workspaceId: string): Promise<{
  scanned: number;
  proposed: number;
  reason?: string;
}> {
  // Tier check
  const [workspace] = await db
    .select({ subscriptionTier: workspaces.subscriptionTier })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  if (!workspace) return { scanned: 0, proposed: 0, reason: "workspace not found" };

  const tier = (workspace.subscriptionTier || "free") as SubscriptionTier;
  if (!isTierFeatureEnabled(tier, "aiCommitMapping")) {
    return { scanned: 0, proposed: 0, reason: "feature not enabled for tier" };
  }

  // Budget guard
  const budget = await checkTokenBudget(workspaceId);
  const totalLimit = budget.budget + budget.overageCap;
  const remainingPct = totalLimit > 0 ? (budget.remaining / totalLimit) * 100 : 0;
  // T6 6A: own-key workspaces are metered, never throttled, on our budget.
  if (budget.meterMode === "enforce" && remainingPct < MIN_BUDGET_REMAINING_PCT) {
    return { scanned: 0, proposed: 0, reason: `budget at ${remainingPct.toFixed(1)}%` };
  }

  const installation = await getGithubInstallationByWorkspace(workspaceId);
  if (!installation) return { scanned: 0, proposed: 0, reason: "no installation" };

  // Pull active initiatives — these are the candidate targets
  const activeInits = await db
    .select({ id: initiatives.id, title: initiatives.title })
    .from(initiatives)
    .where(
      and(
        eq(initiatives.workspaceId, workspaceId),
        sql`${initiatives.status} IN ('not_started', 'in_progress', 'blocked')`
      )
    );
  if (activeInits.length === 0) return { scanned: 0, proposed: 0, reason: "no active initiatives" };

  // Find unmapped commit + PR events in lookback window
  const since = new Date(Date.now() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
  const unmappedRows = await db
    .select({
      id: strategyEvents.id,
      eventType: strategyEvents.eventType,
      payload: strategyEvents.payload,
    })
    .from(strategyEvents)
    .where(
      and(
        eq(strategyEvents.workspaceId, workspaceId),
        inArray(strategyEvents.entityType, ["github_commit", "github_pr"]),
        gte(strategyEvents.createdAt, since)
      )
    )
    .limit(BATCH_SIZE * MAX_BATCHES_PER_RUN);

  if (unmappedRows.length === 0) {
    return { scanned: 0, proposed: 0, reason: "no unmapped events" };
  }

  // Existing active+proposed mappings (don't duplicate proposals for the same key)
  const existingMappings = await listActiveMappingsForWorkspace(workspaceId);
  const proposedMappings = await db
    .select({
      initiativeId: initiativeGithubMappings.initiativeId,
      repoFullName: initiativeGithubMappings.repoFullName,
      branchPattern: initiativeGithubMappings.branchPattern,
    })
    .from(initiativeGithubMappings)
    .where(
      and(
        eq(initiativeGithubMappings.workspaceId, workspaceId),
        eq(initiativeGithubMappings.status, "proposed")
      )
    );
  const seenKeys = new Set<string>();
  for (const m of [...existingMappings, ...proposedMappings]) {
    seenKeys.add(`${m.initiativeId}|${m.repoFullName}|${m.branchPattern ?? "*"}`);
  }

  let totalProposed = 0;
  let totalScanned = 0;

  // Convert raw events into a normalized form for the prompt
  const normalized: UnmappedEvent[] = unmappedRows.map((row) => {
    const p = (row.payload as Record<string, unknown>) || {};
    const isCommit = row.eventType === "commit_pushed";
    return {
      eventId: row.id,
      type: isCommit ? "commit" : "pr",
      repo: String(p.repo || "unknown"),
      branch: (p.branch as string) || (p.headBranch as string) || null,
      title: String(p.message || p.title || "(no title)").slice(0, 240),
      sha: p.sha as string | undefined,
    };
  });

  const { client: anthropic, modelId } = await getModelClient("interface", { workspaceId });

  for (let i = 0; i < normalized.length; i += BATCH_SIZE) {
    const batch = normalized.slice(i, i + BATCH_SIZE);
    if (batch.length === 0) break;
    totalScanned += batch.length;

    const prompt = buildPrompt(activeInits, batch);

    try {
      const response = await anthropic.messages.create({
        model: modelId,
        max_tokens: 1024,
        system:
          "You map GitHub commits and PR titles to the strategic initiative they belong to. Only return matches when the connection is clear from the title or branch name. When in doubt, leave it unmapped — false positives are worse than missed matches.",
        messages: [{ role: "user", content: prompt }],
      });

      const text = response.content
        .filter((b) => b.type === "text")
        .map((b) => (b as { text: string }).text)
        .join("");

      const proposals = parseProposals(text, batch, activeInits);

      // Account tokens
      consumeTokens({
        workspaceId,
        userId: installation.installedByUserId || "system",
        model: "interface",
        modelId,
        requestType: "github_ai_mapping",
        promptTokens: response.usage.input_tokens,
        completionTokens: response.usage.output_tokens,
      }).catch((err) => console.error("[ai-mapper] consumeTokens failed:", err));

      // Persist proposals (de-duped by key)
      for (const proposal of proposals) {
        const key = `${proposal.initiativeId}|${proposal.repoFullName}|${proposal.branchPattern ?? "*"}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);

        await createMapping({
          initiativeId: proposal.initiativeId,
          workspaceId,
          installationId: installation.installationId,
          repoFullName: proposal.repoFullName,
          branchPattern: proposal.branchPattern,
          mappingSource: "ai_inferred",
          status: "proposed",
          confidence: proposal.confidence,
          sampleEvidence: proposal.sampleEvidence,
        });
        totalProposed++;
      }
    } catch (err) {
      console.error("[ai-mapper] batch failed:", err);
    }
  }

  return { scanned: totalScanned, proposed: totalProposed };
}

function buildPrompt(
  initiatives: Array<{ id: string; title: string }>,
  batch: UnmappedEvent[]
): string {
  const initLines = initiatives.map((i) => `- [${i.id}] ${i.title}`).join("\n");
  const eventLines = batch
    .map((e, idx) => `${idx + 1}. eventId="${e.eventId}" repo="${e.repo}" branch="${e.branch ?? "*"}" :: ${e.title}`)
    .join("\n");

  return `## Active Initiatives
${initLines}

## Unmapped commits/PRs to classify
${eventLines}

## Task
Return a JSON array of proposed mappings. Each item maps ONE event to ONE initiative when there is a clear connection. Skip events that don't clearly map to any initiative. Schema:

[
  {
    "eventId": "<the eventId from the input>",
    "initiativeId": "<id from the active initiatives list>",
    "repoFullName": "<the repo from the event>",
    "branchPattern": "<the branch from the event, or null for any branch>",
    "confidence": <0.0 to 1.0>
  }
]

Rules:
- Only include initiative IDs from the list above. Never invent IDs.
- Skip events when no initiative is a clear match. False positives are worse than misses.
- confidence < 0.6 = skip the proposal entirely.
- Output ONLY the JSON array, no markdown fences or commentary.`;
}

function parseProposals(
  text: string,
  batch: UnmappedEvent[],
  activeInits: Array<{ id: string; title: string }>
): ProposedMapping[] {
  const cleaned = stripFence(text);

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const validInitIds = new Set(activeInits.map((i) => i.id));
  const eventByid = new Map(batch.map((e) => [e.eventId, e]));

  // Group by (initiativeId, repo, branch) so multiple events for the same target
  // become one proposal with multiple sample evidences.
  const grouped = new Map<string, ProposedMapping>();

  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const eventId = typeof obj.eventId === "string" ? obj.eventId : null;
    const initiativeId = typeof obj.initiativeId === "string" ? obj.initiativeId : null;
    const repoFullName = typeof obj.repoFullName === "string" ? obj.repoFullName : null;
    const branchPattern = typeof obj.branchPattern === "string" && obj.branchPattern !== "*"
      ? obj.branchPattern
      : null;
    const confidence = typeof obj.confidence === "number" ? obj.confidence : 0;

    if (!eventId || !initiativeId || !repoFullName) continue;
    if (!validInitIds.has(initiativeId)) continue;
    if (confidence < 0.6) continue;

    const evt = eventByid.get(eventId);
    if (!evt) continue;

    const key = `${initiativeId}|${repoFullName}|${branchPattern ?? "*"}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.sampleEvidence.push({ eventId: evt.eventId, title: evt.title });
      // Use max confidence across all events for the proposal
      if (confidence > existing.confidence) existing.confidence = confidence;
    } else {
      grouped.set(key, {
        initiativeId,
        repoFullName,
        branchPattern,
        confidence,
        sampleEvidence: [{ eventId: evt.eventId, title: evt.title }],
      });
    }
  }

  return Array.from(grouped.values());
}
