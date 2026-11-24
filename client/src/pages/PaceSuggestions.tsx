/**
 * The Pull Requests page (once "Commit Mappings", still at /commit-mappings):
 * pull requests by Key Result, then AI-proposed GitHub repo→initiative
 * mappings to review. The mappings are gated server-side via the
 * aiCommitMapping feature.
 *
 * v2 parity: tokens-based chrome, EmptyState + PaceSays primitives,
 * Skeleton (not Loader2) for initial load. Mutation in-flight Loader2
 * spinners are kept inline per the v2 design rule.
 */

import { useMutation } from "@tanstack/react-query";
import { Loader2, GitCommitHorizontal, Check, X, Github } from "lucide-react";
import { CommitMappingsHeader } from "@/components/commit-mappings/CommitMappingsHeader";
import { PullRequestsByKeyResult } from "@/components/github/PullRequestsByKeyResult";
import { EmptyState } from "@/components/ui/empty-state";
import { PaceSays } from "@/components/pace/PaceSays";
import { Skeleton } from "@/components/ui/skeleton";
import { tokens } from "@/lib/design-tokens";
import { commitMappingsCopy } from "@/lib/copy/commitMappings";
import {
  useGithubInstallation,
  useGithubMappings,
  useGithubMappingMutations,
  type GithubMapping,
} from "@/hooks/use-github-app";
import { useAuth } from "@/context/AuthContext";
import { toast } from "sonner";
import { getAuthHeaders } from "@/lib/queryClient";

