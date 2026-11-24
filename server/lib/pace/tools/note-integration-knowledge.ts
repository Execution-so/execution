// Phase 1 Integration Intelligence (2026-05-28) — Pace's write-side tool for
// workspace_integration_knowledge. Funnels through insertIntegrationKnowledge
// (single write-site, D6 invariants enforced there too).
//
// Iron rule (T5): oauth_probe is blocked at the handler level via the Zod enum.
// Only R7's refresh-explore orchestrator may write oauth_probe rows — this tool
// rejects the value before it reaches storage so even a malformed/adversarial
// model output cannot land an attributed-to-Pace probe row.

import { z } from "zod";
import type { PaceTool, ToolContext } from "./types";
import { insertIntegrationKnowledge } from "../knowledge/storage";

const inputSchema = z.object({
  integrationType: z.string().min(1).max(50),
  knowledgeKey: z.string().min(1).max(200),
  knowledgeValue: z.string().min(1),
  source: z.enum(["pace_learned", "user_taught"]), // oauth_probe blocked at type level
  scope: z.enum(["workspace", "user"]).optional().default("workspace"),
});

type Input = z.infer<typeof inputSchema>;
type Output =
  | { status: "ok"; summary: string }
  | { status: "error"; reason: string };

export const noteIntegrationKnowledgeTool: PaceTool<Input, Output> = {
  name: "note_integration_knowledge",
  description:
    "Persist a learning about a specific integration so future Pace turns can reuse it. " +
    "Use `pace_learned` when you discovered something operationally (e.g., 'Linear's list_labels " +
    "endpoint returns 500'). Use `user_taught` when the user explicitly taught you something " +
    "(e.g., 'remember that our Mobile team is called iOS Squad'). User-taught items can be " +
    "scoped to just the current user with scope='user'.",
  inputSchema: {
    type: "object",
    properties: {
      integrationType: {
        type: "string",
        description: "Integration name (e.g., 'linear', 'jira')",
      },
      knowledgeKey: {
        type: "string",
        description: "Short key for the learning (e.g., 'team_alias')",
      },
      knowledgeValue: { type: "string", description: "The learning content" },
      source: { type: "string", enum: ["pace_learned", "user_taught"] },
      scope: {
        type: "string",
        enum: ["workspace", "user"],
        description: "Default 'workspace'",
      },
    },
    required: ["integrationType", "knowledgeKey", "knowledgeValue", "source"],
  },
  parallelSafe: false, // writes DB

  async handler(rawInput: Input, ctx: ToolContext): Promise<Output> {
    const parsed = inputSchema.safeParse(rawInput);
    if (!parsed.success) {
      // Bubble the underlying raw source into the reason so the
      // "rejects oauth_probe" test regex /oauth_probe/i still matches.
      // The Zod error message alone may not include the offending enum
      // value (depending on Zod version), so we prepend it explicitly.
      const rawSource = (rawInput as { source?: unknown })?.source;
      const prefix =
        typeof rawSource === "string"
          ? `Invalid input (source=${rawSource}): `
          : "Invalid input: ";
      return { status: "error", reason: prefix + parsed.error.message };
    }
    const input = parsed.data;

    try {
      await insertIntegrationKnowledge({
        workspaceId: ctx.workspaceId,
        integrationType: input.integrationType,
        scopeKind: input.scope,
        scopeUserId: input.scope === "user" ? ctx.userId : null,
        knowledgeKey: input.knowledgeKey,
        knowledgeValue: input.knowledgeValue,
        source: input.source,
        confidence: input.source === "user_taught" ? "1.00" : "0.70",
        writtenByUserId: ctx.userId,
      });
      return {
        status: "ok",
        summary: `Noted ${input.source} for ${input.integrationType}: ${input.knowledgeKey}`,
      };
    } catch (err: any) {
      // Catches storage invariant throws (pace_learned + scope=user, etc.) AND
      // the race-condition unique-constraint throw flagged in T4 code review.
      return { status: "error", reason: err?.message ?? "Unknown error" };
    }
  },
};
