// server/lib/onboarding/signal-grounding.ts
// Server-side OKR-generation grounding from the persisted cold-start signals.
// Mirrors buildOnboardingGroundingBlock: flag-gated + fail-open (an enrichment
// exception must NEVER cascade into the Anthropic generation call — PR #90).
import { getOnboardingSignalRun } from "../../storage";
import { isSignalEngineEnabled } from "./signal-engine-flag";
import type { MetricRead, OnboardingSignalRun } from "@shared/onboarding-signals";

// signal-engine.ts SOURCE_LABELS, for the tools that return a number. Not
// imported: loading the engine pulls its whole read graph into pulse.ts tests.
const TOOL_LABELS: Record<string, string> = { posthog: "PostHog" };
const toolLabel = (tool: string) => TOOL_LABELS[tool] ?? tool.charAt(0).toUpperCase() + tool.slice(1);

/** A settled run's reads. A running or missing run has none: no baseline yet. */
function settledReads(run: OnboardingSignalRun | null): MetricRead[] {
  return run && run.status !== "running" ? run.metricReads ?? [] : [];
}

/** The numbers the conversation's signal run read, for the draft's baselines.
 *  [] when the flag is off, the run is missing or running, or on any error. */
export async function getSignalRunReads(conversationId: string): Promise<MetricRead[]> {
  if (!isSignalEngineEnabled()) return [];
  try {
    return settledReads(await getOnboardingSignalRun(conversationId));
  } catch (err) {
    console.warn("[generate-okrs] signal reads failed (fail-open):", err);
    return [];
  }
}

/** Build the "## Signals Pace detected" grounding block for a conversation, plus the
 *  "## Numbers read from connected tools" block when the run read any, or "" when
 *  the flag is off / no run / nothing to say / any error. Card `prose` already
 *  carries the locked (code-computed) numbers: we pass them through verbatim. */
export async function buildSignalGroundingBlock(conversationId: string): Promise<string> {
  if (!isSignalEngineEnabled()) return "";
  try {
    const run = await getOnboardingSignalRun(conversationId);
    const blocks: string[] = [];
    if (run?.cards?.length) {
      const lines = run.cards.map((c) => `- [${c.type}] ${c.sourceLabel}: ${c.prose}`);
      blocks.push(`## Signals Pace detected\n${lines.join("\n")}\n\nShape objectives and key results to address these where relevant; do not invent metrics beyond these.`);
    }
    const reads = settledReads(run);
    if (reads.length) {
      const lines = reads.map(
        (r) =>
          `- readKey ${r.metricKey}: ${r.label} = ${r.value} (${toolLabel(r.tool)}, read ${r.readAt.slice(0, 16).replace("T", " ")} UTC)`,
      );
      blocks.push(`## Numbers read from connected tools\n${lines.join("\n")}\n\nWhen a Key Result measures exactly one of these, set its readKey. The server fills the baseline from the read.`);
    }
    return blocks.join("\n\n");
  } catch (err) {
    console.warn("[generate-okrs] signal grounding failed (fail-open):", err);
    return "";
  }
}