export default function PaceSuggestions() {
  const { currentWorkspace } = useAuth();
  const workspaceId = currentWorkspace?.id;
  const { data: installation, isLoading: isInstallationLoading } = useGithubInstallation();
  const { data, isLoading: isMappingsLoading } = useGithubMappings();
  const { accept, reject } = useGithubMappingMutations();
  const isLoading = isInstallationLoading || isMappingsLoading;
  const isInstalled = !!installation;

  const recompute = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/workspaces/${workspaceId}/github/ai-suggestions/recompute`, {
        method: "POST",
        credentials: "include",
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Failed to recompute");
      }
      return res.json();
    },
    onSuccess: (json) => {
      const result = json.data || {};
      toast.success(
        `Scanned ${result.scanned ?? 0} commits, proposed ${result.proposed ?? 0} new mappings${
          result.reason ? ` (${result.reason})` : ""
        }`
      );
    },
    onError: (err: unknown) => {
      toast.error(err instanceof Error ? err.message : "Failed to recompute");
    },
  });

  const proposed = data?.proposed ?? [];

  return (
    <>
      <div className="p-6 max-w-5xl mx-auto">
        <CommitMappingsHeader
          onRecompute={() => recompute.mutate()}
          isRecomputing={recompute.isPending}
        />

        <PullRequestsByKeyResult />

        <div className="rulehead">
          <h2>{commitMappingsCopy.mappingsHeading}</h2>
        </div>

        {/* Pace nudge - sits above the suggestion list, dismissible, full-width */}
        <div style={{ marginBottom: 16 }}>
          <PaceSays dismissible>{commitMappingsCopy.paceSays}</PaceSays>
        </div>

        {/* Loading */}
        {isLoading && (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
        )}

        {/* Empty state - branch on whether GitHub App is installed.
            Without this gate, users with an active install see a "Connect GitHub"
            CTA whenever Pace happens to have no proposed mappings, contradicting
            the Integrations page (which correctly shows "Connected"). */}
        {!isLoading && proposed.length === 0 && (
          <div
            style={{
              background: tokens.bg.surface,
              border: `1px solid ${tokens.border.default}`,
              borderRadius: 12,
              padding: 12,
            }}
          >
            {isInstalled ? (
              <EmptyState
                icon={GitCommitHorizontal}
                title={commitMappingsCopy.empty.installedNoMappings.title}
                description={commitMappingsCopy.empty.installedNoMappings.description}
              />
            ) : (
              <EmptyState
                icon={GitCommitHorizontal}
                title={commitMappingsCopy.empty.notInstalled.title}
                description={commitMappingsCopy.empty.notInstalled.description}
                primaryCTA={commitMappingsCopy.empty.notInstalled.primaryCTA}
              />
            )}
          </div>
        )}

        {/* Proposals */}
        {!isLoading && proposed.length > 0 && (
          <div className="flex flex-col gap-3">
            {proposed.map((mapping) => (
              <SuggestionRow
                key={mapping.id}
                mapping={mapping}
                onAccept={() => accept.mutate(mapping.id)}
                onReject={() => reject.mutate(mapping.id)}
                isPending={accept.isPending || reject.isPending}
              />
            ))}
          </div>
        )}
      </div>
    </>
  );
}

function SuggestionRow({
  mapping,
  onAccept,
  onReject,
  isPending,
}: {
  mapping: GithubMapping;
  onAccept: () => void;
  onReject: () => void;
  isPending: boolean;
}) {
  const confidence = mapping.confidence ? Math.round(Number(mapping.confidence) * 100) : 0;
  const confidenceColor =
    confidence >= 80
      ? tokens.status.success
      : confidence >= 60
        ? tokens.status.warning
        : tokens.fg.muted;

  const targetLabel = mapping.initiativeTitle ?? "this initiative";

  return (
    <div
      style={{
        background: tokens.bg.surface,
        border: `1px solid ${tokens.border.default}`,
        borderRadius: 12,
        padding: 20,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 16,
          marginBottom: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <Github size={14} style={{ color: tokens.fg[4], flexShrink: 0 }} />
          <span
            style={{
              font: `500 12px/1 ${tokens.font.sans}`,
              color: tokens.fg[1],
            }}
          >
            {mapping.repoFullName}
          </span>
          <span style={{ font: `400 10px/1 ${tokens.font.sans}`, color: tokens.fg.muted }}>·</span>
          <span style={{ font: `400 10px/1 ${tokens.font.sans}`, color: tokens.fg.muted }}>
            {mapping.branchPattern || "all branches"}
          </span>
        </div>
        <div
          style={{
            font: `600 12px/1 ${tokens.font.mono}`,
            color: confidenceColor,
            flexShrink: 0,
          }}
        >
          {confidence}% confident
        </div>
      </div>

      {/* Target initiative - the whole point of this card */}
      {mapping.initiativeTitle && (
        <div
          style={{
            marginBottom: 16,
            padding: 12,
            borderRadius: 8,
            background: `${tokens.accent.violet}0D`,
            border: `1px solid ${tokens.accent.violet}33`,
          }}
        >
          <div
            style={{
              font: `600 10px/1 ${tokens.font.mono}`,
              letterSpacing: "0.1em",
              textTransform: "uppercase",
              color: tokens.accent.violetLight,
              marginBottom: 4,
            }}
          >
            Proposed mapping → initiative
          </div>
          <div
            style={{
              font: `600 14px/1.4 ${tokens.font.sans}`,
              color: tokens.fg[1],
            }}
          >
            {mapping.initiativeTitle}
          </div>
        </div>
      )}

      {mapping.sampleEvidence.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 16 }}>
          <div
            style={{
              font: `600 10px/1 ${tokens.font.mono}`,
              letterSpacing: "0.1em",
              textTransform: "uppercase",
              color: tokens.fg.muted,
            }}
          >
            Sample evidence
          </div>
          {mapping.sampleEvidence.slice(0, 5).map((ev, idx) => (
            <div
              key={idx}
              style={{
                font: `400 12px/1.4 ${tokens.font.sans}`,
                color: tokens.fg[3],
                padding: 8,
                borderRadius: 6,
                background: tokens.bg.subtle,
                border: `1px solid ${tokens.border.subtle}`,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {ev.title}
            </div>
          ))}
          {mapping.sampleEvidence.length > 5 && (
            <div
              style={{
                font: `400 10px/1 ${tokens.font.sans}`,
                color: tokens.fg.muted,
              }}
            >
              +{mapping.sampleEvidence.length - 5} more
            </div>
          )}
        </div>
      )}

      <div style={{ display: "flex", gap: 8 }}>
        <button
          type="button"
          onClick={onAccept}
          disabled={isPending}
          aria-label={`Accept mapping: ${mapping.repoFullName} → ${targetLabel}`}
          style={{
            flex: 1,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            padding: "8px 12px",
            borderRadius: 8,
            background: tokens.gradient.primary,
            border: "none",
            color: tokens.bg.canvas,
            font: `600 12px/1 ${tokens.font.sans}`,
            cursor: isPending ? "wait" : "pointer",
            opacity: isPending ? 0.6 : 1,
            boxShadow: tokens.gradient.primaryShadow,
          }}
        >
          {isPending ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <Check size={14} />
          )}
          Accept mapping
        </button>
        <button
          type="button"
          onClick={onReject}
          disabled={isPending}
          aria-label={`Reject mapping: ${mapping.repoFullName} → ${targetLabel}`}
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            padding: "8px 12px",
            borderRadius: 8,
            background: tokens.bg.elevated,
            border: `1px solid ${tokens.border.default}`,
            color: tokens.fg[3],
            font: `500 12px/1 ${tokens.font.sans}`,
            cursor: isPending ? "wait" : "pointer",
            opacity: isPending ? 0.6 : 1,
          }}
        >
          <X size={14} />
          Reject
        </button>
      </div>
    </div>
  );
}
