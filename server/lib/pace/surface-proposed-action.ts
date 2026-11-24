import { getAgentAction } from "../../storage";

type ProposedSentinel = { status: "proposed"; agentActionId: string; summary: string };
type UnavailableSentinel = { status: "unavailable"; summary: string };
export type ExternalToolSentinel = ProposedSentinel | UnavailableSentinel;

export function isExternalToolSentinel(out: unknown): out is ExternalToolSentinel {
  if (typeof out !== "object" || out === null) return false;
  const s = (out as any).status;
  if (s === "unavailable") return typeof (out as any).summary === "string";
  if (s === "proposed") return typeof (out as any).agentActionId === "string" && typeof (out as any).summary === "string";
  return false;
}

export async function surfaceProposedAction(
  out: ExternalToolSentinel,
  createdResults: any[],
  summaryLines: string[],
): Promise<void> {
  if (out.status === "unavailable") {
    summaryLines.push(`⚠️ ${out.summary}`);
    return;
  }
  const agentAction = await getAgentAction(out.agentActionId);
  if (agentAction) {
    createdResults.push({ proposedAction: agentAction });
  }
  summaryLines.push(`📋 **Action proposed:** ${out.summary} — approve or reject in the card below.`);
}
